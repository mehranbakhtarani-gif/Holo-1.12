import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Server-side HMAC signing key for independent Supabase Workspace sessions.
// Prefers explicit SUPABASE_SESSION_SECRET; otherwise derives a deterministic HMAC key
// from SUPABASE_SERVICE_ROLE_KEY so HttpOnly sessions survive restarts without exposing secrets.
const SUPABASE_SESSION_SECRET =
  String(process.env.SUPABASE_SESSION_SECRET || '').trim() ||
  (process.env.SUPABASE_SERVICE_ROLE_KEY
    ? crypto
        .createHmac('sha256', 'holoo-apex-supabase-session-key-v1')
        .update(String(process.env.SUPABASE_SERVICE_ROLE_KEY))
        .digest('hex')
    : crypto.randomBytes(32).toString('hex'));
const SUPABASE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days for persistent PWA independent auto-backup
const SUPABASE_SESSION_COOKIE = 'holoo_sb_session';
const SERVER_BOOT_TIME_MS = Date.now();

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (preserve iframe embed compatibility by omitting X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Lightweight sliding-window per-IP rate limiter for API routes
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  const createRateLimiter = (maxPerMinute: number) => (req: Request, res: Response, next: express.NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets.entries()) {
          if (now > v.resetAt) rateBuckets.delete(k);
        }
      }
      next();
      return;
    }
    bucket.count += 1;
    if (bucket.count > maxPerMinute) {
      res.status(429).json({
        error: 'تعداد درخواست‌ها بیش از حد مجاز در دقیقه است. لطفاً کمی صبر کرده و دوباره تلاش کنید.',
      });
      return;
    }
    next();
  };

  app.use(express.json({ limit: '10mb' }));
  app.use('/api/ai', createRateLimiter(30));
  app.use('/api/supabase', createRateLimiter(80));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'holoo-apex-corporate-erp',
      timestamp: new Date().toISOString(),
    });
  });

  // Live Tehran Free-Market FX Rate Proxy (synced with Chand / AlanChand & TGJU)
  interface LiveFxItem {
    code: 'USD' | 'EUR' | 'AED' | 'CNY';
    name: string;
    symbol: string;
    priceIrr: number;
    buyIrr?: number;
    highIrr?: number;
    lowIrr?: number;
    changeIrr: number;
    changePercent: number;
    direction: 'up' | 'down' | 'flat';
    updatedTime: string;
  }

  interface LiveFxCache {
    fetchedAt: number;
    source: string;
    sourceUrl: string;
    items: LiveFxItem[];
  }

  let liveFxCache: LiveFxCache | null = null;
  const FX_CACHE_TTL_MS = 60_000;

  const parseNumericString = (raw: unknown): number => {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw !== 'string') return 0;
    const persian = '۰۱۲۳۴۵۶۷۸۹';
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    let normalized = '';
    for (const ch of raw) {
      const pIdx = persian.indexOf(ch);
      if (pIdx !== -1) {
        normalized += String(pIdx);
      } else {
        const aIdx = arabic.indexOf(ch);
        normalized += aIdx !== -1 ? String(aIdx) : ch;
      }
    }
    const cleaned = normalized.replace(/[^0-9.-]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  };

  async function fetchLiveFxRates(): Promise<LiveFxCache> {
    const items: LiveFxItem[] = [];

    // Primary structured JSON source (Tehran Free Market — aligned with chand.app / TGJU)
    try {
      const tgjuResp = await fetch('https://call1.tgju.org/ajax.json', {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HolooApexERP/1.0)' },
        signal: AbortSignal.timeout(6000),
      });
      if (tgjuResp.ok) {
        const json = (await tgjuResp.json()) as {
          current?: Record<
            string,
            {
              p?: string;
              h?: string;
              l?: string;
              d?: string;
              dp?: number | string;
              dt?: string;
              t?: string;
              ts?: string;
            }
          >;
        };
        const cur = json?.current || {};
        const spec: {
          code: 'USD' | 'EUR' | 'AED' | 'CNY';
          key: string;
          name: string;
          symbol: string;
        }[] = [
          { code: 'USD', key: 'price_dollar_rl', name: 'دلار آمریکا', symbol: '$' },
          { code: 'EUR', key: 'price_eur', name: 'یورو اروپا', symbol: '€' },
          { code: 'AED', key: 'price_aed', name: 'درهم امارات', symbol: 'د.إ' },
          { code: 'CNY', key: 'price_cny', name: 'یوان چین', symbol: '¥' },
        ];

        for (const s of spec) {
          const row = cur[s.key];
          if (!row) continue;
          const priceIrr = Math.round(parseNumericString(row.p));
          if (priceIrr <= 0) continue;
          const highIrr = Math.round(parseNumericString(row.h)) || undefined;
          const lowIrr = Math.round(parseNumericString(row.l)) || undefined;
          const rawDelta = Math.round(parseNumericString(row.d));
          const dp = Math.abs(parseNumericString(row.dp));
          const dt = String(row.dt || '').toLowerCase();
          const direction: 'up' | 'down' | 'flat' =
            dt === 'high' ? 'up' : dt === 'low' ? 'down' : 'flat';
          const changeIrr = direction === 'down' ? -Math.abs(rawDelta) : Math.abs(rawDelta);

          items.push({
            code: s.code,
            name: s.name,
            symbol: s.symbol,
            priceIrr,
            highIrr,
            lowIrr,
            changeIrr,
            changePercent: direction === 'down' ? -dp : dp,
            direction,
            updatedTime: String(row.t || row.ts || ''),
          });
        }
      }
    } catch {
      // Fallback below
    }

    // Secondary fallback from AlanChand public currencies page if primary had fewer than 4 items
    if (items.length < 4) {
      try {
        const acResp = await fetch('https://alanchand.com/currencies-price', {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HolooApexERP/1.0)' },
          signal: AbortSignal.timeout(6000),
        });
        if (acResp.ok) {
          const html = await acResp.text();
          const existingCodes = new Set(items.map((i) => i.code));
          const fallbackSpecs: {
            code: 'USD' | 'EUR' | 'AED' | 'CNY';
            slug: string;
            name: string;
            symbol: string;
          }[] = [
            { code: 'USD', slug: 'usd', name: 'دلار آمریکا', symbol: '$' },
            { code: 'EUR', slug: 'eur', name: 'یورو اروپا', symbol: '€' },
            { code: 'AED', slug: 'aed', name: 'درهم امارات', symbol: 'د.إ' },
            { code: 'CNY', slug: 'cny', name: 'یوان چین', symbol: '¥' },
          ];
          for (const fs of fallbackSpecs) {
            if (existingCodes.has(fs.code)) continue;
            const idx = html.indexOf(`currencies-price/${fs.slug}`);
            if (idx === -1) continue;
            const textChunk = html
              .slice(idx, idx + 700)
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ');
            const numMatch = textChunk.match(/([۰-۹0-9]{2,3}[,،][۰-۹0-9]{3})/);
            if (numMatch) {
              const toman = parseNumericString(numMatch[1]);
              if (toman > 1000) {
                items.push({
                  code: fs.code,
                  name: fs.name,
                  symbol: fs.symbol,
                  priceIrr: Math.round(toman * 10),
                  changeIrr: 0,
                  changePercent: 0,
                  direction: 'flat',
                  updatedTime: new Date().toLocaleTimeString('fa-IR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                });
              }
            }
          }
        }
      } catch {
        // Ignore fallback failure
      }
    }

    return {
      fetchedAt: Date.now(),
      source: 'بازار آزاد تهران (همگام با chand.app)',
      sourceUrl: 'https://chand.app/',
      items,
    };
  }

  app.get('/api/live-fx', async (req: Request, res: Response) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      if (
        !forceRefresh &&
        liveFxCache &&
        liveFxCache.items.length > 0 &&
        Date.now() - liveFxCache.fetchedAt < FX_CACHE_TTL_MS
      ) {
        res.json({
          ...liveFxCache,
          cached: true,
        });
        return;
      }

      const fresh = await fetchLiveFxRates();
      if (fresh.items.length > 0) {
        liveFxCache = fresh;
        res.json({ ...fresh, cached: false });
        return;
      }

      if (liveFxCache && liveFxCache.items.length > 0) {
        res.json({ ...liveFxCache, cached: true, stale: true });
        return;
      }

      res.status(502).json({
        error: 'امکان دریافت لحظه‌ای نرخ ارز از سرور منبع وجود ندارد.',
        items: [],
      });
    } catch {
      res.status(502).json({
        error: 'خطا در ارتباط با منبع نرخ لحظه‌ای ارز.',
        items: [],
      });
    }
  });

  // ---------------- SERVER-SIDE GEMINI INTELLIGENCE ENDPOINTS ----------------
  // Keeps GEMINI_API_KEY strictly on the server. Supports Vision OCR scanning
  // of receipts/invoices/Sayadi cheques and Actionable Executive Copilot.
  const ALLOWED_VISION_MIME_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
  ]);
  const MAX_VISION_BASE64_CHARS = 8_000_000; // ~6MB raw image cap

  function getGeminiClient(): GoogleGenAI | null {
    const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
    return new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }

  function mapGeminiError(err: unknown): { status: number; message: string } {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    const lower = rawMsg.toLowerCase();
    if (lower.includes('api_key') || lower.includes('api key') || lower.includes('permission_denied') || lower.includes('403')) {
      return {
        status: 503,
        message: 'کلید سرویس هوش مصنوعی روی سرور معتبر نیست یا دسترسی آن فعال نشده است. می‌توانید از حالت آفلاین (Local-SLM) استفاده کنید.',
      };
    }
    if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
      return {
        status: 429,
        message: 'سهمیه درخواست هوش مصنوعی موقتاً تکمیل شده است. لطفاً کمی بعد دوباره تلاش کنید یا به حالت آفلاین بروید.',
      };
    }
    if (lower.includes('400') || lower.includes('invalid_argument')) {
      return {
        status: 400,
        message: 'فرمت تصویر یا ورودی ارسالی قابل پردازش نیست. لطفاً تصویر واضح‌تری انتخاب کنید.',
      };
    }
    return {
      status: 502,
      message: 'ارتباط با سرویس هوش مصنوعی با خطا مواجه شد. لطفاً مجدداً تلاش کنید یا از موتور آفلاین استفاده نمایید.',
    };
  }

  app.post('/api/ai/vision-scan', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (محافظ CSRF).' });
      return;
    }
    const actor = await resolveSupabaseActor(req);
    if (!actor) {
      res.status(401).json({
        error: 'برای استفاده از سرویس پردازش تصویری سرور، ابتدا وارد حساب کاربری خود شوید یا از اسکن متنی آفلاین استفاده کنید.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    if (process.env.ALLOW_CLOUD_AI !== 'true') {
      res.status(403).json({
        error: 'سیاست حریم خصوصی سرور روی حالت «۱۰۰٪ محلی بدون خروج داده» تنظیم شده است. برای فعال‌سازی اسکن ابری، متغیر ALLOW_CLOUD_AI=true را در سرور تنظیم کنید.',
        code: 'LOCAL_AI_ONLY_POLICY',
      });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'کلید GEMINI_API_KEY در محیط سرور تنظیم نشده است. برای اسکن تصویری آنلاین، کلید را در Secrets تنظیم کنید یا از اسکن متنی آفلاین استفاده نمایید.',
        code: 'AI_KEY_MISSING',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const documentHint =
      typeof body.documentHint === 'string' &&
      ['auto', 'receipt', 'invoice', 'cheque', 'voucher'].includes(body.documentHint)
        ? body.documentHint
        : 'auto';

    if (!ALLOWED_VISION_MIME_TYPES.has(mimeType)) {
      res.status(400).json({
        error: 'فرمت تصویر پشتیبانی نمی‌شود. فقط تصاویر JPG، PNG، WEBP یا HEIC مجاز هستند.',
      });
      return;
    }

    const cleanBase64 = rawBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    if (!cleanBase64 || cleanBase64.length > MAX_VISION_BASE64_CHARS || !/^[A-Za-z0-9+/=\r\n]+$/.test(cleanBase64)) {
      res.status(400).json({
        error: 'داده تصویر نامعتبر است یا حجم آن بیش از ۶ مگابایت است.',
      });
      return;
    }

    const accountHints = Array.isArray(body.accountsHint)
      ? body.accountsHint
          .slice(0, 30)
          .map((a) => String(a || '').slice(0, 80))
          .join(' | ')
      : '';

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: [
                'این تصویر یک سند مالی ایرانی است (فاکتور خرید/فروش، فیش بانکی/کارتخوان یا چک صیادی).',
                `راهنمای نوع سند انتخابی کاربر: ${documentHint}.`,
                accountHints ? `کدهای حساب موجود در سیستم: ${accountHints}` : '',
                'لطفاً تمامی فیلدها را با دقت استخراج کرده و فقط JSON معتبر مطابق اسکیما برگردان.',
                'اگر مبلغ به تومان نوشته شده است، حتماً آن را به ریال (ضرب در ۱۰) تبدیل کن و در warnings ذکر کن.',
                'تاریخ را به فرمت شمسی YYYY/MM/DD برگردان. اگر کد صیادی ۱۶ رقمی روی چک وجود دارد دقیقاً استخراج کن.',
              ]
                .filter(Boolean)
                .join('\n'),
            },
          ],
        },
        config: {
          systemInstruction:
            'تو یک حسابدار خبره ایرانی و متخصص OCR اسناد مالی (چک صیادی، فیش بانکی، فاکتور رسمی مودیان) هستی. اعداد فارسی و لاتین را دقیق بخوان، مبالغ را به ریال (عدد صحیح) نرمال کن و کدینگ پیشنهادی حسابداری ایران (مانند 10201 بانک، 10301 مشتریان، 10501 موجودی کالا، 30101 حساب‌های پرداختنی، 60101 هزینه‌های عمومی) ارائه بده.',
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              documentType: {
                type: Type.STRING,
                description: 'One of: receipt, invoice, cheque, voucher',
              },
              confidencePct: { type: Type.NUMBER },
              dateShamsi: { type: Type.STRING },
              dueDateShamsi: { type: Type.STRING },
              amountIrr: { type: Type.NUMBER },
              partyName: { type: Type.STRING },
              bankName: { type: Type.STRING },
              sayadiId: { type: Type.STRING },
              serial: { type: Type.STRING },
              chequeDirection: {
                type: Type.STRING,
                description: 'receivable or payable',
              },
              invoiceType: {
                type: Type.STRING,
                description: 'purchase or sale or proforma',
              },
              description: { type: Type.STRING },
              suggestedDebitAccountCode: { type: Type.STRING },
              suggestedCreditAccountCode: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    unitPriceIrr: { type: Type.NUMBER },
                  },
                },
              },
              warnings: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['documentType', 'amountIrr', 'description'],
          },
        },
      });

      const rawText = response.text || '';
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({
        ok: true,
        model: 'gemini-4-hydrogen',
        extracted: parsed,
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/ai/copilot', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (محافظ CSRF).' });
      return;
    }
    const actor = await resolveSupabaseActor(req);
    if (!actor) {
      res.status(401).json({
        error: 'برای استفاده از دستیار ابری سرور ابتدا وارد شوید یا به «موتور بومی (آفلاین)» سوئیچ کنید.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    if (process.env.ALLOW_CLOUD_AI !== 'true') {
      res.status(403).json({
        error: 'سیاست حریم خصوصی سرور روی حالت «۱۰۰٪ محلی» قفل است. از موتور بومی آفلاین استفاده کنید یا ALLOW_CLOUD_AI=true را تنظیم نمایید.',
        code: 'LOCAL_AI_ONLY_POLICY',
      });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'کلید GEMINI_API_KEY در محیط سرور تنظیم نشده است. می‌توانید در بالای پنجره به «موتور بومی (آفلاین)» سوئیچ کنید.',
        code: 'AI_KEY_MISSING',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > 4000) {
      res.status(400).json({ error: 'متن پرسش نامعتبر یا بیش از حد طولانی است.' });
      return;
    }

    const rawHistory = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const safeHistory = rawHistory
      .filter(
        (m): m is { role: string; text: string } =>
          Boolean(m && typeof m === 'object' && typeof (m as { text?: unknown }).text === 'string')
      )
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        text: String(m.text).slice(0, 1200),
      }));

    const snapshotJson = JSON.stringify(body.snapshot ?? {}).slice(0, 28_000);

    try {
      const promptParts = [
        'خلاصه زنده دفاتر مالی و کارتابل شرکت (JSON):',
        snapshotJson,
        safeHistory.length > 0
          ? `تاریخچه کوتاه گفتگو:\n${safeHistory.map((h) => `${h.role === 'user' ? 'کاربر' : 'دستیار'}: ${h.text}`).join('\n')}`
          : '',
        `درخواست فعلی کاربر:\n${message}`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptParts,
        config: {
          systemInstruction: [
            'تو مدیر مالی و دستیار اجرایی هوشمند نرم‌افزار حسابداری «هلو شرکتی Apex» هستی.',
            'به زبان فارسی شفاف، حرفه‌ای، مختصر و مستند به اعداد دقیق موجود در JSON پاسخ بده.',
            'اگر کاربر درخواست اقدام اجرایی کرد (مثل بررسی و دائم‌سازی اسناد موقت سالم، آماده‌سازی پیام یادآوری پرداخت برای بدهکاران، اسکن سند یا شبیه‌سازی چه می‌شود اگر)، حتماً در آرایه actions اکشن‌های اجرایی مناسب را برگردان.',
            'انواع مجاز type در actions دقیقاً یکی از این موارد است:',
            '- finalize_clean_drafts (بررسی و دائم‌سازی یکجای اسناد موقت بدون خطا)',
            '- generate_debtor_reminders (تولید متن آماده یادآوری پرداخت برای ۳ مشتری با بیشترین بدهی)',
            '- open_vision_scanner (باز کردن اسکنر هوشمند OCR سند)',
            '- open_whatif_simulator (باز کردن شبیه‌ساز چه می‌شود اگر و موتور قوانین)',
            '- navigate (هدایت به یکی از ماژول‌های vouchers, invoices, treasury, inventory, parties, reports, audit, commercial, finance-ops)',
          ].join('\n'),
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING },
              actions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    type: { type: Type.STRING },
                    label: { type: Type.STRING },
                    description: { type: Type.STRING },
                    module: { type: Type.STRING },
                    intent: { type: Type.STRING },
                  },
                  required: ['type', 'label'],
                },
              },
            },
            required: ['reply'],
          },
        },
      });

      const rawText = response.text || '';
      const parsed = JSON.parse(rawText) as {
        reply?: string;
        actions?: Array<{
          type?: string;
          label?: string;
          description?: string;
          module?: string;
          intent?: string;
        }>;
      };

      res.json({
        ok: true,
        model: 'gemini-4-hydrogen',
        reply: typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply : 'پاسخی تولید نشد.',
        actions: Array.isArray(parsed.actions) ? parsed.actions.slice(0, 5) : [],
      });
    } catch (err) {
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  app.post('/api/images/generate', (_req: Request, res: Response) => {
    res.status(410).json({
      error:
        'برای حفظ حریم خصوصی کامل و عملکرد کاملاً محلی، ارسال داده به سرویس‌های هوش مصنوعی ابری غیرفعال است.',
      mode: 'local_slm_only',
    });
  });

  // ---------------- SUPABASE POSTGRESQL CLOUD SYNC PROXY ----------------
  // Keeps SUPABASE_SERVICE_ROLE_KEY strictly on the server and verifies signed Supabase
  // workspace tokens on every protected sync/pull request before accessing owner-scoped PostgreSQL rows.

  function isPrivateOrBlockedHost(hostname: string): boolean {
    const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      h === 'localhost' ||
      h === '::1' ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      /^127\./.test(h) ||
      /^10\./.test(h) ||
      /^192\.168\./.test(h) ||
      /^169\.254\./.test(h) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
      h === '0.0.0.0'
    ) {
      return true;
    }
    return false;
  }

  type SupabaseKeyRole =
    | 'service_role_jwt'
    | 'sb_secret'
    | 'anon_jwt'
    | 'sb_publishable'
    | 'unknown';

  function classifySupabaseKeyRole(key: string): SupabaseKeyRole {
    if (key.startsWith('sb_secret_')) return 'sb_secret';
    if (key.startsWith('sb_publishable_')) return 'sb_publishable';
    const parts = key.split('.');
    if (parts.length === 3 && parts[1]) {
      try {
        const decoded = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
          role?: string;
        };
        if (decoded?.role === 'service_role') return 'service_role_jwt';
        if (decoded?.role === 'anon') return 'anon_jwt';
      } catch {
        // non-JWT or malformed payload
      }
    }
    return 'unknown';
  }

  interface ValidatedSupabaseConfig {
    baseUrl: string;
    serviceRoleKey: string;
    keyRole: SupabaseKeyRole;
    tableName: string;
    auditTableName: string;
    projectRef: string;
  }

  function getValidatedSupabaseConfig(): ValidatedSupabaseConfig | null {
    const rawUrl = String(process.env.SUPABASE_URL || '').trim();
    const serviceRoleKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!rawUrl || !serviceRoleKey) return null;

    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return null;
      if (isPrivateOrBlockedHost(parsed.hostname)) return null;

      const rawTable = String(process.env.SUPABASE_TABLE_NAME || 'holoo_apex_workspaces').trim();
      const tableName = /^[a-z][a-z0-9_]{2,60}$/.test(rawTable)
        ? rawTable
        : 'holoo_apex_workspaces';

      const projectRef = parsed.hostname.split('.')[0] || parsed.hostname;
      return {
        baseUrl: `${parsed.origin}`,
        serviceRoleKey,
        keyRole: classifySupabaseKeyRole(serviceRoleKey),
        tableName,
        auditTableName: 'holoo_apex_audit_log',
        projectRef,
      };
    } catch {
      return null;
    }
  }

  const isValidWorkspaceSlug = (raw: string) => /^[a-zA-Z0-9_-]{3,48}$/.test(raw);
  const isValidOperationId = (raw: string) => /^[a-zA-Z0-9_-]{8,120}$/.test(raw);

  // In-memory LRU cache for idempotent sync replay protection across fast network retries
  const recentSyncedOps = new Map<
    string,
    { serverRevision: number; syncedAt: string; status: string }
  >();

  function hashWorkspacePasscode(passcode: string, saltHex?: string): { saltHex: string; hashHex: string } {
    const salt = saltHex || crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(passcode, salt, 32).toString('hex');
    return { saltHex: salt, hashHex: derived };
  }

  function verifyWorkspacePasscode(passcode: string, saltHex: string, expectedHashHex: string): boolean {
    try {
      const actual = crypto.scryptSync(passcode, saltHex, 32);
      const expected = Buffer.from(expectedHashHex, 'hex');
      if (actual.length !== expected.length) return false;
      return crypto.timingSafeEqual(actual, expected);
    } catch {
      return false;
    }
  }

  function signSupabaseWorkspaceToken(workspaceId: string): { token: string; expiresAt: string } {
    const exp = Date.now() + SUPABASE_TOKEN_TTL_MS;
    const payload = Buffer.from(
      JSON.stringify({ wid: workspaceId, exp, v: 1 }),
      'utf-8'
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', SUPABASE_SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    return {
      token: `sbw1.${payload}.${sig}`,
      expiresAt: new Date(exp).toISOString(),
    };
  }

  function verifySupabaseWorkspaceToken(
    token: string
  ): { uid: string; workspaceId: string; email: string; authSource: 'supabase_workspace' } | null {
    if (!token.startsWith('sbw1.')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, payload, sig] = parts;
    if (!payload || !sig) return null;
    try {
      const expectedSig = crypto
        .createHmac('sha256', SUPABASE_SESSION_SECRET)
        .update(payload)
        .digest('base64url');
      const a = Buffer.from(sig);
      const b = Buffer.from(expectedSig);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
        wid?: string;
        exp?: number;
      };
      if (!decoded.wid || !isValidWorkspaceSlug(decoded.wid)) return null;
      if (!decoded.exp || Date.now() > decoded.exp) return null;
      return {
        uid: `sbw_${decoded.wid}`,
        workspaceId: decoded.wid,
        email: `${decoded.wid}@supabase.local`,
        authSource: 'supabase_workspace',
      };
    } catch {
      return null;
    }
  }

  function parseCookieValue(req: Request, name: string): string | null {
    const rawCookie = String(req.headers.cookie || '');
    if (!rawCookie) return null;
    for (const part of rawCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === name) {
        try {
          return decodeURIComponent(part.slice(idx + 1).trim());
        } catch {
          return part.slice(idx + 1).trim();
        }
      }
    }
    return null;
  }

  function setSupabaseSessionCookie(res: Response, token: string): void {
    const maxAgeSec = Math.floor(SUPABASE_TOKEN_TTL_MS / 1000);
    // Emit Secure; SameSite=None; Partitioned; HttpOnly for HTTPS/iframe preview & PWA persistence
    res.setHeader(
      'Set-Cookie',
      `${SUPABASE_SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  }

  function clearSupabaseSessionCookie(res: Response): void {
    res.setHeader(
      'Set-Cookie',
      `${SUPABASE_SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
    );
  }

  function hasValidCsrfGuard(req: Request): boolean {
    const method = (req.method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
    const xrw = String(req.headers['x-requested-with'] || '').trim();
    if (xrw === 'HolooApex' || xrw === 'XMLHttpRequest') return true;
    const origin = String(req.headers.origin || '').trim();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (origin && expectedHost) {
      try {
        const parsedOrigin = new URL(origin);
        if (parsedOrigin.host.toLowerCase() === expectedHost) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Unified Supabase Auth & Workspace Session Resolver:
   * 1. Verifies signed independent Supabase Workspace Token (`sbw1.*`) via Bearer or HttpOnly cookie.
   * 2. Verifies real Supabase Auth JWT (`Bearer eyJ...`) via `${SUPABASE_URL}/auth/v1/user` for
   *    strict `auth.uid()` multi-tenant isolation (`sbauth_<user.id>`).
   */
  async function verifySupabaseAuthJwt(
    jwtToken: string
  ): Promise<{
    uid: string;
    workspaceId: string;
    email: string;
    authSource: 'supabase_auth';
  } | null> {
    const cfg = getValidatedSupabaseConfig();
    if (!cfg || !jwtToken || jwtToken.split('.').length !== 3) return null;
    try {
      const resp = await fetch(`${cfg.baseUrl}/auth/v1/user`, {
        method: 'GET',
        headers: {
          apikey: cfg.serviceRoleKey,
          Authorization: `Bearer ${jwtToken}`,
        },
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return null;
      const userObj = (await resp.json().catch(() => null)) as {
        id?: string;
        email?: string;
      } | null;
      const rawId = typeof userObj?.id === 'string' ? userObj.id.trim() : '';
      if (!rawId || !/^[0-9a-fA-F-]{8,64}$/.test(rawId)) return null;
      return {
        uid: `sbauth_${rawId}`,
        workspaceId: rawId,
        email: typeof userObj?.email === 'string' ? userObj.email.slice(0, 200) : `${rawId}@supabase.auth`,
        authSource: 'supabase_auth',
      };
    } catch {
      return null;
    }
  }

  const APPROVED_DEVICE_LABELS = ['مهران', 'احسان', 'مغازه'] as const;

  function safeSecretEqual(a: string, b: string): boolean {
    const ba = Buffer.from(String(a || ''), 'utf8');
    const bb = Buffer.from(String(b || ''), 'utf8');
    return ba.length > 0 && ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
  }

  function getDeviceSessionSigningKey(): string {
    const explicit = String(process.env.SESSION_SIGNING_SECRET || '').trim();
    if (explicit.length >= 16) return explicit;
    const svc = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (svc) {
      return crypto.createHash('sha256').update(`holoo-session-signing-v2:${svc}`).digest('hex');
    }
    return '';
  }

  function signSignedDeviceToken(payloadObj: {
    v: 2;
    sid: string;
    wid: string;
    label: string;
    did: string;
    role: 'admin';
    iat: number;
    exp: number;
  }): string {
    const secret = getDeviceSessionSigningKey();
    if (!secret) {
      throw new Error('SESSION_SECRET_MISSING');
    }
    const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(`sbd2.${encoded}`).digest('base64url');
    return `sbd2.${encoded}.${sig}`;
  }

  const SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  async function verifySignedDeviceToken(token: string): Promise<{
    uid: string;
    workspaceId: string;
    sessionId: string | null;
    email: string;
    authSource: 'supabase_device';
    deviceId: string;
    deviceLabel: string;
    role: 'admin';
  } | null> {
    try {
      if (typeof token !== 'string' || !token.startsWith('sbd2.') || token.length > 2048) return null;
      const parts = token.split('.');
      if (parts.length !== 3) return null;
      const secret = getDeviceSessionSigningKey();
      if (!secret) return null;
      const expectedSig = crypto.createHmac('sha256', secret).update(`sbd2.${parts[1]}`).digest('base64url');
      if (!safeSecretEqual(parts[2], expectedSig)) return null;
      const d = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        v?: number;
        sid?: string;
        wid?: string;
        label?: string;
        did?: string;
        iat?: number;
        exp?: number;
      };
      if (
        d.v !== 2 ||
        typeof d.wid !== 'string' ||
        !isValidWorkspaceSlug(d.wid) ||
        typeof d.label !== 'string' ||
        !(APPROVED_DEVICE_LABELS as readonly string[]).includes(d.label) ||
        typeof d.exp !== 'number' ||
        !Number.isFinite(d.exp) ||
        Date.now() > d.exp ||
        typeof d.iat !== 'number' ||
        d.iat > Date.now() + 60_000
      ) {
        return null;
      }
      const sessionId = typeof d.sid === 'string' && SESSION_UUID_RE.test(d.sid) ? d.sid : null;
      const deviceId =
        typeof d.did === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(d.did) ? d.did : null;
      if (!sessionId || !deviceId) return null;

      // Fail-closed server session revocation & device status check
      const cfg = getValidatedSupabaseConfig();
      if (!cfg) return null;
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const sessQ = new URLSearchParams({
        session_id: `eq.${sessionId}`,
        workspace_id: `eq.${d.wid}`,
        device_id: `eq.${deviceId}`,
        select: 'session_id,token_hash,revoked_at,expires_at',
        limit: '1',
      });
      const devQ = new URLSearchParams({
        workspace_id: `eq.${d.wid}`,
        device_id: `eq.${deviceId}`,
        select: 'status',
        limit: '1',
      });
      const [sessResp, devResp] = await Promise.all([
        fetch(`${cfg.baseUrl}/rest/v1/holoo_apex_device_sessions?${sessQ}`, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(4500),
        }),
        fetch(`${cfg.baseUrl}/rest/v1/holoo_apex_trusted_devices?${devQ}`, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(4500),
        }),
      ]);
      if (!sessResp.ok || !devResp.ok) return null;
      const sessRows = (await sessResp.json().catch(() => [])) as Array<{
        token_hash?: string;
        revoked_at?: string | null;
        expires_at?: string;
      }>;
      const devRows = (await devResp.json().catch(() => [])) as Array<{ status?: string }>;
      const sess = Array.isArray(sessRows) ? sessRows[0] : null;
      const dev = Array.isArray(devRows) ? devRows[0] : null;
      if (!sess || sess.revoked_at) return null;
      const dbExp = Date.parse(String(sess.expires_at || ''));
      if (!Number.isFinite(dbExp) || dbExp <= Date.now()) return null;
      if (!safeSecretEqual(sess.token_hash || '', tokenHash)) return null;
      if (!dev || dev.status !== 'active') return null;

      return {
        uid: `sbw_${d.wid}`,
        workspaceId: d.wid,
        sessionId,
        email: `${d.label}@device.holoo.local`,
        authSource: 'supabase_device',
        deviceId,
        deviceLabel: d.label,
        role: 'admin',
      };
    } catch {
      return null;
    }
  }

  async function resolveSupabaseActor(
    req: Request
  ): Promise<{
    uid: string;
    workspaceId?: string;
    sessionId?: string | null;
    email: string;
    authSource: 'supabase_workspace' | 'supabase_auth' | 'supabase_device';
    deviceId?: string;
    deviceLabel?: string;
    role?: 'admin';
  } | null> {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token && token.length <= 8192) {
        if (token.startsWith('sbd2.')) {
          return await verifySignedDeviceToken(token);
        }
        if (token.startsWith('sbw1.')) {
          return verifySupabaseWorkspaceToken(token);
        }
        if (token.split('.').length === 3) {
          return verifySupabaseAuthJwt(token);
        }
      }
    }

    const cookieToken = parseCookieValue(req, SUPABASE_SESSION_COOKIE);
    if (cookieToken && cookieToken.length <= 4096) {
      if (cookieToken.startsWith('sbd2.')) {
        if (!hasValidCsrfGuard(req)) return null;
        return await verifySignedDeviceToken(cookieToken);
      }
      if (cookieToken.startsWith('sbw1.')) {
        if (!hasValidCsrfGuard(req)) return null;
        return verifySupabaseWorkspaceToken(cookieToken);
      }
    }

    return null;
  }

  /**
   * Server-Side Double-Entry Financial Balance Lock:
   * Rejects any non-integer Rials, unbalanced vouchers (`totalDebit !== totalCredit`),
   * fewer than 2 lines, negative amounts, or zero/dual-sided debit+credit lines.
   */
  function validateSnapshotVouchersBalanced(snapshot: Record<string, unknown>): {
    ok: boolean;
    error?: string;
    code?: string;
  } {
    const rawVouchers = snapshot.vouchers;
    if (!Array.isArray(rawVouchers)) return { ok: true };

    for (let i = 0; i < rawVouchers.length; i++) {
      const v = rawVouchers[i] as {
        voucherNumber?: unknown;
        lines?: unknown;
      };
      if (!v || typeof v !== 'object') {
        return { ok: false, error: `ساختار سند ردیف ${i + 1} نامعتبر است.`, code: 'UNBALANCED_VOUCHER_REJECTED' };
      }
      if (!Array.isArray(v.lines) || v.lines.length < 2) {
        return {
          ok: false,
          error: `قفل توازن مالی سرور: سند #${String(v.voucherNumber ?? i + 1)} باید حداقل ۲ آرتیکل داشته باشد.`,
          code: 'UNBALANCED_VOUCHER_REJECTED',
        };
      }
      let totalDebit = 0n;
      let totalCredit = 0n;
      for (const rawLine of v.lines) {
        const line = rawLine as { debit?: unknown; credit?: unknown };
        const dNum = Number(line?.debit ?? 0);
        const cNum = Number(line?.credit ?? 0);
        if (!Number.isFinite(dNum) || !Number.isFinite(cNum) || dNum < 0 || cNum < 0) {
          return {
            ok: false,
            error: `قفل توازن مالی سرور: مبلغ منفی یا نامعتبر در سند #${String(v.voucherNumber ?? i + 1)} رد شد.`,
            code: 'UNBALANCED_VOUCHER_REJECTED',
          };
        }
        if (!Number.isSafeInteger(dNum) || !Number.isSafeInteger(cNum)) {
          return {
            ok: false,
            error: `قفل توازن مالی سرور: مبالغ سند #${String(v.voucherNumber ?? i + 1)} باید عدد صحیح ریالی (بدون اعشار) باشند.`,
            code: 'NON_INTEGER_RIAL_REJECTED',
          };
        }
        const d = BigInt(dNum);
        const c = BigInt(cNum);
        if (d === 0n && c === 0n) {
          return {
            ok: false,
            error: `قفل توازن مالی سرور: آرتیکل با مبلغ صفر در سند #${String(v.voucherNumber ?? i + 1)} مجاز نیست.`,
            code: 'UNBALANCED_VOUCHER_REJECTED',
          };
        }
        if (d > 0n && c > 0n) {
          return {
            ok: false,
            error: `قفل توازن مالی سرور: آرتیکل هم‌زمان بدهکار و بستانکار در سند #${String(v.voucherNumber ?? i + 1)} مجاز نیست.`,
            code: 'UNBALANCED_VOUCHER_REJECTED',
          };
        }
        totalDebit += d;
        totalCredit += c;
      }
      if (totalDebit <= 0n || totalDebit !== totalCredit) {
        return {
          ok: false,
          error: `قفل توازن مالی سرور: سند #${String(v.voucherNumber ?? i + 1)} نامتراز است (بدهکار: ${totalDebit.toString()}، بستانکار: ${totalCredit.toString()}).`,
          code: 'UNBALANCED_VOUCHER_REJECTED',
        };
      }
    }
    return { ok: true };
  }

  const ALLOWED_INVOICE_TYPES = new Set([
    'sale',
    'purchase',
    'proforma',
    'sale_return',
    'purchase_return',
    'waste',
  ]);

  function validateAccountingRecordPayload(
    collectionName: string,
    payload: Record<string, unknown>
  ): { ok: boolean; error?: string; code?: string } {
    if (collectionName === 'vouchers') {
      const check = validateSnapshotVouchersBalanced({ vouchers: [payload] });
      return check.ok
        ? { ok: true }
        : { ok: false, error: check.error, code: check.code || 'UNBALANCED_VOUCHER_REJECTED' };
    }
    if (collectionName === 'products') {
      const name = typeof payload.name === 'string' ? payload.name.trim() : '';
      const buyPrice = Number(payload.buyPrice ?? 0);
      const sellPrice = Number(payload.sellPrice ?? 0);
      const stock = Number(payload.stock ?? 0);
      const minStock = Number(payload.reorderPoint ?? payload.minStock ?? 0);
      if (!name || name.length > 200) {
        return { ok: false, error: 'اعتبارسنجی انبار: نام کالا معتبر نیست.', code: 'INVALID_INVENTORY_RECORD' };
      }
      if (!Number.isFinite(buyPrice) || buyPrice < 0 || !Number.isFinite(sellPrice) || sellPrice < 0) {
        return {
          ok: false,
          error: 'اعتبارسنجی انبار: قیمت خرید یا فروش نمی‌تواند منفی یا نامعتبر باشد.',
          code: 'INVALID_INVENTORY_RECORD',
        };
      }
      if (!Number.isFinite(stock) || !Number.isFinite(minStock) || minStock < 0) {
        return {
          ok: false,
          error: 'اعتبارسنجی انبار: مقدار موجودی یا حداقل موجودی نامعتبر است.',
          code: 'INVALID_INVENTORY_RECORD',
        };
      }
      if (payload.inventoryValueIrr !== undefined) {
        const invVal = Number(payload.inventoryValueIrr);
        if (!Number.isFinite(invVal) || invVal < 0) {
          return {
            ok: false,
            error: 'اعتبارسنجی انبار: ارزش ریالی موجودی نمی‌تواند منفی یا نامعتبر باشد.',
            code: 'INVALID_INVENTORY_RECORD',
          };
        }
      }
      if (payload.costLayers !== undefined) {
        if (!Array.isArray(payload.costLayers)) {
          return {
            ok: false,
            error: 'اعتبارسنجی انبار: ساختار لایه‌های بهای تمام‌شده نامعتبر است.',
            code: 'INVALID_INVENTORY_RECORD',
          };
        }
        let sumLayerQty = 0;
        let sumLayerVal = 0;
        for (const layer of payload.costLayers as Array<Record<string, unknown>>) {
          const rem = Number(layer?.remainingQty ?? 0);
          const unit = Number(layer?.unitCostIrr ?? 0);
          if (!Number.isFinite(rem) || rem < 0 || !Number.isFinite(unit) || unit < 0) {
            return {
              ok: false,
              error: 'اعتبارسنجی انبار: مقدار یا بهای لایه قیمت‌گذاری نامعتبر است.',
              code: 'INVALID_INVENTORY_RECORD',
            };
          }
          const layerTotal =
            layer?.totalCostIrr !== undefined ? Number(layer.totalCostIrr) : Math.round(rem * unit);
          if (!Number.isFinite(layerTotal) || layerTotal < 0) {
            return {
              ok: false,
              error: 'اعتبارسنجی انبار: مبلغ کل لایه قیمت‌گذاری نامعتبر است.',
              code: 'INVALID_INVENTORY_RECORD',
            };
          }
          sumLayerQty += rem;
          sumLayerVal += layerTotal;
        }
        if (stock >= 0 && Math.abs(stock - sumLayerQty) > 0.001) {
          return {
            ok: false,
            error: `اعتبارسنجی انبار: موجودی کالا (${stock}) با مجموع لایه‌های بهای تمام‌شده (${sumLayerQty}) تطابق ندارد.`,
            code: 'INVALID_INVENTORY_RECORD',
          };
        }
        if (payload.inventoryValueIrr !== undefined && stock >= 0) {
          const invVal = Number(payload.inventoryValueIrr);
          const valTolerance = Math.max(1, payload.costLayers.length);
          if (Math.abs(invVal - sumLayerVal) > valTolerance) {
            return {
              ok: false,
              error: 'اعتبارسنجی انبار: ارزش ریالی موجودی با جمع لایه‌های بهای تمام‌شده تطابق ندارد.',
              code: 'INVALID_INVENTORY_RECORD',
            };
          }
        }
      }
      return { ok: true };
    }
    if (collectionName === 'invoices') {
      const invType = String(payload.invoiceType || '');
      const items = payload.items;
      const hasGrandTotal = payload.grandTotal !== undefined && payload.grandTotal !== null;
      const totalAmount = hasGrandTotal ? Number(payload.grandTotal) : Number(payload.totalAmount ?? 0);
      const discount = Number(payload.discount ?? 0);
      const hasSubtotal = payload.subtotal !== undefined && payload.subtotal !== null;
      const subtotalField = hasSubtotal ? Number(payload.subtotal) : 0;
      const hasVat = payload.vatAmount !== undefined && payload.vatAmount !== null;
      const vatField = hasVat ? Number(payload.vatAmount) : 0;
      if (!ALLOWED_INVOICE_TYPES.has(invType)) {
        return { ok: false, error: 'اعتبارسنجی فاکتور: نوع فاکتور مجاز نیست.', code: 'INVALID_INVOICE_RECORD' };
      }
      if (!Array.isArray(items) || items.length < 1 || items.length > 500) {
        return {
          ok: false,
          error: 'اعتبارسنجی فاکتور: فاکتور باید حداقل یک ردیف کالای معتبر داشته باشد.',
          code: 'INVALID_INVOICE_RECORD',
        };
      }
      let calcSubtotal = 0;
      let calcItemVat = 0;
      let anyItemHasVat = false;
      for (const item of items as Array<Record<string, unknown>>) {
        const qty = Number(item?.quantity ?? item?.qty ?? 0);
        const unitPrice = Number(item?.unitPrice ?? 0);
        const itemDiscount = Number(item?.discount ?? 0);
        const itemVat = Number(item?.vatAmount ?? 0);
        if (item?.vatAmount !== undefined) anyItemHasVat = true;
        if (
          !Number.isFinite(qty) ||
          qty <= 0 ||
          !Number.isFinite(unitPrice) ||
          unitPrice < 0 ||
          !Number.isFinite(itemDiscount) ||
          itemDiscount < 0 ||
          !Number.isFinite(itemVat) ||
          itemVat < 0
        ) {
          return {
            ok: false,
            error: 'اعتبارسنجی فاکتور: تعداد باید بزرگ‌تر از صفر و قیمت، تخفیف و مالیات ردیف غیرمنفی باشد.',
            code: 'INVALID_INVOICE_RECORD',
          };
        }
        const lineGross = Math.round(qty * unitPrice);
        if (itemDiscount > lineGross + 1) {
          return {
            ok: false,
            error: 'اعتبارسنجی فاکتور: تخفیف ردیف نمی‌تواند از مبلغ ناخالص ردیف بیشتر باشد.',
            code: 'INVALID_INVOICE_RECORD',
          };
        }
        const netLine = lineGross - itemDiscount;
        if (item?.lineTotal !== undefined && item?.lineTotal !== null) {
          const lineTotal = Number(item.lineTotal);
          if (!Number.isFinite(lineTotal) || lineTotal < 0) {
            return {
              ok: false,
              error: 'اعتبارسنجی فاکتور: جمع ردیف فاکتور نامعتبر است.',
              code: 'INVALID_INVOICE_RECORD',
            };
          }
          const lineTol = Math.max(2, Math.round(qty * 0.01));
          const matchesWithVat = Math.abs(lineTotal - (netLine + itemVat)) <= lineTol;
          const matchesWithoutVat = Math.abs(lineTotal - netLine) <= lineTol;
          if (!matchesWithVat && !matchesWithoutVat) {
            return {
              ok: false,
              error: 'اعتبارسنجی فاکتور: مبلغ ردیف با حاصل‌ضرب مقدار، فی، تخفیف و مالیات تطابق ندارد.',
              code: 'INVALID_INVOICE_RECORD',
            };
          }
        }
        calcSubtotal += lineGross;
        calcItemVat += itemVat;
      }
      if (
        !Number.isFinite(discount) ||
        discount < 0 ||
        !Number.isFinite(totalAmount) ||
        totalAmount < 0 ||
        (hasSubtotal && (!Number.isFinite(subtotalField) || subtotalField < 0)) ||
        (hasVat && (!Number.isFinite(vatField) || vatField < 0))
      ) {
        return {
          ok: false,
          error: 'اعتبارسنجی فاکتور: جمع کل، تخفیف یا مالیات فاکتور نامعتبر است.',
          code: 'INVALID_INVOICE_RECORD',
        };
      }
      if (hasSubtotal && Math.abs(subtotalField - calcSubtotal) > Math.max(1, items.length)) {
        return {
          ok: false,
          error: 'اعتبارسنجی فاکتور: جمع جزء فاکتور با مجموع اقلام تطابق ندارد.',
          code: 'INVALID_INVOICE_RECORD',
        };
      }
      if (hasVat && anyItemHasVat && Math.abs(vatField - calcItemVat) > Math.max(1, items.length)) {
        return {
          ok: false,
          error: 'اعتبارسنجی فاکتور: جمع مالیات فاکتور با مالیات اقلام تطابق ندارد.',
          code: 'INVALID_INVOICE_RECORD',
        };
      }
      if (hasGrandTotal || hasSubtotal) {
        const effectiveSub = hasSubtotal ? subtotalField : calcSubtotal;
        const effectiveVat = hasVat ? vatField : calcItemVat;
        const expectedGrand = Math.max(0, effectiveSub - discount + effectiveVat);
        if (Math.abs(totalAmount - expectedGrand) > Math.max(1, items.length)) {
          return {
            ok: false,
            error: `اعتبارسنجی فاکتور: جمع کل فاکتور (${totalAmount}) با (جمع جزء - تخفیف + مالیات = ${expectedGrand}) تطابق ندارد.`,
            code: 'INVALID_INVOICE_RECORD',
          };
        }
      }
      const hasSettlementFields =
        payload.paidCash !== undefined ||
        payload.paidBank !== undefined ||
        payload.paidCheque !== undefined ||
        payload.creditAmount !== undefined;
      if (hasSettlementFields) {
        const pCash = Number(payload.paidCash ?? 0);
        const pBank = Number(payload.paidBank ?? 0);
        const pCheque = Number(payload.paidCheque ?? 0);
        const pCredit = Number(payload.creditAmount ?? 0);
        if (
          !Number.isFinite(pCash) ||
          pCash < 0 ||
          !Number.isFinite(pBank) ||
          pBank < 0 ||
          !Number.isFinite(pCheque) ||
          pCheque < 0 ||
          !Number.isFinite(pCredit) ||
          pCredit < 0
        ) {
          return {
            ok: false,
            error: 'اعتبارسنجی فاکتور: مقادیر تسویه نقدی/بانکی/چک/نسیه نامعتبر است.',
            code: 'INVALID_INVOICE_RECORD',
          };
        }
        const paidSum = pCash + pBank + pCheque + pCredit;
        if (Math.abs(paidSum - totalAmount) > Math.max(1, items.length)) {
          return {
            ok: false,
            error: 'اعتبارسنجی فاکتور: مجموع مبالغ تسویه (نقد، بانک، چک، نسیه) با جمع کل فاکتور برابر نیست.',
            code: 'INVALID_INVOICE_RECORD',
          };
        }
      }
      return { ok: true };
    }
    return { ok: true };
  }

  async function extractSafePostgrestCode(resp: globalThis.Response): Promise<string> {
    try {
      const raw = (await resp.json()) as { code?: string; message?: string };
      if (raw?.code && /^[A-Z0-9_]{2,20}$/.test(String(raw.code))) {
        return String(raw.code);
      }
    } catch {
      // ignore non-JSON body
    }
    return `HTTP_${resp.status}`;
  }

  function buildSupabaseHeaders(cfg: ValidatedSupabaseConfig, extra?: Record<string, string>) {
    // New Supabase Secret API keys (sb_secret_*) must be sent in `apikey` only,
    // NOT in `Authorization: Bearer` (which PostgREST parses strictly as a JWT).
    const headers: Record<string, string> = {
      apikey: cfg.serviceRoleKey,
      'Content-Type': 'application/json',
      ...extra,
    };
    if (cfg.keyRole !== 'sb_secret' && cfg.keyRole !== 'sb_publishable') {
      headers.Authorization = `Bearer ${cfg.serviceRoleKey}`;
    }
    return headers;
  }

  function isReadOnlySupabaseKey(cfg: ValidatedSupabaseConfig): boolean {
    return cfg.keyRole === 'anon_jwt' || cfg.keyRole === 'sb_publishable';
  }

  // Independent Supabase Workspace Auth — Check if a workspace passcode is already initialized
  app.get('/api/supabase/auth/state', async (req: Request, res: Response) => {
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }
    const workspaceId = String(req.query.workspaceId || 'atlasris_main').trim();
    if (!isValidWorkspaceSlug(workspaceId)) {
      res.status(400).json({ error: 'شناسه فضای کاری باید شامل حروف انگلیسی، عدد یا خط تیره (۳ تا ۴۸ کاراکتر) باشد.' });
      return;
    }

    try {
      const authOwnerKey = `__sb_auth__${workspaceId}`;
      const url = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(authOwnerKey)}&select=owner_id,updated_at&limit=1`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) {
        res.status(resp.status).json({ error: 'خطا در بررسی وضعیت حساب مستقل Supabase.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as { owner_id?: string }[];
      res.json({
        workspaceId,
        initialized: Array.isArray(rows) && rows.length > 0,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با Supabase برای بررسی فضای کاری برقرار نشد.' });
    }
  });

  // Independent Supabase Workspace Auth — First-run setup (creates scrypt-hashed passcode in Supabase)
  app.post('/api/supabase/auth/setup', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (محافظ CSRF).' });
      return;
    }
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }
    if (isReadOnlySupabaseKey(cfg)) {
      res.status(403).json({
        error:
          'کلید تنظیم‌شده در SUPABASE_SERVICE_ROLE_KEY از نوع anon/publishable است و به دلیل فعال بودن RLS اجازه ایجاد فضای کاری ندارد. لطفاً کلید service_role یا secret key (با پیشوند sb_secret_) را از بخش API Keys در پنل Supabase در تنظیمات Secrets وارد کنید.',
        code: 'INVALID_ANON_KEY',
      });
      return;
    }

    const workspaceId = String(req.body?.workspaceId || '').trim();
    const passcode = String(req.body?.passcode || '');

    if (!isValidWorkspaceSlug(workspaceId)) {
      res.status(400).json({ error: 'شناسه فضای کاری نامعتبر است (فقط حروف انگلیسی، عدد، - و _ مجاز است).' });
      return;
    }
    if (passcode.length < 6 || passcode.length > 128) {
      res.status(400).json({ error: 'رمز عبور فضای کاری Supabase باید حداقل ۶ کاراکتر باشد.' });
      return;
    }

    const authOwnerKey = `__sb_auth__${workspaceId}`;
    try {
      // Prevent overwriting an already-claimed workspace
      const checkUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(authOwnerKey)}&select=owner_id&limit=1`;
      const checkResp = await fetch(checkUrl, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(6000),
      });
      if (checkResp.ok) {
        const existing = (await checkResp.json().catch(() => [])) as unknown[];
        if (Array.isArray(existing) && existing.length > 0) {
          res.status(409).json({
            error: 'این فضای کاری قبلاً فعال شده است. لطفاً با رمز عبور ثبت‌شده وارد شوید.',
          });
          return;
        }
      }

      const { saltHex, hashHex } = hashWorkspacePasscode(passcode);
      const nowIso = new Date().toISOString();
      const createResp = await fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}`, {
        method: 'POST',
        headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          owner_id: authOwnerKey,
          owner_email: `${workspaceId}@supabase.local`,
          company_name: `Workspace Auth (${workspaceId})`,
          fiscal_year: '1405',
          revision: 1,
          conflict_policy: 'last_write_wins',
          last_device_id: 'auth_setup',
          last_device_label: 'Supabase Independent Auth',
          voucher_count: 0,
          invoice_count: 0,
          product_count: 0,
          snapshot_json: {
            kind: 'supabase_workspace_auth_v1',
            workspaceId,
            saltHex,
            hashHex,
            createdAt: nowIso,
          },
          client_updated_at: nowIso,
          updated_at: nowIso,
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (!createResp.ok) {
        const pgCode = await extractSafePostgrestCode(createResp);
        if (pgCode === '42501') {
          res.status(403).json({
            error:
              'دسترسی نوشتن در جدول Supabase به دلیل سیاست RLS رد شد (کد 42501). لطفاً مطمئن شوید مقدار SUPABASE_SERVICE_ROLE_KEY در Secrets برابر با کلید service_role یا secret key (sb_secret_...) است و نه کلید anon/publishable.',
            code: pgCode,
          });
          return;
        }
        if (pgCode === '23505') {
          res.status(409).json({
            error: 'این فضای کاری قبلاً در Supabase ثبت شده است. لطفاً از گزینه «ورود مستقل» استفاده کنید.',
            code: pgCode,
          });
          return;
        }
        if (pgCode === '42P01' || pgCode === 'PGRST205') {
          res.status(400).json({
            error: 'جدول holoo_apex_workspaces هنوز در Supabase ایجاد نشده است. لطفاً فایل supabase/schema.sql را در SQL Editor اجرا کنید.',
            code: pgCode,
          });
          return;
        }
        if (pgCode === 'PGRST204' || pgCode === '42703') {
          res.status(400).json({
            error: 'ساختار ستون‌های جدول Supabase با نسخه فعلی هماهنگ نیست. لطفاً اسکریپت supabase/schema.sql را مجدداً اجرا کنید.',
            code: pgCode,
          });
          return;
        }
        res.status(createResp.status).json({
          error: `خطا در فعال‌سازی فضای کاری مستقل Supabase (کد ${pgCode}).`,
          code: pgCode,
        });
        return;
      }

      const signed = signSupabaseWorkspaceToken(workspaceId);
      setSupabaseSessionCookie(res, signed.token);
      res.json({
        ok: true,
        workspaceId,
        token: signed.token,
        expiresAt: signed.expiresAt,
        currentRevision: 0,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با Supabase برقرار نشد.' });
    }
  });

  // Independent Supabase Workspace Auth — Sign in with workspaceId + passcode
  app.post('/api/supabase/auth/login', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست ورود نامعتبر است (محافظ CSRF).' });
      return;
    }
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }
    const workspaceId = String(req.body?.workspaceId || '').trim();
    const passcode = String(req.body?.passcode || '');

    if (!isValidWorkspaceSlug(workspaceId) || passcode.length < 6 || passcode.length > 128) {
      res.status(400).json({ error: 'شناسه فضای کاری یا رمز عبور معتبر نیست.' });
      return;
    }

    const authOwnerKey = `__sb_auth__${workspaceId}`;
    try {
      const url = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(authOwnerKey)}&select=snapshot_json&limit=1`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) {
        res.status(resp.status).json({ error: 'خطا در بررسی اطلاعات ورود Supabase.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as {
        snapshot_json?: { saltHex?: string; hashHex?: string } | string;
      }[];
      const rawAuth = rows?.[0]?.snapshot_json;
      const authObj =
        typeof rawAuth === 'string'
          ? (JSON.parse(rawAuth) as { saltHex?: string; hashHex?: string })
          : rawAuth;

      if (!authObj?.saltHex || !authObj?.hashHex) {
        res.status(404).json({
          error: 'این فضای کاری هنوز در Supabase ایجاد نشده است. ابتدا روی «ایجاد و فعال‌سازی» کلیک کنید.',
        });
        return;
      }

      const valid = verifyWorkspacePasscode(passcode, authObj.saltHex, authObj.hashHex);
      if (!valid) {
        res.status(401).json({ error: 'رمز عبور فضای کاری Supabase اشتباه است.' });
        return;
      }

      const signed = signSupabaseWorkspaceToken(workspaceId);
      setSupabaseSessionCookie(res, signed.token);

      // Hydrate current server revision immediately on login so UI never stalls at #0
      let currentRevision = 0;
      let currentUpdatedAt: string | null = null;
      try {
        const revUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(`sbw_${workspaceId}`)}&select=revision,updated_at&limit=1`;
        const revResp = await fetch(revUrl, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(5000),
        });
        if (revResp.ok) {
          const revRows = (await revResp.json().catch(() => [])) as {
            revision?: number;
            updated_at?: string;
          }[];
          if (revRows?.[0]) {
            currentRevision = Number(revRows[0].revision) || 0;
            currentUpdatedAt = revRows[0].updated_at || null;
          }
        }
      } catch {
        // Non-blocking revision lookup
      }

      res.json({
        ok: true,
        workspaceId,
        token: signed.token,
        expiresAt: signed.expiresAt,
        currentRevision,
        currentUpdatedAt,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با Supabase برای ورود مستقل برقرار نشد.' });
    }
  });

  const expressAuthRateMap = new Map<string, { count: number; resetAt: number }>();

  async function checkExpressPersistentRateLimit(
    cfg: ValidatedSupabaseConfig | null,
    key: string
  ): Promise<boolean> {
    if (cfg) {
      try {
        const resp = await fetch(`${cfg.baseUrl}/rest/v1/rpc/holoo_check_and_increment_rate_limit`, {
          method: 'POST',
          headers: buildSupabaseHeaders(cfg),
          body: JSON.stringify({
            p_rate_key: key,
            p_max_attempts: 10,
            p_window_seconds: 900,
          }),
          signal: AbortSignal.timeout(4000),
        });
        if (resp.ok) {
          const data = (await resp.json().catch(() => null)) as { allowed?: boolean } | null;
          if (data && typeof data.allowed === 'boolean') return data.allowed;
        }
      } catch {
        // Fallback to local memory rate limit on transient network error
      }
    }
    const now = Date.now();
    const rec = expressAuthRateMap.get(key);
    if (!rec || now > rec.resetAt) {
      expressAuthRateMap.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
      return true;
    }
    if (rec.count >= 10) return false;
    rec.count += 1;
    return true;
  }

  async function writeExpressSecurityAudit(
    cfg: ValidatedSupabaseConfig | null,
    ownerId: string,
    deviceId: string,
    deviceLabel: string,
    action: string,
    outcome: string,
    details: string
  ): Promise<void> {
    if (!cfg) return;
    try {
      await fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.auditTableName)}`, {
        method: 'POST',
        headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          owner_id: ownerId,
          device_id: deviceId.slice(0, 64),
          device_label: deviceLabel.slice(0, 80),
          action,
          conflict_policy: 'last_write_wins',
          client_revision: 0,
          server_revision: 0,
          outcome,
          details: details.slice(0, 300),
        }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Non-blocking security audit log
    }
  }

  // Trusted device-selection login (مهران / احسان / مغازه) with HMAC-SHA256 signed sbd2 sessions,
  // anti-spoofing per-device secret verification, persistent global rate limiting, and audit logs.
  app.post('/api/supabase/auth/device/login', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست ورود دستگاه نامعتبر است (محافظ CSRF).', code: 'CSRF_DENIED' });
      return;
    }
    const workspaceId = String(req.body?.workspaceId || 'atlasris_main').trim();
    const deviceLabel = String(req.body?.deviceLabel || '').trim();
    const rawDeviceInstanceId = String(req.body?.deviceInstanceId || '').trim();
    const deviceSecret = String(req.body?.deviceSecret || '').trim();
    const enrollmentCode = String(req.body?.enrollmentCode || '').trim();
    const allowedLabels = ['مهران', 'احسان', 'مغازه'];

    if (
      !isValidWorkspaceSlug(workspaceId) ||
      !allowedLabels.includes(deviceLabel) ||
      !/^[A-Za-z0-9_-]{6,64}$/.test(rawDeviceInstanceId)
    ) {
      res.status(400).json({ error: 'نام دستگاه، شناسه یکتای دستگاه یا فضای کاری معتبر نیست.', code: 'INVALID_DEVICE_LOGIN' });
      return;
    }
    if (deviceSecret.length < 24 || deviceSecret.length > 256) {
      res.status(400).json({ error: 'کلید اعتماد دستگاه معتبر نیست؛ لطفاً ثبت امن دستگاه را انجام دهید.', code: 'DEVICE_SECRET_REQUIRED' });
      return;
    }
    if (!getDeviceSessionSigningKey()) {
      res.status(503).json({
        error: 'کلید امضای نشست روی سرور پیکربندی نشده است.',
        code: 'SESSION_SECRET_MISSING',
      });
      return;
    }

    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({
        error: 'Supabase در تنظیمات سرور پیکربندی نشده است.',
        code: 'NOT_CONFIGURED',
      });
      return;
    }
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
      .split(',')[0]
      .trim();
    const allowed = await checkExpressPersistentRateLimit(
      cfg,
      `device-login:${ip}:${workspaceId}:${deviceLabel}`
    );
    if (!allowed) {
      await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_login', 'rate_limited', `Rate limited from ${ip}`);
      res.status(429).json({
        error: 'تعداد تلاش‌های ورود بیش از حد مجاز است. لطفاً ۱۵ دقیقه دیگر تلاش کنید.',
        code: 'RATE_LIMITED',
      });
      return;
    }

    const secretHash = crypto
      .createHash('sha256')
      .update(`${workspaceId}:${rawDeviceInstanceId}:${deviceSecret}`)
      .digest('hex');
    const nowIso = new Date().toISOString();

    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${workspaceId}`,
        device_id: `eq.${rawDeviceInstanceId}`,
        select: 'device_id,device_label,device_secret_hash,status',
        limit: '1',
      });
      const devResp = await fetch(`${cfg.baseUrl}/rest/v1/holoo_apex_trusted_devices?${q}`, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(5000),
      });
      if (!devResp.ok) {
        res.status(503).json({
          error: 'پایگاه داده دستگاه‌های مجاز در دسترس نیست؛ ورود مسدود شد.',
          code: 'TRUSTED_DEVICE_STORE_UNAVAILABLE',
        });
        return;
      }
      const rows = (await devResp.json().catch(() => [])) as Array<{
        device_secret_hash?: string;
        status?: string;
      }>;
      const existing = Array.isArray(rows) ? rows[0] : null;
      if (existing) {
        if (existing.status === 'revoked') {
          await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_login', 'revoked_device_blocked', 'Revoked device blocked');
          res.status(403).json({ error: 'دسترسی این دستگاه لغو شده است.', code: 'DEVICE_REVOKED' });
          return;
        }
        if (!safeSecretEqual(existing.device_secret_hash || '', secretHash)) {
          await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_login', 'device_spoofing_blocked', 'Device secret hash mismatch');
          res.status(403).json({ error: 'هویت رمزنگاری‌شده دستگاه تطابق ندارد (جعل هویت مسدود شد).', code: 'DEVICE_SPOOFING_BLOCKED' });
          return;
        }
        await fetch(
          `${cfg.baseUrl}/rest/v1/holoo_apex_trusted_devices?workspace_id=eq.${encodeURIComponent(workspaceId)}&device_id=eq.${encodeURIComponent(rawDeviceInstanceId)}`,
          {
            method: 'PATCH',
            headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
            body: JSON.stringify({ device_label: deviceLabel, last_seen_at: nowIso }),
            signal: AbortSignal.timeout(4000),
          }
        ).catch(() => undefined);
      } else {
        const requiredEnrollCode = String(process.env.DEVICE_ENROLLMENT_SECRET || '').trim();
        if (!requiredEnrollCode) {
          await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_enroll', 'enrollment_secret_missing', 'Server missing DEVICE_ENROLLMENT_SECRET');
          res.status(503).json({
            error: 'کد ثبت اولیه دستگاه روی سرور پیکربندی نشده است؛ ثبت دستگاه جدید مسدود شد.',
            code: 'ENROLLMENT_SECRET_NOT_CONFIGURED',
          });
          return;
        }
        if (!safeSecretEqual(enrollmentCode, requiredEnrollCode)) {
          await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_enroll', 'enrollment_code_denied', 'Invalid enrollment code');
          res.status(403).json({ error: 'برای ثبت اولیه این دستگاه جدید، کد تأیید ثبت دستگاه الزامی است.', code: 'ENROLLMENT_CODE_REQUIRED' });
          return;
        }
        const enrollResp = await fetch(`${cfg.baseUrl}/rest/v1/holoo_apex_trusted_devices`, {
          method: 'POST',
          headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            workspace_id: workspaceId,
            device_id: rawDeviceInstanceId,
            device_label: deviceLabel,
            device_secret_hash: secretHash,
            role: 'admin',
            status: 'active',
            enrolled_ip: ip.slice(0, 64),
            enrolled_at: nowIso,
            last_seen_at: nowIso,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (!enrollResp.ok) {
          res.status(502).json({
            error: 'ثبت دستگاه جدید در پایگاه داده ناموفق بود.',
            code: 'DEVICE_ENROLL_PERSIST_FAILED',
          });
          return;
        }
        await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_enroll', 'enrolled', 'First-time trusted device registered');
      }
    } catch {
      res.status(503).json({
        error: 'ارتباط با پایگاه داده دستگاه‌های مجاز برقرار نشد؛ ورود مسدود شد.',
        code: 'TRUSTED_DEVICE_STORE_UNAVAILABLE',
      });
      return;
    }

    const iat = Date.now();
    const exp = iat + SUPABASE_TOKEN_TTL_MS;
    const sessionId = crypto.randomUUID();
    const token = signSignedDeviceToken({
      v: 2,
      sid: sessionId,
      wid: workspaceId,
      label: deviceLabel,
      did: rawDeviceInstanceId,
      role: 'admin',
      iat,
      exp,
    });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    try {
      const sessResp = await fetch(`${cfg.baseUrl}/rest/v1/holoo_apex_device_sessions`, {
        method: 'POST',
        headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
        body: JSON.stringify({
          session_id: sessionId,
          workspace_id: workspaceId,
          device_id: rawDeviceInstanceId,
          device_label: deviceLabel,
          role: 'admin',
          token_hash: tokenHash,
          issued_at: nowIso,
          expires_at: new Date(exp).toISOString(),
          last_used_at: nowIso,
          issued_ip: ip.slice(0, 64),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!sessResp.ok) {
        res.status(502).json({
          error: 'ثبت نشست امضاشده در پایگاه داده ناموفق بود.',
          code: 'DEVICE_SESSION_PERSIST_FAILED',
        });
        return;
      }
    } catch {
      res.status(503).json({
        error: 'ارتباط با پایگاه داده نشست‌ها برقرار نشد.',
        code: 'DEVICE_SESSION_PERSIST_FAILED',
      });
      return;
    }
    await writeExpressSecurityAudit(cfg, `sbw_${workspaceId}`, rawDeviceInstanceId, deviceLabel, 'device_login', 'success', 'Signed sbd2 session issued');

    setSupabaseSessionCookie(res, token);
    res.json({
      ok: true,
      workspaceId,
      deviceId: rawDeviceInstanceId,
      deviceLabel,
      role: 'admin',
      sessionId,
      expiresAt: new Date(exp).toISOString(),
      authMode: 'trusted_device_signed',
    });
  });

  // Restore Supabase session from HttpOnly cookie or Supabase Auth Bearer JWT
  app.get('/api/supabase/auth/me', async (req: Request, res: Response) => {
    const verified = await resolveSupabaseActor(req);
    if (!verified || !verified.workspaceId) {
      res.json({ authenticated: false, workspaceId: null, serverRevision: 0, updatedAt: null, backupCount: 0 });
      return;
    }

    const cfg = getValidatedSupabaseConfig();
    let serverRevision = 0;
    let updatedAt: string | null = null;
    let backupCount = 0;

    if (cfg) {
      try {
        if (verified.authSource === 'supabase_device') {
          const counterQ = new URLSearchParams({
            workspace_id: `eq.${verified.workspaceId}`,
            select: 'last_event_id,updated_at',
            limit: '1',
          });
          const counterResp = await fetch(
            `${cfg.baseUrl}/rest/v1/holoo_apex_change_counters?${counterQ}`,
            {
              method: 'GET',
              headers: buildSupabaseHeaders(cfg),
              signal: AbortSignal.timeout(6000),
            }
          );
          if (counterResp.ok) {
            const rows = (await counterResp.json().catch(() => [])) as Array<{
              last_event_id?: number;
              updated_at?: string;
            }>;
            if (rows?.[0]) {
              serverRevision = Number(rows[0].last_event_id) || 0;
              updatedAt = rows[0].updated_at || null;
            }
          }
          backupCount = 0;
        } else {
          const [curResp, bakResult] = await Promise.all([
            fetch(
              `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}&select=revision,updated_at&limit=1`,
              {
                method: 'GET',
                headers: buildSupabaseHeaders(cfg),
                signal: AbortSignal.timeout(6000),
              }
            ),
            listAndPruneSupabaseBackups(cfg, verified.uid),
          ]);
          if (curResp.ok) {
            const rows = (await curResp.json().catch(() => [])) as {
              revision?: number;
              updated_at?: string;
            }[];
            if (rows?.[0]) {
              serverRevision = Number(rows[0].revision) || 0;
              updatedAt = rows[0].updated_at || null;
            }
          }
          backupCount = bakResult.backups.length;
        }
      } catch {
        // Return authenticated session even on transient Supabase latency
      }
    }

    res.json({
      authenticated: true,
      authSource: verified.authSource,
      workspaceId: verified.workspaceId,
      deviceId: verified.deviceId,
      deviceLabel: verified.deviceLabel,
      role: verified.role,
      serverRevision,
      updatedAt,
      backupCount,
    });
  });

  // Clear independent Supabase HttpOnly session cookie and revoke active server session
  app.post('/api/supabase/auth/logout', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست خروج معتبر نیست.' });
      return;
    }
    const actor = await resolveSupabaseActor(req);
    const cfg = getValidatedSupabaseConfig();
    if (actor && cfg) {
      if (actor.sessionId) {
        await fetch(
          `${cfg.baseUrl}/rest/v1/holoo_apex_device_sessions?session_id=eq.${encodeURIComponent(actor.sessionId)}`,
          {
            method: 'PATCH',
            headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
            body: JSON.stringify({ revoked_at: new Date().toISOString() }),
            signal: AbortSignal.timeout(4000),
          }
        ).catch(() => undefined);
      }
      await writeExpressSecurityAudit(
        cfg,
        actor.uid,
        actor.deviceId || 'unknown',
        actor.deviceLabel || 'دستگاه کاری',
        'device_logout',
        'success',
        'Session revoked on logout'
      );
    }
    clearSupabaseSessionCookie(res);
    res.json({ ok: true });
  });

  // Public health check for Supabase connectivity (never returns secrets)
  app.get('/api/supabase/status', async (_req: Request, res: Response) => {
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.json({
        configured: false,
        connected: false,
        tableReady: false,
        projectRef: null,
        tableName: 'holoo_apex_workspaces',
        latencyMs: null,
        errorCode: 'NOT_CONFIGURED',
      });
      return;
    }

    const t0 = Date.now();
    try {
      const checkUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?select=owner_id&limit=1`;
      const resp = await fetch(checkUrl, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(6000),
      });
      const latencyMs = Math.max(1, Date.now() - t0);

      if (resp.ok) {
        const invalidAnon = isReadOnlySupabaseKey(cfg);
        res.json({
          configured: true,
          connected: true,
          tableReady: !invalidAnon,
          keyRole: cfg.keyRole,
          projectRef: cfg.projectRef,
          tableName: cfg.tableName,
          latencyMs,
          errorCode: invalidAnon ? 'INVALID_ANON_KEY' : null,
        });
        return;
      }

      if (resp.status === 404 || resp.status === 400) {
        res.json({
          configured: true,
          connected: true,
          tableReady: false,
          projectRef: cfg.projectRef,
          tableName: cfg.tableName,
          latencyMs,
          errorCode: 'TABLE_MISSING',
        });
        return;
      }

      res.json({
        configured: true,
        connected: false,
        tableReady: false,
        projectRef: cfg.projectRef,
        tableName: cfg.tableName,
        latencyMs,
        errorCode: resp.status === 401 || resp.status === 403 ? 'AUTH_FAILED' : `HTTP_${resp.status}`,
      });
    } catch {
      res.json({
        configured: true,
        connected: false,
        tableReady: false,
        projectRef: cfg.projectRef,
        tableName: cfg.tableName,
        latencyMs: null,
        errorCode: 'NETWORK_UNREACHABLE',
      });
    }
  });

  // Comprehensive live Server + Supabase diagnostics endpoint (never exposes secrets)
  app.get('/api/server/diagnostics', async (req: Request, res: Response) => {
    const cfg = getValidatedSupabaseConfig();
    const verified = await resolveSupabaseActor(req);

    const serverInfo = {
      status: 'ok' as const,
      service: 'holoo-apex-corporate-erp',
      mode: process.env.NODE_ENV === 'production' ? 'production' : 'development',
      port: verified ? PORT : 0,
      nodeVersion: verified ? process.version : 'redacted',
      uptimeSec: verified ? Math.max(0, Math.floor((Date.now() - SERVER_BOOT_TIME_MS) / 1000)) : 0,
      localAiPolicy: process.env.ALLOW_CLOUD_AI === 'true' ? ('hybrid_opt_in' as const) : ('local_slm_only' as const),
      independentSupabaseMode: true,
      timestamp: new Date().toISOString(),
    };

    if (!cfg) {
      res.json({
        server: serverInfo,
        supabase: {
          configured: false,
          connected: false,
          tableReady: false,
          auditTableReady: false,
          projectRef: null,
          tableName: 'holoo_apex_workspaces',
          auditTableName: 'holoo_apex_audit_log',
          latencyMs: null,
          errorCode: 'NOT_CONFIGURED',
        },
        session: {
          authenticated: false,
          authSource: 'disconnected',
          workspaceId: null,
          serverRevision: 0,
          lastUpdatedAt: null,
          backupCount: 0,
        },
      });
      return;
    }

    const t0 = Date.now();
    let connected = false;
    let tableReady = false;
    let auditTableReady = false;
    let errorCode: string | null = null;
    let latencyMs: number | null = null;

    try {
      const [wsResp, auditResp] = await Promise.all([
        fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?select=owner_id&limit=1`, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(6000),
        }),
        fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.auditTableName)}?select=id&limit=1`, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(6000),
        }).catch(() => null),
      ]);
      latencyMs = Math.max(1, Date.now() - t0);
      if (wsResp.ok) {
        connected = true;
        if (isReadOnlySupabaseKey(cfg)) {
          tableReady = false;
          errorCode = 'INVALID_ANON_KEY';
        } else {
          tableReady = true;
        }
      } else if (wsResp.status === 404 || wsResp.status === 400) {
        connected = true;
        tableReady = false;
        errorCode = 'TABLE_MISSING';
      } else {
        errorCode = wsResp.status === 401 || wsResp.status === 403 ? 'AUTH_FAILED' : `HTTP_${wsResp.status}`;
      }
      auditTableReady = Boolean(auditResp && auditResp.ok);
    } catch {
      errorCode = 'NETWORK_UNREACHABLE';
    }

    let serverRevision = 0;
    let lastUpdatedAt: string | null = null;
    let backupCount = 0;

    if (verified && isValidSafeId(verified.uid) && tableReady) {
      try {
        const [curResp, bakResult] = await Promise.all([
          fetch(
            `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}&select=revision,updated_at&limit=1`,
            {
              method: 'GET',
              headers: buildSupabaseHeaders(cfg),
              signal: AbortSignal.timeout(6000),
            }
          ),
          listAndPruneSupabaseBackups(cfg, verified.uid),
        ]);
        if (curResp.ok) {
          const rows = (await curResp.json().catch(() => [])) as {
            revision?: number;
            updated_at?: string;
          }[];
          if (rows?.[0]) {
            serverRevision = Number(rows[0].revision) || 0;
            lastUpdatedAt = rows[0].updated_at || null;
          }
        }
        backupCount = bakResult.backups.length;
      } catch {
        // Non-blocking session inspection
      }
    }

    res.json({
      server: serverInfo,
      supabase: {
        configured: true,
        connected,
        tableReady,
        auditTableReady,
        projectRef: cfg.projectRef,
        tableName: cfg.tableName,
        auditTableName: cfg.auditTableName,
        latencyMs,
        errorCode,
      },
      session: {
        authenticated: Boolean(verified),
        authSource: verified ? verified.authSource : 'disconnected',
        workspaceId: verified?.workspaceId || null,
        serverRevision,
        lastUpdatedAt,
        backupCount,
      },
    });
  });

  // Live Interactive Server & Supabase Multi-Step Test Endpoint (CSRF + Auth enforced)
  app.post('/api/supabase/test', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (محافظ CSRF).' });
      return;
    }
    const testActor = await resolveSupabaseActor(req);
    if (!testActor) {
      res.status(401).json({
        ok: false,
        error: 'برای اجرای عیب‌یابی مستقیم سرور و Supabase ابتدا وارد فضای کاری شوید.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }
    const startedAt = Date.now();
    const checks: {
      id: string;
      title: string;
      ok: boolean;
      latencyMs: number;
      detail: string;
    }[] = [];

    // 1. Express Server Health
    checks.push({
      id: 'express_api',
      title: 'سرویس بک‌اند Express و سیاست حریم خصوصی',
      ok: true,
      latencyMs: 1,
      detail: `فعال روی پورت ${PORT} (${process.env.NODE_ENV === 'production' ? 'Production' : 'Development'}) · هوش مصنوعی ۱۰۰٪ محلی`,
    });

    interface SupabaseRemediationItem {
      id: string;
      severity: 'critical' | 'warning' | 'info';
      title: string;
      summary: string;
      steps: string[];
      envKeyHint?: string;
    }

    const remediations: SupabaseRemediationItem[] = [];

    // 2. Supabase Server Configuration
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      checks.push({
        id: 'supabase_env',
        title: 'پیکربندی کلیدهای سرور Supabase',
        ok: false,
        latencyMs: 1,
        detail: 'متغیرهای SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY روی سرور تنظیم نشده‌اند.',
      });
      remediations.push({
        id: 'missing_env_vars',
        severity: 'critical',
        title: 'کلیدهای اتصال Supabase در محیط سرور تنظیم نشده است',
        summary: 'برای فعال‌سازی فضای کاری مستقل، آدرس پروژه و کلید مخفی سرور باید در بخش Secrets ذخیره شوند.',
        envKeyHint: 'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY',
        steps: [
          'وارد پنل Supabase شوید و از مسیر Project Settings → Data API آدرس HTTPS پروژه (https://<ref>.supabase.co) را کپی کرده و در متغیر SUPABASE_URL قرار دهید.',
          'از مسیر Project Settings → API Keys کلید مخفی Secret (شروع با sb_secret_...) یا service_role را کپی کرده و در متغیر SUPABASE_SERVICE_ROLE_KEY ذخیره کنید.',
          'پس از ذخیره متغیرها، دکمه «اجرای مجدد عیب‌یابی خودکار» را بزنید.',
        ],
      });
      res.json({
        ok: false,
        testedAt: new Date().toISOString(),
        totalLatencyMs: Math.max(1, Date.now() - startedAt),
        projectRef: null,
        serverRevision: 0,
        backupCount: 0,
        authSource: 'disconnected',
        keyRole: 'missing',
        networkReachable: false,
        rlsWriteReady: false,
        remediations,
        checks,
      });
      return;
    }

    const hasInvalidAnonKey = isReadOnlySupabaseKey(cfg);
    checks.push({
      id: 'supabase_env',
      title: 'پیکربندی کلیدهای سرور Supabase',
      ok: !hasInvalidAnonKey,
      latencyMs: 1,
      detail: hasInvalidAnonKey
        ? `خطا: کلید تنظیم‌شده در SUPABASE_SERVICE_ROLE_KEY از نوع عمومی (${cfg.keyRole}) است و توسط RLS مسدود می‌شود. لطفاً کلید مخفی Secret (sb_secret_...) یا service_role را از بخش API Keys در Supabase وارد کنید.`
        : `پروژه ${cfg.projectRef} با ارتباط امن HTTPS و کلید مجاز سرور (${cfg.keyRole}) تنظیم شده است.`,
    });

    if (hasInvalidAnonKey) {
      remediations.push({
        id: 'replace_publishable_key',
        severity: 'critical',
        title: 'کلید فعلی از نوع عمومی (Publishable/Anon) است و اجازه نوشتن ندارد',
        summary: `سیاست امنیتی RLS روی جداول حسابداری فعال است؛ کلید فعلی (${cfg.keyRole}) توسط PostgreSQL با خطای ۴۲۵۰۱ رد می‌شود.`,
        envKeyHint: 'SUPABASE_SERVICE_ROLE_KEY',
        steps: [
          'در پنل Supabase به مسیر Project Settings → API Keys بروید.',
          'به‌جای Publishable / anon key، کلید مخفی Secret key (با پیشوند sb_secret_...) یا Legacy service_role را کپی کنید.',
          'مقدار متغیر SUPABASE_SERVICE_ROLE_KEY را در تنظیمات Secrets محیط اجرا با کلید مخفی جایگزین کنید.',
          'پس از اعمال تغییر، سرور به‌صورت خودکار دسترسی نوشتن را تایید می‌کند و می‌توانید فضای کاری مستقل را فعال کنید.',
        ],
      });
    }

    // 3. Workspaces table live probe
    let tableReady = false;
    let networkReachable = false;
    let workspaceHttpStatus: number | null = null;
    const tWs = Date.now();
    try {
      const wsResp = await fetch(
        `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?select=owner_id,revision,updated_at&limit=1`,
        {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(7000),
        }
      );
      networkReachable = true;
      workspaceHttpStatus = wsResp.status;
      const wsMs = Math.max(1, Date.now() - tWs);
      if (wsResp.ok) {
        tableReady = true;
        checks.push({
          id: 'supabase_workspaces_table',
          title: `اتصال به جدول ${cfg.tableName}`,
          ok: true,
          latencyMs: wsMs,
          detail: hasInvalidAnonKey
            ? `شبکه Supabase در دسترس است (${wsMs}ms)، اما برای نوشتن و ایجاد فضای کاری نیاز به کلید مخفی Secret دارید.`
            : `اتصال برقرار و جدول اسنپ‌شات آماده خواندن و نوشتن است (${wsMs}ms).`,
        });
      } else {
        const pgCode = await extractSafePostgrestCode(wsResp);
        checks.push({
          id: 'supabase_workspaces_table',
          title: `اتصال به جدول ${cfg.tableName}`,
          ok: false,
          latencyMs: wsMs,
          detail:
            wsResp.status === 404
              ? 'جدول ایجاد نشده است؛ اسکریپت supabase/schema.sql را اجرا کنید.'
              : `خطای Supabase (${pgCode})`,
        });
        if (wsResp.status === 404 || pgCode.includes('42P01')) {
          remediations.push({
            id: 'missing_workspaces_table',
            severity: 'critical',
            title: `جدول ${cfg.tableName} در پایگاه داده ایجاد نشده است`,
            summary: 'اتصال شبکه به Supabase برقرار است اما ساختار جداول حسابداری هنوز اجرا نشده است.',
            steps: [
              'وارد Supabase Dashboard → SQL Editor شوید و یک Query جدید باز کنید.',
              'محتوای فایل supabase/schema.sql پروژه را کامل کپی کرده و اجرا (Run) کنید.',
              'پس از مشاهده پیام Success، تست خودکار را مجدداً اجرا نمایید.',
            ],
          });
        } else if (wsResp.status === 401 || wsResp.status === 403) {
          if (!hasInvalidAnonKey) {
            remediations.push({
              id: 'invalid_or_revoked_api_key',
              severity: 'critical',
              title: 'احراز هویت کلید API توسط Supabase رد شد (HTTP 401/403)',
              summary: 'کلید تنظیم‌شده ممکن است منقضی، باطل (Revoked) یا متعلق به پروژه دیگری باشد.',
              envKeyHint: 'SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY',
              steps: [
                'اطمینان حاصل کنید SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY هر دو متعلق به یک پروژه واحد در Supabase هستند.',
                'در بخش API Keys بررسی کنید کلید Secret فعال (Active) و بدون فاصله اضافی در ابتدا/انتها کپی شده باشد.',
              ],
            });
          }
        }
      }
    } catch {
      checks.push({
        id: 'supabase_workspaces_table',
        title: `اتصال به جدول ${cfg.tableName}`,
        ok: false,
        latencyMs: Math.max(1, Date.now() - tWs),
        detail: 'پاسخی از سرور Supabase دریافت نشد (تایم‌اوت یا خطای شبکه).',
      });
      remediations.push({
        id: 'network_timeout_or_paused',
        severity: 'critical',
        title: 'ارتباط شبکه با سرور Supabase برقرار نشد',
        summary: 'درخواست HTTPS به Supabase با تایم‌اوت یا خطای دسترسی شبکه مواجه شد.',
        envKeyHint: 'SUPABASE_URL',
        steps: [
          'بررسی کنید پروژه Supabase در حالت Paused (متوقف‌شده به‌دلیل عدم استفاده) نباشد و از داشبورد Supabase آن را Restore کنید.',
          'صحت دامنه در SUPABASE_URL را بررسی کنید (باید دقیقاً با https:// شروع شده و به .supabase.co ختم شود).',
          'اتصال اینترنت، DNS یا فایروال شبکه سرور را بررسی و دوباره تست بگیرید.',
        ],
      });
    }

    // 4. Audit log table live probe
    let auditReady = false;
    const tAud = Date.now();
    try {
      const audResp = await fetch(
        `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.auditTableName)}?select=id&limit=1`,
        {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(6000),
        }
      );
      networkReachable = true;
      const audMs = Math.max(1, Date.now() - tAud);
      auditReady = audResp.ok;
      checks.push({
        id: 'supabase_audit_table',
        title: `اتصال به جدول ممیزی ${cfg.auditTableName}`,
        ok: audResp.ok,
        latencyMs: audMs,
        detail: audResp.ok
          ? `جدول گزارش ممیزی آماده ثبت رویدادهای پشتیبان‌گیری است (${audMs}ms).`
          : `جدول ممیزی پاسخ نداد (کد HTTP ${audResp.status}).`,
      });
      if (!audResp.ok && audResp.status === 404 && !remediations.some((r) => r.id === 'missing_workspaces_table')) {
        remediations.push({
          id: 'missing_audit_table',
          severity: 'warning',
          title: `جدول ممیزی ${cfg.auditTableName} یافت نشد`,
          summary: 'برای ثبت تاریخچه ممیزی و تست نوشتن سرور، اجرای بخش ممیزی در supabase/schema.sql لازم است.',
          steps: [
            'اسکریپت supabase/schema.sql را مجدداً در SQL Editor پروژه Supabase اجرا کنید (ایمن و Idempotent است).',
          ],
        });
      }
    } catch {
      checks.push({
        id: 'supabase_audit_table',
        title: `اتصال به جدول ممیزی ${cfg.auditTableName}`,
        ok: false,
        latencyMs: Math.max(1, Date.now() - tAud),
        detail: 'بررسی جدول ممیزی با خطای شبکه مواجه شد.',
      });
    }

    // 5. Independent Session + Live Revision & Write Probe
    const verified = await resolveSupabaseActor(req);
    let serverRevision = 0;
    let backupCount = 0;
    let writeVerified = false;

    if (!verified || !isValidSafeId(verified.uid)) {
      checks.push({
        id: 'supabase_session',
        title: 'نشست امن فضای کاری Supabase',
        ok: false,
        latencyMs: 1,
        detail:
          'هنوز فضای کاری مستقل Supabase متصل نشده است. در همین بخش شناسه فضای کاری و رمز عبور را وارد کرده و روی «ایجاد یا ورود مستقل» کلیک کنید.',
      });
      if (!hasInvalidAnonKey && tableReady) {
        remediations.push({
          id: 'activate_independent_workspace',
          severity: 'info',
          title: 'سرور آماده است — اکنون فضای کاری مستقل را فعال کنید',
          summary: 'تمام پیش‌نیازهای شبکه، کلید API و جداول PostgreSQL سالم هستند و فقط ورود/ایجاد فضای کاری باقی مانده است.',
          steps: [
            'یک شناسه فضای کاری انگلیسی (مثلاً atlasris_main) و رمز عبور حداقل ۶ کاراکتری وارد کنید.',
            'روی دکمه «ایجاد و راه‌اندازی مستقل Supabase» کلیک کنید تا نسخه #۱ فوراً ذخیره شود.',
          ],
        });
      }
    } else if (tableReady) {
      const tSess = Date.now();
      try {
        const [curResp, bakResult] = await Promise.all([
          fetch(
            `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}&select=revision,updated_at,last_device_label&limit=1`,
            {
              method: 'GET',
              headers: buildSupabaseHeaders(cfg),
              signal: AbortSignal.timeout(6000),
            }
          ),
          listAndPruneSupabaseBackups(cfg, verified.uid),
        ]);
        const sessMs = Math.max(1, Date.now() - tSess);
        if (curResp.ok) {
          const rows = (await curResp.json().catch(() => [])) as {
            revision?: number;
            updated_at?: string;
            last_device_label?: string;
          }[];
          if (rows?.[0]) {
            serverRevision = Number(rows[0].revision) || 0;
          }
        }
        backupCount = bakResult.backups.length;

        // Safe write-capability verification on audit log (does not alter accounting snapshots)
        if (auditReady && !hasInvalidAnonKey) {
          try {
            const wResp = await fetch(
              `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.auditTableName)}`,
              {
                method: 'POST',
                headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
                body: JSON.stringify({
                  owner_id: verified.uid,
                  device_id: 'server_test',
                  device_label: 'تست زنده سرور',
                  action: 'connectivity_test',
                  conflict_policy: 'last_write_wins',
                  client_revision: serverRevision,
                  server_revision: serverRevision,
                  outcome: 'ok',
                  details: 'Live read/write server diagnostics test succeeded',
                }),
                signal: AbortSignal.timeout(5000),
              }
            );
            writeVerified = wResp.ok;
          } catch {
            writeVerified = false;
          }
        }

        checks.push({
          id: 'supabase_session',
          title: 'نشست مستقل و تست خواندن/نوشتن Supabase',
          ok: !hasInvalidAnonKey,
          latencyMs: sessMs,
          detail: `فضای کاری «${verified.workspaceId || verified.uid}» فعال است · نسخه فعلی سرور: #${serverRevision} · پشتیبان‌های نگهداری‌شده: ${backupCount}/${MAX_SUPABASE_CLOUD_BACKUPS}${writeVerified ? ' · تست نوشتن PostgreSQL تایید شد' : ''}.`,
        });
      } catch {
        checks.push({
          id: 'supabase_session',
          title: 'نشست مستقل و تست خواندن/نوشتن Supabase',
          ok: false,
          latencyMs: Math.max(1, Date.now() - tSess),
          detail: 'خطا در خواندن نسخه فعلی فضای کاری از Supabase.',
        });
      }
    }

    const rlsWriteReady = !hasInvalidAnonKey && tableReady && (workspaceHttpStatus === 200 || writeVerified);
    const allCoreOk = checks
      .filter((c) => c.id !== 'supabase_session')
      .every((c) => c.ok);

    res.json({
      ok: allCoreOk,
      testedAt: new Date().toISOString(),
      totalLatencyMs: Math.max(1, Date.now() - startedAt),
      projectRef: cfg.projectRef,
      serverRevision,
      backupCount,
      authSource: verified ? verified.authSource : 'disconnected',
      keyRole: cfg.keyRole,
      networkReachable,
      rlsWriteReady,
      remediations,
      checks,
    });
  });

  const MAX_SUPABASE_CLOUD_BACKUPS = 3;
  const isValidSafeId = (val: string) => /^[a-zA-Z0-9_-]{4,180}$/.test(val);

  interface SupabaseBackupRowMeta {
    owner_id: string;
    revision?: number;
    company_name?: string;
    fiscal_year?: string;
    last_device_label?: string;
    voucher_count?: number;
    invoice_count?: number;
    product_count?: number;
    updated_at?: string;
    created_at?: string;
  }

  function mapSupabaseBackupMeta(row: SupabaseBackupRowMeta) {
    return {
      id: row.owner_id,
      provider: 'supabase' as const,
      revision: Number(row.revision) || 1,
      savedAt: row.created_at || row.updated_at || new Date().toISOString(),
      deviceLabel: row.last_device_label || 'دستگاه کاری',
      companyName: row.company_name || '',
      fiscalYear: row.fiscal_year || '1405',
      voucherCount: Number(row.voucher_count) || 0,
      invoiceCount: Number(row.invoice_count) || 0,
      productCount: Number(row.product_count) || 0,
    };
  }

  async function listAndPruneSupabaseBackups(
    cfg: ValidatedSupabaseConfig,
    ownerUid: string
  ): Promise<{ backups: ReturnType<typeof mapSupabaseBackupMeta>[]; prunedCount: number }> {
    if (!isValidSafeId(ownerUid)) return { backups: [], prunedCount: 0 };
    const prefix = `${ownerUid}__bak__`;
    const listUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=like.${encodeURIComponent(prefix + '*')}&select=owner_id,revision,company_name,fiscal_year,last_device_label,voucher_count,invoice_count,product_count,updated_at,created_at&order=created_at.desc&limit=30`;

    const resp = await fetch(listUrl, {
      method: 'GET',
      headers: buildSupabaseHeaders(cfg),
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return { backups: [], prunedCount: 0 };

    const rawRows = (await resp.json().catch(() => [])) as SupabaseBackupRowMeta[];
    // Strict prefix check in code so PostgreSQL LIKE underscore wildcards can never cross-match
    const ownedRows = rawRows
      .filter((r) => typeof r.owner_id === 'string' && r.owner_id.startsWith(prefix))
      .sort((a, b) => String(b.created_at || b.updated_at || '').localeCompare(String(a.created_at || a.updated_at || '')));

    const toKeep = ownedRows.slice(0, MAX_SUPABASE_CLOUD_BACKUPS);
    const toDelete = ownedRows.slice(MAX_SUPABASE_CLOUD_BACKUPS);

    let prunedCount = 0;
    for (const oldRow of toDelete) {
      try {
        const delUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(oldRow.owner_id)}`;
        const delResp = await fetch(delUrl, {
          method: 'DELETE',
          headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
          signal: AbortSignal.timeout(5000),
        });
        if (delResp.ok) prunedCount += 1;
      } catch {
        // Continue pruning remaining stale backups
      }
    }

    return {
      backups: toKeep.map(mapSupabaseBackupMeta),
      prunedCount,
    };
  }

  // List current workspace revision metadata + up to 3 retained Supabase cloud backups (lightweight, no snapshot_json)
  app.get('/api/supabase/backups', async (req: Request, res: Response) => {
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }

    const verified = await resolveSupabaseActor(req);
    if (!verified || !isValidSafeId(verified.uid)) {
      res.status(401).json({ error: 'برای مشاهده پشتیبان‌های Supabase ابتدا فضای کاری مستقل Supabase را متصل کنید.' });
      return;
    }

    try {
      const currentUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}&select=revision,last_device_id,last_device_label,updated_at&limit=1`;
      const [currentResp, backupResult] = await Promise.all([
        fetch(currentUrl, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(7000),
        }),
        listAndPruneSupabaseBackups(cfg, verified.uid),
      ]);

      let currentRevision = 0;
      let currentUpdatedAt: string | null = null;
      let currentDeviceId = '';
      let currentDeviceLabel = '';

      if (currentResp.ok) {
        const rows = (await currentResp.json().catch(() => [])) as {
          revision?: number;
          last_device_id?: string;
          last_device_label?: string;
          updated_at?: string;
        }[];
        if (rows?.[0]) {
          currentRevision = Number(rows[0].revision) || 0;
          currentUpdatedAt = rows[0].updated_at || null;
          currentDeviceId = rows[0].last_device_id || '';
          currentDeviceLabel = rows[0].last_device_label || '';
        }
      }

      res.json({
        maxBackups: MAX_SUPABASE_CLOUD_BACKUPS,
        currentRevision,
        currentUpdatedAt,
        currentDeviceId,
        currentDeviceLabel,
        prunedCount: backupResult.prunedCount,
        backups: backupResult.backups,
      });
    } catch {
      res.status(502).json({ error: 'خطا در دریافت لیست نسخه‌های پشتیبان Supabase.' });
    }
  });

  // Owner-scoped Supabase Cloud Storage Reset (deletes current snapshot, rolling backups, and/or audit logs for the authenticated workspace ONLY)
  app.post('/api/supabase/reset', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست پاکسازی نامعتبر است (محافظ CSRF).', code: 'CSRF_DENIED' });
      return;
    }
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }

    if (isReadOnlySupabaseKey(cfg)) {
      res.status(403).json({
        error:
          'کلید فعلی Supabase از نوع عمومی (Publishable/Anon) است و اجازه حذف داده‌ها را ندارد. ابتدا کلید Secret را تنظیم کنید.',
        code: 'INVALID_ANON_KEY',
      });
      return;
    }

    const verified = await resolveSupabaseActor(req);
    if (!verified || !isValidSafeId(verified.uid)) {
      res.status(401).json({
        error: 'برای پاکسازی فضای ابری Supabase ابتدا باید به فضای کاری مستقل خود متصل باشید.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const body = (req.body || {}) as {
      clearWorkspace?: boolean;
      clearBackups?: boolean;
      clearAuditLogs?: boolean;
    };
    const clearWorkspace = body.clearWorkspace !== false;
    const clearBackups = body.clearBackups !== false;
    const clearAuditLogs = body.clearAuditLogs !== false;

    let deletedBackups = 0;
    let deletedWorkspace = false;
    let deletedAuditLogs = false;

    try {
      if (clearBackups) {
        const prefix = `${verified.uid}__bak__`;
        const listUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=like.${encodeURIComponent(prefix + '*')}&select=owner_id&limit=100`;
        const listResp = await fetch(listUrl, {
          method: 'GET',
          headers: buildSupabaseHeaders(cfg),
          signal: AbortSignal.timeout(7000),
        });
        if (listResp.ok) {
          const rows = (await listResp.json().catch(() => [])) as { owner_id?: string }[];
          const ownedIds = rows
            .map((r) => r.owner_id)
            .filter((id): id is string => typeof id === 'string' && id.startsWith(prefix));
          for (const bakId of ownedIds) {
            const delResp = await fetch(
              `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(bakId)}`,
              {
                method: 'DELETE',
                headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
                signal: AbortSignal.timeout(5000),
              }
            );
            if (delResp.ok) deletedBackups += 1;
          }
        }
      }

      if (clearWorkspace) {
        const delWsResp = await fetch(
          `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}`,
          {
            method: 'DELETE',
            headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
            signal: AbortSignal.timeout(7000),
          }
        );
        deletedWorkspace = delWsResp.ok;
      }

      // Audit trail immutability: never delete historical audit logs on workspace reset;
      // instead append an immutable audit event recording the reset action.
      if (clearAuditLogs) {
        try {
          await fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.auditTableName)}`, {
            method: 'POST',
            headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
            body: JSON.stringify({
              owner_id: verified.uid,
              device_id: 'server_reset',
              device_label: 'Supabase Reset Guard',
              action: 'workspace_reset',
              conflict_policy: 'immutable_audit',
              client_revision: 0,
              server_revision: 0,
              outcome: 'audit_preserved',
              details: `Workspace reset requested (deletedWorkspace=${String(deletedWorkspace)}, deletedBackups=${deletedBackups}); audit log preserved per immutability policy.`,
            }),
            signal: AbortSignal.timeout(5000),
          });
        } catch {
          // non-blocking
        }
        deletedAuditLogs = false;
      }

      res.json({
        ok: true,
        workspaceId: verified.workspaceId || verified.uid,
        deletedWorkspace,
        deletedBackups,
        deletedAuditLogs,
        auditTrailPreserved: true,
        resetAt: new Date().toISOString(),
      });
    } catch {
      res.status(502).json({
        error: 'خطا در پاکسازی داده‌های Supabase. لطفاً اتصال شبکه را بررسی کنید.',
        code: 'SUPABASE_RESET_FAILED',
      });
    }
  });

  // Delete a specific owner-scoped Supabase backup version (supports both /:backupId and ?backupId=...)
  const handleDeleteSupabaseBackup = async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست حذف پشتیبان نامعتبر است (محافظ CSRF).' });
      return;
    }
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }

    const verified = await resolveSupabaseActor(req);
    if (!verified || !isValidSafeId(verified.uid)) {
      res.status(401).json({ error: 'احراز هویت مستقل Supabase الزامی است.' });
      return;
    }

    const backupId = String(req.params.backupId || req.query.backupId || '').trim();
    const requiredPrefix = `${verified.uid}__bak__`;
    if (!isValidSafeId(backupId) || !backupId.startsWith(requiredPrefix)) {
      res.status(403).json({ error: 'شناسه نسخه پشتیبان معتبر نیست یا متعلق به این حساب نمی‌باشد.' });
      return;
    }

    try {
      const delUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(backupId)}`;
      const delResp = await fetch(delUrl, {
        method: 'DELETE',
        headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
        signal: AbortSignal.timeout(7000),
      });
      if (!delResp.ok) {
        res.status(delResp.status).json({ error: 'خطا در حذف نسخه پشتیبان از Supabase.' });
        return;
      }
      const updated = await listAndPruneSupabaseBackups(cfg, verified.uid);
      res.json({ ok: true, deleted: true, backupId, backups: updated.backups });
    } catch {
      res.status(502).json({ error: 'ارتباط با سرور Supabase برقرار نشد.' });
    }
  };
  app.delete('/api/supabase/backups', handleDeleteSupabaseBackup);
  app.delete('/api/supabase/backups/:backupId', handleDeleteSupabaseBackup);

  // Pull latest workspace snapshot (or a specific retained backup via ?backupId=...) from Supabase PostgreSQL
  app.get('/api/supabase/pull', async (req: Request, res: Response) => {
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }

    const verified = await resolveSupabaseActor(req);
    if (!verified || !isValidSafeId(verified.uid)) {
      res.status(401).json({ error: 'برای خواندن از Supabase ابتدا اتصال مستقل Supabase را فعال کنید.' });
      return;
    }

    const requestedBackupId = typeof req.query.backupId === 'string' ? req.query.backupId.trim() : '';
    let targetOwnerKey = verified.uid;
    if (requestedBackupId) {
      const requiredPrefix = `${verified.uid}__bak__`;
      if (!isValidSafeId(requestedBackupId) || !requestedBackupId.startsWith(requiredPrefix)) {
        res.status(403).json({ error: 'دسترسی به این نسخه پشتیبان مجاز نیست.' });
        return;
      }
      targetOwnerKey = requestedBackupId;
    }

    try {
      const url = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(targetOwnerKey)}&limit=1`;
      const resp = await fetch(url, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(8000),
      });

      if (!resp.ok) {
        res.status(resp.status).json({ error: 'خطا در بازیابی اطلاعات از Supabase.' });
        return;
      }

      const rows = (await resp.json()) as {
        revision?: number;
        conflict_policy?: string;
        last_device_id?: string;
        last_device_label?: string;
        updated_at?: string;
        snapshot_json?: unknown;
      }[];

      const row = rows?.[0];
      if (!row || !row.snapshot_json) {
        res.json({ found: false, revision: 0 });
        return;
      }

      res.json({
        found: true,
        backupId: requestedBackupId || undefined,
        revision: Number(row.revision) || 1,
        conflictPolicy: row.conflict_policy || 'last_write_wins',
        lastDeviceId: row.last_device_id || '',
        lastDeviceLabel: row.last_device_label || '',
        updatedAt: row.updated_at || new Date().toISOString(),
        snapshotJson:
          typeof row.snapshot_json === 'string'
            ? row.snapshot_json
            : JSON.stringify(row.snapshot_json),
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با سرور Supabase برقرار نشد.' });
    }
  });

  // Sync workspace snapshot to Supabase PostgreSQL + retain strictly last 3 cloud backups with automatic pruning
  app.post('/api/supabase/sync', async (req: Request, res: Response) => {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست همگام‌سازی نامعتبر است (محافظ CSRF).', code: 'CSRF_DENIED' });
      return;
    }
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'Supabase در تنظیمات سرور پیکربندی نشده است.', code: 'NOT_CONFIGURED' });
      return;
    }

    const verified = await resolveSupabaseActor(req);
    if (!verified || !isValidSafeId(verified.uid)) {
      res.status(401).json({ error: 'احراز هویت مستقل Supabase برای همگام‌سازی الزامی است.' });
      return;
    }

    const body = req.body as {
      operationId?: unknown;
      deviceId?: unknown;
      deviceLabel?: unknown;
      conflictPolicy?: unknown;
      clientRevision?: unknown;
      clientUpdatedAt?: unknown;
      companyName?: unknown;
      fiscalYear?: unknown;
      voucherCount?: unknown;
      invoiceCount?: unknown;
      productCount?: unknown;
      snapshotJson?: unknown;
    };

    const rawOpId = typeof body.operationId === 'string' ? body.operationId.trim() : '';
    const operationId = isValidOperationId(rawOpId) ? rawOpId : '';
    const conflictPolicy: 'last_write_wins' | 'first_write_wins' =
      body.conflictPolicy === 'first_write_wins' ? 'first_write_wins' : 'last_write_wins';
    const deviceId = String(body.deviceId || 'unknown').slice(0, 64);
    const deviceLabel = String(body.deviceLabel || 'دستگاه کاری').slice(0, 80);
    const clientRevision = Math.max(0, Math.floor(Number(body.clientRevision) || 0));
    const clientUpdatedAt =
      typeof body.clientUpdatedAt === 'string' && !Number.isNaN(Date.parse(body.clientUpdatedAt))
        ? body.clientUpdatedAt
        : new Date().toISOString();

    if (typeof body.snapshotJson !== 'string' || body.snapshotJson.length === 0) {
      res.status(400).json({ error: 'محتوای اسنپ‌شات برای همگام‌سازی خالی است.' });
      return;
    }
    if (body.snapshotJson.length > 6_000_000) {
      res.status(413).json({ error: 'حجم داده بیش از حد مجاز است.' });
      return;
    }

    // Fast in-memory idempotent replay guard
    if (operationId) {
      const cacheKey = `${verified.uid}:${operationId}`;
      const cachedOp = recentSyncedOps.get(cacheKey);
      if (cachedOp) {
        const backupState = await listAndPruneSupabaseBackups(cfg, verified.uid);
        res.json({
          status: 'idempotent_replay',
          idempotentReplay: true,
          operationId,
          serverRevision: cachedOp.serverRevision,
          conflictPolicy,
          syncedAt: cachedOp.syncedAt,
          retainedBackups: backupState.backups,
          prunedBackupsCount: 0,
        });
        return;
      }
    }

    let parsedSnapshot: Record<string, unknown>;
    try {
      const rawParsed = JSON.parse(body.snapshotJson, (k, v) =>
        k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v
      );
      if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
        throw new Error('Invalid object');
      }
      parsedSnapshot = rawParsed as Record<string, unknown>;
    } catch {
      res.status(400).json({ error: 'فرمت JSON اسنپ‌شات نامعتبر است.' });
      return;
    }

    // Strict Server-Side Double-Entry Financial Balance Lock (blocks unbalanced/corrupt vouchers before Supabase write)
    const balanceCheck = validateSnapshotVouchersBalanced(parsedSnapshot);
    if (!balanceCheck.ok) {
      res.status(422).json({
        error: balanceCheck.error || 'قفل توازن مالی سرور: سند نامتراز پذیرفته نمی‌شود.',
        code: 'UNBALANCED_VOUCHER_REJECTED',
      });
      return;
    }

    try {
      // 1. Read existing server row to evaluate idempotency & concurrent edit conflicts
      const existingUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}&limit=1`;
      const existingResp = await fetch(existingUrl, {
        method: 'GET',
        headers: buildSupabaseHeaders(cfg),
        signal: AbortSignal.timeout(8000),
      });

      if (!existingResp.ok) {
        res.status(existingResp.status).json({
          error:
            existingResp.status === 404
              ? 'جدول holoo_apex_workspaces در Supabase ایجاد نشده است (فایل supabase/schema.sql را اجرا کنید).'
              : 'خطا در بررسی نسخه فعلی روی Supabase.',
          code: existingResp.status === 404 ? 'TABLE_MISSING' : 'READ_ERROR',
        });
        return;
      }

      const existingRows = (await existingResp.json()) as {
        revision?: number;
        last_device_id?: string;
        last_device_label?: string;
        updated_at?: string;
        snapshot_json?: Record<string, unknown> | string;
      }[];
      const existing = existingRows?.[0];
      const serverRev = Number(existing?.revision) || 0;

      // Durable idempotent replay check against persisted _syncMeta.lastOperationId
      if (operationId && existing?.snapshot_json) {
        const existingObj =
          typeof existing.snapshot_json === 'string'
            ? (JSON.parse(existing.snapshot_json) as Record<string, unknown>)
            : existing.snapshot_json;
        const lastOp = (existingObj?._syncMeta as { lastOperationId?: string } | undefined)
          ?.lastOperationId;
        if (lastOp && lastOp === operationId) {
          const backupState = await listAndPruneSupabaseBackups(cfg, verified.uid);
          res.json({
            status: 'idempotent_replay',
            idempotentReplay: true,
            operationId,
            serverRevision: serverRev,
            conflictPolicy,
            syncedAt: existing.updated_at || new Date().toISOString(),
            retainedBackups: backupState.backups,
            prunedBackupsCount: 0,
          });
          return;
        }
      }

      const hasRemoteConflict =
        Boolean(existing) &&
        serverRev > clientRevision &&
        existing?.last_device_id !== deviceId;

      const writeAuditLog = async (outcome: string, nextRev: number, details: string) => {
        try {
          await fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.auditTableName)}`, {
            method: 'POST',
            headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
            body: JSON.stringify({
              owner_id: verified.uid,
              device_id: deviceId,
              device_label: deviceLabel,
              action: 'workspace_sync',
              conflict_policy: conflictPolicy,
              client_revision: clientRevision,
              server_revision: nextRev,
              outcome,
              details: details.slice(0, 300),
            }),
            signal: AbortSignal.timeout(4000),
          });
        } catch {
          // Non-blocking audit log insert
        }
      };

      // 2. Enforce First-Write-Wins when a conflicting newer remote commit exists
      if (hasRemoteConflict && conflictPolicy === 'first_write_wins') {
        await writeAuditLog(
          'conflict_kept_remote',
          serverRev,
          `First-Write-Wins preserved rev ${serverRev} from ${existing?.last_device_label || 'another device'}`
        );
        const backupState = await listAndPruneSupabaseBackups(cfg, verified.uid);
        res.json({
          status: 'conflict_kept_remote',
          serverRevision: serverRev,
          conflictPolicy,
          remoteDeviceLabel: existing?.last_device_label || 'دستگاه دیگر',
          syncedAt: existing?.updated_at || new Date().toISOString(),
          retainedBackups: backupState.backups,
          prunedBackupsCount: backupState.prunedCount,
          remoteSnapshotJson:
            typeof existing?.snapshot_json === 'string'
              ? existing.snapshot_json
              : JSON.stringify(existing?.snapshot_json),
        });
        return;
      }

      // 3. Upsert or Atomic Compare-And-Swap (CAS) update to prevent concurrent lost updates
      const nextRevision = Math.max(serverRev, clientRevision) + 1;
      const nowIso = new Date().toISOString();
      const snapshotWithSyncMeta = operationId
        ? {
            ...parsedSnapshot,
            _syncMeta: {
              lastOperationId: operationId,
              revision: nextRevision,
              deviceId,
              syncedAt: nowIso,
            },
          }
        : parsedSnapshot;
      const upsertPayload = {
        owner_id: verified.uid,
        owner_email: verified.email.slice(0, 200),
        company_name: String(body.companyName || '').slice(0, 160),
        fiscal_year: String(body.fiscalYear || '1405').slice(0, 16),
        revision: nextRevision,
        conflict_policy: conflictPolicy,
        last_device_id: deviceId,
        last_device_label: deviceLabel,
        voucher_count: Math.max(0, Math.floor(Number(body.voucherCount) || 0)),
        invoice_count: Math.max(0, Math.floor(Number(body.invoiceCount) || 0)),
        product_count: Math.max(0, Math.floor(Number(body.productCount) || 0)),
        snapshot_json: snapshotWithSyncMeta,
        client_updated_at: clientUpdatedAt,
        updated_at: nowIso,
      };

      if (existing && conflictPolicy === 'first_write_wins') {
        // Atomic CAS PATCH: only succeeds if server revision has not changed since our read
        const casUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?owner_id=eq.${encodeURIComponent(verified.uid)}&revision=eq.${serverRev}`;
        const casResp = await fetch(casUrl, {
          method: 'PATCH',
          headers: buildSupabaseHeaders(cfg, {
            Prefer: 'return=representation',
          }),
          body: JSON.stringify(upsertPayload),
          signal: AbortSignal.timeout(10000),
        });

        if (!casResp.ok) {
          const pgCode = await extractSafePostgrestCode(casResp);
          res.status(casResp.status).json({
            error: `خطا در ثبت همزمان نسخه روی Supabase (${pgCode}).`,
            code: pgCode,
          });
          return;
        }

        const updatedRows = (await casResp.json().catch(() => [])) as unknown[];
        if (!Array.isArray(updatedRows) || updatedRows.length === 0) {
          // Concurrent write won the race — re-fetch authoritative winning row and preserve it
          const latestResp = await fetch(existingUrl, {
            method: 'GET',
            headers: buildSupabaseHeaders(cfg),
            signal: AbortSignal.timeout(6000),
          });
          const latestRows = latestResp.ok
            ? ((await latestResp.json().catch(() => [])) as typeof existingRows)
            : [];
          const winner = latestRows?.[0] || existing;
          const winnerRev = Number(winner?.revision) || serverRev;
          await writeAuditLog(
            'conflict_kept_remote',
            winnerRev,
            `Atomic CAS prevented overwrite of concurrent rev ${winnerRev}`
          );
          const backupState = await listAndPruneSupabaseBackups(cfg, verified.uid);
          res.json({
            status: 'conflict_kept_remote',
            serverRevision: winnerRev,
            conflictPolicy,
            remoteDeviceLabel: winner?.last_device_label || 'دستگاه دیگر',
            syncedAt: winner?.updated_at || nowIso,
            retainedBackups: backupState.backups,
            prunedBackupsCount: backupState.prunedCount,
            remoteSnapshotJson:
              typeof winner?.snapshot_json === 'string'
                ? winner.snapshot_json
                : JSON.stringify(winner?.snapshot_json),
          });
          return;
        }
      } else {
        const upsertUrl = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}?on_conflict=owner_id`;
        const upsertResp = await fetch(upsertUrl, {
          method: 'POST',
          headers: buildSupabaseHeaders(cfg, {
            Prefer: 'resolution=merge-duplicates,return=minimal',
          }),
          body: JSON.stringify(upsertPayload),
          signal: AbortSignal.timeout(10000),
        });

        if (!upsertResp.ok) {
          const pgCode = await extractSafePostgrestCode(upsertResp);
          res.status(upsertResp.status).json({
            error: `خطا در ذخیره نسخه روی Supabase (${pgCode}).`,
            code: pgCode,
          });
          return;
        }
      }

      // 4. Rolling 3-Version Cloud Backup Retention: store versioned backup & auto-prune older versions (> 3)
      const backupKey = `${verified.uid}__bak__${Date.now()}_${nextRevision}`;
      let retainedBackups: ReturnType<typeof mapSupabaseBackupMeta>[] = [];
      let prunedBackupsCount = 0;
      try {
        await fetch(`${cfg.baseUrl}/rest/v1/${encodeURIComponent(cfg.tableName)}`, {
          method: 'POST',
          headers: buildSupabaseHeaders(cfg, { Prefer: 'return=minimal' }),
          body: JSON.stringify({
            ...upsertPayload,
            owner_id: backupKey,
            created_at: nowIso,
          }),
          signal: AbortSignal.timeout(8000),
        });
        const pruned = await listAndPruneSupabaseBackups(cfg, verified.uid);
        retainedBackups = pruned.backups;
        prunedBackupsCount = pruned.prunedCount;
      } catch {
        // Non-blocking rolling backup cleanup
      }

      const outcome = hasRemoteConflict ? 'conflict_overwrote_remote' : 'synced';
      if (operationId) {
        recentSyncedOps.set(`${verified.uid}:${operationId}`, {
          serverRevision: nextRevision,
          syncedAt: nowIso,
          status: outcome,
        });
        if (recentSyncedOps.size > 2000) {
          const oldestKey = recentSyncedOps.keys().next().value;
          if (oldestKey) recentSyncedOps.delete(oldestKey);
        }
      }
      await writeAuditLog(
        outcome,
        nextRevision,
        hasRemoteConflict
          ? `Last-Write-Wins resolved conflict over rev ${serverRev} (retained ${retainedBackups.length}/${MAX_SUPABASE_CLOUD_BACKUPS}, pruned ${prunedBackupsCount})`
          : `Synced rev ${nextRevision} from ${deviceLabel} (retained ${retainedBackups.length}/${MAX_SUPABASE_CLOUD_BACKUPS}, pruned ${prunedBackupsCount})`
      );

      res.json({
        status: outcome,
        operationId: operationId || undefined,
        serverRevision: nextRevision,
        conflictPolicy,
        syncedAt: nowIso,
        retainedBackups,
        prunedBackupsCount,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با سرور Supabase برقرار نشد.' });
    }
  });

  // ============================================================================
  // NORMALIZED RECORD-LEVEL ACCOUNTING, EXTENSIONS, PRESENCE & CLOUD SNAPSHOTS
  // Full API parity with worker/index.js — zero Snapshot dependency for daily sync
  // ============================================================================
  const ACCOUNTING_COLLECTIONS = [
    'accounts',
    'parties',
    'products',
    'vouchers',
    'invoices',
    'cheques',
    'employees',
    'assets',
    'costCenters',
    'currencies',
    'exchangeRates',
    'importDossiers',
    'salesOrders',
    'subcontractJobs',
    'rbacOperators',
    'auditLogs',
  ] as const;

  function stableCanonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
    if (Array.isArray(value)) return `[${value.map(stableCanonicalJson).join(',')}]`;
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableCanonicalJson(v)}`)
      .join(',')}}`;
  }

  async function requireSignedDeviceAdmin(req: Request, res: Response) {
    if (!hasValidCsrfGuard(req)) {
      res.status(403).json({ error: 'درخواست نامعتبر است (محافظ CSRF).', code: 'CSRF_DENIED' });
      return null;
    }
    const actor = await resolveSupabaseActor(req);
    if (
      !actor ||
      actor.authSource !== 'supabase_device' ||
      actor.role !== 'admin' ||
      !actor.workspaceId ||
      !isValidWorkspaceSlug(actor.workspaceId) ||
      !actor.deviceId
    ) {
      res.status(401).json({ error: 'ورود دستگاه مدیریتی امضاشده الزامی است.', code: 'DEVICE_SESSION_REQUIRED' });
      return null;
    }
    const cfg = getValidatedSupabaseConfig();
    if (!cfg) {
      res.status(503).json({ error: 'تنظیمات Supabase در سرور کامل نیست.', code: 'NOT_CONFIGURED' });
      return null;
    }
    return {
      actor: actor as {
        uid: string;
        workspaceId: string;
        deviceId: string;
        deviceLabel: string;
        role: 'admin';
        authSource: 'supabase_device';
      },
      cfg,
    };
  }

  // Workspace extensions (optimistic concurrency via holoo_save_workspace_extensions)
  app.get('/api/supabase/workspace-extensions', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        select: 'payload,revision,updated_at',
        limit: '1',
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_workspace_extensions?${q}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن تنظیمات فضای کاری ناموفق بود.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as Array<{
        payload?: Record<string, unknown>;
        revision?: number;
        updated_at?: string;
      }>;
      const row = Array.isArray(rows) ? rows[0] : null;
      res.json({
        ok: true,
        exists: Boolean(row),
        payload: row?.payload || null,
        revision: Number(row?.revision || 0),
        updatedAt: row?.updated_at || null,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با تنظیمات فضای کاری برقرار نشد.' });
    }
  });

  app.post('/api/supabase/workspace-extensions', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const payload = req.body?.payload;
    const expectedRevision = req.body?.expectedRevision;
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      JSON.stringify(payload).length > 1_048_576 ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    ) {
      res.status(400).json({ error: 'ساختار تنظیمات یا نسخه مورد انتظار معتبر نیست.' });
      return;
    }
    try {
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/rpc/holoo_save_workspace_extensions`, {
        method: 'POST',
        headers: buildSupabaseHeaders(ctx.cfg),
        body: JSON.stringify({
          p_workspace_id: ctx.actor.workspaceId,
          p_device_id: ctx.actor.deviceId,
          p_payload: payload,
          p_expected_revision: expectedRevision,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'ذخیره تنظیمات فضای کاری ناموفق بود.' });
        return;
      }
      const result = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        revision?: number;
        updatedAt?: string;
      } | null;
      if (result?.code === 'REVISION_CONFLICT') {
        res.status(409).json({
          error: 'تنظیمات این فضا روی دستگاه دیگری تغییر کرده است؛ برای جلوگیری از بازنویسی، همگام‌سازی متوقف شد.',
          code: 'REVISION_CONFLICT',
          revision: Number(result.revision || 0),
        });
        return;
      }
      if (!result?.ok || !Number.isSafeInteger(Number(result.revision))) {
        res.status(502).json({ error: 'پاسخ ذخیره تنظیمات معتبر نیست.' });
        return;
      }
      res.json({ ok: true, revision: Number(result.revision), updatedAt: result.updatedAt || null });
    } catch {
      res.status(502).json({ error: 'ارتباط با پایگاه داده برقرار نشد.' });
    }
  });

  // Live 3-device presence (heartbeat + editing lock awareness)
  app.get('/api/supabase/presence', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    try {
      const cutoff = new Date(Date.now() - 90_000).toISOString();
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        heartbeat_at: `gt.${cutoff}`,
        select: 'device_id,device_label,operator_name,active_module,editing_record_key,editing_record_label,heartbeat_at',
        order: 'heartbeat_at.desc',
        limit: '10',
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_device_presence?${q}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن وضعیت دستگاه‌ها ناموفق بود.', code: 'PRESENCE_READ_FAILED' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as Array<Record<string, unknown>>;
      const devices = rows
        .map((x) => ({ ...x, owner_id: ctx.actor.uid, device_id: String(x.device_id || '').slice(0, 64) }))
        .filter((x) => x.device_id);
      res.json({ ok: true, devices, currentDeviceId: ctx.actor.deviceId });
    } catch {
      res.status(502).json({ error: 'ارتباط با وضعیت دستگاه‌ها برقرار نشد.', code: 'PRESENCE_READ_NETWORK_ERROR' });
    }
  });

  app.post('/api/supabase/presence', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const activeModule = String(req.body?.activeModule || '');
    const recordKey = req.body?.editingRecordKey == null ? '' : String(req.body.editingRecordKey);
    const recordLabel = req.body?.editingRecordLabel == null ? '' : String(req.body.editingRecordLabel);
    if (activeModule.length < 1 || activeModule.length > 80 || recordKey.length > 180 || recordLabel.length > 180) {
      res.status(400).json({ error: 'اطلاعات وضعیت دستگاه معتبر نیست.' });
      return;
    }
    const now = new Date().toISOString();
    try {
      const resp = await fetch(
        `${ctx.cfg.baseUrl}/rest/v1/holoo_apex_device_presence?on_conflict=workspace_id,device_id`,
        {
          method: 'POST',
          headers: buildSupabaseHeaders(ctx.cfg, { Prefer: 'resolution=merge-duplicates,return=representation' }),
          body: JSON.stringify({
            workspace_id: ctx.actor.workspaceId,
            device_id: ctx.actor.deviceId,
            device_label: ctx.actor.deviceLabel,
            operator_name: ctx.actor.deviceLabel,
            active_module: activeModule,
            editing_record_key: recordKey || null,
            editing_record_label: recordLabel || null,
            heartbeat_at: now,
            updated_at: now,
          }),
          signal: AbortSignal.timeout(7000),
        }
      );
      if (!resp.ok) {
        res.status(502).json({ error: 'ثبت وضعیت دستگاه ناموفق بود.', code: 'PRESENCE_WRITE_FAILED' });
        return;
      }
      res.json({ ok: true, heartbeatAt: now });
    } catch {
      res.status(502).json({ error: 'ارتباط با وضعیت دستگاه برقرار نشد.', code: 'PRESENCE_WRITE_NETWORK_ERROR' });
    }
  });

  app.delete('/api/supabase/presence', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        device_id: `eq.${ctx.actor.deviceId}`,
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_device_presence?${q}`, {
        method: 'DELETE',
        headers: buildSupabaseHeaders(ctx.cfg, { Prefer: 'return=minimal' }),
        signal: AbortSignal.timeout(7000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'حذف وضعیت دستگاه ناموفق بود.', code: 'PRESENCE_DELETE_FAILED' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: 'ارتباط با وضعیت دستگاه برقرار نشد.', code: 'PRESENCE_DELETE_NETWORK_ERROR' });
    }
  });

  // Cloud snapshot archives (emergency recovery — max 3 rolling versions via RPC)
  app.get('/api/supabase/snapshots', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        select: 'id,device_label,snapshot_size_bytes,voucher_count,invoice_count,product_count,record_count,created_at,snapshot_hash',
        order: 'created_at.desc,id.desc',
        limit: '3',
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_workspace_snapshots?${q}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن فهرست Snapshotها ناموفق بود.', code: 'SNAPSHOT_LIST_FAILED' });
        return;
      }
      res.json({ ok: true, snapshots: await resp.json() });
    } catch {
      res.status(502).json({ error: 'ارتباط با آرشیو Snapshotها برقرار نشد.' });
    }
  });

  app.post('/api/supabase/snapshots', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    try {
      const records: Array<Record<string, unknown>> = [];
      for (let offset = 0; offset < 20_000; offset += 1000) {
        const q = new URLSearchParams({
          workspace_id: `eq.${ctx.actor.workspaceId}`,
          select: 'collection_name,record_id,payload,record_version,fiscal_year,sequence_no,created_at,updated_at,deleted_at',
          order: 'collection_name.asc,record_id.asc',
          limit: '1000',
        });
        const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_records?${q}`, {
          headers: buildSupabaseHeaders(ctx.cfg, { Range: `${offset}-${offset + 999}` }),
          signal: AbortSignal.timeout(12000),
        });
        if (!resp.ok) {
          res.status(502).json({ error: 'خواندن رکوردهای نرمال‌شده برای Snapshot ناموفق بود.' });
          return;
        }
        const rows = (await resp.json().catch(() => null)) as Array<Record<string, unknown>> | null;
        if (!Array.isArray(rows)) {
          res.status(502).json({ error: 'ساختار رکوردهای Supabase معتبر نیست.' });
          return;
        }
        records.push(...rows);
        if (rows.length < 1000) break;
      }
      const extQ = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        select: 'payload,revision,updated_at',
        limit: '1',
      });
      const extResp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_workspace_extensions?${extQ}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(8000),
      });
      const extRows = extResp.ok ? ((await extResp.json().catch(() => [])) as unknown[]) : [];
      const snapshot = {
        schemaVersion: 1,
        workspaceId: ctx.actor.workspaceId,
        createdAt: new Date().toISOString(),
        records,
        workspaceExtensions: Array.isArray(extRows) ? extRows[0] || null : null,
      };
      const snapshotJson = JSON.stringify(snapshot);
      const sizeBytes = Buffer.byteLength(snapshotJson, 'utf8');
      if (sizeBytes < 1 || sizeBytes > 8_388_608) {
        res.status(413).json({ error: 'حجم Snapshot باید حداکثر ۸ مگابایت باشد.', code: 'SNAPSHOT_SIZE_LIMIT' });
        return;
      }
      const hash = crypto.createHash('sha256').update(snapshotJson).digest('hex');
      const countCol = (name: string) =>
        records.filter((r) => r.collection_name === name && !r.deleted_at).length;
      const rpcResp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/rpc/holoo_create_workspace_snapshot`, {
        method: 'POST',
        headers: buildSupabaseHeaders(ctx.cfg),
        body: JSON.stringify({
          p_workspace_id: ctx.actor.workspaceId,
          p_device_id: ctx.actor.deviceId,
          p_device_label: ctx.actor.deviceLabel,
          p_snapshot_json: snapshot,
          p_snapshot_hash: hash,
          p_snapshot_size_bytes: sizeBytes,
          p_voucher_count: countCol('vouchers'),
          p_invoice_count: countCol('invoices'),
          p_product_count: countCol('products'),
          p_record_count: records.length,
        }),
        signal: AbortSignal.timeout(20000),
      });
      if (!rpcResp.ok) {
        res.status(502).json({ error: 'ثبت Snapshot در Supabase ناموفق بود.', code: 'SNAPSHOT_CREATE_FAILED' });
        return;
      }
      const result = (await rpcResp.json().catch(() => null)) as {
        ok?: boolean;
        id?: string;
        createdAt?: string;
        prunedCount?: number;
      } | null;
      if (!result?.ok || !result?.id) {
        res.status(502).json({ error: 'پاسخ ایجاد Snapshot معتبر نیست.' });
        return;
      }
      res.json({
        ok: true,
        id: result.id,
        createdAt: result.createdAt,
        prunedCount: Number(result.prunedCount) || 0,
        recordCount: records.length,
        snapshotSizeBytes: sizeBytes,
      });
    } catch {
      res.status(502).json({ error: 'ساخت Snapshot از مخزن نرمال‌شده ناموفق بود.' });
    }
  });

  app.get('/api/supabase/snapshots/:snapshotId', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const snapshotId = String(req.params.snapshotId || '').toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(snapshotId)) {
      res.status(400).json({ error: 'شناسه Snapshot معتبر نیست.' });
      return;
    }
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        id: `eq.${snapshotId}`,
        select: 'id,device_label,snapshot_size_bytes,voucher_count,invoice_count,product_count,record_count,created_at,snapshot_hash,snapshot_payload',
        limit: '1',
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_workspace_snapshots?${q}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن Snapshot ناموفق بود.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as Array<Record<string, unknown>>;
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) {
        res.status(404).json({ error: 'Snapshot موردنظر پیدا نشد.', code: 'SNAPSHOT_NOT_FOUND' });
        return;
      }
      const { snapshot_payload, ...metadata } = row;
      res.json({ ok: true, snapshot: snapshot_payload, metadata });
    } catch {
      res.status(502).json({ error: 'ارتباط با Snapshot برقرار نشد.' });
    }
  });

  app.delete('/api/supabase/snapshots/:snapshotId', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const snapshotId = String(req.params.snapshotId || '').toLowerCase();
    if (!/^[0-9a-f-]{36}$/.test(snapshotId)) {
      res.status(400).json({ error: 'شناسه Snapshot معتبر نیست.' });
      return;
    }
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        id: `eq.${snapshotId}`,
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_workspace_snapshots?${q}`, {
        method: 'DELETE',
        headers: buildSupabaseHeaders(ctx.cfg, { Prefer: 'return=representation' }),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'حذف Snapshot ناموفق بود.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as unknown[];
      if (!Array.isArray(rows) || rows.length === 0) {
        res.status(404).json({ error: 'Snapshot موردنظر پیدا نشد.', code: 'SNAPSHOT_NOT_FOUND' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: 'حذف Snapshot از Supabase ناموفق بود.' });
    }
  });

  // Normalized record-level accounting routes
  app.get('/api/supabase/accounting/migration/inventory', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    try {
      const counts = await Promise.all(
        ACCOUNTING_COLLECTIONS.map(async (name) => {
          const q = new URLSearchParams({
            select: 'record_id',
            workspace_id: `eq.${ctx.actor.workspaceId}`,
            collection_name: `eq.${name}`,
          });
          const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_records?${q}`, {
            method: 'HEAD',
            headers: buildSupabaseHeaders(ctx.cfg, { Prefer: 'count=exact', Range: '0-0' }),
            signal: AbortSignal.timeout(8000),
          });
          if (!resp.ok) throw new Error('count');
          const m = (resp.headers.get('content-range') || '').match(/\/(\d+)$/);
          if (!m) throw new Error('count');
          return [name, Number(m[1])] as const;
        })
      );
      res.json({
        ok: true,
        workspaceId: ctx.actor.workspaceId,
        collectionCounts: Object.fromEntries(counts),
        totalRecords: counts.reduce((n, [, c]) => n + c, 0),
        checkedAt: new Date().toISOString(),
        includesSoftDeleted: true,
        readOnly: true,
      });
    } catch {
      res.status(502).json({ error: 'گزارش موجودی حسابداری ناموفق بود.' });
    }
  });

  app.get('/api/supabase/accounting/changes', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const afterEventId = String(req.query.afterEventId || '0');
    const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit || '200'), 10) || 200));
    if (!/^\d{1,18}$/.test(afterEventId)) {
      res.status(400).json({ error: 'نشانگر تغییرات معتبر نیست.' });
      return;
    }
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        event_id: `gt.${afterEventId}`,
        select: 'event_id,collection_name,record_id,record_version,action,payload,deleted_at,created_at',
        order: 'event_id.asc',
        limit: String(limit + 1),
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_change_events?${q}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن تغییرات ناموفق بود.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as Array<{ event_id: string | number }>;
      const events = rows.slice(0, limit);
      const last = events[events.length - 1];
      res.json({
        ok: true,
        events,
        limit,
        nextCursor: last ? String(last.event_id) : afterEventId,
        hasMore: rows.length > limit,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با change feed برقرار نشد.' });
    }
  });

  app.get('/api/supabase/accounting/records/:collection', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const collection = String(req.params.collection || '');
    if (!(ACCOUNTING_COLLECTIONS as readonly string[]).includes(collection)) {
      res.status(400).json({ error: 'نام مجموعه معتبر نیست.' });
      return;
    }
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || '100'), 10) || 100));
    const updatedAfter = String(req.query.updatedAfter || '');
    const afterRecordId = String(req.query.afterRecordId || '');
    if (
      Boolean(updatedAfter) !== Boolean(afterRecordId) ||
      (updatedAfter && (Number.isNaN(Date.parse(updatedAfter)) || !/^[A-Za-z0-9_:.@-]{1,160}$/.test(afterRecordId)))
    ) {
      res.status(400).json({ error: 'نشانگر صفحه‌بندی معتبر نیست.' });
      return;
    }
    try {
      const query = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        collection_name: `eq.${collection}`,
        select: 'record_id,payload,record_version,fiscal_year,sequence_no,created_at,updated_at,deleted_at',
        order: 'updated_at.asc,record_id.asc',
        limit: String(limit),
      });
      if (updatedAfter) {
        query.set('or', `(updated_at.gt.${updatedAfter},and(updated_at.eq.${updatedAfter},record_id.gt.${afterRecordId}))`);
      }
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_records?${query}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن رکوردها ناموفق بود.' });
        return;
      }
      const records = (await resp.json().catch(() => [])) as Array<{
        updated_at: string;
        record_id: string;
      }>;
      const last = records.length === limit ? records[records.length - 1] : null;
      const hasMore = Boolean(last);
      res.json({
        ok: true,
        records,
        limit,
        nextCursor: last?.updated_at
          ? { updatedAfter: last.updated_at, afterRecordId: last.record_id }
          : null,
        hasMore,
      });
    } catch {
      res.status(502).json({ error: 'ارتباط با پایگاه داده برقرار نشد.' });
    }
  });

  app.get('/api/supabase/accounting/records/:collection/:recordId', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const collection = String(req.params.collection || '');
    const recordId = String(req.params.recordId || '');
    if (!(ACCOUNTING_COLLECTIONS as readonly string[]).includes(collection) || !/^[A-Za-z0-9_:.@-]{1,160}$/.test(recordId)) {
      res.status(400).json({ error: 'شناسه مجموعه یا رکورد معتبر نیست.' });
      return;
    }
    try {
      const q = new URLSearchParams({
        workspace_id: `eq.${ctx.actor.workspaceId}`,
        collection_name: `eq.${collection}`,
        record_id: `eq.${recordId}`,
        select: 'record_id,payload,record_version,fiscal_year,sequence_no,created_at,updated_at,deleted_at',
        limit: '1',
      });
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/holoo_apex_records?${q}`, {
        headers: buildSupabaseHeaders(ctx.cfg),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'خواندن رکورد ناموفق بود.' });
        return;
      }
      const rows = (await resp.json().catch(() => [])) as unknown[];
      if (!Array.isArray(rows) || !rows[0]) {
        res.status(404).json({ error: 'رکورد پیدا نشد.' });
        return;
      }
      res.json({ ok: true, record: rows[0] });
    } catch {
      res.status(502).json({ error: 'ارتباط با پایگاه داده برقرار نشد.' });
    }
  });

  app.put('/api/supabase/accounting/records/:collection/:recordId', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const collection = String(req.params.collection || '');
    const recordId = String(req.params.recordId || '');
    const operationId = String(req.body?.operationId || '').toLowerCase();
    const expectedVersion = req.body?.expectedVersion;
    const payload = req.body?.payload;
    if (
      !(ACCOUNTING_COLLECTIONS as readonly string[]).includes(collection) ||
      !/^[A-Za-z0-9_:.@-]{1,160}$/.test(recordId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId) ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 0 ||
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload)
    ) {
      res.status(400).json({ error: 'ساختار درخواست ذخیره رکورد معتبر نیست.' });
      return;
    }
    const recCheck = validateAccountingRecordPayload(collection, payload as Record<string, unknown>);
    if (!recCheck.ok) {
      res.status(422).json({ error: recCheck.error, code: recCheck.code || 'INVALID_ACCOUNTING_RECORD' });
      return;
    }
    try {
      const hash = crypto
        .createHash('sha256')
        .update(stableCanonicalJson({ collection, recordId, action: 'upsert', expectedVersion, payload }))
        .digest('hex');
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/rpc/holoo_apply_accounting_record_mutation`, {
        method: 'POST',
        headers: buildSupabaseHeaders(ctx.cfg),
        body: JSON.stringify({
          p_workspace_id: ctx.actor.workspaceId,
          p_collection_name: collection,
          p_record_id: recordId,
          p_action: 'upsert',
          p_expected_version: expectedVersion,
          p_payload: payload,
          p_fiscal_year: req.body?.fiscalYear || null,
          p_sequence_no: req.body?.sequenceNo ?? null,
          p_device_id: ctx.actor.deviceId,
          p_operation_id: operationId,
          p_request_hash: hash,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const pgCode = await extractSafePostgrestCode(resp);
        if (pgCode === '40001' || resp.status === 409) {
          res.status(409).json({ error: 'تعارض نسخه رکورد رخ داد.', code: 'VERSION_CONFLICT' });
          return;
        }
        res.status(502).json({ error: 'ذخیره رکورد ناموفق بود.', code: pgCode });
        return;
      }
      res.json(await resp.json());
    } catch {
      res.status(502).json({ error: 'ارتباط با پایگاه داده برقرار نشد.' });
    }
  });

  app.delete('/api/supabase/accounting/records/:collection/:recordId', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const collection = String(req.params.collection || '');
    const recordId = String(req.params.recordId || '');
    const operationId = String(req.body?.operationId || '').toLowerCase();
    const expectedVersion = req.body?.expectedVersion;
    if (
      !(ACCOUNTING_COLLECTIONS as readonly string[]).includes(collection) ||
      !/^[A-Za-z0-9_:.@-]{1,160}$/.test(recordId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId) ||
      !Number.isSafeInteger(expectedVersion) ||
      expectedVersion < 1
    ) {
      res.status(400).json({ error: 'ساختار حذف رکورد معتبر نیست.' });
      return;
    }
    try {
      const hash = crypto
        .createHash('sha256')
        .update(stableCanonicalJson({ collection, recordId, action: 'delete', expectedVersion }))
        .digest('hex');
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/rpc/holoo_apply_accounting_record_mutation`, {
        method: 'POST',
        headers: buildSupabaseHeaders(ctx.cfg),
        body: JSON.stringify({
          p_workspace_id: ctx.actor.workspaceId,
          p_collection_name: collection,
          p_record_id: recordId,
          p_action: 'delete',
          p_expected_version: expectedVersion,
          p_payload: null,
          p_fiscal_year: null,
          p_sequence_no: null,
          p_device_id: ctx.actor.deviceId,
          p_operation_id: operationId,
          p_request_hash: hash,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        const pgCode = await extractSafePostgrestCode(resp);
        if (pgCode === '40001' || resp.status === 409) {
          res.status(409).json({ error: 'تعارض نسخه هنگام حذف رکورد رخ داد.', code: 'VERSION_CONFLICT' });
          return;
        }
        res.status(502).json({ error: 'حذف رکورد ناموفق بود.', code: pgCode });
        return;
      }
      res.json(await resp.json());
    } catch {
      res.status(502).json({ error: 'ارتباط با پایگاه داده برقرار نشد.' });
    }
  });

  app.post('/api/supabase/accounting/vouchers/reserve-number', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const fiscalYear = String(req.body?.fiscalYear || '');
    const fallbackMax = req.body?.fallbackMax;
    const operationId = String(req.body?.operationId || '').toLowerCase();
    if (
      !/^[0-9]{2,8}$/.test(fiscalYear) ||
      !Number.isSafeInteger(fallbackMax) ||
      fallbackMax < 0 ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId)
    ) {
      res.status(400).json({ error: 'سال مالی، شماره مبنا یا شناسه عملیات معتبر نیست.' });
      return;
    }
    try {
      const requestHash = crypto
        .createHash('sha256')
        .update(JSON.stringify({ fiscalYear, fallbackMax }))
        .digest('hex');
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/rpc/holoo_reserve_voucher_number`, {
        method: 'POST',
        headers: buildSupabaseHeaders(ctx.cfg),
        body: JSON.stringify({
          p_workspace_id: ctx.actor.workspaceId,
          p_fiscal_year: fiscalYear,
          p_fallback_max: fallbackMax,
          p_device_id: ctx.actor.deviceId,
          p_operation_id: operationId,
          p_request_hash: requestHash,
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!resp.ok) {
        res.status(502).json({ error: 'رزرو شماره سند ناموفق بود.', code: 'VOUCHER_COUNTER_FAILED' });
        return;
      }
      const result = (await resp.json().catch(() => null)) as {
        number?: number;
        operationId?: string;
      } | null;
      const number = Number(result?.number);
      if (!Number.isSafeInteger(number) || number < 1 || result?.operationId !== operationId) {
        res.status(502).json({ error: 'پاسخ شمارنده معتبر نیست.' });
        return;
      }
      res.json({ ok: true, number, fiscalYear, operationId });
    } catch {
      res.status(502).json({ error: 'ارتباط با شمارنده اسناد برقرار نشد.' });
    }
  });

  app.post('/api/supabase/accounting/transactions', async (req: Request, res: Response) => {
    const ctx = await requireSignedDeviceAdmin(req, res);
    if (!ctx) return;
    const operationId = String(req.body?.operationId || '').toLowerCase();
    const mutations = req.body?.mutations;
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId) ||
      !Array.isArray(mutations) ||
      mutations.length < 1 ||
      mutations.length > 1000
    ) {
      res.status(400).json({ error: 'شناسه عملیات یا تعداد تغییرات معتبر نیست.' });
      return;
    }
    const seen = new Set<string>();
    for (const m of mutations) {
      if (
        !m ||
        typeof m !== 'object' ||
        !(ACCOUNTING_COLLECTIONS as readonly string[]).includes(String(m.collectionName)) ||
        typeof m.recordId !== 'string' ||
        !/^[A-Za-z0-9_:.@-]{1,160}$/.test(m.recordId) ||
        !['upsert', 'delete', undefined].includes(m.action) ||
        !Number.isSafeInteger(m.expectedVersion) ||
        m.expectedVersion < 0
      ) {
        res.status(400).json({ error: 'ساختار تغییر رکورد معتبر نیست.' });
        return;
      }
      const key = `${m.collectionName}:${m.recordId}`;
      if (seen.has(key)) {
        res.status(400).json({ error: 'رکورد تکراری در تراکنش مجاز نیست.' });
        return;
      }
      seen.add(key);
      if ((m.action || 'upsert') === 'upsert') {
        if (!m.payload || typeof m.payload !== 'object' || Array.isArray(m.payload)) {
          res.status(400).json({ error: 'محتوای رکورد معتبر نیست.' });
          return;
        }
        if (m.collectionName === 'vouchers') {
          if (!/^[0-9]{2,8}$/.test(String(m.fiscalYear || '')) || !Number.isSafeInteger(m.sequenceNo) || m.sequenceNo < 1) {
            res.status(400).json({ error: 'سال مالی یا شماره سند معتبر نیست.' });
            return;
          }
        }
        const recCheck = validateAccountingRecordPayload(
          String(m.collectionName),
          m.payload as Record<string, unknown>
        );
        if (!recCheck.ok) {
          res.status(422).json({ error: recCheck.error, code: recCheck.code || 'INVALID_ACCOUNTING_RECORD' });
          return;
        }
      }
      if (m.collectionName !== 'vouchers' && m.sequenceNo != null) {
        res.status(400).json({ error: 'شماره سند فقط برای اسناد مجاز است.' });
        return;
      }
    }
    try {
      const requestHash = crypto
        .createHash('sha256')
        .update(stableCanonicalJson({ operationType: 'accounting_business_batch', mutations }))
        .digest('hex');
      const resp = await fetch(`${ctx.cfg.baseUrl}/rest/v1/rpc/holoo_apply_accounting_batch`, {
        method: 'POST',
        headers: buildSupabaseHeaders(ctx.cfg),
        body: JSON.stringify({
          p_workspace_id: ctx.actor.workspaceId,
          p_device_id: ctx.actor.deviceId,
          p_operation_id: operationId,
          p_request_hash: requestHash,
          p_mutations: mutations,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        const pgCode = await extractSafePostgrestCode(resp);
        if (pgCode === '40001' || resp.status === 409) {
          res.status(409).json({ error: 'تعارض نسخه در تراکنش رخ داد.', code: 'VERSION_CONFLICT' });
          return;
        }
        res.status(502).json({ error: 'ثبت تراکنش حسابداری ناموفق بود.', code: pgCode });
        return;
      }
      const result = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        operationId?: string;
        records?: unknown[];
      } | null;
      if (!result?.ok || result.operationId !== operationId || !Array.isArray(result.records) || result.records.length !== mutations.length) {
        res.status(502).json({ error: 'پاسخ تراکنش حسابداری معتبر نیست.' });
        return;
      }
      res.json(result);
    } catch {
      res.status(502).json({ error: 'ارتباط با پایگاه داده برقرار نشد؛ شناسه عملیات را برای تلاش مجدد حفظ کنید.' });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    // Prevent Vite 8's @vite/client from opening a failing WebSocket to port 24678
    // behind Cloud Run's single-port proxy (including subpath bases like /Holo-11.29-/)
    // while keeping CSS injection & HMR stubs working.
    app.get(/^(\/.*)?\/@vite\/client$/, (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const staticMiddleware = express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (
          filePath.endsWith('sw.js') ||
          filePath.endsWith('registerSW.js') ||
          filePath.endsWith('manifest.webmanifest')
        ) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
        if (filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        }
      },
    });
    app.use('/Holo-11.29-', staticMiddleware);
    app.use(staticMiddleware);
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Holoo Corporate Apex ERP running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
