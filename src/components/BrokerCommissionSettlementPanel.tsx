import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Landmark,
  Receipt,
  Wallet,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  BrokerCollectionCommissionRow,
  computeCollectionBasedCommissions,
} from '../lib/enterpriseAccounting';
import {
  exportToCsv,
  formatMoney,
  getTodayShamsi,
  toPersianDigits,
} from '../lib/format';
import { MoneyInput } from './ui/MoneyInput';

type CommissionBasis = 'collected' | 'accrual';
type SettlementMode = 'accrue_payable' | 'direct_payout';

interface BrokerCommissionSettlementPanelProps {
  compactModal?: boolean;
}

export const BrokerCommissionSettlementPanel: React.FC<BrokerCommissionSettlementPanelProps> = ({
  compactModal = false,
}) => {
  const {
    parties,
    invoices,
    cheques,
    vouchers,
    accounts,
    partyBalances,
    profile,
    postBrokerCommissionVoucher,
    createVoucher,
    showToast,
  } = useAccounting();
  const unit = profile.currencyUnit;
  const today = getTodayShamsi();

  const [basis, setBasis] = useState<CommissionBasis>('collected');
  const [excludeVat, setExcludeVat] = useState(true);
  const [expandedBrokerId, setExpandedBrokerId] = useState<string | null>(null);

  // Settlement Drawer/Modal state
  const [settlingBroker, setSettlingBroker] = useState<BrokerCollectionCommissionRow | null>(null);
  const [settlementMode, setSettlementMode] = useState<SettlementMode>('direct_payout');
  const [settlementAmountIrr, setSettlementAmountIrr] = useState<number>(0);
  const [settlementDate, setSettlementDate] = useState<string>(today);
  const [payoutAccountCode, setPayoutAccountCode] = useState<string>('');
  const [settlementNote, setSettlementNote] = useState<string>('');
  const [isPosting, setIsPosting] = useState(false);

  const cashBankAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          (a.code.startsWith('101') || a.code.startsWith('102')) &&
          a.level === 'moein' &&
          a.active !== false
      ),
    [accounts]
  );

  const rows = useMemo(
    () =>
      computeCollectionBasedCommissions({
        parties,
        invoices,
        cheques,
        vouchers,
        partyBalances,
        excludeVat,
      }),
    [parties, invoices, cheques, vouchers, partyBalances, excludeVat]
  );

  const totals = useMemo(
    () =>
      rows.reduce(
        (acc, r) => ({
          netSalesIrr: acc.netSalesIrr + r.netSalesBaseIrr,
          actualCollectedIrr: acc.actualCollectedIrr + r.actualCollectedIrr,
          earnedCommIrr: acc.earnedCommIrr + r.earnedCommissionIrr,
          pendingCommIrr: acc.pendingCommIrr + r.pendingCommissionIrr,
          alreadySettledIrr: acc.alreadySettledIrr + r.alreadySettledIrr,
          remainingPayableIrr:
            acc.remainingPayableIrr +
            (basis === 'collected' ? r.remainingPayableIrr : r.remainingAccrualPayableIrr),
        }),
        {
          netSalesIrr: 0,
          actualCollectedIrr: 0,
          earnedCommIrr: 0,
          pendingCommIrr: 0,
          alreadySettledIrr: 0,
          remainingPayableIrr: 0,
        }
      ),
    [rows, basis]
  );

  const openSettlement = (row: BrokerCollectionCommissionRow) => {
    const defaultAmt =
      basis === 'collected' ? row.remainingPayableIrr : row.remainingAccrualPayableIrr;
    setSettlingBroker(row);
    setSettlementAmountIrr(defaultAmt);
    setSettlementDate(today);
    setSettlementMode('direct_payout');
    setPayoutAccountCode(cashBankAccounts[0]?.code ?? '10201');
    setSettlementNote(
      basis === 'collected'
        ? `تسویه پورسانت بر اساس وصول واقعی (${toPersianDigits(row.collectionRatioPct)}٪ وصولی)`
        : `تسویه پورسانت کل فروش دوره ${profile.fiscalYear}`
    );
  };

  const handleConfirmSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settlingBroker) return;
    const amount = Math.round(settlementAmountIrr);
    if (amount <= 0) {
      showToast('مبلغ تسویه پورسانت باید بزرگ‌تر از صفر باشد.', 'warning');
      return;
    }

    setIsPosting(true);
    try {
      if (settlementMode === 'accrue_payable') {
        await postBrokerCommissionVoucher({
          partyId: settlingBroker.partyId,
          partyName: settlingBroker.partyName,
          amountIrr: amount,
          date: settlementDate || today,
          periodLabel:
            settlementNote.trim() ||
            `وصول واقعی دوره ${profile.fiscalYear} (${toPersianDigits(settlingBroker.collectionRatioPct)}٪)`,
        });
      } else {
        const payAcc =
          cashBankAccounts.find((a) => a.code === payoutAccountCode) ||
          accounts.find((a) => a.code === '10201') ||
          accounts.find((a) => a.code === '10101');
        if (!payAcc) {
          showToast('حساب بانک یا صندوق برای پرداخت یافت نشد.', 'error');
          return;
        }
        const commExpenseAcc = accounts.find((a) => a.code === '80501');
        const created = await createVoucher({
          date: settlementDate || today,
          description: `تسویه نقدی/بانکی پورسانت ${settlingBroker.partyName} — ${settlementNote.trim() || `بر اساس وصول واقعی دوره ${profile.fiscalYear}`}`,
          voucherType: 'treasury',
          status: 'permanent',
          lines: [
            {
              accountCode: commExpenseAcc?.code || '80501',
              accountTitle: commExpenseAcc?.title || 'پورسانت کارگزاران بازار و حمل بار نخ',
              partyId: settlingBroker.partyId,
              partyName: settlingBroker.partyName,
              description: `تسویه پورسانت وصول‌شده ${settlingBroker.partyName}`,
              debit: amount,
              credit: 0,
            },
            {
              accountCode: payAcc.code,
              accountTitle: payAcc.title,
              description: `پرداخت پورسانت ${settlingBroker.partyName}`,
              debit: 0,
              credit: amount,
            },
          ],
        });
        showToast(
          `سند تسویه پورسانت ${settlingBroker.partyName} (#${created.voucherNumber}) با موفقیت صادر شد.`
        );
      }
      setSettlingBroker(null);
    } finally {
      setIsPosting(false);
    }
  };

  const handleCopyStatement = async (row: BrokerCollectionCommissionRow) => {
    const payable =
      basis === 'collected' ? row.remainingPayableIrr : row.remainingAccrualPayableIrr;
    const text = [
      `صورت‌حساب پورسانت بازاریاب — ${profile.companyName}`,
      `بازاریاب: ${row.partyName} (کد ${row.partyCode}) · نرخ: ${toPersianDigits(row.commissionRate)}٪`,
      `تاریخ گزارش: ${toPersianDigits(today)}`,
      '--------------------------------',
      `فروش خالص (${toPersianDigits(row.invoiceCount)} فاکتور): ${formatMoney(row.netSalesBaseIrr, unit)}`,
      `وصول واقعی تاییدشده (نقد + چک پاس‌شده): ${formatMoney(row.actualCollectedIrr, unit)} (${toPersianDigits(row.collectionRatioPct)}٪)`,
      `پورسانت قطعی بر اساس وصول واقعی: ${formatMoney(row.earnedCommissionIrr, unit)}`,
      `پورسانت معلق (چک در جریان / نسیه): ${formatMoney(row.pendingCommissionIrr, unit)}`,
      `تسویه‌شده قبلی در دفاتر: ${formatMoney(row.alreadySettledIrr, unit)}`,
      `مانده قابل پرداخت فعلی: ${formatMoney(payable, unit)}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      showToast(`صورت‌حساب پورسانت «${row.partyName}» کپی شد.`);
    } catch {
      showToast('کپی در کلیپ‌بورد انجام نشد.', 'error');
    }
  };

  const handleExportCsv = () => {
    exportToCsv(
      `broker-commissions-collected-${today.replace(/\//g, '-')}`,
      [
        'کد بازاریاب',
        'نام بازاریاب',
        'نرخ پورسانت (%)',
        'تعداد فاکتور',
        'فروش خالص (ریال)',
        'وصول واقعی (ریال)',
        'درصد وصول (%)',
        'پورسانت قطعی وصول‌شده (ریال)',
        'پورسانت معلق (ریال)',
        'تسویه‌شده قبلی (ریال)',
        'مانده قابل تسویه (ریال)',
      ],
      rows.map((r) => [
        r.partyCode,
        r.partyName,
        r.commissionRate,
        r.invoiceCount,
        r.netSalesBaseIrr,
        r.actualCollectedIrr,
        r.collectionRatioPct,
        r.earnedCommissionIrr,
        r.pendingCommissionIrr,
        r.alreadySettledIrr,
        basis === 'collected' ? r.remainingPayableIrr : r.remainingAccrualPayableIrr,
      ])
    );
    showToast('فایل اکسل تسویه پورسانت بازاریابان دانلود شد.');
  };

  return (
    <div className="space-y-4 print-container">
      {/* Header & Basis Switcher */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            تسویه پورسانت بازاریابان بر اساس وصول واقعی (نقد و چک پاس‌شده)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تفکیک خودکار پورسانت قطعی (سهم وصول‌شده فاکتورها) از پورسانت معلق (چک‌های در جریان و نسیه) با صدور یک‌کلیک سند تسویه
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setBasis('collected')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                basis === 'collected'
                  ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              مبنای وصول واقعی (پیشنهادی)
            </button>
            <button
              type="button"
              onClick={() => setBasis('accrual')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                basis === 'accrual'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
              }`}
            >
              مبنای کل فروش (تعهدی)
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-2">
            <input
              type="checkbox"
              checked={excludeVat}
              onChange={(e) => setExcludeVat(e.target.checked)}
              className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>بدون مالیات ارزش افزوده</span>
          </label>

          {!compactModal && (
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>اکسل</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 Flat KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">فروش خالص بازاریابان</div>
          <div className="mt-1.5 text-lg font-bold font-code tabular-nums text-slate-900 dark:text-white">
            {formatMoney(totals.netSalesIrr, unit)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">وصول واقعی تاییدشده</div>
          <div className="mt-1.5 text-lg font-bold font-code tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatMoney(totals.actualCollectedIrr, unit)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">
            {basis === 'collected' ? 'مانده پورسانت قابل تسویه (وصول‌شده)' : 'مانده پورسانت کل فروش'}
          </div>
          <div className="mt-1.5 text-lg font-bold font-code tabular-nums text-teal-700 dark:text-teal-400">
            {formatMoney(totals.remainingPayableIrr, unit)}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500">پورسانت معلق (چک در جریان و نسیه)</div>
          <div className="mt-1.5 text-lg font-bold font-code tabular-nums text-amber-700 dark:text-amber-400">
            {formatMoney(totals.pendingCommIrr, unit)}
          </div>
        </div>
      </div>

      {/* Main Brokers Commission Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-500">
                <th className="py-3 px-3 w-8" />
                <th className="py-3 px-3">بازاریاب / واسطه</th>
                <th className="py-3 px-3 text-left">نرخ / فاکتور</th>
                <th className="py-3 px-3 text-left">فروش خالص</th>
                <th className="py-3 px-3 text-left">وصول واقعی (نقد + چک پاس‌شده)</th>
                <th className="py-3 px-3 text-left">پورسانت قطعی</th>
                <th className="py-3 px-3 text-left">پورسانت معلق</th>
                <th className="py-3 px-3 text-left">تسویه‌شده قبلی</th>
                <th className="py-3 px-3 text-left">مانده قابل تسویه</th>
                <th className="py-3 px-3 text-left no-print">عملیات تسویه</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-500">
                    بازاریاب یا واسطه‌ای با نرخ پورسانت ثبت نشده است. از بخش طرف‌حساب‌ها یک «واسطه / بازاریاب» تعریف کنید.
                  </td>
                </tr>
              ) : (
                rows.map((row) => {
                  const isExpanded = expandedBrokerId === row.partyId;
                  const payableNow =
                    basis === 'collected' ? row.remainingPayableIrr : row.remainingAccrualPayableIrr;

                  return (
                    <React.Fragment key={row.partyId}>
                      <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                        <td className="py-3 px-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedBrokerId(isExpanded ? null : row.partyId)
                            }
                            title="مشاهده ریز فاکتورها و وضعیت وصول"
                            className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </button>
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedBrokerId(isExpanded ? null : row.partyId)
                            }
                            className="text-right hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer"
                          >
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {row.partyName}
                            </div>
                            <div className="text-[11px] font-code text-slate-500">
                              کد {row.partyCode}
                              {row.returnCount > 0 && ` · ${toPersianDigits(row.returnCount)} برگشتی`}
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-3 text-left font-code tabular-nums">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            {toPersianDigits(row.commissionRate)}٪
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {toPersianDigits(row.invoiceCount)} فاکتور
                          </div>
                        </td>
                        <td className="py-3 px-3 text-left font-code tabular-nums text-slate-800 dark:text-slate-200">
                          {formatMoney(row.netSalesBaseIrr, unit, false)}
                        </td>
                        <td className="py-3 px-3 text-left">
                          <div className="font-code tabular-nums font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoney(row.actualCollectedIrr, unit, false)}
                          </div>
                          <div className="flex items-center justify-end gap-1.5 mt-1">
                            <span className="text-[11px] font-code tabular-nums text-slate-500">
                              {toPersianDigits(row.collectionRatioPct)}٪
                            </span>
                            <div className="w-16 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-600 rounded-full"
                                style={{ width: `${row.collectionRatioPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-left font-code tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatMoney(
                            basis === 'collected'
                              ? row.earnedCommissionIrr
                              : row.totalAccrualCommissionIrr,
                            unit,
                            false
                          )}
                        </td>
                        <td className="py-3 px-3 text-left font-code tabular-nums text-amber-700 dark:text-amber-400">
                          {formatMoney(row.pendingCommissionIrr, unit, false)}
                        </td>
                        <td className="py-3 px-3 text-left font-code tabular-nums text-slate-500">
                          {formatMoney(row.alreadySettledIrr, unit, false)}
                        </td>
                        <td className="py-3 px-3 text-left font-code tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {formatMoney(payableNow, unit, false)}
                        </td>
                        <td className="py-3 px-3 text-left no-print">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyStatement(row)}
                              title="کپی صورت‌حساب برای ارسال به بازاریاب"
                              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={payableNow <= 0}
                              onClick={() => openSettlement(row)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold disabled:opacity-40 whitespace-nowrap cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>تسویه پورسانت</span>
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Invoice-by-Invoice Collection Breakdown */}
                      {isExpanded && (
                        <tr className="bg-slate-50/70 dark:bg-slate-950/60">
                          <td colSpan={10} className="p-4">
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  تفکیک وصول فاکتورهای {row.partyName}
                                </span>
                                <div className="flex flex-wrap items-center gap-3 font-code tabular-nums">
                                  <span>نقد و کارتخوان: {formatMoney(row.cashBankCollectedIrr, unit)}</span>
                                  <span>·</span>
                                  <span>چک پاس‌شده: {formatMoney(row.clearedChequesIrr, unit)}</span>
                                  <span>·</span>
                                  <span>وصول بعدی نسیه: {formatMoney(row.laterCreditCollectedIrr, unit)}</span>
                                  <span>·</span>
                                  <span className="text-amber-700 dark:text-amber-400">
                                    چک در جریان: {formatMoney(row.pendingChequesIrr, unit)}
                                  </span>
                                  {row.bouncedChequesIrr > 0 && (
                                    <>
                                      <span>·</span>
                                      <span className="text-rose-700 dark:text-rose-400">
                                        چک برگشتی: {formatMoney(row.bouncedChequesIrr, unit)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>

                              {row.invoices.length === 0 ? (
                                <div className="text-xs text-slate-500 py-3">
                                  فاکتور فروشی به این بازاریاب منتسب نشده است.
                                </div>
                              ) : (
                                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900">
                                  <table className="w-full text-right text-[11px] border-collapse">
                                    <thead>
                                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                                        <th className="py-2 px-3">شماره فاکتور</th>
                                        <th className="py-2 px-3">تاریخ</th>
                                        <th className="py-2 px-3">مشتری</th>
                                        <th className="py-2 px-3 text-left">جمع کل فاکتور</th>
                                        <th className="py-2 px-3 text-left">نقد / کارتخوان</th>
                                        <th className="py-2 px-3 text-left">چک پاس‌شده / وصول نسیه</th>
                                        <th className="py-2 px-3 text-left">مانده وصول‌نشده</th>
                                        <th className="py-2 px-3 text-left">درصد وصول</th>
                                        <th className="py-2 px-3 text-left">پورسانت قطعی</th>
                                        <th className="py-2 px-3 text-left">پورسانت معلق</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                      {row.invoices.map((inv) => {
                                        const uncollected =
                                          inv.pendingChequesIrr +
                                          inv.bouncedChequesIrr +
                                          inv.openCreditIrr;
                                        return (
                                          <tr key={inv.invoiceId}>
                                            <td className="py-2 px-3 font-code font-semibold text-slate-900 dark:text-white">
                                              {inv.invoiceNumber}
                                            </td>
                                            <td className="py-2 px-3 font-code tabular-nums text-slate-600 dark:text-slate-400">
                                              {toPersianDigits(inv.date)}
                                            </td>
                                            <td className="py-2 px-3 text-slate-800 dark:text-slate-200">
                                              {inv.customerName}
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums">
                                              {formatMoney(inv.grandTotalIrr, unit, false)}
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums text-emerald-700 dark:text-emerald-400">
                                              {formatMoney(inv.cashBankCollectedIrr, unit, false)}
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums text-emerald-700 dark:text-emerald-400">
                                              {formatMoney(
                                                inv.clearedChequesIrr + inv.laterCreditCollectedIrr,
                                                unit,
                                                false
                                              )}
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums text-amber-700 dark:text-amber-400">
                                              {formatMoney(uncollected, unit, false)}
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums font-semibold">
                                              {toPersianDigits(inv.collectionRatioPct)}٪
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums font-bold text-teal-700 dark:text-teal-400">
                                              {formatMoney(inv.earnedCommissionIrr, unit, false)}
                                            </td>
                                            <td className="py-2 px-3 text-left font-code tabular-nums text-slate-500">
                                              {formatMoney(inv.pendingCommissionIrr, unit, false)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* One-Click Commission Settlement Modal */}
      {settlingBroker && (
        <div
          className="fixed inset-0 z-[85] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setSettlingBroker(null)}
        >
          <form
            onSubmit={handleConfirmSettlement}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  صدور سند تسویه پورسانت — {settlingBroker.partyName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  پورسانت وصول‌شده: {formatMoney(settlingBroker.earnedCommissionIrr, unit)} · تسویه‌شده قبلی:{' '}
                  {formatMoney(settlingBroker.alreadySettledIrr, unit)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettlingBroker(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Mode selector */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSettlementMode('direct_payout')}
                  className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
                    settlementMode === 'direct_payout'
                      ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    <Wallet className="w-4 h-4" />
                    <span>پرداخت مستقیم (بانک / صندوق)</span>
                  </div>
                  <div className="text-[11px] opacity-80 mt-1">
                    ثبت هزینه ۸۰۵۰۱ و کسر مستقیم از حساب بانک/صندوق
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setSettlementMode('accrue_payable')}
                  className={`p-3 rounded-xl border text-right transition-colors cursor-pointer ${
                    settlementMode === 'accrue_payable'
                      ? 'border-teal-600 bg-teal-50/70 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    <Receipt className="w-4 h-4" />
                    <span>ثبت بستانکاری بازاریاب</span>
                  </div>
                  <div className="text-[11px] opacity-80 mt-1">
                    ثبت هزینه ۸۰۵۰۱ در بستانکار حساب تفصیلی بازاریاب
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1">
                    مبلغ تسویه ({unit === 'IRT' ? 'تومان' : 'ریال'})
                  </label>
                  <MoneyInput
                    value={unit === 'IRT' ? Math.round(settlementAmountIrr / 10) : settlementAmountIrr}
                    onValueChange={(val) =>
                      setSettlementAmountIrr(unit === 'IRT' ? Math.round(val * 10) : Math.round(val))
                    }
                    unitLabel={unit === 'IRT' ? 'تومان' : 'ریال'}
                    placeholder="ورود مبلغ تسویه"
                    className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">تاریخ سند (شمسی)</label>
                  <input
                    value={settlementDate}
                    onChange={(e) => setSettlementDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-code tabular-nums"
                  />
                </div>
              </div>

              {settlementMode === 'direct_payout' && (
                <div>
                  <label className="flex items-center gap-1.5 text-slate-500 mb-1">
                    <Landmark className="w-3.5 h-3.5" />
                    <span>حساب پرداخت‌کننده (بانک / صندوق)</span>
                  </label>
                  <select
                    value={payoutAccountCode}
                    onChange={(e) => setPayoutAccountCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {cashBankAccounts.map((acc) => (
                      <option key={acc.id} value={acc.code}>
                        {acc.code} — {acc.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-slate-500 mb-1">شرح سند حسابداری</label>
                <input
                  value={settlementNote}
                  onChange={(e) => setSettlementNote(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-950 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettlingBroker(null)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={isPosting || settlementAmountIrr <= 0}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-700 hover:bg-teal-800 text-white disabled:opacity-40 cursor-pointer"
              >
                {isPosting ? 'در حال ثبت سند...' : 'تأیید و صدور سند تسویه'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
