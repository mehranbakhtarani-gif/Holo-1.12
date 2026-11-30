import React from 'react';
import { AlertTriangle, RefreshCw, Sparkles, X } from 'lucide-react';
import type { MemoryGuardAssessment } from '../lib/memoryLeakGuard';
import { toPersianDigits } from '../lib/format';

interface ResourcePressureBannerProps {
  assessment: MemoryGuardAssessment;
  visible: boolean;
  onOptimize?: () => void;
  optimizeLabel?: string;
  onDismiss: () => void;
}

/**
 * Clean, zero-noise resource warning banner.
 * Renders nothing during normal operation and only appears when memory pressure
 * or a suspected memory leak trend is detected.
 */
export const ResourcePressureBanner: React.FC<ResourcePressureBannerProps> = ({
  assessment,
  visible,
  onOptimize,
  optimizeLabel = 'بهینه‌سازی نمایش جدول',
  onDismiss,
}) => {
  if (!visible || assessment.severity === 'ok') {
    return null;
  }

  const isCritical = assessment.severity === 'critical';
  const sample = assessment.latestSample;

  return (
    <div
      role="alert"
      className={`no-print rounded-xl border px-4 py-3 text-xs flex flex-col md:flex-row md:items-center justify-between gap-3 ${
        isCritical
          ? 'bg-rose-50/90 dark:bg-rose-950/35 border-rose-300 dark:border-rose-800/80 text-rose-900 dark:text-rose-100'
          : 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-300 dark:border-amber-800/80 text-amber-950 dark:text-amber-100'
      }`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <AlertTriangle
          className={`w-4 h-4 shrink-0 mt-0.5 ${
            isCritical ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
          }`}
        />
        <div className="space-y-1 min-w-0">
          <div className="font-bold leading-5">{assessment.headline}</div>
          <p className="opacity-90 leading-5">{assessment.recommendation}</p>
          {sample && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-code opacity-80 pt-0.5">
              {sample.usedHeapMb !== null && (
                <span>
                  حافظه JS: {toPersianDigits(sample.usedHeapMb)} MB
                  {sample.heapUtilizationPct !== null
                    ? ` (${toPersianDigits(sample.heapUtilizationPct)}٪)`
                    : ''}
                </span>
              )}
              {assessment.heapGrowthMb >= 10 && (
                <span>رشد پیوسته: +{toPersianDigits(assessment.heapGrowthMb)} MB</span>
              )}
              <span>المان DOM: {toPersianDigits(sample.domNodeCount)}</span>
              {sample.renderedRowCount > 0 && (
                <span>ردیف فعال جدول: {toPersianDigits(sample.renderedRowCount)}</span>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {onOptimize && (
          <button
            type="button"
            onClick={onOptimize}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold text-white transition-colors whitespace-nowrap ${
              isCritical
                ? 'bg-rose-700 hover:bg-rose-800'
                : 'bg-amber-700 hover:bg-amber-800'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{optimizeLabel}</span>
          </button>
        )}
        {isCritical && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-700 bg-white dark:bg-slate-900 text-rose-800 dark:text-rose-200 hover:bg-rose-50 dark:hover:bg-rose-950/60 font-semibold whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>بازآوری امن صفحه</span>
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="بستن هشدار مصرف منابع"
          className="p-1.5 rounded-lg opacity-75 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
