import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Pin, Plus, Search, X } from 'lucide-react';
import { Account } from '../types/accounting';
import { toPersianDigits } from '../lib/format';

const STORAGE_KEY = 'holoo_pinned_voucher_accounts_v1';
const DEFAULT_PINNED_CODES = ['10101', '10201', '10401', '30101', '80201'];

function loadPinnedCodes(): string[] {
  if (typeof window === 'undefined') return DEFAULT_PINNED_CODES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PINNED_CODES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((c) => typeof c === 'string')
      ? parsed
      : DEFAULT_PINNED_CODES;
  } catch {
    return DEFAULT_PINNED_CODES;
  }
}

function savePinnedCodes(codes: string[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(codes));
  } catch {
    // ignore storage quota errors
  }
}

interface PinnedAccountsBarProps {
  accounts: Account[];
  onQuickInsertAccount: (account: Account) => void;
}

export const PinnedAccountsBar: React.FC<PinnedAccountsBarProps> = ({
  accounts,
  onQuickInsertAccount,
}) => {
  const [pinnedCodes, setPinnedCodes] = useState<string[]>(() => loadPinnedCodes());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');

  const moeinAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 'moein' && a.active !== false)
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const pinnedAccounts = useMemo(() => {
    const map = new Map(moeinAccounts.map((a) => [a.code, a]));
    return pinnedCodes
      .map((code) => map.get(code))
      .filter((a): a is Account => Boolean(a));
  }, [moeinAccounts, pinnedCodes]);

  const pickerCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return moeinAccounts
      .filter((a) => !pinnedCodes.includes(a.code))
      .filter((a) => !q || a.code.includes(q) || a.title.toLowerCase().includes(q))
      .slice(0, 12);
  }, [moeinAccounts, pinnedCodes, search]);

  const addPin = (code: string) => {
    if (pinnedCodes.includes(code)) return;
    const next = [...pinnedCodes, code].slice(0, 10);
    setPinnedCodes(next);
    savePinnedCodes(next);
    setSearch('');
    setPickerOpen(false);
  };

  const removePin = (e: React.MouseEvent, code: string) => {
    e.stopPropagation();
    const next = pinnedCodes.filter((c) => c !== code);
    setPinnedCodes(next);
    savePinnedCodes(next);
  };

  return (
    <div className="relative flex flex-wrap items-center gap-1.5 text-[11px] bg-slate-50/75 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2">
      <span className="inline-flex items-center gap-1 font-bold text-slate-600 dark:text-slate-300 ml-1 whitespace-nowrap">
        <Pin className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
        <span>حساب‌های پرتکرار:</span>
      </span>

      {pinnedAccounts.map((acc) => (
        <div
          key={acc.code}
          className="group inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-teal-500 dark:hover:border-teal-600 transition-colors"
        >
          <button
            type="button"
            onClick={() => onQuickInsertAccount(acc)}
            title={`درج سریع سرفصل ${acc.code} — ${acc.title} در آرتیکل سند`}
            className="inline-flex items-center gap-1.5 px-2 py-1 text-slate-700 dark:text-slate-200 hover:text-teal-700 dark:hover:text-teal-300 font-medium cursor-pointer whitespace-nowrap"
          >
            <span className="font-code font-bold text-teal-700 dark:text-teal-400">
              {toPersianDigits(acc.code)}
            </span>
            <span className="max-w-[130px] truncate">{acc.title}</span>
          </button>
          <button
            type="button"
            onClick={(e) => removePin(e, acc.code)}
            aria-label={`برداشتن پین ${acc.title}`}
            className="pl-1.5 pr-1 py-1 text-slate-300 hover:text-rose-500 dark:text-slate-600 dark:hover:text-rose-400 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      ))}

      <div className="relative">
        <button
          type="button"
          onClick={() => setPickerOpen((v) => !v)}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-500 hover:text-teal-700 dark:hover:text-teal-400 font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3 h-3" />
          <span>سنجاق حساب</span>
        </button>

        <AnimatePresence>
          {pickerOpen && (
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              transition={{ duration: 0.13 }}
              className="absolute right-0 top-full mt-1.5 z-40 w-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2.5 space-y-2"
            >
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="جستجوی کد یا عنوان حساب معین..."
                  autoFocus
                  className="w-full pr-8 pl-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {pickerCandidates.length === 0 ? (
                  <div className="py-3 text-center text-[11px] text-slate-400">
                    حساب دیگری برای سنجاق یافت نشد.
                  </div>
                ) : (
                  pickerCandidates.map((acc) => (
                    <button
                      key={acc.code}
                      type="button"
                      onClick={() => addPin(acc.code)}
                      className="w-full text-right px-2 py-1.5 hover:bg-teal-50 dark:hover:bg-teal-950/40 flex items-center justify-between gap-2 text-[11px] cursor-pointer"
                    >
                      <span className="truncate text-slate-800 dark:text-slate-200 font-medium">
                        {acc.title}
                      </span>
                      <span className="font-code text-teal-700 dark:text-teal-400 font-bold shrink-0">
                        {toPersianDigits(acc.code)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};
