import React from 'react';
import { Clock, RotateCcw } from 'lucide-react';
import { CurrencyUnit } from '../types/accounting';
import { formatCompactMoney, toPersianDigits } from '../lib/format';

export type AgingBucketKey = 'all' | '0-30' | '31-60' | '61-90' | '90+';

export interface AgingBucketSummary {
  key: Exclude<AgingBucketKey, 'all'>;
  label: string;
  count: number;
  amount: number;
  tone: 'emerald' | 'amber' | 'orange' | 'rose';
}

export function classifyAgeDays(days: number): Exclude<AgingBucketKey, 'all'> {
  if (days <= 30) return '0-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

interface AgingDrilldownBarProps {
  title: string;
  subtitle?: string;
  buckets: AgingBucketSummary[];
  activeBucket: AgingBucketKey;
  onSelectBucket: (bucket: AgingBucketKey) => void;
  unit: CurrencyUnit;
  itemUnitLabel?: string;
}

const TONE_STYLES: Record<
  AgingBucketSummary['tone'],
  { bar: string; activeBorder: string; text: string }
> = {
  emerald: {
    bar: 'bg-emerald-500',
    activeBorder: 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30',
    text: 'text-emerald-700 dark:text-emerald-400',
  },
  amber: {
    bar: 'bg-amber-500',
    activeBorder: 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30',
    text: 'text-amber-700 dark:text-amber-400',
  },
  orange: {
    bar: 'bg-orange-500',
    activeBorder: 'border-orange-500 bg-orange-50/70 dark:bg-orange-950/30',
    text: 'text-orange-700 dark:text-orange-400',
  },
  rose: {
    bar: 'bg-rose-500',
    activeBorder: 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/30',
    text: 'text-rose-700 dark:text-rose-400',
  },
};

export const AgingDrilldownBar: React.FC<AgingDrilldownBarProps> = ({
  title,
  subtitle,
  buckets,
  activeBucket,
  onSelectBucket,
  unit,
  itemUnitLabel = 'مورد',
}) => {
  const totalAmount = buckets.reduce((s, b) => s + b.amount, 0);
  const totalCount = buckets.reduce((s, b) => s + b.count, 0);

  if (totalCount === 0) return null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5 no-print">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="font-bold text-slate-900 dark:text-white whitespace-nowrap">{title}</span>
          {subtitle && (
            <>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{subtitle}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-slate-500 dark:text-slate-400">
            کل باز:{' '}
            <strong className="font-code tabular-nums text-slate-900 dark:text-white">
              {formatCompactMoney(totalAmount, unit)}
            </strong>{' '}
            ({toPersianDigits(totalCount)} {itemUnitLabel})
          </span>
          {activeBucket !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectBucket('all')}
              className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-400 hover:underline font-semibold cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>نمایش همه بازه‌ها</span>
            </button>
          )}
        </div>
      </div>

      {/* Stacked Proportional Bar */}
      <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
        {buckets.map((b) => {
          const pct = totalAmount > 0 ? (b.amount / totalAmount) * 100 : 0;
          if (pct <= 0) return null;
          const isMuted = activeBucket !== 'all' && activeBucket !== b.key;
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => onSelectBucket(activeBucket === b.key ? 'all' : b.key)}
              title={`${b.label}: ${formatCompactMoney(b.amount, unit)}`}
              style={{ width: `${Math.max(pct, 3)}%` }}
              className={`h-full transition-opacity cursor-pointer ${TONE_STYLES[b.tone].bar} ${
                isMuted ? 'opacity-25' : 'opacity-95 hover:opacity-100'
              }`}
            />
          );
        })}
      </div>

      {/* Interactive Bucket Buttons */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {buckets.map((b) => {
          const active = activeBucket === b.key;
          const pct = totalAmount > 0 ? Math.round((b.amount / totalAmount) * 100) : 0;
          const style = TONE_STYLES[b.tone];
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => onSelectBucket(active ? 'all' : b.key)}
              className={`text-right px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                active
                  ? style.activeBorder
                  : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5 text-[11px]">
                <span className={`font-bold ${style.text}`}>{b.label}</span>
                <span className="font-code tabular-nums text-slate-500 dark:text-slate-400">
                  {toPersianDigits(b.count)} {itemUnitLabel} · {toPersianDigits(pct)}٪
                </span>
              </div>
              <div className="mt-1 font-code tabular-nums text-xs font-bold text-slate-900 dark:text-white">
                {formatCompactMoney(b.amount, unit)}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
