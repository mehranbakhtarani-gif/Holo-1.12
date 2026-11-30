import React, { useState } from 'react';
import { Bookmark, Plus, Trash2, X } from 'lucide-react';

export interface SmartSavedView<TFilter> {
  id: string;
  label: string;
  filter: TFilter;
  builtIn?: boolean;
}

export function loadSmartSavedViews<TFilter>(
  storageKey: string,
  builtInViews: SmartSavedView<TFilter>[]
): SmartSavedView<TFilter>[] {
  if (typeof window === 'undefined') return builtInViews;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return builtInViews;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return builtInViews;
    const custom = parsed.filter(
      (item): item is SmartSavedView<TFilter> =>
        Boolean(item && typeof item.id === 'string' && typeof item.label === 'string' && !item.builtIn)
    );
    return [...builtInViews, ...custom];
  } catch {
    return builtInViews;
  }
}

export function saveCustomSmartViews<TFilter>(
  storageKey: string,
  allViews: SmartSavedView<TFilter>[]
): void {
  if (typeof window === 'undefined') return;
  try {
    const customOnly = allViews.filter((v) => !v.builtIn);
    window.localStorage.setItem(storageKey, JSON.stringify(customOnly));
  } catch {
    // ignore storage quota errors
  }
}

interface SavedSmartViewsBarProps<TFilter> {
  views: SmartSavedView<TFilter>[];
  activeViewId: string | null;
  onApplyView: (view: SmartSavedView<TFilter>) => void;
  onSaveCurrentView: (label: string) => void;
  onDeleteView: (viewId: string) => void;
  className?: string;
}

export function SavedSmartViewsBar<TFilter>({
  views,
  activeViewId,
  onApplyView,
  onSaveCurrentView,
  onDeleteView,
  className = '',
}: SavedSmartViewsBarProps<TFilter>) {
  const [adding, setAdding] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const handleCommit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    onSaveCurrentView(trimmed);
    setNameDraft('');
    setAdding(false);
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 text-[11px] no-print ${className}`}
    >
      <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-medium ml-1">
        <Bookmark className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
        <span>نماهای ذخیره:</span>
      </span>

      {views.map((view) => {
        const active = activeViewId === view.id;
        return (
          <div key={view.id} className="inline-flex items-center">
            <button
              type="button"
              onClick={() => onApplyView(view)}
              className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-teal-700 text-white shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800'
              } ${!view.builtIn ? 'rounded-l-none' : ''}`}
            >
              {view.label}
            </button>
            {!view.builtIn && (
              <button
                type="button"
                onClick={() => onDeleteView(view.id)}
                title={`حذف نمای «${view.label}»`}
                aria-label={`حذف نمای ${view.label}`}
                className={`px-1.5 py-1 rounded-l-md transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-800 text-teal-100 hover:bg-rose-700 hover:text-white'
                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 border-r border-slate-200 dark:border-slate-700'
                }`}
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>
        );
      })}

      {adding ? (
        <form onSubmit={handleCommit} className="inline-flex items-center gap-1">
          <input
            type="text"
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="نام نمای سفارشی..."
            className="w-36 px-2 py-1 rounded-md border border-teal-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-[11px] focus:outline-none"
          />
          <button
            type="submit"
            className="px-2 py-1 rounded-md bg-teal-700 text-white font-semibold cursor-pointer"
          >
            ذخیره
          </button>
          <button
            type="button"
            onClick={() => {
              setAdding(false);
              setNameDraft('');
            }}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-400 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3 h-3" />
          <span>ذخیره فیلتر فعلی</span>
        </button>
      )}
    </div>
  );
}
