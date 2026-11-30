import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Building2,
  CheckCircle2,
  Landmark,
  Printer,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  formatMoney,
  getTodayShamsi,
  numberToPersianWords,
  toPersianDigits,
} from '../lib/format';
import { Cheque, ChequeStatus } from '../types/accounting';

interface BatchChequeWizardModalProps {
  open: boolean;
  cheques: Cheque[];
  onClose: () => void;
  onSuccess?: () => void;
}

export const BatchChequeWizardModal: React.FC<BatchChequeWizardModalProps> = ({
  open,
  cheques,
  onClose,
  onSuccess,
}) => {
  const { accounts, profile, updateChequeStatus, showToast } = useAccounting();

  const bankAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.code.startsWith('102') && (a.level === 'moein' || a.level === 'tafsili') && a.active !== false)
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const [targetStatus, setTargetStatus] = useState<'deposited' | 'cleared'>('deposited');
  const [bankAccountCode, setBankAccountCode] = useState<string>(
    () => bankAccounts[0]?.code || '10201'
  );
  const [submitting, setSubmitting] = useState(false);

  const effectiveBankCode = useMemo(() => {
    if (bankAccounts.some((b) => b.code === bankAccountCode)) return bankAccountCode;
    return bankAccounts[0]?.code || '10201';
  }, [bankAccounts, bankAccountCode]);

  const selectedBankTitle = useMemo(
    () => bankAccounts.find((b) => b.code === effectiveBankCode)?.title || 'حساب بانکی منتخب',
    [bankAccounts, effectiveBankCode]
  );

  const eligibleCheques = useMemo(() => {
    return cheques.filter((ch) => {
      if (targetStatus === 'deposited') {
        return ch.direction === 'receivable' && ch.status === 'in_box';
      }
      return ch.status === 'in_box' || ch.status === 'deposited';
    });
  }, [cheques, targetStatus]);

  const skippedCount = cheques.length - eligibleCheques.length;
  const totalAmount = useMemo(
    () => eligibleCheques.reduce((sum, ch) => sum + ch.amount, 0),
    [eligibleCheques]
  );

  const todayShamsi = getTodayShamsi();

  const handleExecute = async () => {
    if (eligibleCheques.length === 0) {
      showToast('هیچ چک واجد شرایطی برای عملیات انتخاب‌شده وجود ندارد.');
      return;
    }
    setSubmitting(true);
    try {
      for (const ch of eligibleCheques) {
        await updateChequeStatus(ch.id, targetStatus as ChequeStatus, {
          bankAccountCode: effectiveBankCode,
        });
      }
      showToast(
        targetStatus === 'deposited'
          ? `${toPersianDigits(eligibleCheques.length)} فقره چک با موفقیت به «${selectedBankTitle}» واگذار شد.`
          : `${toPersianDigits(eligibleCheques.length)} فقره چک با موفقیت در «${selectedBankTitle}» وصول / پاس شد.`
      );
      onSuccess?.();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrintSlip = () => {
    window.print();
  };

  const printableSlip =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div className="hidden print:block p-6 bg-white text-slate-900" dir="rtl">
            <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-center justify-between">
              <div>
                <h1 className="text-lg font-extrabold">
                  {targetStatus === 'deposited'
                    ? 'برگ واگذاری گروهی اسناد دریافتنی به بانک'
                    : 'برگ وصول و تسویه گروهی چک‌ها'}
                </h1>
                <p className="text-xs text-slate-600 mt-0.5">
                  {profile.companyName} · سال مالی {toPersianDigits(profile.fiscalYear)}
                </p>
              </div>
              <div className="text-left text-xs font-code tabular-nums space-y-0.5">
                <div>تاریخ: {toPersianDigits(todayShamsi)}</div>
                <div>بانک مقصد: {selectedBankTitle} ({toPersianDigits(effectiveBankCode)})</div>
                <div>تعداد: {toPersianDigits(eligibleCheques.length)} فقره</div>
              </div>
            </div>

            <table className="w-full text-xs border-collapse border border-slate-400">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-400 px-2 py-1.5 text-right">ردیف</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">شناسه صیادی</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">سریال</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">طرف حساب</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">بانک عهده</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">سررسید</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-left">مبلغ</th>
                </tr>
              </thead>
              <tbody>
                {eligibleCheques.map((ch, idx) => (
                  <tr key={ch.id}>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums">
                      {toPersianDigits(idx + 1)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums">
                      {toPersianDigits(ch.sayadiId)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums">
                      {toPersianDigits(ch.serial)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5">{ch.partyName}</td>
                    <td className="border border-slate-400 px-2 py-1.5">{ch.bankName}</td>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums">
                      {toPersianDigits(ch.dueDate)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 text-left font-code tabular-nums font-bold">
                      {formatMoney(ch.amount, profile.currencyUnit)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 font-bold">
                  <td colSpan={6} className="border border-slate-400 px-2 py-2 text-right">
                    جمع کل ({numberToPersianWords(totalAmount)} ریال)
                  </td>
                  <td className="border border-slate-400 px-2 py-2 text-left font-code tabular-nums">
                    {formatMoney(totalAmount, profile.currencyUnit)}
                  </td>
                </tr>
              </tfoot>
            </table>

            <div className="grid grid-cols-3 gap-6 mt-10 text-xs text-center">
              <div className="pt-8 border-t border-slate-400">تنظیم‌کننده / خزانه‌دار</div>
              <div className="pt-8 border-t border-slate-400">تأیید مدیر مالی</div>
              <div className="pt-8 border-t border-slate-400">مهر و امضای تحویل‌گیرنده بانک</div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {printableSlip}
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
              className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
            >
              {/* Header */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 flex items-center justify-center shrink-0">
                    <Landmark className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      دستیار واگذاری و وصول گروهی چک‌ها
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {toPersianDigits(cheques.length)} فقره چک انتخاب شده · صدور خودکار سند حسابداری و برگ واگذاری بانک
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="بستن"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      نوع عملیات بانکی
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setTargetStatus('deposited')}
                        className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          targetStatus === 'deposited'
                            ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        واگذاری به بانک
                      </button>
                      <button
                        type="button"
                        onClick={() => setTargetStatus('cleared')}
                        className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          targetStatus === 'cleared'
                            ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        وصول / پاس کردن
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      حساب بانکی مقصد (سرفصل ۱۰۲)
                    </label>
                    <div className="relative">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <select
                        value={effectiveBankCode}
                        onChange={(e) => setBankAccountCode(e.target.value)}
                        className="w-full pr-8 pl-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {bankAccounts.map((bank) => (
                          <option key={bank.id} value={bank.code}>
                            {toPersianDigits(bank.code)} — {bank.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                {skippedCount > 0 && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
                    {toPersianDigits(skippedCount)} فقره از چک‌های انتخابی با عملیات «
                    {targetStatus === 'deposited' ? 'واگذاری به بانک (فقط چک دریافتنی در صندوق)' : 'وصول'}
                    » سازگار نیست و در این مرحله پردازش نمی‌شود.
                  </div>
                )}

                {/* Summary Strip */}
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      مجموع مبلغ {toPersianDigits(eligibleCheques.length)} فقره چک قابل اجرا
                    </div>
                    <div className="text-base font-extrabold text-slate-900 dark:text-slate-100 font-code tabular-nums mt-0.5">
                      {formatMoney(totalAmount, profile.currencyUnit)}
                    </div>
                    {totalAmount > 0 && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        به حروف: {numberToPersianWords(totalAmount)} ریال
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={eligibleCheques.length === 0}
                    onClick={handlePrintSlip}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>چاپ برگ واگذاری</span>
                  </button>
                </div>

                {/* Cheque Preview List */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950/70 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-3 py-2 text-right font-semibold">سریال / صیادی</th>
                        <th className="px-3 py-2 text-right font-semibold">طرف حساب</th>
                        <th className="px-3 py-2 text-right font-semibold">سررسید</th>
                        <th className="px-3 py-2 text-left font-semibold">مبلغ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {eligibleCheques.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-3 py-6 text-center text-slate-400">
                            چک واجد شرایطی برای این عملیات یافت نشد.
                          </td>
                        </tr>
                      ) : (
                        eligibleCheques.map((ch) => (
                          <tr key={ch.id} className="bg-white dark:bg-slate-900">
                            <td className="px-3 py-2 font-code tabular-nums">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {toPersianDigits(ch.serial)}
                              </div>
                              <div className="text-[10.5px] text-slate-400">
                                صیادی: {toPersianDigits(ch.sayadiId)}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-slate-700 dark:text-slate-200">
                              <div>{ch.partyName}</div>
                              <div className="text-[10.5px] text-slate-400">{ch.bankName}</div>
                            </td>
                            <td className="px-3 py-2 font-code tabular-nums text-slate-600 dark:text-slate-300">
                              {toPersianDigits(ch.dueDate)}
                            </td>
                            <td className="px-3 py-2 text-left font-code tabular-nums font-bold text-slate-900 dark:text-slate-100">
                              {formatMoney(ch.amount, profile.currencyUnit)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Footer */}
              <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  سند حسابداری هر چک به‌صورت خودکار صادر و ثبت می‌شود.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    disabled={submitting || eligibleCheques.length === 0}
                    onClick={() => void handleExecute()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {submitting
                        ? 'در حال ثبت...'
                        : targetStatus === 'deposited'
                          ? `ثبت واگذاری (${toPersianDigits(eligibleCheques.length)} فقره)`
                          : `ثبت وصول (${toPersianDigits(eligibleCheques.length)} فقره)`}
                    </span>
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
