import React, { useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Printer, Wallet, X } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { formatMoney, getTodayShamsi, toPersianDigits } from '../lib/format';
import { MoneyInput } from './ui/MoneyInput';

interface CashShiftCloseModalProps {
  open: boolean;
  onClose: () => void;
}

interface ShiftCloseRecord {
  id: string;
  date: string;
  closedAt: string;
  cashier: string;
  expectedCashIrr: number;
  countedCashIrr: number;
  expectedPosIrr: number;
  countedPosIrr: number;
  varianceIrr: number;
  voucherPosted: boolean;
}

const SHIFT_LOG_KEY = 'apex_cash_shift_z_reports_v1';

const DENOMINATIONS = [
  { label: 'چک‌پول ۱,۰۰۰,۰۰۰ ریالی (۱۰۰ تومانی)', valueIrr: 1_000_000 },
  { label: 'چک‌پول ۵۰۰,۰۰۰ ریالی (۵۰ تومانی)', valueIrr: 500_000 },
  { label: 'اسکناس ۲۰۰,۰۰۰ ریالی (۲۰ تومانی)', valueIrr: 200_000 },
  { label: 'اسکناس ۱۰۰,۰۰۰ ریالی (۱۰ تومانی)', valueIrr: 100_000 },
  { label: 'اسکناس ۵۰,۰۰۰ ریالی (۵ تومانی)', valueIrr: 50_000 },
];

function loadShiftHistory(): ShiftCloseRecord[] {
  try {
    const raw = window.localStorage.getItem(SHIFT_LOG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

export const CashShiftCloseModal: React.FC<CashShiftCloseModalProps> = ({ open, onClose }) => {
  const {
    accounts,
    trialBalance,
    invoices,
    profile,
    activeOperator,
    createVoucher,
    showToast,
  } = useAccounting();
  const unit = profile.currencyUnit;
  const today = getTodayShamsi();

  const cashAccount = useMemo(
    () => accounts.find((a) => a.code === '10101') || accounts.find((a) => a.code.startsWith('101')),
    [accounts]
  );

  // Expected system figures from ledger cash balance & today's card/POS receipts
  const systemSummary = useMemo(() => {
    const cashTb = cashAccount ? trialBalance.find((r) => r.accountCode === cashAccount.code) : null;
    const expectedCashIrr = cashTb ? Math.max(0, cashTb.balanceDebit - cashTb.balanceCredit) : 0;

    const todaySales = invoices.filter(
      (inv) => inv.invoiceType === 'sale' && inv.status !== 'cancelled' && inv.date === today
    );
    const todayCashPaid = todaySales.reduce((s, inv) => s + (inv.paidCash || 0), 0);
    const expectedPosIrr = todaySales.reduce((s, inv) => s + (inv.paidBank || 0), 0);

    return {
      expectedCashIrr,
      todayCashPaid,
      expectedPosIrr,
      todayInvoiceCount: todaySales.length,
    };
  }, [cashAccount, trialBalance, invoices, today]);

  const [counts, setCounts] = useState<Record<number, number>>({});
  const [looseCashIrr, setLooseCashIrr] = useState(0);
  const [countedPosIrr, setCountedPosIrr] = useState<number>(systemSummary.expectedPosIrr);
  const [note, setNote] = useState('');
  const [postAdjustmentVoucher, setPostAdjustmentVoucher] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [history, setHistory] = useState<ShiftCloseRecord[]>(loadShiftHistory);

  const countedCashIrr = useMemo(() => {
    const notesSum = DENOMINATIONS.reduce(
      (sum, d) => sum + (counts[d.valueIrr] || 0) * d.valueIrr,
      0
    );
    return notesSum + looseCashIrr;
  }, [counts, looseCashIrr]);

  const cashVarianceIrr = countedCashIrr - systemSummary.expectedCashIrr;
  const posVarianceIrr = countedPosIrr - systemSummary.expectedPosIrr;
  const totalVarianceIrr = cashVarianceIrr + posVarianceIrr;

  if (!open) return null;

  const handleCloseShift = async () => {
    setIsSaving(true);
    try {
      let voucherPosted = false;

      if (postAdjustmentVoucher && Math.abs(cashVarianceIrr) > 0 && cashAccount) {
        const varianceAccount =
          accounts.find((a) => a.code === '80401') ||
          accounts.find((a) => a.category === 'expense') ||
          accounts[0];
        const surplusAccount =
          accounts.find((a) => a.code === '40201') ||
          accounts.find((a) => a.category === 'revenue') ||
          varianceAccount;

        const absDiff = Math.abs(cashVarianceIrr);
        const lines =
          cashVarianceIrr < 0
            ? [
                {
                  accountCode: varianceAccount.code,
                  accountTitle: varianceAccount.title,
                  description: `کسری صندوق پایان شیفت (${today})`,
                  debit: absDiff,
                  credit: 0,
                },
                {
                  accountCode: cashAccount.code,
                  accountTitle: cashAccount.title,
                  description: `تعدیل کسری نقدی صندوق گزارش Z (${today})`,
                  debit: 0,
                  credit: absDiff,
                },
              ]
            : [
                {
                  accountCode: cashAccount.code,
                  accountTitle: cashAccount.title,
                  description: `اضافی نقدی صندوق گزارش Z (${today})`,
                  debit: absDiff,
                  credit: 0,
                },
                {
                  accountCode: surplusAccount.code,
                  accountTitle: surplusAccount.title,
                  description: `اضافی صندوق پایان شیفت (${today})`,
                  debit: 0,
                  credit: absDiff,
                },
              ];

        await createVoucher({
          date: today,
          description:
            note.trim() ||
            `سند تسویه و بستن شیفت صندوق (گزارش Z مورخ ${today}) — صندوقدار: ${activeOperator.fullName}`,
          voucherType: 'treasury',
          status: 'permanent',
          lines,
        });
        voucherPosted = true;
      }

      const record: ShiftCloseRecord = {
        id: `z_${Date.now()}`,
        date: today,
        closedAt: new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }),
        cashier: activeOperator.fullName,
        expectedCashIrr: systemSummary.expectedCashIrr,
        countedCashIrr,
        expectedPosIrr: systemSummary.expectedPosIrr,
        countedPosIrr,
        varianceIrr: totalVarianceIrr,
        voucherPosted,
      };
      const nextHistory = [record, ...history].slice(0, 12);
      setHistory(nextHistory);
      try {
        window.localStorage.setItem(SHIFT_LOG_KEY, JSON.stringify(nextHistory));
      } catch {
        // ignore
      }

      showToast(
        voucherPosted
          ? 'شیفت صندوق بسته شد و سند تعدیل کسری/اضافی با موفقیت ثبت گردید.'
          : 'گزارش Z پایان شیفت صندوق با موفقیت ثبت شد.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="بستن شیفت و گزارش Z صندوق روزانه"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                بستن شیفت و گزارش Z صندوق روزانه
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                تاریخ {toPersianDigits(today)} · صندوقدار: {activeOperator.fullName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>چاپ گزارش Z</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* System Expected vs Physical Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] text-slate-500">مانده سیستمی صندوق ({cashAccount?.title || 'صندوق'})</div>
              <div className="mt-1 text-base font-bold font-code tabular-nums text-slate-900 dark:text-white">
                {formatMoney(systemSummary.expectedCashIrr, unit)}
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                فروش نقدی امروز: {formatMoney(systemSummary.todayCashPaid, unit)}
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="text-[11px] text-slate-500">شمارش فیزیکی نقد + پوز</div>
              <div className="mt-1 text-base font-bold font-code tabular-nums text-teal-700 dark:text-teal-400">
                {formatMoney(countedCashIrr + countedPosIrr, unit)}
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                نقد: {formatMoney(countedCashIrr, unit)} · پوز: {formatMoney(countedPosIrr, unit)}
              </div>
            </div>

            <div
              className={`p-3.5 rounded-xl border ${
                totalVarianceIrr === 0
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30'
                  : totalVarianceIrr < 0
                    ? 'border-rose-200 dark:border-rose-900 bg-rose-50/60 dark:bg-rose-950/30'
                    : 'border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30'
              }`}
            >
              <div className="text-[11px] text-slate-600 dark:text-slate-300">
                مغایرت (کسری / اضافی شیفت)
              </div>
              <div
                className={`mt-1 text-base font-bold font-code tabular-nums ${
                  totalVarianceIrr === 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : totalVarianceIrr < 0
                      ? 'text-rose-700 dark:text-rose-400'
                      : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {totalVarianceIrr === 0
                  ? 'تراز کامل (صفر)'
                  : `${totalVarianceIrr > 0 ? 'اضافی +' : 'کسری -'}${formatMoney(
                      Math.abs(totalVarianceIrr),
                      unit
                    )}`}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                {toPersianDigits(systemSummary.todayInvoiceCount)} فاکتور فروش امروز
              </div>
            </div>
          </div>

          {/* Physical Banknote Counter */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Calculator className="w-4 h-4 text-teal-600" />
                <span>شمارش فیزیکی اسکناس و چک‌پول‌های صندوق</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setCounts({});
                  setLooseCashIrr(systemSummary.expectedCashIrr);
                  setCountedPosIrr(systemSummary.expectedPosIrr);
                }}
                className="text-[11px] text-teal-700 dark:text-teal-400 hover:underline font-semibold cursor-pointer"
              >
                تطبیق سریع با موجودی سیستم
              </button>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 px-3">نوع اسکناس / چک‌پول</th>
                    <th className="py-2 px-3 w-28 text-center">تعداد برگ</th>
                    <th className="py-2 px-3 text-left">جمع مبلغ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {DENOMINATIONS.map((d) => {
                    const qty = counts[d.valueIrr] || 0;
                    return (
                      <tr key={d.valueIrr}>
                        <td className="py-2 px-3 font-medium text-slate-800 dark:text-slate-200">
                          {d.label}
                        </td>
                        <td className="py-1.5 px-3 text-center">
                          <input
                            type="number"
                            min={0}
                            value={qty === 0 ? '' : qty}
                            placeholder="0"
                            onChange={(e) =>
                              setCounts((prev) => ({
                                ...prev,
                                [d.valueIrr]: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                              }))
                            }
                            className="w-24 px-2.5 py-1 text-center font-code tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </td>
                        <td className="py-2 px-3 text-left font-code tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatMoney(qty * d.valueIrr, unit)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Loose Cash & POS Settlement */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                سایر وجوه نقد / پول خرد صندوق (ریال)
              </label>
              <MoneyInput
                value={looseCashIrr}
                onValueChange={(n) => setLooseCashIrr(Math.max(0, Math.round(n)))}
                unitLabel="ریال"
                placeholder="۰"
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                جمع تسویه کارت‌خوان (پوز) — سیستمی: {formatMoney(systemSummary.expectedPosIrr, unit)}
              </label>
              <MoneyInput
                value={countedPosIrr}
                onValueChange={(n) => setCountedPosIrr(Math.max(0, Math.round(n)))}
                unitLabel="ریال"
                placeholder="جمع رسید پوز پایان روز"
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="space-y-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="توضیحات تحویل شیفت یا علت مغایرت صندوق (اختیاری)..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            {Math.abs(cashVarianceIrr) > 0 && (
              <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={postAdjustmentVoucher}
                  onChange={(e) => setPostAdjustmentVoucher(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <span>
                  صدور خودکار سند حسابداری تعدیل {cashVarianceIrr < 0 ? 'کسری' : 'اضافی'} صندوق به مبلغ{' '}
                  <strong className="font-code">{formatMoney(Math.abs(cashVarianceIrr), unit)}</strong>
                </span>
              </label>
            )}
          </div>

          {/* Previous Z-Reports Log */}
          {history.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                تاریخچه گزارش‌های Z بسته‌شده ({toPersianDigits(history.length)} شیفت اخیر)
              </div>
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {history.slice(0, 5).map((h) => (
                  <div
                    key={h.id}
                    className="px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-slate-700 dark:text-slate-300">
                      <strong className="font-code">{toPersianDigits(h.date)}</strong> · ساعت {h.closedAt} · {h.cashier}
                    </span>
                    <span
                      className={`font-code tabular-nums font-semibold ${
                        h.varianceIrr === 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {h.varianceIrr === 0
                        ? 'تراز کامل'
                        : `مغایرت: ${formatMoney(Math.abs(h.varianceIrr), unit)}`}
                      {h.voucherPosted ? ' · سند ثبت شد' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            بستن
          </button>
          <button
            type="button"
            disabled={isSaving}
            onClick={handleCloseShift}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{isSaving ? 'در حال ثبت...' : 'تأیید و بستن شیفت صندوق'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
