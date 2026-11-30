import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  Clock,
  Home,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { ActiveModule } from '../types/accounting';
import { HOLOO_MENU_TREE, findGroupIdForModule } from '../lib/holooMenuTree';
import type { TopBarGlassStyle } from '../lib/topBarPreferences';
import { TableDensityToggle } from './TableDensityToggle';

export interface VisitedNavEntry {
  module: ActiveModule;
  intent?: string;
  subKey?: string | null;
  label: string;
}

interface SmartBreadcrumbBarProps {
  activeModule: ActiveModule;
  activeSubKey: string | null;
  moduleIntent?: string;
  history: VisitedNavEntry[];
  barGlassStyle?: TopBarGlassStyle;
  onNavigate: (mod: ActiveModule, intent?: string, subKey?: string) => void;
  onGoBack: () => void;
  canGoBack: boolean;
  zenTableMode?: boolean;
  onToggleZenTableMode?: () => void;
}

export const SmartBreadcrumbBar: React.FC<SmartBreadcrumbBarProps> = ({
  activeModule,
  activeSubKey,
  moduleIntent,
  history,
  barGlassStyle = 'crystal',
  onNavigate,
  onGoBack,
  canGoBack,
  zenTableMode = false,
  onToggleZenTableMode,
}) => {
  const [openMenu, setOpenMenu] = useState<'group' | 'recent' | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [openMenu]);

  const currentGroup = useMemo(() => {
    const groupId = findGroupIdForModule(activeModule, moduleIntent);
    return HOLOO_MENU_TREE.find((g) => g.id === groupId) ?? HOLOO_MENU_TREE[0];
  }, [activeModule, moduleIntent]);

  const currentSubItem = useMemo(() => {
    if (!currentGroup?.items) return null;
    if (activeSubKey) {
      const exact = currentGroup.items.find((it) => it.key === activeSubKey);
      if (exact) return exact;
    }
    return (
      currentGroup.items.find((it) => it.module === activeModule && it.intent === moduleIntent) ??
      currentGroup.items.find((it) => it.module === activeModule) ??
      null
    );
  }, [currentGroup, activeModule, activeSubKey, moduleIntent]);

  const recentEntries = useMemo(() => {
    return history.slice(0, 6);
  }, [history]);

  return (
    <div
      ref={barRef}
      data-tour="breadcrumb-bar"
      data-bar-glass={barGlassStyle}
      className="mt-0 px-3 py-1.5 rounded-b-2xl bg-slate-900/[0.025] dark:bg-white/[0.025] flex items-center justify-between gap-2 text-[11.5px] no-print relative z-10"
    >
      {/* Breadcrumb Trail with Quick Jump Dropdown */}
      <nav aria-label="مسیر صفحه" className="flex items-center gap-1 min-w-0">
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeModule === 'dashboard'
              ? 'text-indigo-700 dark:text-indigo-300 font-semibold'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06]'
          }`}
        >
          <Home className="w-3.5 h-3.5 shrink-0" />
          <span>خانه</span>
        </button>

        {activeModule !== 'dashboard' && currentGroup && (
          <>
            <ChevronLeft className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'group' ? null : 'group'))}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] font-medium whitespace-nowrap cursor-pointer"
              >
                <span>{currentGroup.label}</span>
                {currentGroup.items && currentGroup.items.length > 0 && (
                  <ChevronDown className="w-3 h-3 opacity-70" />
                )}
              </button>

              {openMenu === 'group' && currentGroup.items && currentGroup.items.length > 0 && (
                <div className="absolute right-0 top-full mt-1.5 z-50 min-w-[215px] rounded-2xl apex-glass-popover p-1.5 text-right">
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold text-slate-400 border-b border-slate-100 dark:border-slate-800 mb-1">
                    پرش سریع در {currentGroup.label}
                  </div>
                  {currentGroup.items.map((item) => {
                    const isActive = currentSubItem?.key === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          onNavigate(item.module, item.intent, item.key);
                          setOpenMenu(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="truncate">{item.label}</span>
                        {item.shortcut && (
                          <span className="font-code text-[10px] text-slate-400 shrink-0">
                            {item.shortcut}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {currentSubItem && (
              <>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
                <span className="px-1.5 py-0.5 font-semibold text-slate-900 dark:text-white truncate">
                  {currentSubItem.label}
                </span>
              </>
            )}
          </>
        )}
      </nav>

      {/* Right Utility Actions: Back + Recent Visits + Density + Full-Width Table Mode */}
      <div className="flex items-center gap-1.5 shrink-0">
        {canGoBack && (
          <button
            type="button"
            onClick={onGoBack}
            title="بازگشت به صفحه قبلی"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">بازگشت</span>
          </button>
        )}

        {recentEntries.length > 1 && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'recent' ? null : 'recent'))}
              title="بازدیدهای اخیر"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">بازدیدهای اخیر</span>
              <ChevronDown className="w-3 h-3 opacity-70" />
            </button>

            {openMenu === 'recent' && (
              <div className="absolute left-0 top-full mt-1.5 z-50 min-w-[225px] rounded-2xl apex-glass-popover p-1.5 text-right">
                <div className="px-2.5 py-1 text-[10.5px] font-semibold text-slate-400 border-b border-slate-100 dark:border-slate-800 mb-1">
                  آخرین بخش‌های دیده‌شده
                </div>
                {recentEntries.map((entry, idx) => (
                  <button
                    key={`${entry.module}-${entry.subKey || ''}-${idx}`}
                    type="button"
                    onClick={() => {
                      onNavigate(entry.module, entry.intent, entry.subKey ?? undefined);
                      setOpenMenu(null);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] transition-colors cursor-pointer ${
                      idx === 0
                        ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 font-semibold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate">{entry.label}</span>
                    {idx === 0 && (
                      <span className="text-[10px] text-teal-600 dark:text-teal-400 shrink-0">
                        فعلی
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <span
          aria-hidden="true"
          className="hidden sm:inline-block h-3.5 w-px bg-slate-300/70 dark:bg-white/10"
        />

        {/* Quick Global Table Density Switcher */}
        <TableDensityToggle variant="icon-segmented" />

        {/* Full-Width / Zen Table Mode (Desktop lg+) */}
        {onToggleZenTableMode && (
          <button
            type="button"
            onClick={onToggleZenTableMode}
            aria-pressed={zenTableMode}
            aria-label={zenTableMode ? 'خروج از حالت تمام‌عرض جداول' : 'حالت تمام‌عرض جداول'}
            title={
              zenTableMode
                ? 'بازگردانی منوی کناری و عرض استاندارد (Alt+F)'
                : 'حالت تمام‌عرض جداول و مخفی‌سازی موقت منوی کناری (Alt+F)'
            }
            className={`hidden lg:inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              zenTableMode
                ? 'bg-teal-600/12 border-teal-500/40 text-teal-800 dark:text-teal-300 font-semibold'
                : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06]'
            }`}
          >
            {zenTableMode ? (
              <Minimize2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden xl:inline">تمام‌عرض</span>
          </button>
        )}
      </div>
    </div>
  );
};
