import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChartHorizontal,
  Calculator,
  Check,
  Copy,
  Crosshair,
  Flame,
  Grid,
  Maximize2,
  Minimize2,
  RotateCcw,
  Rows3,
  X,
} from 'lucide-react';
import { normalizeDigitsToAscii, toPersianDigits } from '../lib/format';

export interface TableVisualPreferences {
  gridlines: boolean;
  zebra: boolean;
  crosshair: boolean;
  heatmap: boolean;
  dataBars: boolean;
}

const VISUAL_PREFS_KEY = 'apex_table_visuals_v1';
const VISUAL_PREFS_EVENT = 'apex:table-visuals-change';

const DEFAULT_VISUAL_PREFS: TableVisualPreferences = {
  gridlines: false,
  zebra: true,
  crosshair: true,
  heatmap: false,
  dataBars: false,
};

export function loadTableVisualPrefs(): TableVisualPreferences {
  if (typeof window === 'undefined') return DEFAULT_VISUAL_PREFS;
  try {
    const raw = window.localStorage.getItem(VISUAL_PREFS_KEY);
    if (!raw) return DEFAULT_VISUAL_PREFS;
    const parsed = JSON.parse(raw) as Partial<TableVisualPreferences>;
    return {
      gridlines: typeof parsed.gridlines === 'boolean' ? parsed.gridlines : DEFAULT_VISUAL_PREFS.gridlines,
      zebra: typeof parsed.zebra === 'boolean' ? parsed.zebra : DEFAULT_VISUAL_PREFS.zebra,
      crosshair: typeof parsed.crosshair === 'boolean' ? parsed.crosshair : DEFAULT_VISUAL_PREFS.crosshair,
      heatmap: typeof parsed.heatmap === 'boolean' ? parsed.heatmap : DEFAULT_VISUAL_PREFS.heatmap,
      dataBars: typeof parsed.dataBars === 'boolean' ? parsed.dataBars : DEFAULT_VISUAL_PREFS.dataBars,
    };
  } catch {
    return DEFAULT_VISUAL_PREFS;
  }
}

export function applyTableVisualPrefsToDom(prefs: TableVisualPreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.tableGridlines = prefs.gridlines ? 'on' : 'off';
  root.dataset.tableZebra = prefs.zebra ? 'on' : 'off';
  root.dataset.tableCrosshair = prefs.crosshair ? 'on' : 'off';
  root.dataset.tableHeatmap = prefs.heatmap ? 'on' : 'off';
  root.dataset.tableDatabars = prefs.dataBars ? 'on' : 'off';
}

export function saveTableVisualPrefs(prefs: TableVisualPreferences): void {
  applyTableVisualPrefsToDom(prefs);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VISUAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent(VISUAL_PREFS_EVENT, { detail: prefs }));
}

export function useTableVisualPrefs(): [
  TableVisualPreferences,
  (patch: Partial<TableVisualPreferences>) => void
] {
  const [prefs, setPrefs] = useState<TableVisualPreferences>(loadTableVisualPrefs);

  useEffect(() => {
    applyTableVisualPrefsToDom(prefs);
  }, [prefs]);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<TableVisualPreferences>).detail;
      if (next) setPrefs(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === VISUAL_PREFS_KEY) {
        const next = loadTableVisualPrefs();
        applyTableVisualPrefsToDom(next);
        setPrefs(next);
      }
    };
    window.addEventListener(VISUAL_PREFS_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(VISUAL_PREFS_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const updatePrefs = useCallback(
    (patch: Partial<TableVisualPreferences>) => {
      const next = { ...loadTableVisualPrefs(), ...patch };
      setPrefs(next);
      saveTableVisualPrefs(next);
    },
    []
  );

  return [prefs, updatePrefs];
}

/**
 * Mount once at app root:
 * 1. Syncs HTML attributes for Excel Gridlines, Zebra Striping, and Crosshair Highlight.
 * 2. Provides zero-React-render delegated column crosshair highlight across all financial tables.
 */
export function useGlobalTableCrosshairEngine(): void {
  const [prefs] = useTableVisualPrefs();

  useEffect(() => {
    applyTableVisualPrefsToDom(prefs);
  }, [prefs]);

  useEffect(() => {
    if (!prefs.crosshair) return;

    let activeTable: HTMLTableElement | null = null;
    let activeColIdx = -1;
    let highlightedCells: Element[] = [];

    const clearHighlight = () => {
      for (let i = 0; i < highlightedCells.length; i++) {
        highlightedCells[i].classList.remove('apex-col-hover');
      }
      highlightedCells = [];
      activeColIdx = -1;
      activeTable = null;
    };

    const onPointerOver = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const cell = target?.closest('td, th') as HTMLTableCellElement | null;
      if (!cell) {
        if (highlightedCells.length > 0) clearHighlight();
        return;
      }
      const table = cell.closest('table') as HTMLTableElement | null;
      if (!table || table.classList.contains('no-crosshair')) {
        if (highlightedCells.length > 0) clearHighlight();
        return;
      }
      // Skip spacer rows or full-width colspan rows
      if (cell.colSpan > 1) {
        if (highlightedCells.length > 0) clearHighlight();
        return;
      }
      const colIdx = cell.cellIndex;
      if (table === activeTable && colIdx === activeColIdx) return;

      clearHighlight();
      activeTable = table;
      activeColIdx = colIdx;

      const rows = table.rows;
      const nextCells: Element[] = [];
      // Cap iteration to visible virtualized rows (~120 max) for O(visible) microsecond speed
      const limit = Math.min(rows.length, 150);
      for (let r = 0; r < limit; r++) {
        const row = rows[r];
        const c = row.cells[colIdx];
        if (c && c.colSpan === 1) {
          c.classList.add('apex-col-hover');
          nextCells.push(c);
        }
      }
      highlightedCells = nextCells;
    };

    const onPointerLeaveDoc = () => {
      if (highlightedCells.length > 0) clearHighlight();
    };

    document.addEventListener('pointerover', onPointerOver, { passive: true });
    document.addEventListener('pointerleave', onPointerLeaveDoc, { passive: true });
    return () => {
      clearHighlight();
      document.removeEventListener('pointerover', onPointerOver);
      document.removeEventListener('pointerleave', onPointerLeaveDoc);
    };
  }, [prefs.crosshair]);
}

function getColumnWidthsStorageKey(tableKey: string): string {
  return `apex_col_widths_v1_${tableKey}`;
}

function loadSavedColumnWidths(tableKey: string): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(getColumnWidthsStorageKey(tableKey));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 48 && v <= 900) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveColumnWidths(tableKey: string, widths: Record<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getColumnWidthsStorageKey(tableKey), JSON.stringify(widths));
  } catch {
    // ignore quota errors
  }
}

interface TableFocusWrapperProps {
  /** Unique persistence key for column resize widths */
  tableKey: string;
  /** Title shown in Fullscreen Table Focus mode bar */
  title: string;
  /** Optional subtitle/count text shown beside title */
  subtitle?: string;
  /** Optional extra right-side controls injected into the toolbar (e.g., Card/Table switcher) */
  toolbarExtra?: React.ReactNode;
  /** Optional floating sticky summary footer pinned to bottom while scrolling */
  stickySummary?: React.ReactNode;
  /** Disable column resizing when rendering non-table Card mode */
  disableResize?: boolean;
  /** Wrapper card className */
  className?: string;
  children: React.ReactNode;
}

/**
 * Reusable Table Workspace Enhancer providing:
 * - Option 3: Fullscreen Table Focus Mode (hides sidebar/top cards, Esc to exit)
 * - Option 4: RTL Mouse-Drag Resizable Columns with localStorage persistence & reset
 * - Option 7: Excel Gridlines, Zebra Striping, and Row+Column Crosshair toggles
 */
export const TableFocusWrapper: React.FC<TableFocusWrapperProps> = ({
  tableKey,
  title,
  subtitle,
  toolbarExtra,
  stickySummary,
  disableResize = false,
  className = '',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hasCustomWidths, setHasCustomWidths] = useState(
    () => Object.keys(loadSavedColumnWidths(tableKey)).length > 0
  );
  const [visualPrefs, updateVisualPrefs] = useTableVisualPrefs();
  const [cellSelectMode, setCellSelectMode] = useState(false);
  const [cellStats, setCellStats] = useState<{
    count: number;
    sum: number;
    avg: number;
    min: number;
    max: number;
  } | null>(null);
  const [copiedCellSum, setCopiedCellSum] = useState(false);
  const selectedCellsRef = useRef<Map<HTMLTableCellElement, number>>(new Map());

  const clearSelectedCells = useCallback(() => {
    selectedCellsRef.current.forEach((_, cell) => {
      cell.classList.remove('apex-cell-selected');
    });
    selectedCellsRef.current.clear();
    setCellStats(null);
  }, []);

  // Exit Fullscreen Table Focus Mode on Escape
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isFullscreen]);

  // Attach RTL-safe drag resize handles to every <thead> <th> inside this container
  useEffect(() => {
    const root = containerRef.current;
    if (!root || disableResize) return;

    let widthsMap = loadSavedColumnWidths(tableKey);

    const attachHandles = () => {
      const table = root.querySelector('table');
      if (!table) return;
      const headerRow = table.querySelector('thead tr');
      if (!headerRow) return;
      const ths = Array.from(headerRow.children).filter(
        (el): el is HTMLTableCellElement => el.tagName === 'TH'
      );

      ths.forEach((th, idx) => {
        const colKey = th.dataset.colKey || `col_${idx}`;
        const saved = widthsMap[colKey];
        if (saved) {
          th.style.width = `${saved}px`;
          th.style.minWidth = `${saved}px`;
        }

        if (th.querySelector(':scope > .apex-col-resizer')) return;
        th.classList.add('apex-resizable-th');

        const handle = document.createElement('span');
        handle.className = 'apex-col-resizer no-print';
        handle.setAttribute('role', 'separator');
        handle.setAttribute('aria-orientation', 'vertical');
        handle.title = 'کشیدن برای تغییر عرض ستون (دوبار کلیک برای بازنشانی)';

        const onDoubleClick = (ev: MouseEvent) => {
          ev.stopPropagation();
          th.style.width = '';
          th.style.minWidth = '';
          delete widthsMap[colKey];
          saveColumnWidths(tableKey, widthsMap);
          setHasCustomWidths(Object.keys(widthsMap).length > 0);
        };

        const onPointerDown = (ev: PointerEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          const startX = ev.clientX;
          const startWidth = th.getBoundingClientRect().width;
          handle.classList.add('is-resizing');
          document.body.style.cursor = 'col-resize';

          const onPointerMove = (moveEv: PointerEvent) => {
            // In RTL, dragging left increases column width; dragging right decreases it
            const deltaX = startX - moveEv.clientX;
            const nextWidth = Math.max(52, Math.min(720, Math.round(startWidth + deltaX)));
            th.style.width = `${nextWidth}px`;
            th.style.minWidth = `${nextWidth}px`;
            widthsMap[colKey] = nextWidth;
          };

          const onPointerUp = () => {
            handle.classList.remove('is-resizing');
            document.body.style.cursor = '';
            saveColumnWidths(tableKey, widthsMap);
            setHasCustomWidths(Object.keys(widthsMap).length > 0);
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', onPointerUp);
          };

          window.addEventListener('pointermove', onPointerMove);
          window.addEventListener('pointerup', onPointerUp);
        };

        handle.addEventListener('dblclick', onDoubleClick);
        handle.addEventListener('pointerdown', onPointerDown);
        th.appendChild(handle);
      });
    };

    attachHandles();

    const observer = new MutationObserver(() => {
      attachHandles();
    });
    observer.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
    };
  }, [tableKey, disableResize]);

  // Zero-React-render Financial Table Heatmap & Inline Data Bars magnitude annotator
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const clearVisualAttributes = () => {
      const cells = root.querySelectorAll<HTMLTableCellElement>(
        'td[data-heat-level], td[data-databar]'
      );
      cells.forEach((cell) => {
        delete cell.dataset.heatLevel;
        delete cell.dataset.heatSign;
        delete cell.dataset.databar;
        cell.style.removeProperty('--apex-databar-pct');
      });
    };

    if (!visualPrefs.heatmap && !visualPrefs.dataBars) {
      clearVisualAttributes();
      return;
    }

    const parseCellNumber = (text: string): number | null => {
      const ascii = normalizeDigitsToAscii(text).trim();
      // Ignore dates (1405/08/12), phone numbers, codes with slashes or hashes
      if (!ascii || ascii.includes('/') || ascii.includes('#') || ascii.includes(':')) return null;
      const isParenNeg = ascii.startsWith('(') && ascii.endsWith(')');
      const cleaned = ascii.replace(/[^0-9.-]/g, '');
      if (!cleaned || cleaned === '-' || cleaned === '.') return null;
      const num = Number(cleaned);
      if (!Number.isFinite(num) || num === 0) return null;
      return isParenNeg ? -Math.abs(num) : num;
    };

    let rafId: number | null = null;
    const applyMagnitudeVisuals = () => {
      rafId = null;
      const tables = root.querySelectorAll('table');
      tables.forEach((table) => {
        const rows = Array.from(table.querySelectorAll('tbody tr'));
        if (rows.length < 2) return;

        // Collect numeric values per column index
        const colEntries = new Map<number, Array<{ td: HTMLTableCellElement; val: number }>>();
        rows.forEach((tr) => {
          const cells = Array.from(tr.children).filter(
            (el): el is HTMLTableCellElement => el.tagName === 'TD'
          );
          cells.forEach((td, colIdx) => {
            if (!td.classList.contains('tabular-nums') && !td.classList.contains('font-code')) {
              return;
            }
            const val = parseCellNumber(td.textContent || '');
            if (val === null) {
              delete td.dataset.heatLevel;
              delete td.dataset.heatSign;
              delete td.dataset.databar;
              td.style.removeProperty('--apex-databar-pct');
              return;
            }
            const list = colEntries.get(colIdx) || [];
            list.push({ td, val });
            colEntries.set(colIdx, list);
          });
        });

        colEntries.forEach((entries) => {
          if (entries.length < 2) return;
          let maxAbs = 0;
          for (const e of entries) {
            const abs = Math.abs(e.val);
            if (abs > maxAbs) maxAbs = abs;
          }
          if (maxAbs <= 0) return;

          for (const { td, val } of entries) {
            const ratio = Math.min(1, Math.abs(val) / maxAbs);
            if (visualPrefs.heatmap) {
              const level =
                ratio >= 0.82 ? '5' : ratio >= 0.58 ? '4' : ratio >= 0.34 ? '3' : ratio >= 0.14 ? '2' : '1';
              td.dataset.heatLevel = level;
              if (val < 0) {
                td.dataset.heatSign = 'neg';
              } else {
                delete td.dataset.heatSign;
              }
            } else {
              delete td.dataset.heatLevel;
              delete td.dataset.heatSign;
            }

            if (visualPrefs.dataBars) {
              const pct = Math.max(4, Math.round(ratio * 94));
              td.dataset.databar = val < 0 ? 'neg' : 'pos';
              td.style.setProperty('--apex-databar-pct', `${pct}%`);
            } else {
              delete td.dataset.databar;
              td.style.removeProperty('--apex-databar-pct');
            }
          }
        });
      });
    };

    const scheduleApply = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(applyMagnitudeVisuals);
    };

    scheduleApply();
    const observer = new MutationObserver(scheduleApply);
    observer.observe(root, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      clearVisualAttributes();
    };
  }, [visualPrefs.heatmap, visualPrefs.dataBars]);

  // Excel-style Quick Numeric Cell Multi-Select (Alt/Ctrl+Click or active cellSelectMode)
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const parseNumericCell = (text: string): number | null => {
      const ascii = normalizeDigitsToAscii(text).trim();
      if (!ascii || ascii.includes('/') || ascii.includes('#') || ascii.includes(':')) return null;
      const isParenNeg = ascii.startsWith('(') && ascii.endsWith(')');
      const cleaned = ascii.replace(/[^0-9.-]/g, '');
      if (!cleaned || cleaned === '-' || cleaned === '.') return null;
      const num = Number(cleaned);
      if (!Number.isFinite(num)) return null;
      return isParenNeg ? -Math.abs(num) : num;
    };

    const recomputeStats = () => {
      const vals = Array.from(selectedCellsRef.current.values());
      if (vals.length === 0) {
        setCellStats(null);
        return;
      }
      let sum = 0;
      let min = vals[0];
      let max = vals[0];
      for (const v of vals) {
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      setCellStats({
        count: vals.length,
        sum,
        avg: Math.round((sum / vals.length) * 100) / 100,
        min,
        max,
      });
    };

    const onCellClick = (e: MouseEvent) => {
      const triggerSelection = cellSelectMode || e.altKey || e.ctrlKey || e.metaKey;
      if (!triggerSelection) return;
      const target = e.target as HTMLElement | null;
      const td = target?.closest('tbody td') as HTMLTableCellElement | null;
      if (!td || !root.contains(td)) return;
      if (target?.closest('button, input, a, select')) return;

      const parsed = parseNumericCell(td.textContent || '');
      if (parsed === null) return;

      e.preventDefault();
      e.stopPropagation();

      if (selectedCellsRef.current.has(td)) {
        selectedCellsRef.current.delete(td);
        td.classList.remove('apex-cell-selected');
      } else {
        selectedCellsRef.current.set(td, parsed);
        td.classList.add('apex-cell-selected');
      }
      recomputeStats();
    };

    root.addEventListener('click', onCellClick, true);
    return () => {
      root.removeEventListener('click', onCellClick, true);
    };
  }, [cellSelectMode]);

  useEffect(() => {
    return () => clearSelectedCells();
  }, [clearSelectedCells]);

  const handleResetWidths = () => {
    const root = containerRef.current;
    if (root) {
      const ths = root.querySelectorAll<HTMLTableCellElement>('thead th');
      ths.forEach((th) => {
        th.style.width = '';
        th.style.minWidth = '';
      });
    }
    saveColumnWidths(tableKey, {});
    setHasCustomWidths(false);
  };

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[72] bg-white dark:bg-slate-950 flex flex-col p-3 sm:p-4 overflow-hidden'
          : className
      }
    >
      {/* Compact Table Visual & Focus Control Strip */}
      <div
        className={`px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-[11px] no-print ${
          isFullscreen ? 'rounded-t-xl border-x border-t' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">{title}</span>
          {subtitle && (
            <>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-500 dark:text-slate-400 truncate">{subtitle}</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {toolbarExtra}

          {/* Table Visual Mode Toggles (Option 7) */}
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => updateVisualPrefs({ gridlines: !visualPrefs.gridlines })}
              title="خطوط شبکه‌ای اکسل (جداکننده عمودی ستون‌ها)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visualPrefs.gridlines
                  ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 font-semibold shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Grid className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">خطوط اکسل</span>
            </button>
            <button
              type="button"
              onClick={() => updateVisualPrefs({ zebra: !visualPrefs.zebra })}
              title="راه‌راه کردن ردیف‌ها (Zebra Striping)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visualPrefs.zebra
                  ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 font-semibold shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Rows3 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">راه‌راه</span>
            </button>
            <button
              type="button"
              onClick={() => updateVisualPrefs({ crosshair: !visualPrefs.crosshair })}
              title="برجسته‌سازی همزمان سطر و ستون هنگام حرکت ماوس (Crosshair)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visualPrefs.crosshair
                  ? 'bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 font-semibold shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">هایلایت سطر/ستون</span>
            </button>
            <button
              type="button"
              onClick={() => updateVisualPrefs({ heatmap: !visualPrefs.heatmap })}
              title="رنگ‌بندی حرارتی خودکار اعداد بر اساس بزرگی مبالغ در هر ستون (Financial Heatmap)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visualPrefs.heatmap
                  ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 font-semibold shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Flame className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">حرارتی</span>
            </button>
            <button
              type="button"
              onClick={() => updateVisualPrefs({ dataBars: !visualPrefs.dataBars })}
              title="نوار داده‌ای داخل سلول مبالغ متناسب با بیشترین رقم ستون (Inline Data Bars)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                visualPrefs.dataBars
                  ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-400 font-semibold shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <BarChartHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">نمودار ستونی</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCellSelectMode((prev) => {
                  const next = !prev;
                  if (!next) clearSelectedCells();
                  return next;
                });
              }}
              title="انتخاب چند سلول عددی برای جمع و میانگین لحظه‌ای (یا Alt+کلیک روی اعداد)"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                cellSelectMode || cellStats
                  ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 font-semibold shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Calculator className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">جمع سلول</span>
            </button>
          </div>

          {/* Reset Resized Column Widths (Option 4) */}
          {!disableResize && hasCustomWidths && (
            <button
              type="button"
              onClick={handleResetWidths}
              title="بازنشانی عرض ستون‌های تغییریافته به حالت پیش‌فرض"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              <span>بازنشانی عرض</span>
            </button>
          )}

          {/* Fullscreen Table Focus Mode Toggle (Option 3) */}
          <button
            type="button"
            onClick={() => setIsFullscreen((prev) => !prev)}
            title={isFullscreen ? 'خروج از حالت تمرکز جدول (Esc)' : 'حالت تمرکز مطلق روی جدول (تمام‌صفحه)'}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
              isFullscreen
                ? 'border-teal-600 bg-teal-700 text-white font-semibold hover:bg-teal-800'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 shrink-0" />
                <span>خروج از تمرکز (Esc)</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">تمرکز جدول</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Table Content Area (expands smoothly to fill remaining height when Fullscreen) */}
      <div className={isFullscreen ? 'flex-1 min-h-0 flex flex-col border-x border-b border-slate-200 dark:border-slate-800 rounded-b-xl overflow-y-auto bg-white dark:bg-slate-900' : ''}>
        {children}
      </div>

      {/* Option 4: Sticky Glassmorphic Summary Footer pinned at bottom of financial table */}
      {stickySummary && (
        <div className="sticky bottom-0 z-20 px-4 py-2.5 border-t-2 border-slate-200/90 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-md text-[11.5px] no-print shadow-[0_-6px_18px_-12px_rgba(15,23,42,0.18)]">
          {stickySummary}
        </div>
      )}

      {/* Excel-Style Floating Quick Selection Sum Bar for Selected Numeric Cells */}
      {cellStats && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[62] max-w-[94vw] px-4 py-2 rounded-2xl bg-slate-900/95 dark:bg-slate-950/95 text-white border border-indigo-400/40 shadow-2xl backdrop-blur-xl flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11.5px] no-print"
        >
          <span className="inline-flex items-center gap-1.5 font-bold text-indigo-300 whitespace-nowrap">
            <Calculator className="w-3.5 h-3.5 shrink-0" />
            <span>{toPersianDigits(cellStats.count)} سلول منتخب</span>
          </span>
          <span className="font-code tabular-nums whitespace-nowrap">
            جمع: <strong className="text-white">{toPersianDigits(cellStats.sum.toLocaleString('en-US'))}</strong>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-code tabular-nums whitespace-nowrap">
            میانگین: <strong className="text-sky-300">{toPersianDigits(cellStats.avg.toLocaleString('en-US'))}</strong>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-code tabular-nums whitespace-nowrap">
            کمینه: <strong className="text-slate-200">{toPersianDigits(cellStats.min.toLocaleString('en-US'))}</strong>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="font-code tabular-nums whitespace-nowrap">
            بیشینه: <strong className="text-emerald-300">{toPersianDigits(cellStats.max.toLocaleString('en-US'))}</strong>
          </span>
          <button
            type="button"
            onClick={() => {
              try {
                void navigator.clipboard?.writeText(String(cellStats.sum));
                setCopiedCellSum(true);
                setTimeout(() => setCopiedCellSum(false), 1400);
              } catch {
                // ignore clipboard error
              }
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/10 hover:bg-white/20 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
          >
            {copiedCellSum ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copiedCellSum ? 'کپی شد' : 'کپی جمع'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              clearSelectedCells();
              setCellSelectMode(false);
            }}
            aria-label="پاک کردن انتخاب سلول‌ها"
            className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
