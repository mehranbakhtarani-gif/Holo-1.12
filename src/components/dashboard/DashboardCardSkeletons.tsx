import React from 'react';
import type { DashboardWidgetCardId } from '../../lib/dashboardLayout';

/**
 * Geometry-matched Glassmorphic Loading Skeletons for Dashboard Bento Cards.
 * Preserves exact card padding, heights, radii, and grid spans while financial
 * collections are hydrating from IndexedDB / Supabase PostgreSQL to prevent layout shift (CLS).
 */

export const MorningBriefingSkeleton: React.FC = () => (
  <section
    aria-label="در حال بارگذاری خلاصه هوشمند امروز"
    aria-busy="true"
    data-hover-elevate="off"
    className="apex-bento-glass apex-bento-glow-neutral rounded-2xl px-4 py-3.5 overflow-hidden"
  >
    <div className="relative z-10 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
      {/* Greeting & Balance Status Skeleton */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-9 h-9 rounded-xl apex-shimmer shrink-0" />
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="h-4 w-32 rounded-md apex-shimmer" />
            <div className="h-3.5 w-20 rounded-md apex-shimmer" />
            <div className="h-4 w-36 rounded-md apex-shimmer" />
          </div>
          <div className="h-3 w-64 max-w-full rounded apex-shimmer" />
        </div>
      </div>

      {/* 3 Compact Metric Tiles Skeleton */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 shrink-0">
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="px-3 py-2 rounded-xl bg-white/55 dark:bg-slate-950/40 border border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between gap-2.5 min-w-[162px]"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-4 h-4 rounded apex-shimmer shrink-0" />
              <div className="space-y-1.5">
                <div className="h-2.5 w-20 rounded apex-shimmer" />
                <div className="h-3.5 w-24 rounded apex-shimmer" />
              </div>
            </div>
            <div className="w-3.5 h-3.5 rounded apex-shimmer shrink-0" />
          </div>
        ))}
      </div>
    </div>
  </section>
);

export const BentoKpiCardSkeleton: React.FC<{
  showPeriodComparison?: boolean;
}> = ({ showPeriodComparison = false }) => (
  <div
    aria-busy="true"
    data-hover-elevate="off"
    className="relative h-full apex-bento-glass apex-bento-glow-neutral rounded-2xl p-5 pb-3.5 flex flex-col justify-between text-right overflow-hidden select-none"
  >
    {/* Header Row */}
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 space-y-1.5 flex-1">
        <div className="h-3.5 w-28 rounded-md apex-shimmer" />
        <div className="h-3 w-36 rounded apex-shimmer" />
      </div>
      <div className="inline-flex items-center gap-1 -mt-1 -ml-1 shrink-0">
        <div className="h-8 w-8 rounded-lg apex-shimmer opacity-60" />
        <div className="h-8 w-8 rounded-lg apex-shimmer opacity-60" />
      </div>
    </div>

    {/* Big Financial Value + Trend Metadata Row */}
    <div className="mt-3 flex items-baseline justify-between gap-2">
      <div className="flex items-baseline gap-1.5 min-w-0">
        <div className="h-7 sm:h-8 w-36 rounded-lg apex-shimmer" />
        <div className="h-3 w-10 rounded apex-shimmer" />
      </div>
      <div className="h-3.5 w-20 rounded apex-shimmer shrink-0" />
    </div>

    {/* Subtext Line */}
    <div className="mt-1.5 h-3 w-48 max-w-full rounded apex-shimmer" />

    {/* Optional Period-over-Period Row */}
    {showPeriodComparison && (
      <div className="mt-1.5 flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/80">
        <div className="h-3 w-32 rounded apex-shimmer" />
        <div className="h-3 w-12 rounded apex-shimmer" />
      </div>
    )}

    {/* Sparkline Wave Silhouette (exact h-11 = 44px match) */}
    <div className="w-full h-11 mt-3 flex items-end gap-1.5 px-0.5" aria-hidden="true">
      {[34, 48, 42, 62, 55, 74, 68, 86, 78, 92, 82, 96].map((pct, i) => (
        <div
          key={i}
          style={{ height: `${pct}%` }}
          className="flex-1 rounded-t-sm apex-shimmer opacity-70"
        />
      ))}
    </div>
  </div>
);

export const OfflineIntelligenceBentoSkeleton: React.FC = () => (
  <section
    aria-label="در حال بارگذاری پیش‌بینی نقدینگی و پرسش‌وپاسخ مالی"
    aria-busy="true"
    className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch"
  >
    {/* Left Card (7 cols): 30-Day Cashflow Forecast Skeleton */}
    <div
      data-hover-elevate="off"
      className="xl:col-span-7 apex-bento-glass apex-bento-glow-neutral rounded-2xl p-5 flex flex-col justify-between gap-4 overflow-hidden"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 rounded apex-shimmer shrink-0" />
            <div className="h-4 sm:h-5 w-56 max-w-full rounded-md apex-shimmer" />
            <div className="h-4 w-20 rounded-md apex-shimmer" />
          </div>
          <div className="h-3 w-72 max-w-full rounded apex-shimmer" />
        </div>
        <div className="h-4 w-20 rounded apex-shimmer shrink-0" />
      </div>

      {/* 4 Mini Forecast KPI Boxes */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="p-2.5 rounded-xl bg-white/55 dark:bg-slate-950/40 border border-slate-200/70 dark:border-slate-800/80 space-y-1.5"
          >
            <div className="h-2.5 w-20 rounded apex-shimmer" />
            <div className="h-4 w-24 rounded apex-shimmer" />
          </div>
        ))}
      </div>

      {/* Advisory Strip */}
      <div className="px-3.5 py-2.5 rounded-xl bg-white/50 dark:bg-slate-950/35 border border-slate-200/60 dark:border-slate-800/70 flex items-center justify-between gap-2">
        <div className="h-3.5 w-64 max-w-[75%] rounded apex-shimmer" />
        <div className="h-3.5 w-20 rounded apex-shimmer shrink-0" />
      </div>

      {/* Area Chart Skeleton (exact h-52 match) */}
      <div className="h-52 w-full rounded-xl bg-white/40 dark:bg-slate-950/30 border border-slate-200/60 dark:border-slate-800/60 p-4 flex flex-col justify-between">
        <div className="flex-1 flex items-end gap-2">
          {[42, 48, 45, 58, 63, 55, 68, 74, 70, 82, 76, 88, 84, 90].map((h, i) => (
            <div
              key={i}
              style={{ height: `${h}%` }}
              className="flex-1 rounded-t-md apex-shimmer opacity-65"
            />
          ))}
        </div>
        <div className="flex items-center justify-between pt-2.5 border-t border-slate-200/50 dark:border-slate-800/60">
          {[0, 1, 2, 3, 4, 5].map((tick) => (
            <div key={tick} className="h-2.5 w-9 rounded apex-shimmer" />
          ))}
        </div>
      </div>
    </div>

    {/* Right Card (5 cols): Offline Persian Q&A Skeleton */}
    <div
      data-hover-elevate="off"
      className="xl:col-span-5 apex-bento-glass apex-bento-glow-neutral rounded-2xl p-5 flex flex-col justify-between gap-3.5 overflow-hidden"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl apex-shimmer shrink-0" />
            <div className="space-y-1.5">
              <div className="h-4 w-40 rounded-md apex-shimmer" />
              <div className="h-3 w-48 rounded apex-shimmer" />
            </div>
          </div>
        </div>

        {/* Search Input Skeleton */}
        <div className="h-10 w-full rounded-xl apex-shimmer" />

        {/* Sample Prompt Buttons Row */}
        <div className="flex flex-wrap gap-1.5">
          {[88, 108, 96, 118].map((w, idx) => (
            <div
              key={idx}
              style={{ width: `${w}px` }}
              className="h-6 rounded-lg apex-shimmer opacity-75"
            />
          ))}
        </div>
      </div>

      {/* Answer Card Area */}
      <div className="flex-1 min-h-[172px] rounded-xl bg-white/55 dark:bg-slate-950/40 border border-slate-200/70 dark:border-slate-800/80 p-4 flex flex-col justify-between gap-3">
        <div className="space-y-2">
          <div className="h-3.5 w-32 rounded apex-shimmer" />
          <div className="h-6 w-44 rounded-lg apex-shimmer" />
          <div className="h-3 w-full rounded apex-shimmer" />
          <div className="h-3 w-4/5 rounded apex-shimmer" />
        </div>
        <div className="flex items-center justify-between pt-2 border-t border-slate-200/60 dark:border-slate-800/70">
          <div className="h-3 w-28 rounded apex-shimmer" />
          <div className="h-7 w-24 rounded-lg apex-shimmer" />
        </div>
      </div>
    </div>
  </section>
);

export const FinancialRatiosStripSkeleton: React.FC = () => (
  <div
    aria-busy="true"
    data-hover-elevate="off"
    className="apex-bento-glass apex-bento-glow-neutral rounded-2xl px-4 py-3 grid grid-cols-2 lg:grid-cols-4 gap-3 overflow-hidden"
  >
    {[0, 1, 2, 3].map((idx) => (
      <div key={idx} className="flex flex-col gap-1.5 py-0.5">
        <div className="h-3 w-28 rounded apex-shimmer" />
        <div className="h-4 w-16 rounded-md apex-shimmer" />
      </div>
    ))}
  </div>
);

export const DashboardCompactStripSkeleton: React.FC<{
  rows?: number;
}> = ({ rows = 1 }) => (
  <div
    aria-busy="true"
    data-hover-elevate="off"
    className="apex-bento-glass apex-bento-glow-neutral rounded-2xl p-4 sm:p-5 space-y-3 overflow-hidden"
  >
    <div className="flex items-center justify-between gap-3">
      <div className="space-y-1.5">
        <div className="h-4 w-44 rounded-md apex-shimmer" />
        <div className="h-3 w-64 max-w-full rounded apex-shimmer" />
      </div>
      <div className="h-8 w-24 rounded-xl apex-shimmer shrink-0" />
    </div>
    {rows > 0 && (
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {Array.from({ length: Math.min(rows * 3, 3) }).map((_, i) => (
          <div
            key={i}
            className="p-3 rounded-xl bg-white/55 dark:bg-slate-950/40 border border-slate-200/70 dark:border-slate-800/80 space-y-2"
          >
            <div className="flex items-center justify-between">
              <div className="h-3 w-24 rounded apex-shimmer" />
              <div className="h-3 w-12 rounded apex-shimmer" />
            </div>
            <div className="h-5 w-32 rounded-md apex-shimmer" />
          </div>
        ))}
      </div>
    )}
  </div>
);

export const BentoWidgetCardSkeleton: React.FC<{
  widgetId: DashboardWidgetCardId;
  colSpanClass: string;
}> = ({ widgetId, colSpanClass }) => {
  if (widgetId === 'recent_invoices') {
    return (
      <div className={`${colSpanClass} flex flex-col min-w-0`}>
        <div
          aria-busy="true"
          data-hover-elevate="off"
          className="h-full apex-bento-glass apex-bento-glow-neutral rounded-2xl overflow-hidden flex flex-col"
        >
          <div className="p-5 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-3">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="h-4 sm:h-5 w-40 rounded-md apex-shimmer" />
              <div className="h-3 w-56 max-w-full rounded apex-shimmer" />
            </div>
            <div className="h-4 w-20 rounded apex-shimmer shrink-0" />
          </div>

          <div className="hidden sm:block flex-1">
            <div className="bg-slate-50/70 dark:bg-slate-950/50 border-b border-slate-100 dark:border-slate-800/80 py-3.5 px-5 grid grid-cols-5 gap-4">
              {[72, 110, 64, 84, 70].map((w, idx) => (
                <div key={idx} style={{ width: `${w}px` }} className="h-3 rounded apex-shimmer" />
              ))}
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {[0, 1, 2, 3, 4].map((row) => (
                <div key={row} className="py-3.5 px-5 grid grid-cols-5 gap-4 items-center">
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-20 rounded apex-shimmer" />
                    <div className="h-2.5 w-16 rounded apex-shimmer opacity-70" />
                  </div>
                  <div className="h-3.5 w-28 rounded apex-shimmer" />
                  <div className="h-3 w-16 rounded apex-shimmer" />
                  <div className="h-4 w-24 rounded apex-shimmer" />
                  <div className="h-3.5 w-20 rounded apex-shimmer" />
                </div>
              ))}
            </div>
          </div>

          <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800/80">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="h-4 w-32 rounded apex-shimmer" />
                  <div className="h-3 w-16 rounded apex-shimmer" />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3 w-24 rounded apex-shimmer" />
                  <div className="h-4 w-28 rounded apex-shimmer" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (widgetId === 'quick_actions') {
    return (
      <div className={`${colSpanClass} flex flex-col min-w-0`}>
        <div
          aria-busy="true"
          data-hover-elevate="off"
          className="h-full apex-bento-glass apex-bento-glow-neutral rounded-2xl p-5 flex flex-col justify-between gap-4 overflow-hidden"
        >
          <div>
            <div className="space-y-1.5 mb-4">
              <div className="h-4 sm:h-5 w-28 rounded-md apex-shimmer" />
              <div className="h-3 w-52 max-w-full rounded apex-shimmer" />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {[0, 1, 2, 3].map((tile) => (
                <div
                  key={tile}
                  className="p-3.5 min-h-[78px] rounded-xl bg-slate-50/80 dark:bg-slate-950/50 border border-slate-200/70 dark:border-slate-800/80 flex flex-col justify-between"
                >
                  <div className="w-4 h-4 rounded apex-shimmer mb-2" />
                  <div className="space-y-1.5">
                    <div className="h-3.5 w-24 rounded apex-shimmer" />
                    <div className="h-2.5 w-20 rounded apex-shimmer opacity-75" />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="w-full p-4 rounded-xl bg-white/55 dark:bg-slate-950/40 border border-slate-200/70 dark:border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="h-3.5 w-36 rounded apex-shimmer" />
              <div className="h-3.5 w-12 rounded apex-shimmer" />
            </div>
            <div className="h-3 w-full rounded apex-shimmer" />
            <div className="h-3 w-3/4 rounded apex-shimmer" />
          </div>
        </div>
      </div>
    );
  }

  if (widgetId === 'liquidity_pulse') {
    return (
      <div className={`${colSpanClass} flex flex-col min-w-0`}>
        <div
          aria-busy="true"
          data-hover-elevate="off"
          className="h-full apex-bento-glass apex-bento-glow-neutral rounded-2xl p-5 flex flex-col justify-between overflow-hidden"
        >
          <div className="flex items-start justify-between gap-2 mb-4">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="h-4 sm:h-5 w-36 rounded-md apex-shimmer" />
              <div className="h-3 w-52 max-w-full rounded apex-shimmer" />
            </div>
            <div className="h-4 w-32 rounded apex-shimmer shrink-0" />
          </div>

          {/* Exact h-56 (224px) chart body match */}
          <div className="h-56 w-full rounded-xl bg-white/40 dark:bg-slate-950/30 border border-slate-200/60 dark:border-slate-800/60 p-4 flex flex-col justify-between">
            <div className="flex-1 flex items-end gap-2.5">
              {[38, 52, 47, 64, 59, 76, 71, 88, 80, 94].map((h, idx) => (
                <div
                  key={idx}
                  style={{ height: `${h}%` }}
                  className="flex-1 rounded-t-md apex-shimmer opacity-70"
                />
              ))}
            </div>
            <div className="flex items-center justify-between pt-2.5 border-t border-slate-200/50 dark:border-slate-800/60">
              {[0, 1, 2, 3, 4, 5].map((tick) => (
                <div key={tick} className="h-2.5 w-10 rounded apex-shimmer" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // urgent_cheques
  return (
    <div className={`${colSpanClass} flex flex-col min-w-0`}>
      <div
        aria-busy="true"
        data-hover-elevate="off"
        className="h-full apex-bento-glass apex-bento-glow-neutral rounded-2xl p-5 flex flex-col justify-between gap-4 overflow-hidden"
      >
        <div>
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="space-y-1.5 min-w-0 flex-1">
              <div className="h-4 sm:h-5 w-40 rounded-md apex-shimmer" />
              <div className="h-3 w-44 rounded apex-shimmer" />
            </div>
            <div className="h-4 w-20 rounded apex-shimmer shrink-0" />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-b border-slate-100 dark:border-slate-800/80">
            {[0, 1, 2, 3].map((row) => (
              <div key={row} className="py-2.5 flex items-center justify-between gap-2">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="h-3.5 w-32 rounded apex-shimmer" />
                  <div className="h-2.5 w-40 rounded apex-shimmer opacity-75" />
                </div>
                <div className="h-4 w-20 rounded apex-shimmer shrink-0" />
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="h-3.5 w-28 rounded apex-shimmer" />
          <div className="h-3.5 w-28 rounded apex-shimmer" />
        </div>
      </div>
    </div>
  );
};
