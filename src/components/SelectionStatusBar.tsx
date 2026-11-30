import React, { useMemo, useState } from 'react';
import { Calculator, Check, Copy } from 'lucide-react';
import { formatMoney, toPersianDigits } from '../lib/format';
import { CurrencyUnit } from '../types/accounting';

interface SelectionStatusBarProps {
  /** Selected numeric values in IRR */
  amounts: number[];
  unit: CurrencyUnit;
  /** Entity label e.g. 'فاکتور', 'سند', 'چک' */
  entityLabel: string;
  /** Optional dark floating-bar styling vs light/dark card footer styling */
  variant?: 'embedded-dark' | 'card-footer';
  className?: string;
}

export const SelectionStatusBar: React.FC<SelectionStatusBarProps> = ({
  amounts,
  unit,
  entityLabel,
  variant = 'card-footer',
  className = '',
}) => {
  const [copied, setCopied] = useState(false);

  const stats = useMemo(() => {
    const count = amounts.length;
    if (count === 0) return null;
    let sum = 0;
    let min = amounts[0];
    let max = amounts[0];
    for (const val of amounts) {
      sum += val;
      if (val < min) min = val;
      if (val > max) max = val;
    }
    const avg = Math.round(sum / count);
    return { count, sum, avg, min, max };
  }, [amounts]);

  if (!stats) return null;

  const handleCopySum = () => {
    try {
      const formatted = formatMoney(stats.sum, unit);
      void navigator.clipboard?.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard restriction
    }
  };

  if (variant === 'embedded-dark') {
    return (
      <div
        className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300 border-t border-slate-700/80 pt-1.5 mt-1 w-full ${className}`}
      >
        <span className="inline-flex items-center gap-1 text-teal-300 font-semibold whitespace-nowrap">
          <Calculator className="w-3 h-3 shrink-0" />
          <span>آمار لحظه‌ای ({toPersianDigits(stats.count)} {entityLabel}):</span>
        </span>
        <span className="font-code tabular-nums whitespace-nowrap">
          جمع:{' '}
          <strong className="text-white">{formatMoney(stats.sum, unit)}</strong>
        </span>
        <span className="text-slate-600" aria-hidden="true">·</span>
        <span className="font-code tabular-nums whitespace-nowrap">
          میانگین:{' '}
          <strong className="text-sky-300">{formatMoney(stats.avg, unit, false)}</strong>
        </span>
        <span className="text-slate-600" aria-hidden="true">·</span>
        <span className="font-code tabular-nums whitespace-nowrap">
          کمینه:{' '}
          <strong className="text-slate-200">{formatMoney(stats.min, unit, false)}</strong>
        </span>
        <span className="text-slate-600" aria-hidden="true">·</span>
        <span className="font-code tabular-nums whitespace-nowrap">
          بیشینه:{' '}
          <strong className="text-emerald-300">{formatMoney(stats.max, unit, false)}</strong>
        </span>
        <button
          type="button"
          onClick={handleCopySum}
          title="کپی جمع مبالغ منتخب"
          className="inline-flex items-center gap-1 text-[10.5px] text-slate-300 hover:text-white transition-colors cursor-pointer mr-auto whitespace-nowrap"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'کپی شد' : 'کپی جمع'}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      className={`px-4 py-2.5 bg-indigo-50/80 dark:bg-indigo-950/40 border-t border-indigo-200/80 dark:border-indigo-900/70 flex flex-wrap items-center justify-between gap-2 text-[11.5px] no-print ${className}`}
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-slate-700 dark:text-slate-200">
        <span className="inline-flex items-center gap-1.5 font-bold text-indigo-800 dark:text-indigo-300 whitespace-nowrap">
          <Calculator className="w-3.5 h-3.5 shrink-0" />
          <span>{toPersianDigits(stats.count)} {entityLabel} منتخب</span>
        </span>
        <span className="font-code tabular-nums whitespace-nowrap">
          مجموع:{' '}
          <strong className="text-slate-950 dark:text-white">{formatMoney(stats.sum, unit)}</strong>
        </span>
        <span className="text-slate-400" aria-hidden="true">·</span>
        <span className="font-code tabular-nums whitespace-nowrap">
          میانگین:{' '}
          <strong className="text-indigo-700 dark:text-indigo-300">{formatMoney(stats.avg, unit, false)}</strong>
        </span>
        <span className="text-slate-400" aria-hidden="true">·</span>
        <span className="font-code tabular-nums whitespace-nowrap">
          کمینه:{' '}
          <strong className="text-slate-700 dark:text-slate-200">{formatMoney(stats.min, unit, false)}</strong>
        </span>
        <span className="text-slate-400" aria-hidden="true">·</span>
        <span className="font-code tabular-nums whitespace-nowrap">
          بیشینه:{' '}
          <strong className="text-emerald-700 dark:text-emerald-400">{formatMoney(stats.max, unit, false)}</strong>
        </span>
      </div>
      <button
        type="button"
        onClick={handleCopySum}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
      >
        {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
        <span>{copied ? 'جمع کپی شد' : 'کپی جمع'}</span>
      </button>
    </div>
  );
};
