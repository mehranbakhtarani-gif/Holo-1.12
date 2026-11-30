import React, { useMemo } from 'react';
import { CalendarClock, RotateCcw } from 'lucide-react';
import { diffShamsiDays } from '../lib/chequeAlerts';
import { formatCompactMoney, toPersianDigits } from '../lib/format';
import { Cheque, CurrencyUnit } from '../types/accounting';

export type ChequeMaturityBucketKey =
  | 'all'
  | 'overdue'
  | 'today'
  | 'week'
  | 'month'
  | 'later';

interface ChequeMaturityTimelineProps {
  cheques: Cheque[];
  unit: CurrencyUnit;
  activeBucket: ChequeMaturityBucketKey;
  onSelectBucket: (bucket: ChequeMaturityBucketKey) => void;
}

export function classifyChequeMaturity(ch: Cheque): Exclude<ChequeMaturityBucketKey, 'all'> | null {
  if (ch.status !== 'in_box' && ch.status !== 'deposited') return null;
  const days = diffShamsiDays(ch.dueDate);
  if (days === null) return null;
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= 7) return 'week';
  if (days <= 30) return 'month';
  return 'later';
}

const BUCKET_META: {
  key: Exclude<ChequeMaturityBucketKey, 'all'>;
  label: string;
  accent: string;
}[] = [
  { key: 'overdue', label: 'سررسیدگذشته', accent: 'text-rose-700 dark:text-rose-400' },
  { key: 'today', label: 'امروز', accent: 'text-amber-700 dark:text-amber-400' },
  { key: 'week', label: '۷ روز آینده', accent: 'text-indigo-700 dark:text-indigo-300' },
  { key: 'month', label: '۸ تا ۳۰ روز', accent: 'text-sky-700 dark:text-sky-300' },
  { key: 'later', label: 'بیش از ۳۰ روز', accent: 'text-slate-600 dark:text-slate-300' },
];

export const ChequeMaturityTimeline: React.FC<ChequeMaturityTimelineProps> = ({
  cheques,
  unit,
  activeBucket,
  onSelectBucket,
}) => {
  const buckets = useMemo(() => {
    const map = new Map<
      Exclude<ChequeMaturityBucketKey, 'all'>,
      { count: number; receivable: number; payable: number }
    >();
    for (const meta of BUCKET_META) {
      map.set(meta.key, { count: 0, receivable: 0, payable: 0 });
    }
    for (const ch of cheques) {
      const bucket = classifyChequeMaturity(ch);
      if (!bucket) continue;
      const cur = map.get(bucket)!;
      cur.count += 1;
      if (ch.direction === 'receivable') cur.receivable += ch.amount;
      else cur.payable += ch.amount;
    }

    let maxVolume = 0;
    for (const v of map.values()) {
      maxVolume = Math.max(maxVolume, v.receivable + v.payable);
    }

    return BUCKET_META.map((meta) => {
      const stat = map.get(meta.key)!;
      const total = stat.receivable + stat.payable;
      const recPct = total > 0 ? Math.round((stat.receivable / total) * 100) : 0;
      const barWidthPct = maxVolume > 0 ? Math.max(total > 0 ? 12 : 0, Math.round((total / maxVolume) * 100)) : 0;
      return {
        ...meta,
        ...stat,
        total,
        recPct,
        barWidthPct,
      };
    });
  }, [cheques]);

  const totalOpenCount = buckets.reduce((s, b) => s + b.count, 0);
  if (totalOpenCount === 0) return null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 no-print">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          <div>
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              محور زمانی سررسید چک‌های باز (دریافتی در برابر پرداختی)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              روی هر بازه کلیک کنید تا جدول چک‌ها همان لحظه فیلتر شود
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
            <span>دریافتی</span>
          </span>
          <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
            <span className="w-2.5 h-2.5 rounded-xs bg-rose-500" />
            <span>پرداختی</span>
          </span>
          {activeBucket !== 'all' && (
            <button
              type="button"
              onClick={() => onSelectBucket('all')}
              className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300 font-semibold hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>نمایش همه</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {buckets.map((b) => {
          const isActive = activeBucket === b.key;
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => onSelectBucket(isActive ? 'all' : b.key)}
              className={`p-2.5 rounded-xl border text-right transition-all cursor-pointer ${
                isActive
                  ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40 ring-1 ring-indigo-500/40'
                  : 'border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px]">
                <span className={`font-bold ${b.accent}`}>{b.label}</span>
                <span className="font-code tabular-nums text-slate-500 dark:text-slate-400">
                  {toPersianDigits(b.count)} فقره
                </span>
              </div>
              <div className="font-code tabular-nums text-xs font-extrabold text-slate-900 dark:text-white mt-1 truncate">
                {b.total > 0 ? formatCompactMoney(b.total, unit) : '—'}
              </div>
              {/* Proportion Bar */}
              <div className="w-full h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden mt-2">
                {b.total > 0 && (
                  <div
                    className="h-full flex overflow-hidden rounded-full"
                    style={{ width: `${b.barWidthPct}%` }}
                  >
                    {b.receivable > 0 && (
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${b.recPct}%` }}
                      />
                    )}
                    {b.payable > 0 && (
                      <div
                        className="h-full bg-rose-500"
                        style={{ width: `${100 - b.recPct}%` }}
                      />
                    )}
                  </div>
                )}
              </div>
              <div className="mt-1.5 flex items-center justify-between text-[10px] font-code tabular-nums text-slate-500 dark:text-slate-400">
                <span className="text-emerald-700 dark:text-emerald-400">
                  +{b.receivable > 0 ? formatCompactMoney(b.receivable, unit) : '۰'}
                </span>
                <span className="text-rose-700 dark:text-rose-400">
                  -{b.payable > 0 ? formatCompactMoney(b.payable, unit) : '۰'}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
