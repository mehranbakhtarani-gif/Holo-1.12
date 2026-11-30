import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Minus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { parseShamsiDate } from '../lib/chequeAlerts';
import { formatCompactMoney, formatMoney, getTodayShamsi, toPersianDigits } from '../lib/format';

interface PeriodComparisonCardProps {
  fiscalYear?: string;
  includeDrafts?: boolean;
}

const SHAMSI_MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

interface MonthlyStats {
  month: number; // 1..12
  label: string;
  netSales: number;
  purchasesAndCogs: number;
  expenses: number;
  netProfit: number;
  hasActivity: boolean;
}

function renderSparkline(
  values: number[],
  highlightA: number,
  highlightB: number,
  strokeColor: string
) {
  const width = 124;
  const height = 34;
  const pad = 4;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 1);
  const span = max - min || 1;

  const points = values.map((v, idx) => {
    const x =
      values.length <= 1
        ? width / 2
        : pad + (idx / (values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return { x, y, idx };
  });

  const polyline = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dotA = points[highlightA];
  const dotB = points[highlightB];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-[124px] h-[34px] overflow-visible shrink-0"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      {dotB && (
        <circle
          cx={dotB.x}
          cy={dotB.y}
          r="2.4"
          className="fill-slate-400 dark:fill-slate-500"
        />
      )}
      {dotA && (
        <circle
          cx={dotA.x}
          cy={dotA.y}
          r="3.2"
          fill={strokeColor}
          className="stroke-white dark:stroke-slate-900"
          strokeWidth="1.2"
        />
      )}
    </svg>
  );
}

export const PeriodComparisonCard: React.FC<PeriodComparisonCardProps> = ({
  fiscalYear,
  includeDrafts = false,
}) => {
  const { vouchers, invoices, accounts, profile } = useAccounting();
  const unit = profile.currencyUnit;
  const activeFy = fiscalYear || profile?.fiscalYear || '1405';

  const accountCatMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of accounts) {
      map.set(a.code, a.category);
    }
    return map;
  }, [accounts]);

  const monthlySeries = useMemo<MonthlyStats[]>(() => {
    const buckets: MonthlyStats[] = SHAMSI_MONTHS.map((label, idx) => ({
      month: idx + 1,
      label,
      netSales: 0,
      purchasesAndCogs: 0,
      expenses: 0,
      netProfit: 0,
      hasActivity: false,
    }));

    const fyPrefix = `${activeFy}/`;

    for (const v of vouchers) {
      if (!includeDrafts && v.status === 'draft') continue;
      if (v.voucherType === 'opening' || v.voucherType === 'closing') continue;
      if (!v.date || !v.date.startsWith(fyPrefix)) continue;
      const parsed = parseShamsiDate(v.date);
      if (!parsed) continue;
      const bucket = buckets[parsed.month - 1];
      if (!bucket) continue;

      for (const line of v.lines) {
        const cat = accountCatMap.get(line.accountCode);
        const d = Number(line.debit) || 0;
        const c = Number(line.credit) || 0;
        if (cat === 'revenue' || line.accountCode.startsWith('6')) {
          bucket.netSales += c - d;
          bucket.hasActivity = true;
        } else if (cat === 'cogs' || line.accountCode.startsWith('7')) {
          bucket.purchasesAndCogs += d - c;
          bucket.hasActivity = true;
        } else if (cat === 'expense' || line.accountCode.startsWith('8')) {
          bucket.expenses += d - c;
          bucket.hasActivity = true;
        }
      }
    }

    // If a month has purchase invoices without COGS postings yet, incorporate net purchase awareness only when COGS is zero
    const purchaseByMonth = new Array<number>(12).fill(0);
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.invoiceType !== 'purchase') continue;
      if (!inv.date || !inv.date.startsWith(fyPrefix)) continue;
      const parsed = parseShamsiDate(inv.date);
      if (!parsed) continue;
      purchaseByMonth[parsed.month - 1] += Math.max(0, inv.subtotal - inv.discount);
    }

    for (let i = 0; i < 12; i++) {
      const b = buckets[i];
      if (b.purchasesAndCogs === 0 && purchaseByMonth[i] > 0) {
        b.purchasesAndCogs = purchaseByMonth[i];
        b.hasActivity = true;
      }
      b.netProfit = b.netSales - b.purchasesAndCogs - b.expenses;
    }

    return buckets;
  }, [vouchers, invoices, accountCatMap, activeFy, includeDrafts]);

  const defaultCurrentMonth = useMemo(() => {
    const activeMonths = monthlySeries.filter((m) => m.hasActivity);
    if (activeMonths.length > 0) {
      return activeMonths[activeMonths.length - 1].month;
    }
    const todayParsed = parseShamsiDate(getTodayShamsi());
    return todayParsed?.month ?? 8;
  }, [monthlySeries]);

  const [currentMonth, setCurrentMonth] = useState<number>(() => defaultCurrentMonth);
  const [compareMonth, setCompareMonth] = useState<number>(() =>
    defaultCurrentMonth > 1 ? defaultCurrentMonth - 1 : 12
  );

  const cur = monthlySeries[currentMonth - 1] ?? monthlySeries[0];
  const prev = monthlySeries[compareMonth - 1] ?? monthlySeries[0];

  const cards = useMemo(() => {
    const buildDelta = (now: number, before: number) => {
      if (before === 0 && now === 0) return { pct: 0, dir: 'flat' as const };
      if (before === 0) return { pct: 100, dir: now > 0 ? ('up' as const) : ('down' as const) };
      const pct = ((now - before) / Math.abs(before)) * 100;
      const dir = Math.abs(pct) < 0.1 ? ('flat' as const) : pct > 0 ? ('up' as const) : ('down' as const);
      return { pct, dir };
    };

    return [
      {
        id: 'sales',
        label: 'فروش خالص',
        now: cur.netSales,
        before: prev.netSales,
        delta: buildDelta(cur.netSales, prev.netSales),
        series: monthlySeries.map((m) => m.netSales),
        stroke: '#059669',
        higherIsBetter: true,
      },
      {
        id: 'cogs',
        label: 'بهای تمام‌شده و خرید',
        now: cur.purchasesAndCogs,
        before: prev.purchasesAndCogs,
        delta: buildDelta(cur.purchasesAndCogs, prev.purchasesAndCogs),
        series: monthlySeries.map((m) => m.purchasesAndCogs),
        stroke: '#0284c7',
        higherIsBetter: false,
      },
      {
        id: 'expenses',
        label: 'هزینه‌های عملیاتی',
        now: cur.expenses,
        before: prev.expenses,
        delta: buildDelta(cur.expenses, prev.expenses),
        series: monthlySeries.map((m) => m.expenses),
        stroke: '#d97706',
        higherIsBetter: false,
      },
      {
        id: 'profit',
        label: 'سود (زیان) خالص دوره',
        now: cur.netProfit,
        before: prev.netProfit,
        delta: buildDelta(cur.netProfit, prev.netProfit),
        series: monthlySeries.map((m) => m.netProfit),
        stroke: cur.netProfit >= 0 ? '#10b981' : '#e11d48',
        higherIsBetter: true,
      },
    ];
  }, [cur, prev, monthlySeries]);

  const activeRows = useMemo(
    () => monthlySeries.filter((m) => m.hasActivity || m.month === currentMonth || m.month === compareMonth),
    [monthlySeries, currentMonth, compareMonth]
  );

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
      {/* Header & Month Pickers */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
              مقایسه دوره‌ای ماه‌به‌ماه (سال مالی {toPersianDigits(activeFy)})
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              روند درآمد، بهای تمام‌شده، هزینه‌ها و سود خالص بر مبنای اسناد حسابداری
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-semibold">
            <span>ماه مبنا:</span>
            <select
              value={currentMonth}
              onChange={(e) => {
                const next = Number(e.target.value);
                setCurrentMonth(next);
                setCompareMonth(next > 1 ? next - 1 : 12);
              }}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
            >
              {SHAMSI_MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <span className="text-slate-400">در برابر</span>

          <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-semibold">
            <select
              value={compareMonth}
              onChange={(e) => setCompareMonth(Number(e.target.value))}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs font-bold text-slate-900 dark:text-slate-100"
            >
              {SHAMSI_MONTHS.map((m, idx) => (
                <option key={m} value={idx + 1}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* 4 Sparkline Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {cards.map((card) => {
          const isPositiveMove =
            card.delta.dir === 'flat'
              ? null
              : card.higherIsBetter
                ? card.delta.dir === 'up'
                : card.delta.dir === 'down';

          const deltaColor =
            isPositiveMove === null
              ? 'text-slate-500 dark:text-slate-400'
              : isPositiveMove
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400';

          return (
            <div
              key={card.id}
              className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    {card.label}
                  </div>
                  <div className="mt-1 text-base font-extrabold font-code tabular-nums text-slate-900 dark:text-slate-100 truncate">
                    {formatCompactMoney(card.now, unit)}
                  </div>
                </div>
                {renderSparkline(card.series, currentMonth - 1, compareMonth - 1, card.stroke)}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/60 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 font-code tabular-nums truncate">
                  {prev.label}: {formatCompactMoney(card.before, unit)}
                </span>
                <span className={`inline-flex items-center gap-1 font-extrabold font-code tabular-nums whitespace-nowrap ${deltaColor}`}>
                  {card.delta.dir === 'up' ? (
                    <TrendingUp className="w-3.5 h-3.5" />
                  ) : card.delta.dir === 'down' ? (
                    <TrendingDown className="w-3.5 h-3.5" />
                  ) : (
                    <Minus className="w-3.5 h-3.5" />
                  )}
                  {card.delta.dir === 'flat'
                    ? 'بدون تغییر'
                    : `${card.delta.pct > 0 ? '+' : ''}${toPersianDigits(card.delta.pct.toFixed(1))}٪ ${
                        card.delta.dir === 'up' ? 'رشد' : 'کاهش'
                      }`}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Compact Active Months Breakdown Table */}
      {activeRows.length > 0 && (
        <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="py-2 px-3 font-bold">ماه</th>
                <th className="py-2 px-3 font-bold text-left whitespace-nowrap">فروش خالص</th>
                <th className="py-2 px-3 font-bold text-left whitespace-nowrap">بهای تمام‌شده / خرید</th>
                <th className="py-2 px-3 font-bold text-left whitespace-nowrap">هزینه‌های عملیاتی</th>
                <th className="py-2 px-3 font-bold text-left whitespace-nowrap">سود (زیان) خالص</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {activeRows.map((row) => {
                const isSelected = row.month === currentMonth;
                const isCompare = row.month === compareMonth;
                return (
                  <tr
                    key={row.month}
                    onClick={() => setCurrentMonth(row.month)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-bold'
                        : isCompare
                          ? 'bg-slate-50/90 dark:bg-slate-800/50'
                          : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="py-2 px-3 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      <span>{row.label}</span>
                      {isSelected && (
                        <span className="mr-2 text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                          (ماه مبنا)
                        </span>
                      )}
                      {isCompare && !isSelected && (
                        <span className="mr-2 text-[10px] font-semibold text-slate-500">
                          (ماه مقایسه)
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-left font-code tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatMoney(row.netSales, unit, false)}
                    </td>
                    <td className="py-2 px-3 text-left font-code tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatMoney(row.purchasesAndCogs, unit, false)}
                    </td>
                    <td className="py-2 px-3 text-left font-code tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {formatMoney(row.expenses, unit, false)}
                    </td>
                    <td
                      className={`py-2 px-3 text-left font-code tabular-nums font-bold whitespace-nowrap ${
                        row.netProfit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatMoney(row.netProfit, unit, false)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
