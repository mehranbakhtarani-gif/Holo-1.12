import React, { useEffect, useRef, useState } from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import {
  BarChart3,
  BookOpen,
  FileText,
  Landmark,
  LayoutDashboard,
  Package,
  Pin,
  PinOff,
  Plus,
  X,
} from 'lucide-react';
import type { ActiveModule } from '../types/accounting';
import { getBreadcrumbLabel } from '../lib/holooMenuTree';
import { prefetchModule } from '../lib/modulePreloader';
import { FILTER_PILL_SPRING } from '../lib/tableMotion';
import type { TopBarGlassStyle } from '../lib/topBarPreferences';

export interface WorkspaceTabItem {
  id: string;
  module: ActiveModule;
  intent?: string;
  subKey?: string | null;
  label: string;
  pinned?: boolean;
}

const STORAGE_KEY = 'apex_workspace_tabs_v1';
const MAX_OPEN_TABS = 9;

const QUICK_OPEN_TARGETS: Array<{
  label: string;
  module: ActiveModule;
  intent?: string;
  subKey?: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { label: 'داشبورد اجرایی', module: 'dashboard', subKey: 'dashboard', icon: LayoutDashboard },
  { label: 'فاکتور فروش جدید', module: 'invoices', intent: 'new-sale', subKey: 'inv-sale', icon: FileText },
  { label: 'ثبت سند حسابداری', module: 'vouchers', intent: 'new-voucher', subKey: 'voucher-new', icon: BookOpen },
  { label: 'چک و خزانه‌داری', module: 'treasury', intent: 'cheques', subKey: 'tr-cheques', icon: Landmark },
  { label: 'انبار و کاردکس', module: 'inventory', intent: 'kardex', subKey: 'inv-kardex', icon: Package },
  { label: 'گزارش‌ها و تراز', module: 'reports', intent: 'trial', subKey: 'rep-trial', icon: BarChart3 },
];

function makeTabId(module: ActiveModule, subKey?: string | null, intent?: string): string {
  if (subKey && intent && intent.includes(':')) return `${module}:${subKey}:${intent}`;
  if (subKey) return `${module}:${subKey}`;
  if (intent) return `${module}:${intent}`;
  return module;
}

function formatContextualLabel(
  module: ActiveModule,
  subKey?: string | null,
  intent?: string
): string {
  const base = getBreadcrumbLabel(module, subKey ?? null);
  const short = base.includes('—') ? base.split('—').pop()!.trim() : base;
  if (intent?.startsWith('cheque:')) return 'جزئیات چک';
  if (intent?.startsWith('party-ledger:')) return 'دفتر معین شخص';
  return short;
}

function loadInitialTabs(): WorkspaceTabItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.slice(0, MAX_OPEN_TABS);
      }
    }
  } catch {
    // ignore storage read errors
  }
  return [
    {
      id: 'dashboard',
      module: 'dashboard',
      label: 'داشبورد',
      pinned: true,
    },
  ];
}

interface WorkspaceTabsBarProps {
  activeModule: ActiveModule;
  activeSubKey: string | null;
  moduleIntent?: string;
  barGlassStyle?: TopBarGlassStyle;
  hasBelowBar?: boolean;
  onNavigate: (mod: ActiveModule, intent?: string, subKey?: string) => void;
}

export const WorkspaceTabsBar: React.FC<WorkspaceTabsBarProps> = ({
  activeModule,
  activeSubKey,
  moduleIntent,
  barGlassStyle = 'crystal',
  hasBelowBar = true,
  onNavigate,
}) => {
  const [tabs, setTabs] = useState<WorkspaceTabItem[]>(loadInitialTabs);
  const [showNewTabMenu, setShowNewTabMenu] = useState(false);

  // Per-tab scroll restoration cache so switching tabs keeps the accountant's exact scroll depth
  const scrollCacheRef = useRef<Map<string, number>>(new Map());
  const prevTabIdRef = useRef<string | null>(null);

  const activeTabId = makeTabId(activeModule, activeSubKey, moduleIntent);

  // Save outgoing tab scroll position and restore incoming tab scroll position
  useEffect(() => {
    const prevId = prevTabIdRef.current;
    if (prevId && prevId !== activeTabId) {
      scrollCacheRef.current.set(prevId, window.scrollY || 0);
      const savedY = scrollCacheRef.current.get(activeTabId) ?? 0;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
    }
    prevTabIdRef.current = activeTabId;
  }, [activeTabId]);

  // Sync currently active module/subview into the open tab strip
  useEffect(() => {
    const shortLabel = formatContextualLabel(activeModule, activeSubKey, moduleIntent);
    const id = makeTabId(activeModule, activeSubKey, moduleIntent);

    setTabs((prev) => {
      const exists = prev.some((t) => t.id === id);
      if (exists) {
        return prev.map((t) => (t.id === id ? { ...t, label: shortLabel } : t));
      }
      const nextTab: WorkspaceTabItem = {
        id,
        module: activeModule,
        intent: moduleIntent,
        subKey: activeSubKey,
        label: shortLabel,
        pinned: activeModule === 'dashboard',
      };
      const updated = [...prev, nextTab];
      if (updated.length <= MAX_OPEN_TABS) return updated;
      const dropIdx = updated.findIndex((t) => !t.pinned && t.id !== id);
      if (dropIdx !== -1) {
        updated.splice(dropIdx, 1);
      }
      return updated.slice(-MAX_OPEN_TABS);
    });
  }, [activeModule, activeSubKey, moduleIntent]);

  // Persist tab bar across reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tabs));
    } catch {
      // ignore quota errors
    }
  }, [tabs]);

  const handleSelectTab = (tab: WorkspaceTabItem) => {
    scrollCacheRef.current.set(activeTabId, window.scrollY || 0);
    onNavigate(tab.module, tab.intent, tab.subKey ?? undefined);
  };

  const handleCloseTab = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    scrollCacheRef.current.delete(tabId);
    if (tabs.length <= 1) return;
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const next = tabs.filter((t) => t.id !== tabId);
    setTabs(next);
    if (tabId === activeTabId && next.length > 0) {
      const fallback = next[Math.max(0, idx - 1)] || next[0];
      onNavigate(fallback.module, fallback.intent, fallback.subKey ?? undefined);
    }
  };

  const handleTogglePin = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    setTabs((prev) =>
      prev
        .map((t) => (t.id === tabId ? { ...t, pinned: !t.pinned } : t))
        .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
    );
  };

  const handleCloseOthers = () => {
    setTabs((prev) => prev.filter((t) => t.id === activeTabId || t.pinned));
  };

  return (
    <div
      role="tablist"
      aria-label="تب‌های باز فضای کاری"
      data-bar-glass={barGlassStyle}
      className={`no-print mt-0 px-2.5 py-1 flex items-center justify-between gap-2 relative z-20 ${
        hasBelowBar
          ? 'rounded-none border-b border-slate-200/55 dark:border-white/[0.06]'
          : 'rounded-b-2xl'
      }`}
    >
      <div className="flex items-center gap-1 min-w-0 flex-1">
        <LayoutGroup id="workspace-tabs-strip">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar min-w-0 py-0.5">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={0}
                  onMouseEnter={() => prefetchModule(tab.module)}
                  onClick={() => handleSelectTab(tab)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelectTab(tab);
                    }
                  }}
                  className={`group relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11.5px] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isActive
                      ? 'text-slate-900 dark:text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/40 dark:hover:bg-white/[0.07] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="workspace-active-tab-glass"
                      transition={FILTER_PILL_SPRING}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-xl bg-white/75 dark:bg-white/[0.13] backdrop-blur-md border border-white/90 dark:border-white/22 shadow-xs"
                    />
                  )}
                  <span className="relative z-10 max-w-[145px] truncate">{tab.label}</span>
                  <button
                    type="button"
                    onClick={(e) => handleTogglePin(e, tab.id)}
                    title={tab.pinned ? 'برداشتن پین تب' : 'سنجاق کردن تب'}
                    aria-label={tab.pinned ? 'برداشتن پین تب' : 'سنجاق کردن تب'}
                    className={`relative z-10 p-0.5 rounded transition-opacity cursor-pointer ${
                      tab.pinned
                        ? 'text-indigo-600 dark:text-indigo-400 opacity-100'
                        : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.pinned ? <PinOff className="w-2.5 h-2.5" /> : <Pin className="w-2.5 h-2.5" />}
                  </button>
                  {!tab.pinned && tabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => handleCloseTab(e, tab.id)}
                      title="بستن تب"
                      aria-label={`بستن تب ${tab.label}`}
                      className="relative z-10 p-0.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50/80 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </LayoutGroup>

        {/* Quick New Tab Launcher (outside overflow-x-auto so dropdown is never clipped) */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setShowNewTabMenu((prev) => !prev)}
            title="باز کردن تب جدید سریع"
            aria-label="باز کردن تب جدید سریع"
            aria-expanded={showNewTabMenu}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-white/45 dark:hover:bg-white/[0.08] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">تب جدید</span>
          </button>

          {showNewTabMenu && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setShowNewTabMenu(false)}
                aria-hidden="true"
              />
              <div className="absolute right-0 top-full mt-1.5 z-50 w-52 rounded-2xl apex-glass-popover p-1.5 space-y-0.5">
                {QUICK_OPEN_TARGETS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        setShowNewTabMenu(false);
                        scrollCacheRef.current.set(activeTabId, window.scrollY || 0);
                        onNavigate(item.module, item.intent, item.subKey);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white/60 dark:hover:bg-white/[0.08] hover:text-indigo-700 dark:hover:text-indigo-300 transition-colors cursor-pointer text-right"
                    >
                      <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {tabs.filter((t) => !t.pinned && t.id !== activeTabId).length > 1 && (
        <button
          type="button"
          onClick={handleCloseOthers}
          className="text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white whitespace-nowrap shrink-0 px-2 py-1 rounded hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
        >
          بستن سایر تب‌ها
        </button>
      )}
    </div>
  );
};
