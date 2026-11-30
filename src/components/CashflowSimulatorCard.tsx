import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { diffShamsiDays } from '../lib/chequeAlerts';
import { formatCompactMoney, formatMoney, getTodayShamsi, toPersianDigits } from '../lib/format';

export const CashflowSimulatorCard: React.FC = () => {
  const { trialBalance, cheques, profile } = useAccounting();
  const unit = profile.currencyUnit;

  const [expanded, setExpanded] = useState(false);
  const [collectionRatePct, setCollectionRatePct] = useState(85);
  const [customerDelayDays, setCustomerDelayDays] = useState(7);
  const [plannedOutflowMlnToman, setPlannedOutflowMlnToman] = useState(0);

  const today = getTodayShamsi();

  const simulation = useMemo(() => {
    const currentLiquidIrr = trialBalance
      .filter((r) => r.accountCode.startsWith('101') || r.accountCode.startsWith('102'))
      .reduce((s, r) => s + (r.balanceDebit - r.balanceCredit), 0);

    const plannedOutflowIrr = plannedOutflowMlnToman * 10_000_000; // 1 million Toman = 10,000,000 IRR
    const rateFactor = collectionRatePct / 100;

    // 4 horizons: 15, 30, 45, 60 days
    const horizons = [
      { key: '15d', label: '۱۵ روز آینده', days: 15 },
      { key: '30d', label: '۳۰ روز آینده', days: 30 },
      { key: '45d', label: '۴۵ روز آینده', days: 45 },
      { key: '60d', label: '۶۰ روز آینده', days: 60 },
    ];

    const openCheques = cheques.filter(
      (c) => c.status !== 'cleared' && c.status !== 'cancelled' && c.status !== 'endorsed'
    );

    const points = horizons.map((h) => {
      let expectedInflow = 0;
      let expectedOutflow = 0;

      for (const c of openCheques) {
        const rawDiff = diffShamsiDays(c.dueDate, today);
        if (rawDiff === null) continue;
        // Receivables are delayed by customerDelayDays and scaled by collectionRatePct
        if (c.direction === 'receivable') {
          const effectiveDue = Math.max(0, rawDiff) + customerDelayDays;
          if (effectiveDue <= h.days) {
            expectedInflow += c.amount * rateFactor;
          }
        } else {
          // Payable cheques must be paid on due date
          const effectiveDue = Math.max(0, rawDiff);
          if (effectiveDue <= h.days) {
            expectedOutflow += c.amount;
          }
        }
      }

      // Apply planned bulk purchase outflow starting in the 30-day window
      const extraOutflow = h.days >= 30 ? plannedOutflowIrr : 0;
      const projectedBalance = currentLiquidIrr + expectedInflow - expectedOutflow - extraOutflow;

      return {
        ...h,
        expectedInflow,
        expectedOutflow: expectedOutflow + extraOutflow,
        projectedBalance,
      };
    });

    const minProjected = Math.min(
      currentLiquidIrr,
      ...points.map((p) => p.projectedBalance)
    );
    const maxAbs = Math.max(
      1,
      Math.abs(currentLiquidIrr),
      ...points.map((p) => Math.abs(p.projectedBalance))
    );

    return {
      currentLiquidIrr,
      points,
      day30: points[1],
      day60: points[3],
      minProjected,
      maxAbs,
      hasDeficit: minProjected < 0,
    };
  }, [trialBalance, cheques, today, collectionRatePct, customerDelayDays, plannedOutflowMlnToman]);

  const resetParams = () => {
    setCollectionRatePct(85);
    setCustomerDelayDays(7);
    setPlannedOutflowMlnToman(0);
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-200/80 dark:border-slate-800/80">
        <div className="flex items-center gap-2 min-w-0">
          <Sliders className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
            شبیه‌ساز جریان نقدی ۳۰ و ۶۰ روزه (What-If)
          </span>
          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">·</span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline truncate">
            بررسی اثر نرخ وصول چک‌ها، تأخیر مشتریان و خرید عمده روی نقدینگی
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] shrink-0">
          <span className="text-slate-500 dark:text-slate-400 hidden md:inline">
            پیش‌بینی ۶۰ روزه:{' '}
            <strong
              className={`font-code tabular-nums ${
                simulation.day60.projectedBalance < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {formatCompactMoney(simulation.day60.projectedBalance, unit)}
            </strong>
          </span>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 font-semibold cursor-pointer whitespace-nowrap"
          >
            <span>{expanded ? 'بستن شبیه‌ساز' : 'تنظیم سناریو'}</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-4 text-xs">
          {/* Sliders */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="sim-collection-rate" className="font-semibold text-slate-700 dark:text-slate-300">
                  احتمال وصول چک‌های دریافتی
                </label>
                <span className="font-code tabular-nums font-bold text-indigo-700 dark:text-indigo-400">
                  {toPersianDigits(collectionRatePct)}٪
                </span>
              </div>
              <input
                id="sim-collection-rate"
                type="range"
                min={0}
                max={100}
                step={5}
                value={collectionRatePct}
                onChange={(e) => setCollectionRatePct(Number(e.target.value))}
                className="w-full accent-indigo-600 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>۰٪ (بدبینانه)</span>
                <span>۱۰۰٪ (وصول کامل)</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="sim-delay-days" className="font-semibold text-slate-700 dark:text-slate-300">
                  تأخیر میانگین وصول مشتریان
                </label>
                <span className="font-code tabular-nums font-bold text-amber-700 dark:text-amber-400">
                  {toPersianDigits(customerDelayDays)} روز
                </span>
              </div>
              <input
                id="sim-delay-days"
                type="range"
                min={0}
                max={45}
                step={1}
                value={customerDelayDays}
                onChange={(e) => setCustomerDelayDays(Number(e.target.value))}
                className="w-full accent-amber-500 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>به‌موقع (۰ روز)</span>
                <span>۴۵ روز تأخیر</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="sim-planned-outflow" className="font-semibold text-slate-700 dark:text-slate-300">
                  خرید عمده / پرداخت پیش‌بینی‌شده
                </label>
                <span className="font-code tabular-nums font-bold text-rose-600 dark:text-rose-400">
                  {toPersianDigits(plannedOutflowMlnToman)} میلیون تومان
                </span>
              </div>
              <input
                id="sim-planned-outflow"
                type="range"
                min={0}
                max={500}
                step={10}
                value={plannedOutflowMlnToman}
                onChange={(e) => setPlannedOutflowMlnToman(Number(e.target.value))}
                className="w-full accent-rose-600 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>بدون خرید جدید</span>
                <span>۵۰۰ میلیون تومان</span>
              </div>
            </div>
          </div>

          {/* Horizon KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">موجودی نقد و بانک امروز</div>
              <div className="text-sm font-bold font-code tabular-nums text-slate-900 dark:text-white mt-1">
                {formatMoney(simulation.currentLiquidIrr, unit)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">موجودی شبیه‌سازی‌شده ۳۰ روزه</div>
              <div
                className={`text-sm font-bold font-code tabular-nums mt-1 ${
                  simulation.day30.projectedBalance < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatMoney(simulation.day30.projectedBalance, unit)}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">موجودی شبیه‌سازی‌شده ۶۰ روزه</div>
              <div
                className={`text-sm font-bold font-code tabular-nums mt-1 ${
                  simulation.day60.projectedBalance < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatMoney(simulation.day60.projectedBalance, unit)}
              </div>
            </div>
          </div>

          {/* 4-Step Runway Bars */}
          <div className="space-y-2">
            {simulation.points.map((pt) => {
              const widthPct = Math.min(100, Math.max(4, Math.round((Math.abs(pt.projectedBalance) / simulation.maxAbs) * 100)));
              const isNeg = pt.projectedBalance < 0;
              return (
                <div key={pt.key} className="grid grid-cols-[90px_1fr_140px] items-center gap-3 text-[11px]">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">{pt.label}</span>
                  <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      style={{ width: `${widthPct}%` }}
                      className={`h-full rounded-full transition-all duration-200 ${
                        isNeg ? 'bg-rose-500' : 'bg-emerald-500'
                      }`}
                    />
                  </div>
                  <span
                    className={`text-left font-code tabular-nums font-bold ${
                      isNeg ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {formatCompactMoney(pt.projectedBalance, unit)}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Alert & Reset Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
            <div className="flex items-center gap-1.5">
              {simulation.hasDeficit ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span className="font-semibold text-rose-700 dark:text-rose-400">
                    هشدار کسری نقدینگی: در این سناریو مانده نقد به{' '}
                    {formatCompactMoney(simulation.minProjected, unit)} می‌رسد.
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                    جریان نقدینگی در تمام افق‌های ۶۰ روزه مثبت و ایمن است.
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={resetParams}
              className="inline-flex items-center gap-1 text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>بازنشانی پیش‌فرض</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
