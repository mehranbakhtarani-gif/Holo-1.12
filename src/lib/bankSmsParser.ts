import { getTodayShamsi } from './format';

export interface ParsedBankSms {
  bankName: string;
  direction: 'receive' | 'pay';
  /** Normalized amount in IRR (ریال) */
  amountIrr: number;
  detectedUnit: 'IRR' | 'IRT';
  date: string;
  trackingCode: string;
  accountHint: string;
  remainingBalanceIrr?: number;
  counterpartyHint?: string;
  confidence: 'high' | 'medium' | 'low';
  suggestedDescription: string;
}

const KNOWN_BANKS = [
  'بانک ملت',
  'بانک ملی',
  'بانک سامان',
  'بانک پاسارگاد',
  'بانک پارسیان',
  'بانک سپه',
  'بانک تجارت',
  'بانک صادرات',
  'بانک رفاه',
  'بانک آینده',
  'بانک کشاورزی',
  'بانک مسکن',
  'بانک شهر',
  'بانک اقتصاد نوین',
  'بانک سینا',
  'بانک کارآفرین',
  'بانک دی',
  'بانک گردشگری',
  'بلوبانک',
  'ویپاد',
];

function normalizeDigitsAndSeparators(raw: string): string {
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  let out = '';
  for (const ch of raw) {
    const pIdx = persian.indexOf(ch);
    if (pIdx !== -1) {
      out += String(pIdx);
    } else {
      const aIdx = arabic.indexOf(ch);
      out += aIdx !== -1 ? String(aIdx) : ch;
    }
  }
  return out
    .replace(/٬/g, ',')
    .replace(/،/g, ',')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک');
}

function parseNumericToken(token: string): number {
  const cleaned = token.replace(/[^\d]/g, '');
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Extracts structured accounting transaction fields from Iranian banking SMS messages
 * (Mellat, Melli, Saman, Pasargad, Tejarat, Sepah, BluBank, etc.).
 */
export function parseIranianBankSms(rawText: string): ParsedBankSms {
  const text = normalizeDigitsAndSeparators(rawText.trim());
  const today = getTodayShamsi();

  // 1. Detect bank name
  let bankName = 'حساب بانکی';
  for (const b of KNOWN_BANKS) {
    const shortName = b.replace('بانک ', '');
    if (text.includes(b) || text.includes(shortName)) {
      bankName = b;
      break;
    }
  }

  // 2. Detect unit (Toman vs Rial)
  const isToman = /تومان/.test(text) && !/ریال/.test(text);
  const detectedUnit: 'IRR' | 'IRT' = isToman ? 'IRT' : 'IRR';
  const unitMultiplier = isToman ? 10 : 1;

  // 3. Detect direction (deposit vs withdrawal)
  const receiveScore =
    (/واریز|بستانکار|انتقال\s*به\s*حساب|دریافت|افزایش\s*موجودی|\+\s*[\d,]{4,}|مبلغ\s*\+/.test(text) ? 2 : 0) +
    (/پایا\s*ورودی|ساتنا\s*ورودی|شاپرک\s*واریز|تسویه\s*پوز/.test(text) ? 2 : 0);
  const payScore =
    (/برداشت|بدهکار|انتقال\s*از\s*حساب|خرید|پرداخت|کاهش\s*موجودی|-\s*[\d,]{4,}|مبلغ\s*-|کارمزد/.test(text) ? 2 : 0) +
    (/کارت\s*به\s*کارت\s*برداشت|پایا\s*خروجی/.test(text) ? 2 : 0);

  const direction: 'receive' | 'pay' = payScore > receiveScore ? 'pay' : 'receive';

  // 4. Extract transaction amount (prefer labeled amount lines over remaining balance)
  let rawAmount = 0;
  const labeledAmountRegex =
    /(?:مبلغ|واریز|برداشت|انتقال|خرید|پرداخت|بستانکار|بدهکار|تراکنش)\s*[:：]?\s*[+-]?\s*([\d,]{4,18})/i;
  const labeledMatch = text.match(labeledAmountRegex);
  if (labeledMatch?.[1]) {
    rawAmount = parseNumericToken(labeledMatch[1]);
  }

  if (rawAmount === 0) {
    const signedMatch = text.match(/[+-]\s*([\d,]{4,18})/);
    if (signedMatch?.[1]) {
      rawAmount = parseNumericToken(signedMatch[1]);
    }
  }

  if (rawAmount === 0) {
    // Fallback: pick first formatted number with commas (ignoring مانده line)
    const linesWithoutBalance = text
      .split(/\r?\n/)
      .filter((line) => !/مانده|موجودی/.test(line))
      .join(' ');
    const fallbackMatches = linesWithoutBalance.match(/[\d,]{5,18}/g);
    if (fallbackMatches) {
      for (const m of fallbackMatches) {
        if (m.includes(',')) {
          rawAmount = parseNumericToken(m);
          break;
        }
      }
      if (rawAmount === 0) {
        rawAmount = parseNumericToken(fallbackMatches[0]);
      }
    }
  }

  const amountIrr = rawAmount * unitMultiplier;

  // 5. Extract remaining balance
  let remainingBalanceIrr: number | undefined;
  const balanceMatch = text.match(/(?:مانده|موجودی)\s*[:：]?\s*([\d,]{4,18})/);
  if (balanceMatch?.[1]) {
    const val = parseNumericToken(balanceMatch[1]);
    if (val > 0) remainingBalanceIrr = val * unitMultiplier;
  }

  // 6. Extract Shamsi date (YYYY/MM/DD or YY/MM/DD)
  let date = today;
  const fullDateMatch = text.match(/(14\d{2})[/-](\d{1,2})[/-](\d{1,2})/);
  if (fullDateMatch) {
    const [, y, m, d] = fullDateMatch;
    date = `${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`;
  } else {
    const shortDateMatch = text.match(/(?<!\d)(0[2-9])[/-](\d{1,2})[/-](\d{1,2})(?!\d)/);
    if (shortDateMatch) {
      const [, y, m, d] = shortDateMatch;
      date = `14${y}/${m.padStart(2, '0')}/${d.padStart(2, '0')}`;
    }
  }

  // 7. Extract tracking / reference code
  let trackingCode = '';
  const refMatch = text.match(/(?:پیگیری|ارجاع|رهگیری|سند|سریال)\s*[:：#]?\s*(\d{4,16})/);
  if (refMatch?.[1]) {
    trackingCode = refMatch[1];
  }

  // 8. Account / card number hint
  let accountHint = '';
  const acctMatch = text.match(/(?:حساب|کارت|شبا)\s*[:：]?\s*([\d.*-]{4,24})/);
  if (acctMatch?.[1]) {
    accountHint = acctMatch[1];
  }

  // 9. Counterparty hint (e.g. از طرف / به نام / بابت)
  let counterpartyHint = '';
  const cpMatch = text.match(/(?:از\s*طرف|واریزکننده|به\s*نام|بابت|فرستنده|گیرنده)\s*[:：]?\s*([^\n\r,،]{3,45})/);
  if (cpMatch?.[1]) {
    counterpartyHint = cpMatch[1].trim();
  }

  const confidence: ParsedBankSms['confidence'] =
    amountIrr > 0 && (receiveScore > 0 || payScore > 0)
      ? 'high'
      : amountIrr > 0
        ? 'medium'
        : 'low';

  const actionLabel = direction === 'receive' ? 'واریز بانکی' : 'برداشت / پرداخت بانکی';
  const refPart = trackingCode ? ` — پیگیری ${trackingCode}` : '';
  const cpPart = counterpartyHint ? ` (${counterpartyHint})` : '';
  const suggestedDescription = `${actionLabel} ${bankName}${cpPart}${refPart}`;

  return {
    bankName,
    direction,
    amountIrr,
    detectedUnit,
    date,
    trackingCode,
    accountHint,
    remainingBalanceIrr,
    counterpartyHint,
    confidence,
    suggestedDescription,
  };
}

export const SAMPLE_BANK_SMS_PRESETS: { label: string; sms: string }[] = [
  {
    label: 'نمونه واریز ملت (پایا)',
    sms: 'بانک ملت\nحساب: 1482904412\nواریز: 185,000,000 ریال\nبابت: تسویه فاکتور شرکت نساجی سپهر\nپیگیری: 98451273\nتاریخ: 1404/11/28\nمانده: 1,420,500,000 ریال',
  },
  {
    label: 'نمونه برداشت سامان (پرداخت)',
    sms: 'بانک سامان\nبرداشت از حساب 812-800-4410\nمبلغ: 42,500,000 تومان\nبه نام: کارخانه ریسندگی البرز\nارجاع: 55102944\n1404/11/28 11:24\nمانده: 980,000,000 ریال',
  },
  {
    label: 'نمونه تسویه پوز ملی',
    sms: 'بانک ملی ایران\nواریز شاپرک تسویه پوز\nمبلغ: +64,200,000 ریال\nشماره پیگیری: 7741082\nتاریخ: 04/11/28\nموجودی: 612,800,000 ریال',
  },
];
