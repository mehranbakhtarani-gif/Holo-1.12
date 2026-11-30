import React, { useMemo, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Brain,
  CheckCircle2,
  ChevronLeft,
  Clock,
  FileWarning,
  Landmark,
  Package,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
} from 'lucide-react';
import type {
  ActiveModule,
  Cheque,
  CurrencyUnit,
  Invoice,
  Party,
  Product,
  Voucher,
} from '../../types/accounting';
import {
  formatCompactMoney,
  formatMoney,
  getTodayShamsi,
  toPersianDigits,
} from '../../lib/format';
import {
  answerOfflinePersianQuery,
  computeOfflineCashflowForecast,
  OFFLINE_QA_SAMPLE_QUESTIONS,
} from '../../lib/offlineIntelligence';

export type BalanceGlowLevel = 'neutral' | 'warning' | 'danger';

export function getBalanceGlowClass(level: BalanceGlowLevel): string {
  if (level === 'danger') return 'apex-bento-glow-danger';
  if (level === 'warning') return 'apex-bento-glow-warning';
  return 'apex-bento-glow-neutral';
}

// ============================================================================
// OPTION 2: SMART DAILY MORNING BRIEFING BAR (GLASSMORPHIC BENTO STRIP)
// ============================================================================

interface MorningSmartBriefingBarProps {
  balanceGlowLevel: BalanceGlowLevel;
  isBalanced: boolean;
  balanceDiffIrr: number;
  unbalancedVouchersCount: number;
  urgentChequesCount: number;
  overdueChequesCount: number;
  lowStockCount: number;
  openCreditInvoicesCount: number;
  openCreditTotalIrr: number;
  unit: CurrencyUnit;
  onNavigate: (mod: ActiveModule, intent?: string, subKey?: string) => void;
}

export const MorningSmartBriefingBar: React.FC<MorningSmartBriefingBarProps> = ({
  balanceGlowLevel,
  isBalanced,
  balanceDiffIrr,
  unbalancedVouchersCount,
  urgentChequesCount,
  overdueChequesCount,
  lowStockCount,
  openCreditInvoicesCount,
  openCreditTotalIrr,
  unit,
  onNavigate,
}) => {
  const glowClass = getBalanceGlowClass(balanceGlowLevel);
  const todayShamsi = useMemo(() => getTodayShamsi(), []);

  const balanceStatusText =
    balanceGlowLevel === 'danger'
      ? !isBalanced
        ? `اختلاف ترازنامه (${formatCompactMoney(Math.abs(balanceDiffIrr), unit)})`
        : `${toPersianDigits(unbalancedVouchersCount)} سند ناتراز`
      : balanceGlowLevel === 'warning'
        ? 'تراز متوازن · موارد نیازمند توجه'
        : 'تراز حساب‌ها کاملاً متوازن';

  return (
    <section
      aria-label="نوار خلاصه هوشمند صبحگاهی"
      className={`apex-bento-glass ${glowClass} rounded-2xl px-4 py-3.5 overflow-hidden`}
    >
      <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        {/* Left: Greeting + Balance-Aware Glow Status */}
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <span
            className={`w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 ${
              balanceGlowLevel === 'danger'
                ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                : balanceGlowLevel === 'warning'
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                  : 'bg-indigo-500/12 text-indigo-600 dark:text-indigo-400'
            }`}
          >
            {balanceGlowLevel === 'danger' ? (
              <ShieldAlert className="w-4.5 h-4.5" />
            ) : balanceGlowLevel === 'warning' ? (
              <AlertTriangle className="w-4.5 h-4.5" />
            ) : (
              <Sun className="w-4.5 h-4.5" />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                خلاصه هوشمند امروز
              </h2>
              <span className="text-[11px] font-code text-slate-500 dark:text-slate-400 apex-privacy-unblur">
                {toPersianDigits(todayShamsi)}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                  balanceGlowLevel === 'danger'
                    ? 'bg-rose-100/90 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                    : balanceGlowLevel === 'warning'
                      ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                      : 'bg-emerald-100/80 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {balanceGlowLevel === 'neutral' ? (
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3 h-3 shrink-0" />
                )}
                <span>{balanceStatusText}</span>
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              نور محیطی کارت‌های داشبورد به‌صورت زنده بر اساس تراز بودن دفاتر مالی تغییر می‌کند.
            </p>
          </div>
        </div>

        {/* Right: Compact 1-Click Actionable Priority Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('treasury', 'cheques', 'tr-cheques')}
            className="px-3 py-2 rounded-xl bg-white/70 dark:bg-slate-950/45 border border-slate-200/75 dark:border-slate-800/80 hover:border-indigo-300 dark:hover:border-indigo-700 text-right transition-colors flex items-center justify-between gap-2.5 cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Landmark
                className={`w-4 h-4 shrink-0 ${
                  overdueChequesCount > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : urgentChequesCount > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
              <div className="min-w-0">
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  چک‌های نزدیک/معوق
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white tabular-nums apex-privacy-unblur whitespace-nowrap">
                  {toPersianDigits(urgentChequesCount)} فقره
                  {overdueChequesCount > 0 ? ` (${toPersianDigits(overdueChequesCount)} معوق)` : ''}
                </div>
              </div>
            </div>
            <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('inventory', 'reorder-alerts', 'inv-products')}
            className="px-3 py-2 rounded-xl bg-white/70 dark:bg-slate-950/45 border border-slate-200/75 dark:border-slate-800/80 hover:border-indigo-300 dark:hover:border-indigo-700 text-right transition-colors flex items-center justify-between gap-2.5 cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Package
                className={`w-4 h-4 shrink-0 ${
                  lowStockCount > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
              <div className="min-w-0">
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  هشدار نقطه سفارش
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white tabular-nums apex-privacy-unblur whitespace-nowrap">
                  {lowStockCount > 0
                    ? `${toPersianDigits(lowStockCount)} قلم نیاز به خرید`
                    : 'موجودی انبار ایمن'}
                </div>
              </div>
            </div>
            <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('invoices')}
            className="px-3 py-2 rounded-xl bg-white/70 dark:bg-slate-950/45 border border-slate-200/75 dark:border-slate-800/80 hover:border-indigo-300 dark:hover:border-indigo-700 text-right transition-colors flex items-center justify-between gap-2.5 cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Clock className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div className="min-w-0">
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  فاکتورهای باز / نسیه
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                  {toPersianDigits(openCreditInvoicesCount)} مورد ·{' '}
                  {formatCompactMoney(openCreditTotalIrr, unit)}
                </div>
              </div>
            </div>
            <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
        </div>
      </div>
    </section>
  );
};

// ============================================================================
// OPTIONS 5 & 8: OFFLINE 30-DAY CASHFLOW FORECAST + OFFLINE PERSIAN Q&A BENTO
// ============================================================================

interface OfflineIntelligenceBentoGridProps {
  balanceGlowLevel: BalanceGlowLevel;
  itemVariants?: Variants;
  unit: CurrencyUnit;
  startingLiquidityIrr: number;
  cashIrr: number;
  bankIrr: number;
  netSalesIrr: number;
  netProfitIrr: number;
  isBalanced: boolean;
  balanceDiffIrr: number;
  totalInventoryValueIrr: number;
  cheques: Cheque[];
  invoices: Invoice[];
  vouchers: Voucher[];
  products: Product[];
  parties: Party[];
  partyBalances: Map<string, number>;
  onNavigate: (mod: ActiveModule, intent?: string, subKey?: string) => void;
}

export const OfflineIntelligenceBentoGrid: React.FC<OfflineIntelligenceBentoGridProps> = ({
  balanceGlowLevel,
  itemVariants,
  unit,
  startingLiquidityIrr,
  cashIrr,
  bankIrr,
  netSalesIrr,
  netProfitIrr,
  isBalanced,
  balanceDiffIrr,
  totalInventoryValueIrr,
  cheques,
  invoices,
  vouchers,
  products,
  parties,
  partyBalances,
  onNavigate,
}) => {
  const glowClass = getBalanceGlowClass(balanceGlowLevel);
  const unitLabel = unit === 'IRT' ? 'تومان' : 'ریال';

  // Option 5: Deterministic 30-Day Offline Cashflow Forecast
  const forecast = useMemo(
    () =>
      computeOfflineCashflowForecast({
        startingLiquidityIrr,
        cheques,
        invoices,
        unit,
        horizonDays: 30,
      }),
    [startingLiquidityIrr, cheques, invoices, unit]
  );

  // Determine card glow: combine global balance glow with forecast shortage awareness
  const forecastCardGlow =
    balanceGlowLevel === 'danger' || forecast.riskStatus === 'shortage'
      ? 'apex-bento-glow-danger'
      : balanceGlowLevel === 'warning' || forecast.riskStatus === 'caution'
        ? 'apex-bento-glow-warning'
        : 'apex-bento-glow-neutral';

  const chartStroke =
    forecast.riskStatus === 'shortage'
      ? '#f43f5e'
      : forecast.riskStatus === 'caution'
        ? '#f59e0b'
        : '#0d9488';

  // Option 8: Offline Natural-Language Persian Financial Q&A
  const [qaInput, setQaInput] = useState('بیشترین بدهکار کیه؟');
  const [activeQuery, setActiveQuery] = useState('بیشترین بدهکار کیه؟');

  const qaResult = useMemo(
    () =>
      answerOfflinePersianQuery(activeQuery, {
        unit,
        invoices,
        vouchers,
        products,
        parties,
        cheques,
        partyBalances,
        liquidityIrr: startingLiquidityIrr,
        cashIrr,
        bankIrr,
        netSalesIrr,
        netProfitIrr,
        isBalanced,
        balanceDiffIrr,
        totalInventoryValueIrr,
      }),
    [
      activeQuery,
      unit,
      invoices,
      vouchers,
      products,
      parties,
      cheques,
      partyBalances,
      startingLiquidityIrr,
      cashIrr,
      bankIrr,
      netSalesIrr,
      netProfitIrr,
      isBalanced,
      balanceDiffIrr,
      totalInventoryValueIrr,
    ]
  );

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(qaInput.trim() || 'وضعیت ترازنامه و سود خالص؟');
  };

  return (
    <section
      aria-label="هوش مصنوعی آفلاین پیش‌بینی نقدینگی و پرسش‌وپاسخ مالی"
      className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch"
    >
      {/* OPTION 5: 30-Day Offline Cashflow Forecast Glassmorphic Bento Card (7 cols) */}
      <motion.div
        variants={itemVariants}
        className={`xl:col-span-7 apex-bento-motion-item apex-bento-glass ${forecastCardGlow} rounded-2xl p-5 flex flex-col justify-between gap-4 overflow-hidden`}
      >
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <TrendingUp
                className={`w-4 h-4 shrink-0 ${
                  forecast.riskStatus === 'shortage'
                    ? 'text-rose-600 dark:text-rose-400'
                    : forecast.riskStatus === 'caution'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-teal-600 dark:text-teal-400'
                }`}
              />
              <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                پیش‌بینی هوشمند جریان نقدینگی ۳۰ روز آینده
              </h2>
              <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-slate-100/90 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                محاسبه آفلاین
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              ترکیب مانده نقد و بانک + سررسید چک‌های دریافتی/پرداختی + روند نقدی فروش ({unitLabel})
            </p>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('treasury', 'cheques', 'tr-cheques')}
            className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>مدیریت خزانه</span>
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Forecast Summary KPI Strip */}
        <div className="relative z-10 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-white/65 dark:bg-slate-950/45 border border-slate-200/70 dark:border-slate-800/80">
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">نقدینگی امروز</div>
            <div className="font-code tabular-nums font-bold text-slate-900 dark:text-white mt-0.5 truncate">
              {formatCompactMoney(forecast.startingLiquidityIrr, unit)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-white/65 dark:bg-slate-950/45 border border-slate-200/70 dark:border-slate-800/80">
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <ArrowDownLeft className="w-3 h-3 text-emerald-500" />
              <span>ورودی چک ۳۰ روزه</span>
            </div>
            <div className="font-code tabular-nums font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 truncate">
              +{formatCompactMoney(forecast.totalScheduledInflowIrr, unit)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-white/65 dark:bg-slate-950/45 border border-slate-200/70 dark:border-slate-800/80">
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <ArrowUpRight className="w-3 h-3 text-rose-500" />
              <span>خروجی چک ۳۰ روزه</span>
            </div>
            <div className="font-code tabular-nums font-bold text-rose-700 dark:text-rose-400 mt-0.5 truncate">
              -{formatCompactMoney(forecast.totalScheduledOutflowIrr, unit)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-white/65 dark:bg-slate-950/45 border border-slate-200/70 dark:border-slate-800/80">
            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">مانده پایان ۳۰ روز</div>
            <div
              className={`font-code tabular-nums font-bold mt-0.5 truncate ${
                forecast.endingLiquidityIrr < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-indigo-700 dark:text-indigo-300'
              }`}
            >
              {formatCompactMoney(forecast.endingLiquidityIrr, unit)}
            </div>
          </div>
        </div>

        {/* Shortage / Cushion Advisory Banner */}
        {forecast.riskStatus === 'shortage' ? (
          <div className="relative z-10 px-3.5 py-2.5 rounded-xl bg-rose-50/90 dark:bg-rose-950/45 border border-rose-200/80 dark:border-rose-900/70 flex items-center gap-2 text-xs text-rose-800 dark:text-rose-200">
            <FileWarning className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              هشدار کسری نقدینگی پیش‌بینی‌شده از تاریخ{' '}
              <strong className="font-code apex-privacy-unblur">
                {toPersianDigits(forecast.firstShortageDate || '')}
              </strong>{' '}
              (کف مانده: <strong className="font-code tabular-nums">{formatCompactMoney(forecast.minProjectedIrr, unit)}</strong>).
            </span>
          </div>
        ) : (
          <div className="relative z-10 px-3.5 py-2 rounded-xl bg-emerald-50/75 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/60 flex items-center justify-between gap-2 text-[11.5px] text-emerald-800 dark:text-emerald-200">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                در ۳۰ روز آینده کسری نقدینگی پیش‌بینی نمی‌شود (کف مانده در{' '}
                <span className="font-code apex-privacy-unblur">{toPersianDigits(forecast.minProjectedDate)}</span>).
              </span>
            </span>
            <span className="font-code tabular-nums font-bold shrink-0">
              {formatCompactMoney(forecast.minProjectedIrr, unit)}
            </span>
          </div>
        )}

        {/* 30-Day Area Chart */}
        <div className="relative z-10 h-52 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={forecast.points}
              margin={{ top: 8, right: 12, left: 4, bottom: 0 }}
            >
              <defs>
                <linearGradient id="offlineForecastGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={chartStroke} stopOpacity={0.32} />
                  <stop offset="95%" stopColor={chartStroke} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.22} vertical={false} />
              <XAxis
                dataKey="shortLabel"
                tick={{ fontSize: 10.5, fill: '#64748b' }}
                interval={4}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 10.5, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
                width={56}
                tickFormatter={(v) => {
                  const n = Number(v);
                  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
                  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(0)}M`;
                  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
                  return String(n);
                }}
              />
              <ReferenceLine y={0} stroke="#f43f5e" strokeDasharray="4 4" strokeOpacity={0.65} />
              <Tooltip
                contentStyle={{
                  borderRadius: '12px',
                  border: '1px solid rgba(148,163,184,0.35)',
                  backgroundColor: 'rgba(255,255,255,0.96)',
                  color: '#0f172a',
                  fontSize: '12px',
                  direction: 'rtl',
                  textAlign: 'right',
                }}
                formatter={(value: unknown) => [
                  `${toPersianDigits(Number(value).toLocaleString('en-US'))} ${unitLabel}`,
                  'مانده پیش‌بینی‌شده',
                ]}
                labelFormatter={(lbl, payload) => {
                  const item = payload?.[0]?.payload as { date?: string; chequeEventsCount?: number } | undefined;
                  const evText =
                    item?.chequeEventsCount && item.chequeEventsCount > 0
                      ? ` (${toPersianDigits(item.chequeEventsCount)} سررسید چک)`
                      : '';
                  return `تاریخ ${toPersianDigits(item?.date || String(lbl))}${evText}`;
                }}
              />
              <Area
                type="monotone"
                dataKey="projectedDisplay"
                stroke={chartStroke}
                strokeWidth={2.4}
                fill="url(#offlineForecastGrad)"
                activeDot={{ r: 5, strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </motion.div>

      {/* OPTION 8: Offline Natural-Language Persian Financial Q&A Bento Card (5 cols) */}
      <motion.div
        variants={itemVariants}
        className={`xl:col-span-5 apex-bento-motion-item apex-bento-glass ${glowClass} rounded-2xl p-5 flex flex-col justify-between gap-3.5 overflow-hidden`}
      >
        <div className="relative z-10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-8 h-8 rounded-xl bg-indigo-500/12 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 inline-flex items-center justify-center shrink-0">
                <Brain className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                  پرسش‌وپاسخ عددی آفلاین
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  پاسخ فوری از روی دفاتر محلی بدون نیاز به اینترنت
                </p>
              </div>
            </div>
            <Sparkles className="w-4 h-4 text-indigo-500/70 shrink-0" />
          </div>

          {/* Query Input Form */}
          <form onSubmit={handleAskSubmit} className="relative flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={qaInput}
                onChange={(e) => setQaInput(e.target.value)}
                placeholder="مثلاً: بیشترین بدهکار کیه؟ یا فروش این ماه..."
                className="w-full h-9 pr-8 pl-3 rounded-xl text-xs bg-white/85 dark:bg-slate-950/70 border border-slate-200/90 dark:border-slate-700/80 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
            <button
              type="submit"
              className="h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              <span>بپرس</span>
            </button>
          </form>

          {/* Clickable Quick Prompt Chips */}
          <div className="flex flex-wrap gap-1.5">
            {OFFLINE_QA_SAMPLE_QUESTIONS.map((sample) => {
              const isSelected = activeQuery === sample;
              return (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setQaInput(sample);
                    setActiveQuery(sample);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-2xs'
                      : 'bg-white/75 dark:bg-slate-950/55 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-300 dark:hover:border-indigo-700'
                  }`}
                >
                  {sample}
                </button>
              );
            })}
          </div>

          {/* Instant Offline Answer Panel */}
          <div className="rounded-xl bg-white/75 dark:bg-slate-950/55 border border-slate-200/80 dark:border-slate-800/85 p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                  {qaResult.headline}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {qaResult.summary}
                </p>
              </div>
              {qaResult.primaryMetric && (
                <div className="font-code tabular-nums text-xs sm:text-sm font-extrabold text-indigo-700 dark:text-indigo-300 whitespace-nowrap shrink-0">
                  {qaResult.primaryMetric}
                </div>
              )}
            </div>

            {qaResult.rows.length > 0 && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800/80 pt-1.5">
                {qaResult.rows.map((row, idx) => (
                  <div
                    key={`${row.label}-${idx}`}
                    className="py-1.5 flex items-center justify-between gap-2 text-[11.5px]"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {row.label}
                      </div>
                      {row.sublabel && (
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                          {row.sublabel}
                        </div>
                      )}
                    </div>
                    <span
                      className={`font-code tabular-nums font-bold whitespace-nowrap shrink-0 ${
                        row.tone === 'positive'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : row.tone === 'negative'
                            ? 'text-rose-700 dark:text-rose-400'
                            : row.tone === 'warning'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {row.value}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Direct Jump Footer */}
        {qaResult.navigateTo && (
          <div className="relative z-10 flex items-center justify-between pt-1">
            <span className="text-[10.5px] text-slate-400 dark:text-slate-500">
              پاسخ لحظه‌ای · بدون ارسال داده به سرور
            </span>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  qaResult.navigateTo!.module,
                  qaResult.navigateTo!.intent,
                  qaResult.navigateTo!.subKey
                )
              }
              className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <span>{qaResult.navigateTo.label}</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </motion.div>
    </section>
  );
};
