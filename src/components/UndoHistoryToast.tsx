import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, History, RotateCcw, X } from 'lucide-react';
import {
  dismissUndoToast,
  executeUndoEntry,
  subscribeUndoHistory,
  UndoHistoryEntry,
} from '../lib/undoHistory';
import { toPersianDigits } from '../lib/format';
import { isEditableElement } from '../lib/accountingUx';

export const UndoHistoryToast: React.FC<{ onAfterUndo?: (msg: string) => void }> = ({
  onAfterUndo,
}) => {
  const [entries, setEntries] = useState<UndoHistoryEntry[]>([]);
  const [activeToastId, setActiveToastId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => subscribeUndoHistory((nextEntries, nextActive) => {
    setEntries(nextEntries);
    setActiveToastId(nextActive);
  }), []);

  const activeEntry = activeToastId
    ? entries.find((e) => e.id === activeToastId && !e.undone) ?? null
    : null;

  const handleUndo = async (entry: UndoHistoryEntry) => {
    if (busyId || entry.undone) return;
    setBusyId(entry.id);
    try {
      const ok = await executeUndoEntry(entry.id);
      if (ok) {
        onAfterUndo?.(`تغییر «${entry.label}» با موفقیت بازگردانی شد.`);
      }
    } finally {
      setBusyId(null);
    }
  };

  // Support Ctrl+Z quick undo when an active undo toast is visible and user is not typing
  useEffect(() => {
    if (!activeEntry) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (isEditableElement(document.activeElement)) return;
        e.preventDefault();
        void handleUndo(activeEntry);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeEntry]);

  const reversibleCount = entries.filter((e) => !e.undone).length;

  return (
    <div dir="rtl" className="fixed bottom-4 left-4 z-40 flex flex-col items-start gap-2 no-print max-w-sm">
      {/* Collapsible Recent Session History Panel */}
      <AnimatePresence>
        {historyOpen && entries.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="w-80 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden text-xs"
          >
            <div className="px-3.5 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>تاریخچه آخرین تغییرات نشست ({toPersianDigits(entries.length)})</span>
              </span>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="بستن تاریخچه"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="px-3.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div
                      className={`font-semibold truncate ${
                        entry.undone
                          ? 'line-through text-slate-400'
                          : 'text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {entry.label}
                    </div>
                    <div className="text-[10.5px] text-slate-500 truncate">
                      {entry.timestamp}
                      {entry.detail ? ` · ${entry.detail}` : ''}
                    </div>
                  </div>
                  {entry.undone ? (
                    <span className="text-[10.5px] text-emerald-600 dark:text-emerald-400 font-semibold shrink-0 inline-flex items-center gap-0.5">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>بازگردانی شد</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === entry.id}
                      onClick={() => void handleUndo(entry)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 font-semibold text-[10.5px] shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>بازگردانی</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Undo Toast Banner */}
      <AnimatePresence>
        {activeEntry && (
          <motion.div
            key={activeEntry.id}
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.16 }}
            role="status"
            className="w-80 rounded-xl bg-slate-900 dark:bg-slate-800 text-white border border-slate-700 shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs"
          >
            <div className="min-w-0">
              <div className="font-semibold truncate">{activeEntry.label}</div>
              {activeEntry.detail && (
                <div className="text-[10.5px] text-slate-300 truncate mt-0.5">
                  {activeEntry.detail}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={busyId === activeEntry.id}
                onClick={() => void handleUndo(activeEntry)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>بازگردانی</span>
              </button>
              <button
                type="button"
                onClick={dismissUndoToast}
                aria-label="بستن"
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Subtle Session History Trigger (only appears after user performs reversible edits) */}
      {entries.length > 0 && !activeEntry && (
        <button
          type="button"
          onClick={() => setHistoryOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 shadow-md hover:border-indigo-400 cursor-pointer whitespace-nowrap"
        >
          <History className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>تاریخچه نشست ({toPersianDigits(reversibleCount)})</span>
        </button>
      )}
    </div>
  );
};
