import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';

export interface FinancialRatioTooltipProps {
  title: string;
  valueLabel: string;
  formula: string;
  benchmark: string;
  interpretation: string;
  tone?: 'healthy' | 'warning' | 'critical' | 'neutral';
  children?: React.ReactNode;
}

const TONE_CLASSES: Record<
  NonNullable<FinancialRatioTooltipProps['tone']>,
  { badge: string; label: string }
> = {
  healthy: {
    badge: 'text-emerald-700 dark:text-emerald-400',
    label: 'وضعیت سالم',
  },
  warning: {
    badge: 'text-amber-700 dark:text-amber-400',
    label: 'نیازمند توجه',
  },
  critical: {
    badge: 'text-rose-700 dark:text-rose-400',
    label: 'هشدار مالی',
  },
  neutral: {
    badge: 'text-slate-600 dark:text-slate-400',
    label: 'شاخص تحلیلی',
  },
};

export const FinancialRatioTooltip: React.FC<FinancialRatioTooltipProps> = ({
  title,
  valueLabel,
  formula,
  benchmark,
  interpretation,
  tone = 'neutral',
  children,
}) => {
  const [open, setOpen] = useState(false);
  const toneMeta = TONE_CLASSES[tone];

  return (
    <span
      className="relative inline-flex items-center gap-1"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-label={`توضیح شاخص ${title}`}
        className="inline-flex items-center justify-center text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors cursor-pointer"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute bottom-full right-0 mb-2 z-50 w-72 p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl text-right space-y-2 pointer-events-none no-print"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-1.5">
            <span className="text-xs font-bold text-slate-900 dark:text-white">{title}</span>
            <span className={`text-[10.5px] font-bold ${toneMeta.badge}`}>{toneMeta.label}</span>
          </div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500 dark:text-slate-400">مقدار فعلی:</span>
            <span className="font-code tabular-nums font-bold text-slate-900 dark:text-slate-100">
              {valueLabel}
            </span>
          </div>
          <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 text-[10.5px] text-slate-600 dark:text-slate-300 leading-relaxed">
            <div className="font-semibold text-slate-700 dark:text-slate-200 mb-0.5">فرمول محاسبه:</div>
            <div>{formula}</div>
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
            {interpretation}
          </div>
          <div className="text-[10.5px] text-slate-400 dark:text-slate-500 pt-0.5 border-t border-slate-100 dark:border-slate-800">
            محدوده استاندارد: {benchmark}
          </div>
        </div>
      )}
    </span>
  );
};
