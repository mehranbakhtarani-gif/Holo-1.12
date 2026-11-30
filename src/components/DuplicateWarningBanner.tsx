import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Eye } from 'lucide-react';
import { CurrencyUnit } from '../types/accounting';
import { DuplicateMatchItem } from '../lib/duplicateDetector';
import { formatMoney, toPersianDigits } from '../lib/format';

interface DuplicateWarningBannerProps {
  matches: DuplicateMatchItem[];
  unit: CurrencyUnit;
  entityLabel: 'سند' | 'فاکتور';
  onInspect?: (id: string) => void;
}

export const DuplicateWarningBanner: React.FC<DuplicateWarningBannerProps> = ({
  matches,
  unit,
  entityLabel,
  onInspect,
}) => {
  return (
    <AnimatePresence>
      {matches.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16 }}
          role="alert"
          className="rounded-xl border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs space-y-2"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="font-bold text-amber-900 dark:text-amber-200">
                هشدار احتمالی {entityLabel} تکراری ({toPersianDigits(matches.length)} مورد مشابه یافت شد)
              </div>
              <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 mt-0.5">
                پیش از ثبت نهایی مطمئن شوید این {entityLabel} پیش‌تر ثبت نشده است (این هشدار مانع ثبت شما نمی‌شود).
              </p>
            </div>
          </div>

          <div className="divide-y divide-amber-200/70 dark:divide-amber-900/60 border-t border-amber-200/70 dark:border-amber-900/60 pt-1.5">
            {matches.map((m) => (
              <div
                key={m.id}
                className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-bold text-slate-900 dark:text-white ml-1.5">
                    {toPersianDigits(m.label)}
                  </span>
                  <span className="text-slate-600 dark:text-slate-300 truncate">
                    {m.sublabel}
                  </span>
                  <span className="text-amber-700 dark:text-amber-400 mr-1.5">
                    · {m.reason}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white">
                    {formatMoney(m.amount, unit)}
                  </span>
                  {onInspect && (
                    <button
                      type="button"
                      onClick={() => onInspect(m.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <Eye className="w-3 h-3" />
                      <span>بررسی</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
