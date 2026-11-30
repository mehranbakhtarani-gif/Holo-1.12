import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Plus,
  Repeat,
  Trash2,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  dayIndexToShamsi,
  formatMoney,
  getTodayShamsi,
  shamsiToDayIndex,
  toPersianDigits,
} from '../lib/format';
import { MoneyInput } from './ui/MoneyInput';

export type RecurrenceFrequency = 'weekly' | 'monthly' | 'quarterly';

export interface RecurringVoucherRule {
  id: string;
  title: string;
  frequency: RecurrenceFrequency;
  debitAccountCode: string;
  creditAccountCode: string;
  amount: number; // IRR
  descriptionTemplate: string;
  nextDueDate: string; // Shamsi YYYY/MM/DD
  lastPostedDate?: string;
  postAsPermanent: boolean;
  active: boolean;
}

const STORAGE_KEY = 'holoo_recurring_vouchers_v1';

const FREQ_LABELS: Record<RecurrenceFrequency, string> = {
  weekly: 'هفتگی (۷ روزه)',
  monthly: 'ماهانه (۳۰ روزه)',
  quarterly: 'فصلی (۹۰ روزه)',
};

const FREQ_DAYS: Record<RecurrenceFrequency, number> = {
  weekly: 7,
  monthly: 30,
  quarterly: 90,
};

function buildDefaultRules(): RecurringVoucherRule[] {
  const today = getTodayShamsi();
  const todayIdx = shamsiToDayIndex(today);
  return [
    {
      id: 'rec-rent-monthly',
      title: 'اجاره ماهیانه دفتر و انبار مرکزی',
      frequency: 'monthly',
      debitAccountCode: '70201',
      creditAccountCode: '10201',
      amount: 185_000_000,
      descriptionTemplate: 'بابت اجاره ماهیانه دفتر مرکزی و انبار نخ',
      nextDueDate: today,
      postAsPermanent: false,
      active: true,
    },
    {
      id: 'rec-utilities-monthly',
      title: 'قبوض برق، آب، گاز و اینترنت کارگاه',
      frequency: 'monthly',
      debitAccountCode: '70202',
      creditAccountCode: '10201',
      amount: 24_500_000,
      descriptionTemplate: 'بابت هزینه آب، برق، گاز و مخابرات دوره',
      nextDueDate: dayIndexToShamsi(todayIdx + 5),
      postAsPermanent: false,
      active: true,
    },
    {
      id: 'rec-software-quarterly',
      title: 'شارژ پشتیبانی فنی و سرویس ابری',
      frequency: 'quarterly',
      debitAccountCode: '70203',
      creditAccountCode: '10201',
      amount: 36_000_000,
      descriptionTemplate: 'بابت هزینه اشتراک فصلی نرم‌افزار و پشتیبانی سرور',
      nextDueDate: dayIndexToShamsi(todayIdx + 18),
      postAsPermanent: false,
      active: true,
    },
  ];
}

export function loadRecurringVoucherRules(): RecurringVoucherRule[] {
  if (typeof window === 'undefined') return buildDefaultRules();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const defaults = buildDefaultRules();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
      return defaults;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return buildDefaultRules();
    return parsed as RecurringVoucherRule[];
  } catch {
    return buildDefaultRules();
  }
}

function saveRecurringVoucherRules(rules: RecurringVoucherRule[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage quota issues
  }
}

export function countDueRecurringVouchers(): number {
  const todayIdx = shamsiToDayIndex(getTodayShamsi());
  return loadRecurringVoucherRules().filter(
    (r) => r.active && shamsiToDayIndex(r.nextDueDate) <= todayIdx
  ).length;
}

interface RecurringVouchersModalProps {
  open: boolean;
  onClose: () => void;
  onPosted?: () => void;
}

export const RecurringVouchersModal: React.FC<RecurringVouchersModalProps> = ({
  open,
  onClose,
  onPosted,
}) => {
  const { accounts, profile, createVoucher, showToast } = useAccounting();
  const [rules, setRules] = useState<RecurringVoucherRule[]>(() => loadRecurringVoucherRules());
  const [showAddForm, setShowAddForm] = useState(false);
  const [postingId, setPostingId] = useState<string | null>(null);

  const leafAccounts = useMemo(
    () =>
      accounts
        .filter((a) => (a.level === 'moein' || a.level === 'tafsili') && a.active !== false)
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const accountMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of accounts) {
      map.set(acc.code, acc.title);
    }
    return map;
  }, [accounts]);

  const defaultExpenseCode = useMemo(
    () =>
      leafAccounts.find((a) => a.category === 'expense')?.code ||
      leafAccounts[0]?.code ||
      '70201',
    [leafAccounts]
  );
  const defaultBankCode = useMemo(
    () =>
      leafAccounts.find((a) => a.code.startsWith('102'))?.code ||
      leafAccounts.find((a) => a.code.startsWith('101'))?.code ||
      leafAccounts[0]?.code ||
      '10201',
    [leafAccounts]
  );

  // Add form state
  const [title, setTitle] = useState('');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('monthly');
  const [debitCode, setDebitCode] = useState(defaultExpenseCode);
  const [creditCode, setCreditCode] = useState(defaultBankCode);
  const [amount, setAmount] = useState(0);
  const [nextDueDate, setNextDueDate] = useState(getTodayShamsi());
  const [descriptionTemplate, setDescriptionTemplate] = useState('');
  const [postAsPermanent, setPostAsPermanent] = useState(false);

  const todayShamsi = getTodayShamsi();
  const todayIdx = shamsiToDayIndex(todayShamsi);

  const updateRules = (next: RecurringVoucherRule[]) => {
    setRules(next);
    saveRecurringVoucherRules(next);
  };

  const resolveAccount = (preferredCode: string, fallbackCode: string) => {
    if (accountMap.has(preferredCode)) {
      return { code: preferredCode, title: accountMap.get(preferredCode) || preferredCode };
    }
    return {
      code: fallbackCode,
      title: accountMap.get(fallbackCode) || fallbackCode,
    };
  };

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle || amount <= 0 || debitCode === creditCode) {
      showToast('عنوان، مبلغ معتبر و دو حساب متفاوت بدهکار و بستانکار الزامی است.');
      return;
    }
    const newRule: RecurringVoucherRule = {
      id: `rec-${Date.now()}`,
      title: cleanTitle,
      frequency,
      debitAccountCode: debitCode,
      creditAccountCode: creditCode,
      amount: Math.round(amount),
      descriptionTemplate: descriptionTemplate.trim() || cleanTitle,
      nextDueDate: nextDueDate.trim() || todayShamsi,
      postAsPermanent,
      active: true,
    };
    updateRules([newRule, ...rules]);
    setTitle('');
    setAmount(0);
    setDescriptionTemplate('');
    setShowAddForm(false);
    showToast(`الگوی سند تکرارشونده «${cleanTitle}» ذخیره شد.`);
  };

  const handleDeleteRule = (id: string) => {
    updateRules(rules.filter((r) => r.id !== id));
    showToast('الگوی سند تکرارشونده حذف شد.');
  };

  const handlePostRule = async (rule: RecurringVoucherRule) => {
    setPostingId(rule.id);
    try {
      const debitAcc = resolveAccount(rule.debitAccountCode, defaultExpenseCode);
      const creditAcc = resolveAccount(rule.creditAccountCode, defaultBankCode);
      const voucherDesc = `${rule.descriptionTemplate} (دوره ${rule.nextDueDate})`;

      await createVoucher({
        date: todayShamsi,
        description: voucherDesc,
        voucherType: 'general',
        status: rule.postAsPermanent ? 'permanent' : 'draft',
        allowDuplicate: true,
        lines: [
          {
            accountCode: debitAcc.code,
            accountTitle: debitAcc.title,
            description: voucherDesc,
            debit: rule.amount,
            credit: 0,
          },
          {
            accountCode: creditAcc.code,
            accountTitle: creditAcc.title,
            description: voucherDesc,
            debit: 0,
            credit: rule.amount,
          },
        ],
      });

      const currentDueIdx = shamsiToDayIndex(rule.nextDueDate);
      const baseIdx = Math.max(todayIdx, currentDueIdx);
      const nextDate = dayIndexToShamsi(baseIdx + FREQ_DAYS[rule.frequency]);

      updateRules(
        rules.map((r) =>
          r.id === rule.id
            ? { ...r, lastPostedDate: todayShamsi, nextDueDate: nextDate }
            : r
        )
      );
      showToast(`سند «${rule.title}» ثبت شد · سررسید بعدی: ${toPersianDigits(nextDate)}`);
      onPosted?.();
    } finally {
      setPostingId(null);
    }
  };

  const dueCount = useMemo(
    () => rules.filter((r) => r.active && shamsiToDayIndex(r.nextDueDate) <= todayIdx).length,
    [rules, todayIdx]
  );

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4 no-print"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                  <Repeat className="w-4.5 h-4.5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    زمان‌بندی اسناد تکرارشونده (اجاره، قبوض و هزینه‌های دوره‌ای)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {dueCount > 0
                      ? `${toPersianDigits(dueCount)} الگوی سند آماده صدور در تاریخ امروز (${toPersianDigits(todayShamsi)})`
                      : `همه الگوهای دوره‌ای به‌روز هستند · ${toPersianDigits(rules.length)} الگوی فعال`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAddForm((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showAddForm ? 'بستن فرم' : 'الگوی جدید'}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="بستن"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {showAddForm && (
                <form
                  onSubmit={handleCreateRule}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        عنوان الگوی تکرارشونده
                      </label>
                      <input
                        type="text"
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="مثلاً: اجاره ماهیانه انبار شماره ۲"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        دوره تکرار
                      </label>
                      <select
                        value={frequency}
                        onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        <option value="weekly">هفتگی (۷ روزه)</option>
                        <option value="monthly">ماهانه (۳۰ روزه)</option>
                        <option value="quarterly">فصلی (۹۰ روزه)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        سرفصل بدهکار (هزینه / دارایی)
                      </label>
                      <select
                        value={debitCode}
                        onChange={(e) => setDebitCode(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {leafAccounts.map((acc) => (
                          <option key={acc.id} value={acc.code}>
                            {toPersianDigits(acc.code)} — {acc.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        سرفصل بستانکار (بانک / صندوق / پرداختنی)
                      </label>
                      <select
                        value={creditCode}
                        onChange={(e) => setCreditCode(e.target.value)}
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {leafAccounts.map((acc) => (
                          <option key={acc.id} value={acc.code}>
                            {toPersianDigits(acc.code)} — {acc.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        مبلغ سند (ریال)
                      </label>
                      <MoneyInput
                        value={amount}
                        onValueChange={setAmount}
                        placeholder="مثلاً: 150000000"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-code tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        سررسید بعدی (شمسی)
                      </label>
                      <input
                        type="text"
                        value={nextDueDate}
                        onChange={(e) => setNextDueDate(e.target.value)}
                        placeholder="1405/01/01"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-code tabular-nums"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={postAsPermanent}
                          onChange={(e) => setPostAsPermanent(e.target.checked)}
                          className="rounded border-slate-300 dark:border-slate-700 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span>ثبت مستقیم به‌صورت قطعی</span>
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      شرح پیش‌فرض سند
                    </label>
                    <input
                      type="text"
                      value={descriptionTemplate}
                      onChange={(e) => setDescriptionTemplate(e.target.value)}
                      placeholder="شرحی که در سند حسابداری درج می‌شود..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowAddForm(false)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      انصراف
                    </button>
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      ذخیره الگو
                    </button>
                  </div>
                </form>
              )}

              {rules.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  هنوز الگوی سند تکرارشونده‌ای ثبت نشده است. با دکمه «الگوی جدید» اولین زمان‌بندی خود را بسازید.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {rules.map((rule) => {
                    const dueDiff = shamsiToDayIndex(rule.nextDueDate) - todayIdx;
                    const isDue = dueDiff <= 0;
                    const debitAcc = resolveAccount(rule.debitAccountCode, defaultExpenseCode);
                    const creditAcc = resolveAccount(rule.creditAccountCode, defaultBankCode);

                    return (
                      <div
                        key={rule.id}
                        className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                          isDue
                            ? 'bg-amber-50/45 dark:bg-amber-950/15'
                            : 'bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {rule.title}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              · {FREQ_LABELS[rule.frequency]}
                            </span>
                            {isDue ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {dueDiff === 0
                                    ? 'سررسید امروز'
                                    : `${toPersianDigits(Math.abs(dueDiff))} روز معوق`}
                                </span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 font-code tabular-nums">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span>
                                  سررسید: {toPersianDigits(rule.nextDueDate)} ({toPersianDigits(dueDiff)} روز دیگر)
                                </span>
                              </span>
                            )}
                          </div>

                          <div className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              بدهکار:{' '}
                              <span className="font-code text-slate-700 dark:text-slate-300">
                                {toPersianDigits(debitAcc.code)}
                              </span>{' '}
                              {debitAcc.title}
                            </span>
                            <span>·</span>
                            <span>
                              بستانکار:{' '}
                              <span className="font-code text-slate-700 dark:text-slate-300">
                                {toPersianDigits(creditAcc.code)}
                              </span>{' '}
                              {creditAcc.title}
                            </span>
                            {rule.lastPostedDate && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>آخرین ثبت: {toPersianDigits(rule.lastPostedDate)}</span>
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                          <div className="text-left font-code tabular-nums">
                            <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                              {formatMoney(rule.amount, profile.currencyUnit)}
                            </div>
                            <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              {rule.postAsPermanent ? 'ثبت قطعی' : 'ثبت پیش‌نویس'}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={postingId === rule.id}
                            onClick={() => void handlePostRule(rule)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                              isDue
                                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                : 'bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white'
                            }`}
                          >
                            {postingId === rule.id ? 'در حال ثبت...' : 'ثبت سند دوره'}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteRule(rule.id)}
                            title="حذف الگوی تکرارشونده"
                            aria-label={`حذف ${rule.title}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
