import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Columns3, Pin, RotateCcw } from 'lucide-react';
import { toPersianDigits } from '../lib/format';

export interface TableColumnDef {
  id: string;
  label: string;
  required?: boolean;
  defaultHidden?: boolean;
}

interface StoredColumnPrefs {
  hiddenIds: string[];
  stickyPrimary: boolean;
}

function getStorageKey(tableKey: string): string {
  return `holoo_table_cols_v1_${tableKey}`;
}

export function useTableColumnVisibility(
  tableKey: string,
  columns: TableColumnDef[],
  defaultStickyPrimary = true
) {
  const [prefs, setPrefs] = useState<StoredColumnPrefs>(() => {
    const defaultHidden = columns.filter((c) => c.defaultHidden && !c.required).map((c) => c.id);
    if (typeof window === 'undefined') {
      return { hiddenIds: defaultHidden, stickyPrimary: defaultStickyPrimary };
    }
    try {
      const raw = window.localStorage.getItem(getStorageKey(tableKey));
      if (!raw) return { hiddenIds: defaultHidden, stickyPrimary: defaultStickyPrimary };
      const parsed = JSON.parse(raw) as Partial<StoredColumnPrefs>;
      const validIds = new Set(columns.filter((c) => !c.required).map((c) => c.id));
      const hiddenIds = Array.isArray(parsed.hiddenIds)
        ? parsed.hiddenIds.filter((id): id is string => typeof id === 'string' && validIds.has(id))
        : defaultHidden;
      const stickyPrimary =
        typeof parsed.stickyPrimary === 'boolean' ? parsed.stickyPrimary : defaultStickyPrimary;
      return { hiddenIds, stickyPrimary };
    } catch {
      return { hiddenIds: defaultHidden, stickyPrimary: defaultStickyPrimary };
    }
  });

  const persist = useCallback(
    (next: StoredColumnPrefs) => {
      setPrefs(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(getStorageKey(tableKey), JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
      }
    },
    [tableKey]
  );

  const hiddenSet = new Set(prefs.hiddenIds);

  const isVisible = useCallback(
    (columnId: string) => {
      const def = columns.find((c) => c.id === columnId);
      if (def?.required) return true;
      return !hiddenSet.has(columnId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, prefs.hiddenIds]
  );

  const toggleColumn = useCallback(
    (columnId: string) => {
      const def = columns.find((c) => c.id === columnId);
      if (def?.required) return;
      const nextHidden = prefs.hiddenIds.includes(columnId)
        ? prefs.hiddenIds.filter((id) => id !== columnId)
        : [...prefs.hiddenIds, columnId];
      persist({ ...prefs, hiddenIds: nextHidden });
    },
    [columns, persist, prefs]
  );

  const toggleStickyPrimary = useCallback(() => {
    persist({ ...prefs, stickyPrimary: !prefs.stickyPrimary });
  }, [persist, prefs]);

  const resetColumns = useCallback(() => {
    const defaultHidden = columns.filter((c) => c.defaultHidden && !c.required).map((c) => c.id);
    persist({ hiddenIds: defaultHidden, stickyPrimary: defaultStickyPrimary });
  }, [columns, defaultStickyPrimary, persist]);

  const visibleCount = columns.filter((c) => c.required || !hiddenSet.has(c.id)).length;

  return {
    isVisible,
    toggleColumn,
    stickyPrimary: prefs.stickyPrimary,
    toggleStickyPrimary,
    resetColumns,
    hiddenCount: prefs.hiddenIds.length,
    visibleCount,
  };
}

interface TableColumnCustomizerProps {
  columns: TableColumnDef[];
  isVisible: (id: string) => boolean;
  onToggleColumn: (id: string) => void;
  stickyPrimary: boolean;
  onToggleStickyPrimary: () => void;
  onReset: () => void;
  hiddenCount: number;
  stickyLabel?: string;
}

export const TableColumnCustomizer: React.FC<TableColumnCustomizerProps> = ({
  columns,
  isVisible,
  onToggleColumn,
  stickyPrimary,
  onToggleStickyPrimary,
  onReset,
  hiddenCount,
  stickyLabel = 'ثابت‌ماندن ستون کلیدی هنگام اسکرول افقی',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title="تنظیم نمایش ستون‌ها و ثابت‌ماندن ستون اول"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
          open || hiddenCount > 0
            ? 'border-teal-500/70 bg-teal-50/80 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
        }`}
      >
        <Columns3 className="w-3.5 h-3.5 shrink-0" />
        <span>ستون‌ها</span>
        {hiddenCount > 0 && (
          <span className="font-code text-[10.5px] font-semibold">
            ({toPersianDigits(columns.length - hiddenCount)}/{toPersianDigits(columns.length)})
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="absolute left-0 mt-1.5 w-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-40 overflow-hidden text-right"
          >
            <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                چیدمان ستون‌های جدول
              </span>
              <button
                type="button"
                onClick={onReset}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>پیش‌فرض</span>
              </button>
            </div>

            <div className="p-2 border-b border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={onToggleStickyPrimary}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer ${
                  stickyPrimary
                    ? 'bg-teal-50/80 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 text-right">
                  <Pin className="w-3.5 h-3.5 shrink-0" />
                  <span>{stickyLabel}</span>
                </span>
                <span className="font-code text-[10.5px] font-semibold shrink-0">
                  {stickyPrimary ? 'فعال' : 'خاموش'}
                </span>
              </button>
            </div>

            <div className="max-h-60 overflow-y-auto p-2 space-y-0.5">
              {columns.map((col) => {
                const visible = isVisible(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    disabled={col.required}
                    onClick={() => onToggleColumn(col.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      col.required
                        ? 'opacity-65 cursor-not-allowed text-slate-500 dark:text-slate-400'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200 cursor-pointer'
                    }`}
                  >
                    <span className="truncate">{col.label}</span>
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                        visible
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'border-slate-300 dark:border-slate-600 bg-transparent'
                      }`}
                    >
                      {visible && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
