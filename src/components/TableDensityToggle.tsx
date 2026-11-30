import React, { useId } from 'react';
import { motion } from 'framer-motion';
import { Rows3, Rows4, Sparkles } from 'lucide-react';
import {
  getTableVolumeMeta,
  TableDensity,
  useTableDensity,
  useTableVolumeAdaptive,
} from '../lib/accountingUx';
import { toPersianDigits } from '../lib/format';

interface TableDensityToggleProps {
  /** Visual density control style */
  variant?: 'segmented' | 'icon-segmented' | 'header-button';
  /** Optional current row count to show smart data-volume adaptation feedback */
  rowCount?: number;
  /** Optional show inline volume-adaptive toggle button */
  showVolumeAdaptiveToggle?: boolean;
  /** Optional custom className */
  className?: string;
}

const THUMB_SPRING = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 36,
  mass: 0.7,
};

const OPTIONS: { id: TableDensity; label: string; title: string; Icon: typeof Rows3 }[] = [
  {
    id: 'comfortable',
    label: 'راحت',
    title: 'نمای راحت (فاصله و خوانایی استاندارد جداول · Alt+D)',
    Icon: Rows3,
  },
  {
    id: 'compact',
    label: 'فشرده',
    title: 'نمای فشرده حسابداری (نمایش ردیف‌های بیشتر · Alt+D)',
    Icon: Rows4,
  },
];

export const TableDensityToggle: React.FC<TableDensityToggleProps> = ({
  variant = 'segmented',
  rowCount,
  showVolumeAdaptiveToggle = false,
  className = '',
}) => {
  const [density, setDensity] = useTableDensity();
  const [volumeAdaptive, setVolumeAdaptive] = useTableVolumeAdaptive();
  const instanceId = useId();
  const thumbLayoutId = `table-density-thumb-${instanceId}`;

  const volumeMeta = typeof rowCount === 'number' ? getTableVolumeMeta(rowCount) : null;
  const isHighVolumeAutoTightened =
    volumeAdaptive && volumeMeta !== null && volumeMeta.tier === 'high';

  if (variant === 'header-button') {
    const isCompact = density === 'compact';
    return (
      <button
        type="button"
        onClick={() => setDensity(isCompact ? 'comfortable' : 'compact')}
        title={
          isCompact
            ? 'تراکم جداول: فشرده (کلیک برای تغییر به حالت راحت · Alt+D)'
            : 'تراکم جداول: راحت (کلیک برای تغییر به حالت فشرده · Alt+D)'
        }
        aria-label={isCompact ? 'تغییر تراکم جداول به راحت' : 'تغییر تراکم جداول به فشرده'}
        aria-pressed={isCompact}
        className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          isCompact
            ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/70'
            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
        } ${className}`}
      >
        {isCompact ? (
          <Rows4 className="w-[17px] h-[17px] shrink-0" />
        ) : (
          <Rows3 className="w-[17px] h-[17px] shrink-0" />
        )}
        <span className="hidden 2xl:inline">{isCompact ? 'جدول فشرده' : 'جدول راحت'}</span>
      </button>
    );
  }

  return (
    <div className={`inline-flex items-center gap-1.5 shrink-0 ${className}`}>
      <div
        role="group"
        aria-label="تراکم نمایش جداول مالی"
        className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800"
      >
        {OPTIONS.map(({ id, label, title, Icon }) => {
          const active = density === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setDensity(id)}
              title={title}
              aria-pressed={active}
              className={`relative inline-flex items-center gap-1 rounded-md font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                variant === 'icon-segmented'
                  ? 'p-1.5'
                  : 'px-2.5 py-1 text-[11px]'
              } ${
                active
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={thumbLayoutId}
                  transition={THUMB_SPRING}
                  className="absolute inset-0 rounded-md bg-white dark:bg-slate-800 shadow-xs border border-slate-200/70 dark:border-slate-700/80"
                  aria-hidden="true"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1">
                <Icon className="w-3.5 h-3.5 shrink-0" />
                {variant === 'segmented' && <span>{label}</span>}
              </span>
            </button>
          );
        })}
      </div>

      {showVolumeAdaptiveToggle && (
        <button
          type="button"
          onClick={() => setVolumeAdaptive(!volumeAdaptive)}
          aria-pressed={volumeAdaptive}
          title={
            volumeAdaptive
              ? 'تنظیم هوشمند تراکم بر اساس حجم داده فعال است (در جداول بالای ۲۰ ردیف، فاصله و اندازه فونت بهینه می‌شود)'
              : 'تنظیم هوشمند تراکم بر اساس حجم داده غیرفعال است'
          }
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            volumeAdaptive
              ? 'border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
          }`}
        >
          <Sparkles className="w-3 h-3 shrink-0" />
          <span>تطبیق حجم</span>
        </button>
      )}

      {isHighVolumeAutoTightened && typeof rowCount === 'number' && !showVolumeAdaptiveToggle && (
        <span
          title={`به‌دلیل حجم بالای داده (${toPersianDigits(rowCount)} ردیف)، فاصله و فونت جدول به‌صورت خودکار بهینه شده است.`}
          className="hidden lg:inline-flex items-center text-[10.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap font-code tabular-nums"
        >
          · {toPersianDigits(rowCount)} ردیف (پرحجم)
        </span>
      )}
    </div>
  );
};
