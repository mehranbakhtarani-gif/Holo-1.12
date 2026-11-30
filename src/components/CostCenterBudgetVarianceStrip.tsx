import React, { useMemo } from 'react';
import { AlertTriangle, Building2, CheckCircle2, TrendingUp } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { computeCostCenterPnL } from '../lib/accountingEngine';
import { formatCompactMoney, toPersianDigits } from '../lib/format';

interface CostCenterBudgetVarianceStripProps {
  compact?: boolean;
}

export const CostCenterBudgetVarianceStrip: React.FC<CostCenterBudgetVarianceStripProps> = ({
  compact = false,
}) => {
  const { costCenters, vouchers, profile } = useAccounting();
  const unit = profile.currencyUnit;

  const rows = useMemo(() => {
    const pnl = computeCostCenterPnL(costCenters, vouchers);
    return pnl.map((r) => {
      const cc = r.costCenter;
      const budget = cc.budget ?? 0;
      const actualCost = r.cogs + r.expenses;
      const usagePct = budget > 0 ? Math.round((actualCost / budget) * 100) : 0;
      const variance = budget - actualCost; // positive = remaining, negative = overrun
      const status: 'ok' | 'warning' | 'over' =
        budget <= 0 ? 'ok' : usagePct > 100 ? 'over' : usagePct >= 85 ? 'warning' : 'ok';
      return {
        id: cc.id,
        code: cc.code || '',
        name: cc.name || 'مرکز هزینه',
        budget,
        actualCost,
        usagePct,
        variance,
        status,
      };
    });
  }, [costCenters, vouchers]);

  const totals = useMemo(() => {
    const totalBudget = rows.reduce((s, r) => s + r.budget, 0);
    const totalActual = rows.reduce((s, r) => s + r.actualCost, 0);
    const overCount = rows.filter((r) => r.status === 'over').length;
    const warnCount = rows.filter((r) => r.status === 'warning').length;
    const overallPct = totalBudget > 0 ? Math.round((totalActual / totalBudget) * 100) : 0;
    return { totalBudget, totalActual, overCount, warnCount, overallPct };
  }, [rows]);

  if (rows.length === 0) return null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3.5 no-print">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Building2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="font-bold text-slate-900 dark:text-white whitespace-nowrap">
            پایشگر زنده بودجه در برابر عملکرد مراکز هزینه
          </span>
          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
            مصرف کل: <strong className="font-code tabular-nums text-slate-900 dark:text-white">{toPersianDigits(totals.overallPct)}٪</strong> از{' '}
            <strong className="font-code tabular-nums">{formatCompactMoney(totals.totalBudget, unit)}</strong>
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-semibold">
          {totals.overCount > 0 && (
            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>{toPersianDigits(totals.overCount)} مرکز بالای ۱۰۰٪ بودجه</span>
            </span>
          )}
          {totals.warnCount > 0 && (
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{toPersianDigits(totals.warnCount)} مرکز در آستانه هشدار (۸۵٪+)</span>
            </span>
          )}
          {totals.overCount === 0 && totals.warnCount === 0 && (
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>همه مراکز در محدوده بودجه مصوب</span>
            </span>
          )}
        </div>
      </div>

      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-2' : 'md:grid-cols-2 lg:grid-cols-3'} gap-3`}>
        {rows.map((r) => {
          const barWidth = Math.min(100, Math.max(2, r.usagePct));
          const barColor =
            r.status === 'over'
              ? 'bg-rose-600'
              : r.status === 'warning'
                ? 'bg-amber-500'
                : 'bg-emerald-600';
          const statusLabel =
            r.budget <= 0
              ? 'بدون بودجه مصوب'
              : r.status === 'over'
                ? `عبور ${formatCompactMoney(Math.abs(r.variance), unit)}`
                : r.status === 'warning'
                  ? `آستانه هشدار (${toPersianDigits(r.usagePct)}٪)`
                  : `مانده ${formatCompactMoney(r.variance, unit)}`;

          return (
            <div
              key={r.id}
              className="rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 px-3 py-2.5 space-y-1.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white truncate">
                  <span className="font-code text-indigo-700 dark:text-indigo-400 ml-1">
                    {r.code}
                  </span>
                  {r.name}
                </span>
                <span
                  className={`font-code tabular-nums font-bold shrink-0 ${
                    r.status === 'over'
                      ? 'text-rose-600 dark:text-rose-400'
                      : r.status === 'warning'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  {toPersianDigits(r.usagePct)}٪
                </span>
              </div>

              <div className="relative h-2 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                <div
                  style={{ width: `${barWidth}%` }}
                  className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                />
                {/* 85% Warning Threshold Marker */}
                <div
                  title="آستانه هشدار ۸۵٪"
                  className="absolute top-0 bottom-0 left-[15%] w-px bg-slate-500/50"
                />
              </div>

              <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
                <span className="font-code tabular-nums">
                  عملکرد: {formatCompactMoney(r.actualCost, unit)} / {formatCompactMoney(r.budget, unit)}
                </span>
                <span
                  className={`font-semibold ${
                    r.status === 'over'
                      ? 'text-rose-600 dark:text-rose-400'
                      : r.status === 'warning'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {statusLabel}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
