import React from 'react';
import { ActiveModule } from '../types/accounting';

interface ModuleSkeletonFallbackProps {
  activeModule?: ActiveModule;
}

/**
 * Unified Shimmer Skeleton Fallback matched to module geometry (Dashboard vs Financial Table Workspace)
 * so transitions between lazy modules feel cohesive and zero-jank.
 */
export const ModuleSkeletonFallback: React.FC<ModuleSkeletonFallbackProps> = ({
  activeModule = 'dashboard',
}) => {
  const isDashboard = activeModule === 'dashboard';

  if (isDashboard) {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="در حال آماده‌سازی داشبورد مالی">
        {/* Top Greeting / Period bar */}
        <div className="flex items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-6 w-52 rounded-lg apex-shimmer" />
            <div className="h-3.5 w-72 rounded-md apex-shimmer" />
          </div>
          <div className="flex items-center gap-2">
            <div className="h-9 w-28 rounded-lg apex-shimmer" />
            <div className="h-9 w-32 rounded-lg apex-shimmer" />
          </div>
        </div>

        {/* 4 Executive KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="h-3.5 w-24 rounded apex-shimmer" />
                <div className="h-5 w-5 rounded-md apex-shimmer" />
              </div>
              <div className="h-7 w-36 rounded-md apex-shimmer" />
              <div className="h-3 w-28 rounded apex-shimmer" />
            </div>
          ))}
        </div>

        {/* Bento Charts & Activity Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="h-4 w-44 rounded apex-shimmer" />
              <div className="h-7 w-32 rounded-lg apex-shimmer" />
            </div>
            <div className="h-56 rounded-lg apex-shimmer" />
          </div>
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3.5">
            <div className="h-4 w-36 rounded apex-shimmer" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-1.5">
                <div className="space-y-1.5 flex-1">
                  <div className="h-3.5 w-3/4 rounded apex-shimmer" />
                  <div className="h-2.5 w-1/2 rounded apex-shimmer" />
                </div>
                <div className="h-4 w-16 rounded apex-shimmer" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" aria-busy="true" aria-label="در حال آماده‌سازی میز کار مالی">
      {/* Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-6 w-64 rounded-lg apex-shimmer" />
          <div className="h-3.5 w-80 rounded-md apex-shimmer" />
        </div>
        <div className="flex items-center gap-2">
          <div className="h-9 w-24 rounded-lg apex-shimmer" />
          <div className="h-9 w-28 rounded-lg apex-shimmer" />
          <div className="h-9 w-32 rounded-lg apex-shimmer" />
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="h-8 w-20 rounded-md apex-shimmer" />
          <div className="h-8 w-20 rounded-md apex-shimmer" />
          <div className="h-8 w-24 rounded-md apex-shimmer" />
        </div>
        <div className="h-9 w-64 rounded-lg apex-shimmer" />
      </div>

      {/* Structured Financial Data Table Skeleton */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 grid grid-cols-6 gap-4">
          <div className="h-3.5 w-16 rounded apex-shimmer" />
          <div className="h-3.5 w-28 rounded apex-shimmer col-span-2" />
          <div className="h-3.5 w-20 rounded apex-shimmer" />
          <div className="h-3.5 w-24 rounded apex-shimmer mr-auto" />
          <div className="h-3.5 w-16 rounded apex-shimmer mr-auto" />
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="px-4 py-3.5 grid grid-cols-6 items-center gap-4">
              <div className="h-3.5 w-16 rounded apex-shimmer" />
              <div className="space-y-1.5 col-span-2">
                <div className="h-3.5 w-4/5 rounded apex-shimmer" />
                <div className="h-2.5 w-1/2 rounded apex-shimmer" />
              </div>
              <div className="h-3.5 w-20 rounded apex-shimmer" />
              <div className="h-3.5 w-24 rounded apex-shimmer mr-auto" />
              <div className="h-6 w-16 rounded-md apex-shimmer mr-auto" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

export const DrawerSkeletonFallback: React.FC = () => (
  <div
    className="fixed inset-y-0 left-0 z-[70] w-full max-w-md bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
    aria-busy="true"
  >
    <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
      <div className="h-5 w-40 rounded apex-shimmer" />
      <div className="h-7 w-7 rounded-lg apex-shimmer" />
    </div>
    <div className="h-20 rounded-xl apex-shimmer" />
    {Array.from({ length: 5 }).map((_, i) => (
      <div key={i} className="h-14 rounded-lg apex-shimmer" />
    ))}
  </div>
);
