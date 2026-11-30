import React from 'react';
import { Calculator } from 'lucide-react';
import { toPersianDigits } from '../lib/format';

export interface LiveTotalMetric {
  label: string;
  value: string;
  tone?: 'default' | 'positive' | 'negative' | 'warning' | 'accent';
}

interface LiveTableTotalsBarProps {
  filteredCount: number;
  totalCount?: number;
  entityLabel: string;
  metrics: LiveTotalMetric[];
  className?: string;
}

export const LiveTableTotalsBar: React.FC<LiveTableTotalsBarProps> = ({
  filteredCount,
  totalCount,
  entityLabel,
  metrics,
  className = '',
}) => {
  const isFiltered = typeof totalCount === 'number' && totalCount > filteredCount;

  return (
    <div
      className={`border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/75 px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs no-print ${className}`}
    >
      <div className="inline-flex items-center gap-2 text-slate-600 dark:text-slate-400">
        <Calculator className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
        <span className="font-semibold text-slate-800 dark:text-slate-200">جمع زنده فیلتر:</span>
        <span className="font-code tabular-nums">
          {toPersianDigits(filteredCount)}
          {isFiltered ? ` از ${toPersianDigits(totalCount!)}` : ''} {entityLabel}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {metrics.map((m, idx) => {
          const valColor =
            m.tone === 'positive'
              ? 'text-emerald-700 dark:text-emerald-400'
              : m.tone === 'negative'
                ? 'text-rose-600 dark:text-rose-400'
                : m.tone === 'warning'
                  ? 'text-amber-700 dark:text-amber-400'
                  : m.tone === 'accent'
                    ? 'text-teal-700 dark:text-teal-400'
                    : 'text-slate-900 dark:text-white';
          return (
            <React.Fragment key={m.label}>
              {idx > 0 && (
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden sm:inline">
                  ·
                </span>
              )}
              <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">{m.label}:</span>
                <strong className={`font-code tabular-nums font-bold ${valColor}`}>
                  {m.value}
                </strong>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};
