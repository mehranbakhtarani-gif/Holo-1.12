import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeftRight,
  BookOpen,
  Command,
  FilePlus2,
  HardDrive,
  Moon,
  Printer,
  ReceiptText,
  Rows3,
  Search,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { useTableDensity } from '../lib/accountingUx';
import { toPersianDigits } from '../lib/format';
import { ActiveModule } from '../types/accounting';

interface AccountingActionPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (module: ActiveModule, quickAction?: string) => void;
  darkMode: boolean;
  themeMode?: 'dark' | 'light' | 'paper';
  onToggleDarkMode: () => void;
  onOpenAuditPrint: () => void;
}

interface PaletteCommand {
  id: string;
  group: 'عملیات فوری' | 'تنظیمات و نمایش' | 'پرش به دفتر حساب';
  title: string;
  subtitle: string;
  shortcut?: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string }>;
  execute: () => void;
}

export const AccountingActionPalette: React.FC<AccountingActionPaletteProps> = ({
  open,
  onClose,
  onNavigate,
  darkMode,
  themeMode,
  onToggleDarkMode,
  onOpenAuditPrint,
}) => {
  const { accounts, profile, setCurrencyUnit, triggerLocalBackupNow, showToast } = useAccounting();
  const [density, setDensity] = useTableDensity();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const commands = useMemo<PaletteCommand[]>(() => {
    const nextCurrency = profile.currencyUnit === 'IRR' ? 'IRT' : 'IRR';
    const nextDensity = density === 'compact' ? 'comfortable' : 'compact';

    const baseCommands: PaletteCommand[] = [
      {
        id: 'act-new-voucher',
        group: 'عملیات فوری',
        title: 'ثبت سند حسابداری جدید',
        subtitle: 'باز کردن فرم سند روزنامه با تراز لحظه‌ای',
        shortcut: 'F3',
        keywords: 'سند روزنامه جدید voucher journal',
        icon: BookOpen,
        execute: () => onNavigate('vouchers', 'new-voucher'),
      },
      {
        id: 'act-new-sale',
        group: 'عملیات فوری',
        title: 'صدور فاکتور فروش جدید',
        subtitle: 'باز کردن پنجره فاکتور فروش و مالیات ارزش افزوده',
        shortcut: 'F2',
        keywords: 'فاکتور فروش جدید sale invoice',
        icon: FilePlus2,
        execute: () => onNavigate('invoices', 'new-sale'),
      },
      {
        id: 'act-new-purchase',
        group: 'عملیات فوری',
        title: 'ثبت فاکتور خرید کالا',
        subtitle: 'ورود به انبار و صدور سند خرید',
        shortcut: 'F4',
        keywords: 'فاکتور خرید انبار purchase invoice',
        icon: ReceiptText,
        execute: () => onNavigate('invoices', 'new-purchase'),
      },
      {
        id: 'act-treasury-cheques',
        group: 'عملیات فوری',
        title: 'مدیریت چک‌ها و خزانه‌داری',
        subtitle: 'ثبت دریافت/پرداخت و واگذاری گروهی چک‌ها',
        shortcut: 'F7',
        keywords: 'خزانه چک دریافت پرداخت بانک treasury cheque',
        icon: Wallet,
        execute: () => onNavigate('treasury', 'cheques'),
      },
      {
        id: 'act-audit-print',
        group: 'عملیات فوری',
        title: 'پیش‌نمایش چاپ و بسته حسابرسی (A4 / A5)',
        subtitle: 'چاپ یکپارچه تراز آزمایشی، سود و زیان، ترازنامه و فاکتورها',
        keywords: 'چاپ پرینت بسته حسابرسی print preview audit pack',
        icon: Printer,
        execute: () => onOpenAuditPrint(),
      },
      {
        id: 'act-backup-now',
        group: 'عملیات فوری',
        title: 'پشتیبان‌گیری فوری روی حافظه دستگاه',
        subtitle: 'ایجاد نسخه پشتیبان آفلاین از کل دفاتر مالی',
        keywords: 'پشتیبان بکاپ ذخیره backup snapshot',
        icon: HardDrive,
        execute: () => {
          void triggerLocalBackupNow(false);
        },
      },
      {
        id: 'pref-currency',
        group: 'تنظیمات و نمایش',
        title:
          nextCurrency === 'IRT'
            ? 'تغییر واحد نمایش مبالغ به تومان'
            : 'تغییر واحد نمایش مبالغ به ریال',
        subtitle: `وضعیت فعلی: ${profile.currencyUnit === 'IRR' ? 'ریال' : 'تومان'}`,
        keywords: 'ریال تومان واحد ارز currency irr irt',
        icon: ArrowLeftRight,
        execute: () => {
          void setCurrencyUnit(nextCurrency);
          showToast(
            nextCurrency === 'IRT'
              ? 'واحد نمایش مبالغ به تومان تغییر یافت.'
              : 'واحد نمایش مبالغ به ریال تغییر یافت.'
          );
        },
      },
      {
        id: 'pref-density',
        group: 'تنظیمات و نمایش',
        title:
          nextDensity === 'compact'
            ? 'تغییر جداول مالی به نمای فشرده'
            : 'تغییر جداول مالی به نمای راحت (استاندارد)',
        subtitle: `نمای فعلی: ${density === 'compact' ? 'فشرده' : 'راحت'}`,
        shortcut: 'Alt+D',
        keywords: 'تراکم جدول فشرده راحت density compact comfortable',
        icon: Rows3,
        execute: () => {
          setDensity(nextDensity);
          showToast(
            nextDensity === 'compact'
              ? 'تراکم جداول به حالت فشرده تغییر یافت.'
              : 'تراکم جداول به حالت راحت تغییر یافت.'
          );
        },
      },
      {
        id: 'pref-theme',
        group: 'تنظیمات و نمایش',
        title:
          themeMode === 'dark'
            ? 'تغییر پوسته به حالت روشن'
            : themeMode === 'light'
              ? 'تغییر پوسته به حالت «کاغذ حسابداری»'
              : 'تغییر پوسته به حالت تاریک',
        subtitle: `پوسته فعلی: ${
          themeMode === 'paper' ? 'کاغذ حسابداری' : darkMode ? 'تاریک' : 'روشن'
        } (تاریک ← روشن ← کاغذی)`,
        keywords: 'تم پوسته تاریک روشن کاغذ حسابداری paper dark light theme',
        icon: themeMode === 'paper' ? BookOpen : darkMode ? Sun : Moon,
        execute: () => onToggleDarkMode(),
      },
    ];

    const ledgerCommands: PaletteCommand[] = accounts
      .filter((a) => (a.level === 'moein' || a.level === 'kol') && a.active !== false)
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((acc) => ({
        id: `ledger-${acc.code}`,
        group: 'پرش به دفتر حساب',
        title: `دفتر حساب ${acc.title}`,
        subtitle: `کد سرفصل ${toPersianDigits(acc.code)} · مشاهده گردش و مانده`,
        keywords: `دفتر معین کل حساب ${acc.code} ${acc.title}`,
        icon: BookOpen,
        execute: () => onNavigate('reports', `ledger:${acc.code}`),
      }));

    return [...baseCommands, ...ledgerCommands];
  }, [
    accounts,
    profile.currencyUnit,
    density,
    darkMode,
    onNavigate,
    onOpenAuditPrint,
    onToggleDarkMode,
    setCurrencyUnit,
    setDensity,
    showToast,
    triggerLocalBackupNow,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show all quick actions + preferences + top 8 popular ledgers
      const nonLedgers = commands.filter((c) => c.group !== 'پرش به دفتر حساب');
      const sampleLedgers = commands.filter((c) => c.group === 'پرش به دفتر حساب').slice(0, 8);
      return [...nonLedgers, ...sampleLedgers];
    }
    return commands
      .filter(
        (c) =>
          c.title.toLowerCase().includes(q) ||
          c.subtitle.toLowerCase().includes(q) ||
          c.keywords.toLowerCase().includes(q)
      )
      .slice(0, 24);
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const runCommand = (cmd: PaletteCommand) => {
    onClose();
    cmd.execute();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      runCommand(filtered[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-slate-950/55 backdrop-blur-[2px] p-4 no-print"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Input Bar */}
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
              <Command className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="اجرای دستور حسابداری، تغییر ریال/تومان، یا جستجوی کد دفتر (مثلاً 10201)..."
                className="flex-1 bg-transparent text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              <span className="hidden sm:inline text-[10.5px] font-code text-slate-400 whitespace-nowrap">
                Alt+P
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن پالت دستورات"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Results */}
            <div className="max-h-[60vh] overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                  <Search className="w-5 h-5 opacity-50" />
                  <span>دستور یا سرفصل حسابی مطابق «{query}» یافت نشد.</span>
                </div>
              ) : (
                <div className="space-y-1">
                  {filtered.map((cmd, idx) => {
                    const Icon = cmd.icon;
                    const isSelected = idx === activeIndex;
                    const showGroupHeader =
                      idx === 0 || filtered[idx - 1].group !== cmd.group;

                    return (
                      <React.Fragment key={cmd.id}>
                        {showGroupHeader && (
                          <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-bold text-slate-400 dark:text-slate-500">
                            {cmd.group}
                          </div>
                        )}
                        <button
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => runCommand(cmd)}
                          className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-right transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-950 dark:text-indigo-100'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                                isSelected
                                  ? 'bg-indigo-600 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold truncate">{cmd.title}</div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {cmd.subtitle}
                              </div>
                            </div>
                          </div>
                          {cmd.shortcut && (
                            <span className="text-[10.5px] font-code text-slate-400 dark:text-slate-500 shrink-0">
                              {cmd.shortcut}
                            </span>
                          )}
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between text-[10.5px] text-slate-400">
              <span>↑↓ جابه‌جایی · Enter اجرا · Esc بستن</span>
              <span>پالت دستورات فوری حسابداری</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
