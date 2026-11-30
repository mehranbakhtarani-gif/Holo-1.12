import type {
  Account,
  ActiveModule,
  Cheque,
  CurrencyUnit,
  Invoice,
  InvoiceType,
  Party,
  Product,
  Voucher,
  VoucherLine,
} from '../types/accounting';
import {
  dayIndexToShamsi,
  formatCompactMoney,
  formatMoney,
  formatWeight,
  getTodayShamsi,
  normalizeDigitsToAscii,
  shamsiToDayIndex,
  toPersianDigits,
} from './format';

// ============================================================================
// 1. PERSIAN TEXT NORMALIZATION UTILITIES (100% OFFLINE)
// ============================================================================

export function normalizePersianText(raw: string): string {
  return normalizeDigitsToAscii(raw || '')
    .replace(/[يی]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u200c\u200f\u064b-\u0652]/g, ' ')
    .replace(/[^\p{L}\p{N}\s/.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function tokenizePersian(raw: string): string[] {
  const STOP_WORDS = new Set([
    'بابت',
    'از',
    'به',
    'در',
    'با',
    'برای',
    'این',
    'ان',
    'که',
    'و',
    'را',
    'تا',
    'بر',
    'روی',
    'سند',
    'شماره',
    'تاریخ',
    'طی',
    'بخش',
    'مبلغ',
    'ریال',
    'تومان',
  ]);
  return normalizePersianText(raw)
    .split(' ')
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok) && !/^\d+$/.test(tok));
}

// ============================================================================
// 2. OPTION 5: OFFLINE 30-DAY CASHFLOW FORECAST ENGINE
// ============================================================================

export interface CashflowForecastPoint {
  dayOffset: number;
  date: string;
  shortLabel: string;
  projectedBalanceIrr: number;
  projectedDisplay: number;
  inflowIrr: number;
  outflowIrr: number;
  chequeEventsCount: number;
  isShortage: boolean;
}

export interface OfflineCashflowForecastResult {
  startingLiquidityIrr: number;
  endingLiquidityIrr: number;
  minProjectedIrr: number;
  minProjectedDate: string;
  totalScheduledInflowIrr: number;
  totalScheduledOutflowIrr: number;
  avgDailyNetSalesVelocityIrr: number;
  shortageDaysCount: number;
  firstShortageDate: string | null;
  riskStatus: 'healthy' | 'caution' | 'shortage';
  points: CashflowForecastPoint[];
}

export function computeOfflineCashflowForecast(params: {
  startingLiquidityIrr: number;
  cheques: Cheque[];
  invoices: Invoice[];
  unit: CurrencyUnit;
  horizonDays?: number;
  todayShamsi?: string;
}): OfflineCashflowForecastResult {
  const {
    startingLiquidityIrr,
    cheques,
    invoices,
    unit,
    horizonDays = 30,
    todayShamsi = getTodayShamsi(),
  } = params;

  const todayIdx = shamsiToDayIndex(todayShamsi);
  const divisor = unit === 'IRT' ? 10 : 1;

  // Estimate conservative daily net cash velocity from settled/cash portion of last 60 days of invoices
  let recentCashInIrr = 0;
  let recentCashOutIrr = 0;
  let activeDaysSpan = 30;
  let earliestIdx = todayIdx;

  for (const inv of invoices) {
    if (inv.status === 'cancelled' || inv.invoiceType === 'proforma') continue;
    const invIdx = shamsiToDayIndex(inv.date);
    const age = todayIdx - invIdx;
    if (age < 0 || age > 90) continue;
    if (invIdx < earliestIdx) earliestIdx = invIdx;
    const immediateCash = Math.max(0, (inv.paidCash || 0) + (inv.paidBank || 0));
    if (inv.invoiceType === 'sale') {
      recentCashInIrr += immediateCash;
    } else if (inv.invoiceType === 'purchase') {
      recentCashOutIrr += immediateCash;
    }
  }

  activeDaysSpan = Math.max(15, Math.min(90, todayIdx - earliestIdx + 1));
  // Apply a 35% conservative dampening factor so forecast stays prudent & never over-promises
  const avgDailyNetSalesVelocityIrr = Math.round(
    ((recentCashInIrr - recentCashOutIrr) / activeDaysSpan) * 0.35
  );

  // Bucket open cheques across day offsets [0 .. horizonDays]
  const dayInflows = new Array<number>(horizonDays + 1).fill(0);
  const dayOutflows = new Array<number>(horizonDays + 1).fill(0);
  const dayEvents = new Array<number>(horizonDays + 1).fill(0);

  let totalScheduledInflowIrr = 0;
  let totalScheduledOutflowIrr = 0;

  for (const ch of cheques) {
    if (ch.status !== 'in_box' && ch.status !== 'deposited') continue;
    const dueIdx = shamsiToDayIndex(ch.dueDate);
    const diff = dueIdx - todayIdx;
    if (diff > horizonDays) continue;
    // Overdue cheques that haven't cleared yet create immediate pressure on day 0
    const bucket = diff < 0 ? 0 : diff;
    if (ch.direction === 'receivable') {
      dayInflows[bucket] += ch.amount;
      totalScheduledInflowIrr += ch.amount;
    } else {
      dayOutflows[bucket] += ch.amount;
      totalScheduledOutflowIrr += ch.amount;
    }
    dayEvents[bucket] += 1;
  }

  const points: CashflowForecastPoint[] = [];
  let running = startingLiquidityIrr;
  let minProjectedIrr = startingLiquidityIrr;
  let minProjectedDate = todayShamsi;
  let shortageDaysCount = 0;
  let firstShortageDate: string | null = null;

  for (let d = 0; d <= horizonDays; d++) {
    const dateStr = dayIndexToShamsi(todayIdx + d);
    const dailyVelocity = d === 0 ? 0 : avgDailyNetSalesVelocityIrr;
    const inflow = dayInflows[d] + (dailyVelocity > 0 ? dailyVelocity : 0);
    const outflow = dayOutflows[d] + (dailyVelocity < 0 ? Math.abs(dailyVelocity) : 0);
    running = running + inflow - outflow;

    const isShortage = running < 0;
    if (isShortage) {
      shortageDaysCount += 1;
      if (!firstShortageDate) firstShortageDate = dateStr;
    }
    if (running < minProjectedIrr) {
      minProjectedIrr = running;
      minProjectedDate = dateStr;
    }

    const parts = dateStr.split('/');
    const shortLabel =
      d === 0
        ? 'امروز'
        : parts.length === 3
          ? `${toPersianDigits(parts[1])}/${toPersianDigits(parts[2])}`
          : toPersianDigits(dateStr);

    points.push({
      dayOffset: d,
      date: dateStr,
      shortLabel,
      projectedBalanceIrr: Math.round(running),
      projectedDisplay: Math.round(running / divisor),
      inflowIrr: Math.round(inflow),
      outflowIrr: Math.round(outflow),
      chequeEventsCount: dayEvents[d],
      isShortage,
    });
  }

  const lowBufferThreshold = Math.max(0, startingLiquidityIrr * 0.15);
  const riskStatus: 'healthy' | 'caution' | 'shortage' =
    shortageDaysCount > 0 || minProjectedIrr < 0
      ? 'shortage'
      : minProjectedIrr < lowBufferThreshold && totalScheduledOutflowIrr > 0
        ? 'caution'
        : 'healthy';

  return {
    startingLiquidityIrr,
    endingLiquidityIrr: Math.round(running),
    minProjectedIrr: Math.round(minProjectedIrr),
    minProjectedDate,
    totalScheduledInflowIrr,
    totalScheduledOutflowIrr,
    avgDailyNetSalesVelocityIrr,
    shortageDaysCount,
    firstShortageDate,
    riskStatus,
    points,
  };
}

// ============================================================================
// 3. OPTION 6: OFFLINE ANOMALY GUARD (PRE-SAVE HUMAN ERROR DETECTOR)
// ============================================================================

export interface OfflineAnomalyAlert {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
}

export function detectInvoiceEntryAnomalies(params: {
  invoiceType: InvoiceType;
  partyId: string;
  date: string;
  grandTotalIrr: number;
  items: Array<{
    productId: string;
    quantity: number;
    unitPriceIrr: number;
  }>;
  products: Product[];
  invoices: Invoice[];
  unit: CurrencyUnit;
}): OfflineAnomalyAlert[] {
  const { invoiceType, partyId, date, grandTotalIrr, items, products, invoices, unit } = params;
  const alerts: OfflineAnomalyAlert[] = [];
  const productMap = new Map(products.map((p) => [p.id, p]));

  const isSaleSide = invoiceType === 'sale' || invoiceType === 'proforma';
  const isPurchaseSide = invoiceType === 'purchase';

  items.forEach((row, idx) => {
    const prod = productMap.get(row.productId);
    if (!prod || row.quantity <= 0) return;

    const refPrice = isSaleSide ? prod.sellPrice : prod.buyPrice;

    // 1. Selling below purchase cost
    if (isSaleSide && row.unitPriceIrr > 0 && prod.buyPrice > 0 && row.unitPriceIrr < prod.buyPrice) {
      const lossPct = Math.round(((prod.buyPrice - row.unitPriceIrr) / prod.buyPrice) * 100);
      alerts.push({
        id: `below-cost-${idx}-${prod.id}`,
        severity: 'critical',
        title: `فروش زیر قیمت خرید در ردیف ${toPersianDigits(idx + 1)}`,
        detail: `فی ثبت‌شده برای «${prod.name}» (${formatMoney(row.unitPriceIrr, unit)}) حدود ${toPersianDigits(lossPct)}٪ کمتر از بهای خرید (${formatMoney(prod.buyPrice, unit)}) است.`,
      });
    }

    // 2. Probable missing or extra zero (extreme unit price deviation)
    if (refPrice > 0 && row.unitPriceIrr > 0) {
      const ratio = row.unitPriceIrr / refPrice;
      if (ratio >= 2.8) {
        alerts.push({
          id: `price-high-${idx}-${prod.id}`,
          severity: 'warning',
          title: `احتمال درج صفر اضافه در ردیف ${toPersianDigits(idx + 1)}`,
          detail: `فی «${prod.name}» (${formatMoney(row.unitPriceIrr, unit)}) حدود ${toPersianDigits(ratio.toFixed(1))} برابر نرخ استاندارد (${formatMoney(refPrice, unit)}) است.`,
        });
      } else if (ratio <= 0.32 && !(isSaleSide && row.unitPriceIrr < prod.buyPrice)) {
        alerts.push({
          id: `price-low-${idx}-${prod.id}`,
          severity: 'warning',
          title: `احتمال جاافتادن صفر در قیمت ردیف ${toPersianDigits(idx + 1)}`,
          detail: `فی «${prod.name}» (${formatMoney(row.unitPriceIrr, unit)}) بسیار کمتر از نرخ مرجع (${formatMoney(refPrice, unit)}) وارد شده است.`,
        });
      }
    }

    // 3. Extreme quantity outlier vs stock (sale) or purchase spike
    if (isSaleSide && prod.stock > 0 && row.quantity > prod.stock * 1.5) {
      alerts.push({
        id: `qty-exceeds-${idx}-${prod.id}`,
        severity: 'warning',
        title: `مقدار غیرمعمول در ردیف ${toPersianDigits(idx + 1)}`,
        detail: `مقدار ${formatWeight(row.quantity)} ${prod.unit} برای «${prod.name}» بیش از ۱.۵ برابر موجودی فعلی (${formatWeight(prod.stock)} ${prod.unit}) است.`,
      });
    } else if (isPurchaseSide && prod.stock > 0 && row.quantity > Math.max(prod.stock * 5, 10000)) {
      alerts.push({
        id: `purchase-spike-${idx}-${prod.id}`,
        severity: 'info',
        title: `حجم خرید بسیار بالا در ردیف ${toPersianDigits(idx + 1)}`,
        detail: `خرید ${formatWeight(row.quantity)} ${prod.unit} برای «${prod.name}» نسبت به موجودی فعلی (${formatWeight(prod.stock)}) غیرعادی است؛ لطفاً رقم وزن را کنترل کنید.`,
      });
    }
  });

  // 4. Historical outlier grand total for same party (if >= 3 prior invoices exist)
  if (partyId && grandTotalIrr > 0) {
    const partyHistory = invoices
      .filter((i) => i.partyId === partyId && i.invoiceType === invoiceType && i.status !== 'cancelled' && i.grandTotal > 0)
      .map((i) => i.grandTotal)
      .sort((a, b) => a - b);

    if (partyHistory.length >= 3) {
      const median = partyHistory[Math.floor(partyHistory.length / 2)];
      if (median > 0 && grandTotalIrr >= median * 6) {
        alerts.push({
          id: `party-outlier-${partyId}`,
          severity: 'warning',
          title: 'مبلغ کل فاکتور بسیار بالاتر از الگوی همیشگی این طرف‌حساب',
          detail: `جمع فعلی (${formatCompactMoney(grandTotalIrr, unit)}) بیش از ${toPersianDigits(Math.round(grandTotalIrr / median))} برابر میانه فاکتورهای قبلی این طرف‌حساب (${formatCompactMoney(median, unit)}) است.`,
        });
      }
    }

    // 5. Same-day identical total check
    const sameDayExact = invoices.find(
      (i) =>
        i.partyId === partyId &&
        i.invoiceType === invoiceType &&
        i.date === date &&
        i.status !== 'cancelled' &&
        Math.abs(i.grandTotal - grandTotalIrr) <= Math.max(1000, grandTotalIrr * 0.005)
    );
    if (sameDayExact) {
      alerts.push({
        id: `same-day-dup-${sameDayExact.id}`,
        severity: 'critical',
        title: 'احتمال ثبت تکراری در همین تاریخ',
        detail: `فاکتور شماره ${toPersianDigits(sameDayExact.invoiceNumber)} در تاریخ ${toPersianDigits(date)} با مبلغ مشابه (${formatMoney(sameDayExact.grandTotal, unit)}) برای همین طرف‌حساب قبلاً ثبت شده است.`,
      });
    }
  }

  return alerts.slice(0, 4);
}

export function detectVoucherEntryAnomalies(params: {
  lines: VoucherLine[];
  date: string;
  description: string;
  vouchers: Voucher[];
  unit: CurrencyUnit;
  editingVoucherId?: string | null;
}): OfflineAnomalyAlert[] {
  const { lines, date, vouchers, unit, editingVoucherId } = params;
  const alerts: OfflineAnomalyAlert[] = [];

  const totalDebit = lines.reduce((s, l) => s + (l.debit || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (l.credit || 0), 0);
  const diff = Math.abs(totalDebit - totalCredit);

  // 1. Unbalanced voucher
  if ((totalDebit > 0 || totalCredit > 0) && diff > 0) {
    alerts.push({
      id: 'voucher-unbalanced',
      severity: 'critical',
      title: 'سند هنوز تراز نشده است',
      detail: `اختلاف بدهکار و بستانکار برابر ${formatMoney(diff, unit)} است. با کلید F9 می‌توانید تراز خودکار انجام دهید.`,
    });
  }

  // 2. Duplicate exact account + party appearing on BOTH debit and credit sides
  const debitKeys = new Set<string>();
  const creditKeys = new Set<string>();
  for (const l of lines) {
    if (!l.accountCode) continue;
    const key = `${l.accountCode}::${l.partyId || ''}`;
    if (l.debit > 0) debitKeys.add(key);
    if (l.credit > 0) creditKeys.add(key);
  }
  for (const key of debitKeys) {
    if (creditKeys.has(key)) {
      const code = key.split('::')[0];
      alerts.push({
        id: `self-offset-${key}`,
        severity: 'warning',
        title: `بدهکار و بستانکار همزمان یک حساب (${toPersianDigits(code)})`,
        detail: `حساب معین ${toPersianDigits(code)} هم در ستون بدهکار و هم بستانکار این سند آمده است؛ لطفاً از صحت آرتیکل مطمئن شوید.`,
      });
      break;
    }
  }

  // 3. Extreme statistical outlier vs historical voucher median (>10x median)
  const maxSide = Math.max(totalDebit, totalCredit);
  if (maxSide > 0) {
    const historicalTotals = vouchers
      .filter((v) => v.id !== editingVoucherId && v.totalDebit > 0)
      .map((v) => v.totalDebit)
      .sort((a, b) => a - b);

    if (historicalTotals.length >= 4) {
      const median = historicalTotals[Math.floor(historicalTotals.length / 2)];
      if (median > 0 && maxSide >= median * 10) {
        alerts.push({
          id: 'voucher-outlier-amount',
          severity: 'warning',
          title: 'مبلغ سند به‌طور غیرعادی بزرگ است (احتمال صفر اضافه)',
          detail: `مبلغ این سند (${formatCompactMoney(maxSide, unit)}) بیش از ${toPersianDigits(Math.round(maxSide / median))} برابر میانه اسناد ثبت‌شده (${formatCompactMoney(median, unit)}) است.`,
        });
      }
    }
  }

  // 4. Same-day exact amount duplicate voucher
  if (maxSide > 0 && diff === 0) {
    const duplicate = vouchers.find(
      (v) =>
        v.id !== editingVoucherId &&
        v.date === date &&
        Math.abs(v.totalDebit - maxSide) <= 10
    );
    if (duplicate) {
      alerts.push({
        id: `voucher-same-day-${duplicate.id}`,
        severity: 'info',
        title: `سند هم‌مبلغ در تاریخ ${toPersianDigits(date)} یافت شد`,
        detail: `سند شماره #${toPersianDigits(duplicate.voucherNumber)} («${duplicate.description || 'بدون شرح'}») دقیقاً با همین مبلغ در این تاریخ ثبت شده است.`,
      });
    }
  }

  return alerts.slice(0, 4);
}

// ============================================================================
// 4. OPTION 7: SMART OFFLINE AUTOCOMPLETE FOR VOUCHER ACCOUNTS & PARTIES
// ============================================================================

export interface OfflineVoucherAccountSuggestion {
  accountCode: string;
  accountTitle: string;
  partyId?: string;
  partyName?: string;
  suggestedSide: 'debit' | 'credit';
  score: number;
  reason: string;
}

const KEYWORD_ACCOUNT_RULES: Array<{
  keywords: string[];
  codePrefixes: string[];
  titleHints: string[];
  side: 'debit' | 'credit';
  reason: string;
}> = [
  {
    keywords: ['کرایه', 'حمل', 'باربری', 'پیک', 'ترابری', 'ارسال'],
    codePrefixes: ['502', '501', '503'],
    titleHints: ['حمل', 'کرایه', 'توزیع'],
    side: 'debit',
    reason: 'تطابق کلیدواژه هزینه حمل',
  },
  {
    keywords: ['کارمزد', 'بانکی', 'انتقال', 'پایا', 'ساتنا', 'شاپرک'],
    codePrefixes: ['503', '502', '102'],
    titleHints: ['کارمزد', 'مالی', 'بانک'],
    side: 'debit',
    reason: 'تطابق کلیدواژه کارمزد بانکی',
  },
  {
    keywords: ['حقوق', 'دستمزد', 'پاداش', 'عیدی', 'سنوات', 'بیمه'],
    codePrefixes: ['501', '303'],
    titleHints: ['حقوق', 'دستمزد', 'بیمه'],
    side: 'debit',
    reason: 'تطابق کلیدواژه حقوق و دستمزد',
  },
  {
    keywords: ['اجاره', 'رهن', 'شارژ', 'انبارداری'],
    codePrefixes: ['501', '502'],
    titleHints: ['اجاره', 'اداری'],
    side: 'debit',
    reason: 'تطابق کلیدواژه اجاره',
  },
  {
    keywords: ['برق', 'اب', 'گاز', 'تلفن', 'اینترنت', 'قبض', 'انرژی'],
    codePrefixes: ['501', '502'],
    titleHints: ['آب', 'برق', 'گاز', 'اداری', 'تلفن'],
    side: 'debit',
    reason: 'تطابق کلیدواژه قبوض و انرژی',
  },
  {
    keywords: ['مالیات', 'ارزش', 'افزوده', 'عوارض', 'مودیان'],
    codePrefixes: ['303', '106'],
    titleHints: ['مالیات', 'ارزش افزوده'],
    side: 'debit',
    reason: 'تطابق کلیدواژه مالیات',
  },
  {
    keywords: ['پورسانت', 'بازاریابی', 'کمیسیون', 'تبلیغات'],
    codePrefixes: ['502'],
    titleHints: ['پورسانت', 'فروش', 'بازاریابی'],
    side: 'debit',
    reason: 'تطابق کلیدواژه هزینه فروش',
  },
  {
    keywords: ['چک', 'صیادی', 'وصول', 'پاس', 'اسناد'],
    codePrefixes: ['103', '302', '102'],
    titleHints: ['اسناد دریافتنی', 'اسناد پرداختنی', 'چک'],
    side: 'debit',
    reason: 'تطابق کلیدواژه اسناد و چک',
  },
  {
    keywords: ['بانک', 'واریز', 'حواله', 'کارتخوان', 'پوز'],
    codePrefixes: ['102'],
    titleHints: ['بانک'],
    side: 'credit',
    reason: 'تطابق کلیدواژه بانک',
  },
  {
    keywords: ['صندوق', 'نقد', 'نقدی', 'تنخواه'],
    codePrefixes: ['101'],
    titleHints: ['صندوق', 'تنخواه'],
    side: 'credit',
    reason: 'تطابق کلیدواژه صندوق و تنخواه',
  },
  {
    keywords: ['فروش', 'درآمد', 'فاکتور'],
    codePrefixes: ['401', '104'],
    titleHints: ['فروش', 'درآمد', 'حسابهای دریافتنی'],
    side: 'credit',
    reason: 'تطابق کلیدواژه فروش',
  },
  {
    keywords: ['خرید', 'کالا', 'موجودی', 'نخ', 'انبار'],
    codePrefixes: ['105', '601', '301'],
    titleHints: ['موجودی', 'کالا', 'خرید', 'پرداختنی'],
    side: 'debit',
    reason: 'تطابق کلیدواژه خرید و کالا',
  },
  {
    keywords: ['تخفیف'],
    codePrefixes: ['402', '401'],
    titleHints: ['تخفیف'],
    side: 'debit',
    reason: 'تطابق کلیدواژه تخفیف',
  },
];

export function suggestVoucherAccountsOffline(params: {
  queryText: string;
  vouchers: Voucher[];
  accounts: Account[];
  parties: Party[];
  maxResults?: number;
}): OfflineVoucherAccountSuggestion[] {
  const { queryText, vouchers, accounts, parties, maxResults = 3 } = params;
  const tokens = tokenizePersian(queryText);
  if (tokens.length === 0) return [];

  const leafAccounts = accounts.filter(
    (a) => a.active !== false && (a.level === 'moein' || a.level === 'tafsili')
  );
  const accountByCode = new Map(leafAccounts.map((a) => [a.code, a]));
  const partyById = new Map(parties.map((p) => [p.id, p]));

  type Bucket = {
    accountCode: string;
    accountTitle: string;
    partyCounts: Map<string, number>;
    debitHits: number;
    creditHits: number;
    score: number;
    reasons: Set<string>;
  };

  const buckets = new Map<string, Bucket>();

  const bump = (
    acc: Account,
    points: number,
    side: 'debit' | 'credit',
    reason: string,
    partyId?: string
  ) => {
    let b = buckets.get(acc.code);
    if (!b) {
      b = {
        accountCode: acc.code,
        accountTitle: acc.title,
        partyCounts: new Map(),
        debitHits: 0,
        creditHits: 0,
        score: 0,
        reasons: new Set(),
      };
      buckets.set(acc.code, b);
    }
    b.score += points;
    if (side === 'debit') b.debitHits += 1;
    else b.creditHits += 1;
    b.reasons.add(reason);
    if (partyId) {
      b.partyCounts.set(partyId, (b.partyCounts.get(partyId) || 0) + 1);
    }
  };

  // A. Learn directly from user's historical vouchers
  for (const v of vouchers) {
    const vTokens = new Set(tokenizePersian(v.description || ''));
    for (const line of v.lines) {
      const acc = accountByCode.get(line.accountCode);
      if (!acc) continue;
      const lineTokens = tokenizePersian(line.description || '');
      let overlap = 0;
      for (const tok of tokens) {
        if (lineTokens.some((lt) => lt.includes(tok) || tok.includes(lt))) {
          overlap += 2;
        } else if (vTokens.has(tok)) {
          overlap += 1;
        }
      }
      if (overlap > 0) {
        const side: 'debit' | 'credit' = line.debit >= line.credit ? 'debit' : 'credit';
        bump(acc, overlap * 3.5, side, 'بر اساس سابقه اسناد ثبت‌شده', line.partyId);
      }
    }
  }

  // B. Built-in Persian accounting keyword rules
  const normQuery = normalizePersianText(queryText);
  for (const rule of KEYWORD_ACCOUNT_RULES) {
    const matchedKw = rule.keywords.some((kw) => normQuery.includes(kw));
    if (!matchedKw) continue;
    for (const acc of leafAccounts) {
      const normTitle = normalizePersianText(acc.title);
      const titleHit = rule.titleHints.some((hint) => normTitle.includes(normalizePersianText(hint)));
      const prefixHit = rule.codePrefixes.some((p) => acc.code.startsWith(p));
      if (titleHit) {
        bump(acc, 9, rule.side, rule.reason);
      } else if (prefixHit) {
        bump(acc, 3.5, rule.side, rule.reason);
      }
    }
  }

  // C. Direct account title or party name match
  let matchedPartyId: string | undefined;
  for (const p of parties) {
    const normName = normalizePersianText(p.name);
    if (tokens.some((tok) => tok.length >= 3 && normName.includes(tok))) {
      matchedPartyId = p.id;
      const partyAcc = accountByCode.get(p.accountCode);
      if (partyAcc) {
        bump(
          partyAcc,
          8,
          p.partyType === 'vendor' ? 'credit' : 'debit',
          `تطابق نام طرف‌حساب (${p.name})`,
          p.id
        );
      }
      break;
    }
  }

  for (const acc of leafAccounts) {
    const normTitle = normalizePersianText(acc.title);
    for (const tok of tokens) {
      if (tok.length >= 3 && normTitle.includes(tok)) {
        bump(acc, 6, acc.nature === 'credit' ? 'credit' : 'debit', 'تطابق با عنوان حساب معین');
      }
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults)
    .map((b) => {
      let topPartyId: string | undefined = matchedPartyId;
      let topCount = 0;
      b.partyCounts.forEach((cnt, pid) => {
        if (cnt > topCount) {
          topCount = cnt;
          topPartyId = pid;
        }
      });
      const party = topPartyId ? partyById.get(topPartyId) : undefined;
      return {
        accountCode: b.accountCode,
        accountTitle: b.accountTitle,
        partyId: party?.id,
        partyName: party?.name,
        suggestedSide: b.debitHits >= b.creditHits ? 'debit' : 'credit',
        score: Math.round(b.score),
        reason: Array.from(b.reasons)[0] || 'پیشنهاد آفلاین',
      };
    });
}

// ============================================================================
// 5. OPTION 8: OFFLINE PERSIAN NATURAL-LANGUAGE FINANCIAL Q&A ENGINE
// ============================================================================

export interface OfflineQaBreakdownRow {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'neutral' | 'positive' | 'negative' | 'warning';
}

export interface OfflineQaResponse {
  headline: string;
  primaryMetric?: string;
  summary: string;
  rows: OfflineQaBreakdownRow[];
  navigateTo?: {
    module: ActiveModule;
    intent?: string;
    subKey?: string;
    label: string;
  };
}

export interface OfflineQaContext {
  unit: CurrencyUnit;
  invoices: Invoice[];
  vouchers: Voucher[];
  products: Product[];
  parties: Party[];
  cheques: Cheque[];
  partyBalances: Map<string, number>;
  liquidityIrr: number;
  cashIrr: number;
  bankIrr: number;
  netSalesIrr: number;
  netProfitIrr: number;
  isBalanced: boolean;
  balanceDiffIrr: number;
  totalInventoryValueIrr: number;
  todayShamsi?: string;
}

export const OFFLINE_QA_SAMPLE_QUESTIONS: string[] = [
  'بیشترین بدهکار کیه؟',
  'فروش این ماه چقدر بود؟',
  'چک‌های هفته آینده کدامند؟',
  'کدام کالاها کم‌موجود هستند؟',
  'موجودی نقد و بانک چقدر است؟',
  'وضعیت ترازنامه و سود خالص؟',
];

export function answerOfflinePersianQuery(
  rawQuery: string,
  ctx: OfflineQaContext
): OfflineQaResponse {
  const q = normalizePersianText(rawQuery);
  const today = ctx.todayShamsi || getTodayShamsi();
  const todayIdx = shamsiToDayIndex(today);
  const currentMonthPrefix = today.slice(0, 7); // e.g. '1405/08'

  // 1. Debtors (بدهکاران / بیشترین بدهکار / مطالبات)
  if (q.includes('بدهکار') || q.includes('مطالبات') || q.includes('طلب')) {
    const debtors = ctx.parties
      .map((p) => ({ party: p, balance: ctx.partyBalances.get(p.id) || 0 }))
      .filter((x) => x.balance > 0)
      .sort((a, b) => b.balance - a.balance);

    const totalDebt = debtors.reduce((s, d) => s + d.balance, 0);
    if (debtors.length === 0) {
      return {
        headline: 'هیچ طرف‌حساب بدهکاری ثبت نشده است',
        primaryMetric: formatMoney(0, ctx.unit),
        summary: 'در حال حاضر تمامی مشتریان تسویه هستند یا مانده بدهکار ندارند.',
        rows: [],
        navigateTo: { module: 'parties', label: 'مشاهده طرف‌حساب‌ها' },
      };
    }

    const top = debtors[0];
    return {
      headline: `بیشترین بدهکار: ${top.party.name}`,
      primaryMetric: formatMoney(top.balance, ctx.unit),
      summary: `در مجموع ${toPersianDigits(debtors.length)} طرف‌حساب بدهکار با کل مطالبات ${formatCompactMoney(totalDebt, ctx.unit)} وجود دارد.`,
      rows: debtors.slice(0, 5).map((d, i) => ({
        label: `${toPersianDigits(i + 1)}. ${d.party.name}`,
        sublabel: d.party.creditLimit > 0 && d.balance > d.party.creditLimit ? 'عبور از سقف اعتبار' : `کد ${toPersianDigits(d.party.code)}`,
        value: formatMoney(d.balance, ctx.unit),
        tone: d.party.creditLimit > 0 && d.balance > d.party.creditLimit ? 'negative' : 'warning',
      })),
      navigateTo: { module: 'parties', label: 'باز کردن لیست بدهکاران' },
    };
  }

  // 2. Creditors (بستانکاران / بدهی ما به تامین‌کنندگان)
  if (q.includes('بستانکار') || q.includes('بدهی') || q.includes('تامین')) {
    const creditors = ctx.parties
      .map((p) => ({ party: p, balance: ctx.partyBalances.get(p.id) || 0 }))
      .filter((x) => x.balance < 0)
      .sort((a, b) => a.balance - b.balance);

    const totalCred = creditors.reduce((s, c) => s + Math.abs(c.balance), 0);
    if (creditors.length === 0) {
      return {
        headline: 'بستانکار باز ثبت نشده است',
        primaryMetric: formatMoney(0, ctx.unit),
        summary: 'هیچ تأمین‌کننده یا طرف‌حساب بستانکاری در دفتر معین یافت نشد.',
        rows: [],
        navigateTo: { module: 'parties', label: 'مشاهده طرف‌حساب‌ها' },
      };
    }

    const top = creditors[0];
    return {
      headline: `بیشترین بستانکار: ${top.party.name}`,
      primaryMetric: formatMoney(Math.abs(top.balance), ctx.unit),
      summary: `مجموع تعهدات به ${toPersianDigits(creditors.length)} بستانکار برابر ${formatCompactMoney(totalCred, ctx.unit)} است.`,
      rows: creditors.slice(0, 5).map((c, i) => ({
        label: `${toPersianDigits(i + 1)}. ${c.party.name}`,
        sublabel: `کد ${toPersianDigits(c.party.code)}`,
        value: formatMoney(Math.abs(c.balance), ctx.unit),
        tone: 'neutral',
      })),
      navigateTo: { module: 'parties', label: 'مشاهده بستانکاران' },
    };
  }

  // 3. Cheques (چک‌های هفته آینده / امروز / معوق / صیادی)
  if (q.includes('چک') || q.includes('سررسید') || q.includes('صیادی')) {
    const isOverdueQuery = q.includes('معوق') || q.includes('گذشته') || q.includes('برگشتی');
    const isTodayQuery = q.includes('امروز');
    const horizon = isTodayQuery ? 0 : q.includes('ماه') ? 30 : 7;

    const openCheques = ctx.cheques
      .filter((c) => c.status === 'in_box' || c.status === 'deposited' || c.status === 'bounced')
      .map((c) => ({ cheque: c, daysLeft: shamsiToDayIndex(c.dueDate) - todayIdx }))
      .filter((x) => {
        if (isOverdueQuery) return x.daysLeft < 0 || x.cheque.status === 'bounced';
        if (isTodayQuery) return x.daysLeft === 0;
        return x.daysLeft >= 0 && x.daysLeft <= horizon;
      })
      .sort((a, b) => a.daysLeft - b.daysLeft);

    const recTotal = openCheques
      .filter((x) => x.cheque.direction === 'receivable')
      .reduce((s, x) => s + x.cheque.amount, 0);
    const payTotal = openCheques
      .filter((x) => x.cheque.direction === 'payable')
      .reduce((s, x) => s + x.cheque.amount, 0);

    const periodLabel = isOverdueQuery
      ? 'معوق و برگشتی'
      : isTodayQuery
        ? 'سررسید امروز'
        : `در ${toPersianDigits(horizon)} روز آینده`;

    return {
      headline: `چک‌های ${periodLabel}: ${toPersianDigits(openCheques.length)} فقره`,
      primaryMetric: formatMoney(recTotal + payTotal, ctx.unit),
      summary:
        openCheques.length === 0
          ? `هیچ چک فعالی برای بازه «${periodLabel}» وجود ندارد.`
          : `دریافتی: ${formatCompactMoney(recTotal, ctx.unit)} · پرداختی: ${formatCompactMoney(payTotal, ctx.unit)}`,
      rows: openCheques.slice(0, 5).map(({ cheque, daysLeft }) => ({
        label: `${cheque.partyName} (${cheque.direction === 'receivable' ? 'دریافتی' : 'پرداختی'})`,
        sublabel: `${toPersianDigits(cheque.dueDate)} · ${daysLeft < 0 ? `${toPersianDigits(Math.abs(daysLeft))} روز معوق` : daysLeft === 0 ? 'امروز' : `${toPersianDigits(daysLeft)} روز مانده`}`,
        value: formatMoney(cheque.amount, ctx.unit),
        tone: cheque.direction === 'payable' ? 'negative' : 'positive',
      })),
      navigateTo: { module: 'treasury', intent: 'cheques', subKey: 'tr-cheques', label: 'مدیریت چک‌های صیادی' },
    };
  }

  // 4. Low stock / Inventory valuation / Top-selling product
  if (q.includes('کالا') || q.includes('انبار') || q.includes('موجود') || q.includes('سفارش') || q.includes('پرفروش')) {
    if (q.includes('پرفروش')) {
      const salesByProd = new Map<string, { name: string; qty: number; rev: number; unit: string }>();
      for (const inv of ctx.invoices) {
        if (inv.invoiceType !== 'sale' || inv.status === 'cancelled') continue;
        for (const it of inv.items) {
          const cur = salesByProd.get(it.productId) || {
            name: it.productName,
            qty: 0,
            rev: 0,
            unit: it.unit,
          };
          cur.qty += it.quantity;
          cur.rev += it.lineTotal;
          salesByProd.set(it.productId, cur);
        }
      }
      const ranked = Array.from(salesByProd.values()).sort((a, b) => b.rev - a.rev);
      const top = ranked[0];
      return {
        headline: top ? `پرفروش‌ترین کالا: ${top.name}` : 'هنوز فروش کالایی ثبت نشده است',
        primaryMetric: top ? formatMoney(top.rev, ctx.unit) : formatMoney(0, ctx.unit),
        summary: top
          ? `حجم فروش: ${formatWeight(top.qty)} ${top.unit} از مجموع ${toPersianDigits(ranked.length)} کالای فروش‌رفته.`
          : 'با ثبت اولین فاکتور فروش، رتبه‌بندی کالاها به‌صورت آفلاین محاسبه می‌شود.',
        rows: ranked.slice(0, 5).map((r, i) => ({
          label: `${toPersianDigits(i + 1)}. ${r.name}`,
          sublabel: `${formatWeight(r.qty)} ${r.unit}`,
          value: formatMoney(r.rev, ctx.unit),
          tone: 'positive',
        })),
        navigateTo: { module: 'inventory', label: 'مشاهده انبار و کالاها' },
      };
    }

    if (q.includes('ارزش')) {
      const byVal = [...ctx.products]
        .map((p) => ({
          product: p,
          val: p.inventoryValueIrr ?? Math.round(p.stock * p.buyPrice),
        }))
        .sort((a, b) => b.val - a.val);
      return {
        headline: 'ارزش کل موجودی انبار',
        primaryMetric: formatMoney(ctx.totalInventoryValueIrr, ctx.unit),
        summary: `شامل ${toPersianDigits(ctx.products.length)} قلم کالا در انبارهای فعال.`,
        rows: byVal.slice(0, 5).map((x) => ({
          label: x.product.name,
          sublabel: `${formatWeight(x.product.stock)} ${x.product.unit}`,
          value: formatMoney(x.val, ctx.unit),
          tone: 'neutral',
        })),
        navigateTo: { module: 'inventory', label: 'گزارش ارزش انبار' },
      };
    }

    const lowStock = ctx.products
      .filter((p) => p.stock <= p.reorderPoint)
      .sort((a, b) => a.stock - a.reorderPoint - (b.stock - b.reorderPoint));
    return {
      headline:
        lowStock.length > 0
          ? `${toPersianDigits(lowStock.length)} کالا زیر نقطه سفارش هستند`
          : 'موجودی تمامی کالاها ایمن است',
      primaryMetric: `${toPersianDigits(lowStock.length)} قلم`,
      summary:
        lowStock.length > 0
          ? `این کالاها نیاز به سفارش خرید مجدد دارند (ارزش کل انبار: ${formatCompactMoney(ctx.totalInventoryValueIrr, ctx.unit)}).`
          : `هیچ کالایی از ${toPersianDigits(ctx.products.length)} کالای تعریف‌شده زیر نقطه سفارش نیست.`,
      rows: lowStock.slice(0, 5).map((p) => ({
        label: p.name,
        sublabel: `نقطه سفارش: ${formatWeight(p.reorderPoint)} ${p.unit}`,
        value: `موجودی: ${formatWeight(p.stock)} ${p.unit}`,
        tone: p.stock <= 0 ? 'negative' : 'warning',
      })),
      navigateTo: { module: 'inventory', intent: 'reorder-alerts', label: 'داشبورد هشدار موجودی' },
    };
  }

  // 5. Sales / Purchases (فروش این ماه / کل فروش / خرید)
  if (q.includes('فروش') || q.includes('خرید') || q.includes('درآمد')) {
    const isPurchase = q.includes('خرید');
    const isThisMonth = q.includes('این ماه') || q.includes('ماه جاری') || q.includes('ماهه');
    const targetType: InvoiceType = isPurchase ? 'purchase' : 'sale';

    const matched = ctx.invoices.filter((i) => {
      if (i.status === 'cancelled' || i.invoiceType !== targetType) return false;
      if (isThisMonth) return i.date.startsWith(currentMonthPrefix);
      return true;
    });

    const total = matched.reduce((s, i) => s + i.grandTotal, 0);
    const creditTotal = matched.reduce((s, i) => s + Math.max(0, i.creditAmount), 0);
    const titlePrefix = isPurchase ? 'خرید' : 'فروش';
    const scopeLabel = isThisMonth ? `ماه جاری (${toPersianDigits(currentMonthPrefix)})` : 'کل سال مالی';

    return {
      headline: `${titlePrefix} ${scopeLabel}`,
      primaryMetric: formatMoney(total, ctx.unit),
      summary: `${toPersianDigits(matched.length)} فاکتور ثبت‌شده · بخش نسیه/باز: ${formatCompactMoney(creditTotal, ctx.unit)}`,
      rows: matched.slice(0, 5).map((inv) => ({
        label: `${inv.partyName} (#${toPersianDigits(inv.invoiceNumber)})`,
        sublabel: toPersianDigits(inv.date),
        value: formatMoney(inv.grandTotal, ctx.unit),
        tone: isPurchase ? 'warning' : 'positive',
      })),
      navigateTo: { module: 'invoices', label: 'مشاهده لیست فاکتورها' },
    };
  }

  // 6. Cash & Bank Liquidity (نقد / بانک / صندوق / نقدینگی)
  if (q.includes('نقد') || q.includes('بانک') || q.includes('صندوق') || q.includes('موجودی')) {
    return {
      headline: 'موجودی لحظه‌ای نقد و بانک',
      primaryMetric: formatMoney(ctx.liquidityIrr, ctx.unit),
      summary: 'بر اساس تراز دفاتر معین صندوق (۱۰۱) و حساب‌های بانکی (۱۰۲) به‌صورت آفلاین.',
      rows: [
        {
          label: 'موجودی صندوق‌ها و تنخواه (۱۰۱)',
          value: formatMoney(ctx.cashIrr, ctx.unit),
          tone: ctx.cashIrr >= 0 ? 'positive' : 'negative',
        },
        {
          label: 'موجودی حساب‌های بانکی (۱۰۲)',
          value: formatMoney(ctx.bankIrr, ctx.unit),
          tone: ctx.bankIrr >= 0 ? 'positive' : 'negative',
        },
        {
          label: 'ارزش موجودی کالای انبار',
          value: formatMoney(ctx.totalInventoryValueIrr, ctx.unit),
          tone: 'neutral',
        },
      ],
      navigateTo: { module: 'treasury', label: 'ورود به خزانه‌داری' },
    };
  }

  // 7. Profit, Balance Sheet, Status (سود / زیان / تراز / خلاصه / وضعیت)
  if (q.includes('سود') || q.includes('زیان') || q.includes('تراز') || q.includes('خلاصه') || q.includes('وضعیت') || !q) {
    return {
      headline: ctx.isBalanced ? 'ترازنامه کاملاً متوازن است' : 'هشدار عدم تراز در حساب‌ها',
      primaryMetric: formatMoney(ctx.netProfitIrr, ctx.unit),
      summary: ctx.isBalanced
        ? `سود خالص دوره ${formatCompactMoney(ctx.netProfitIrr, ctx.unit)} از فروش خالص ${formatCompactMoney(ctx.netSalesIrr, ctx.unit)} است.`
        : `اختلاف تراز برابر ${formatMoney(Math.abs(ctx.balanceDiffIrr), ctx.unit)} شناسایی شد؛ توصیه می‌شود مرکز حسابرسی بررسی شود.`,
      rows: [
        {
          label: 'وضعیت ترازنامه',
          value: ctx.isBalanced ? 'متوازن (۰ اختلاف)' : `اختلاف ${formatMoney(Math.abs(ctx.balanceDiffIrr), ctx.unit)}`,
          tone: ctx.isBalanced ? 'positive' : 'negative',
        },
        {
          label: 'فروش خالص دوره',
          value: formatMoney(ctx.netSalesIrr, ctx.unit),
          tone: 'positive',
        },
        {
          label: 'سود (زیان) خالص',
          value: formatMoney(ctx.netProfitIrr, ctx.unit),
          tone: ctx.netProfitIrr >= 0 ? 'positive' : 'negative',
        },
        {
          label: 'نقدینگی در دسترس',
          value: formatMoney(ctx.liquidityIrr, ctx.unit),
          tone: 'neutral',
        },
      ],
      navigateTo: {
        module: ctx.isBalanced ? 'reports' : 'audit',
        intent: ctx.isBalanced ? 'pnl' : undefined,
        label: ctx.isBalanced ? 'مشاهده صورت‌های مالی' : 'رفع اختلاف در مرکز حسابرسی',
      },
    };
  }

  // Fallback: Search matching party or product by name directly!
  const matchedParty = ctx.parties.find((p) => normalizePersianText(p.name).includes(q));
  if (matchedParty) {
    const bal = ctx.partyBalances.get(matchedParty.id) || 0;
    const status = bal === 0 ? 'تسویه' : bal > 0 ? 'بدهکار' : 'بستانکار';
    return {
      headline: `وضعیت حساب ${matchedParty.name}`,
      primaryMetric: `${formatMoney(Math.abs(bal), ctx.unit)} (${status})`,
      summary: `کد تفصیلی ${toPersianDigits(matchedParty.code)} · سقف اعتبار: ${matchedParty.creditLimit > 0 ? formatMoney(matchedParty.creditLimit, ctx.unit) : 'بدون محدودیت'}`,
      rows: [
        {
          label: 'مانده فعلی',
          value: formatMoney(Math.abs(bal), ctx.unit),
          sublabel: status,
          tone: bal > 0 ? 'warning' : bal < 0 ? 'neutral' : 'positive',
        },
      ],
      navigateTo: { module: 'parties', label: 'مشاهده پرونده طرف‌حساب' },
    };
  }

  const matchedProduct = ctx.products.find(
    (p) => normalizePersianText(p.name).includes(q) || normalizePersianText(p.sku).includes(q)
  );
  if (matchedProduct) {
    return {
      headline: `وضعیت کالا: ${matchedProduct.name}`,
      primaryMetric: `${formatWeight(matchedProduct.stock)} ${matchedProduct.unit}`,
      summary: `کد کالا ${toPersianDigits(matchedProduct.sku)} · نقطه سفارش: ${formatWeight(matchedProduct.reorderPoint)} ${matchedProduct.unit}`,
      rows: [
        { label: 'قیمت خرید واحد', value: formatMoney(matchedProduct.buyPrice, ctx.unit), tone: 'neutral' },
        { label: 'قیمت فروش واحد', value: formatMoney(matchedProduct.sellPrice, ctx.unit), tone: 'positive' },
      ],
      navigateTo: { module: 'inventory', label: 'باز کردن کاردکس کالا' },
    };
  }

  return {
    headline: 'خلاصه سریع وضعیت مالی (پاسخ آفلاین)',
    primaryMetric: formatMoney(ctx.liquidityIrr, ctx.unit),
    summary:
      'می‌توانید سؤالاتی مانند «بیشترین بدهکار کیه؟»، «فروش این ماه»، «چک‌های هفته آینده»، «کالاهای کم‌موجود» یا نام یک مشتری/کالا را بپرسید.',
    rows: [
      { label: 'تعداد اسناد حسابداری', value: `${toPersianDigits(ctx.vouchers.length)} سند`, tone: 'neutral' },
      { label: 'تعداد فاکتورها', value: `${toPersianDigits(ctx.invoices.length)} فاکتور`, tone: 'neutral' },
      { label: 'وضعیت ترازنامه', value: ctx.isBalanced ? 'متوازن' : 'نیاز به بررسی', tone: ctx.isBalanced ? 'positive' : 'negative' },
    ],
    navigateTo: { module: 'reports', label: 'ورود به گزارش‌های مالی' },
  };
}
