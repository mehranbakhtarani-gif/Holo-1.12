import React, { useEffect, useMemo, useState } from 'react';
import { Columns2, GitCompareArrows, Users, CalendarRange, X } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { computePartyLedger } from '../lib/accountingEngine';
import { formatMoney, toPersianDigits } from '../lib/format';

interface SplitCompareWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  initialMode?: 'parties' | 'periods';
}

function computePeriodStats(
  invoices: ReturnType<typeof useAccounting>['invoices'],
  vouchers: ReturnType<typeof useAccounting>['vouchers'],
  fromDate: string,
  toDate: string
) {
  const scopedInvoices = invoices.filter(
    (inv) =>
      inv.status !== 'cancelled' &&
      inv.invoiceType !== 'proforma' &&
      inv.date >= fromDate &&
      inv.date <= toDate
  );
  const scopedVouchers = vouchers.filter((v) => v.date >= fromDate && v.date <= toDate);

  let salesTotal = 0;
  let purchaseTotal = 0;
  let vatTotal = 0;
  let openCredit = 0;
  for (const inv of scopedInvoices) {
    if (inv.invoiceType === 'sale') {
      salesTotal += inv.grandTotal;
      vatTotal += inv.vatAmount;
      openCredit += inv.creditAmount;
    } else if (inv.invoiceType === 'sale_return') {
      salesTotal -= inv.grandTotal;
    } else if (inv.invoiceType === 'purchase') {
      purchaseTotal += inv.grandTotal;
    } else if (inv.invoiceType === 'purchase_return') {
      purchaseTotal -= inv.grandTotal;
    }
  }

  const accountTotals = new Map<string, { code: string; title: string; debit: number; credit: number }>();
  for (const v of scopedVouchers) {
    for (const line of v.lines) {
      const existing = accountTotals.get(line.accountCode) || {
        code: line.accountCode,
        title: line.accountTitle,
        debit: 0,
        credit: 0,
      };
      existing.debit += line.debit;
      existing.credit += line.credit;
      accountTotals.set(line.accountCode, existing);
    }
  }

  const topAccounts = Array.from(accountTotals.values())
    .sort((a, b) => b.debit + b.credit - (a.debit + a.credit))
    .slice(0, 6);

  return {
    salesTotal,
    purchaseTotal,
    grossSpread: salesTotal - purchaseTotal,
    vatTotal,
    openCredit,
    invoiceCount: scopedInvoices.length,
    voucherCount: scopedVouchers.length,
    topAccounts,
  };
}

export const SplitCompareWorkspaceModal: React.FC<SplitCompareWorkspaceModalProps> = ({
  open,
  onClose,
  initialMode = 'parties',
}) => {
  const { parties, invoices, cheques, vouchers, partyBalances, profile } = useAccounting();
  const unit = profile.currencyUnit;
  const fy = profile.fiscalYear || '1405';

  const [mode, setMode] = useState<'parties' | 'periods'>(initialMode);
  const [partyAId, setPartyAId] = useState<string>(() => parties[0]?.id || '');
  const [partyBId, setPartyBId] = useState<string>(() => parties[1]?.id || parties[0]?.id || '');

  const [periodAFrom, setPeriodAFrom] = useState(`${fy}/01/01`);
  const [periodATo, setPeriodATo] = useState(`${fy}/06/31`);
  const [periodBFrom, setPeriodBFrom] = useState(`${fy}/07/01`);
  const [periodBTo, setPeriodBTo] = useState(`${fy}/12/29`);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const partyA = useMemo(() => parties.find((p) => p.id === partyAId) ?? parties[0] ?? null, [parties, partyAId]);
  const partyB = useMemo(() => parties.find((p) => p.id === partyBId) ?? parties[1] ?? parties[0] ?? null, [parties, partyBId]);

  const buildPartySummary = (party: typeof partyA) => {
    if (!party) return null;
    const balance = partyBalances.get(party.id) ?? 0;
    const partyInvoices = invoices.filter(
      (i) => i.partyId === party.id && i.status !== 'cancelled' && i.invoiceType !== 'proforma'
    );
    const sales = partyInvoices
      .filter((i) => i.invoiceType === 'sale')
      .reduce((s, i) => s + i.grandTotal, 0);
    const purchases = partyInvoices
      .filter((i) => i.invoiceType === 'purchase')
      .reduce((s, i) => s + i.grandTotal, 0);
    const openCheques = cheques.filter(
      (c) => c.partyId === party.id && (c.status === 'in_box' || c.status === 'deposited')
    );
    const openChequesTotal = openCheques.reduce((s, c) => s + c.amount, 0);
    const ledger = computePartyLedger(party.id, vouchers).slice(-6).reverse();
    return {
      party,
      balance,
      sales,
      purchases,
      invoiceCount: partyInvoices.length,
      openChequesCount: openCheques.length,
      openChequesTotal,
      ledger,
    };
  };

  const summaryA = useMemo(() => buildPartySummary(partyA), [partyA, partyBalances, invoices, cheques, vouchers]);
  const summaryB = useMemo(() => buildPartySummary(partyB), [partyB, partyBalances, invoices, cheques, vouchers]);

  const statsA = useMemo(
    () => computePeriodStats(invoices, vouchers, periodAFrom, periodATo),
    [invoices, vouchers, periodAFrom, periodATo]
  );
  const statsB = useMemo(
    () => computePeriodStats(invoices, vouchers, periodBFrom, periodBTo),
    [invoices, vouchers, periodBFrom, periodBTo]
  );

  if (!open) return null;

  const formatDeltaPct = (a: number, b: number) => {
    if (a === 0 && b === 0) return '۰٪';
    if (a === 0) return '+۱۰۰٪';
    const pct = Math.round(((b - a) / Math.abs(a)) * 100);
    return `${pct > 0 ? '+' : ''}${toPersianDigits(pct)}٪`;
  };

  return (
    <div
      className="fixed inset-0 z-[78] flex items-center justify-center bg-slate-950/65 p-3 sm:p-5 overflow-y-auto no-print"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl max-h-[92dvh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Columns2 className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                نمای مقایسه دوتایی همزمان (Split View)
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                تطبیق کنارهم دو طرف‌حساب یا دو دوره مالی برای حسابرسی سریع
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setMode('parties')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  mode === 'parties'
                    ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>دو طرف‌حساب</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('periods')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  mode === 'periods'
                    ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <CalendarRange className="w-3.5 h-3.5" />
                <span>دو دوره مالی</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن مقایسه دوتایی"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {mode === 'parties' ? (
            <>
              {summaryA && summaryB && (
                <div className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <GitCompareArrows className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    <span>اختلاف مانده حساب دو طرف‌حساب:</span>
                  </div>
                  <div className="font-code tabular-nums font-bold text-slate-900 dark:text-white">
                    {formatMoney(Math.abs(summaryA.balance - summaryB.balance), unit)}
                    <span className="font-sans font-normal text-slate-500 mr-2 text-[11px]">
                      ({summaryA.balance >= summaryB.balance ? summaryA.party.name : summaryB.party.name} مانده بالاتری دارد)
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {[
                  { label: 'ستون اول (الف)', selectedId: partyA?.id || '', onChange: setPartyAId, data: summaryA },
                  { label: 'ستون دوم (ب)', selectedId: partyB?.id || '', onChange: setPartyBId, data: summaryB },
                ].map((pane, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden flex flex-col"
                  >
                    <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-500 shrink-0">
                        {pane.label}
                      </span>
                      <select
                        value={pane.selectedId}
                        onChange={(e) => pane.onChange(e.target.value)}
                        className="flex-1 max-w-xs px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        {parties.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {pane.data ? (
                      <div className="p-4 space-y-4">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                            <div className="text-[10.5px] text-slate-500">مانده حساب جاری</div>
                            <div className="text-sm font-code tabular-nums font-bold text-slate-900 dark:text-white mt-1">
                              {formatMoney(Math.abs(pane.data.balance), unit)}
                            </div>
                            <div className="text-[10.5px] mt-0.5 text-slate-500">
                              {pane.data.balance > 0 ? 'بدهکار' : pane.data.balance < 0 ? 'بستانکار' : 'تسویه'}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                            <div className="text-[10.5px] text-slate-500">جمع فروش / خرید</div>
                            <div className="text-xs font-code tabular-nums font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                              فروش: {formatMoney(pane.data.sales, unit, false)}
                            </div>
                            <div className="text-xs font-code tabular-nums text-sky-700 dark:text-sky-400">
                              خرید: {formatMoney(pane.data.purchases, unit, false)}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                            <div className="text-[10.5px] text-slate-500">سقف اعتبار</div>
                            <div className="text-xs font-code tabular-nums font-semibold text-slate-800 dark:text-slate-200 mt-1">
                              {formatMoney(pane.data.party.creditLimit, unit)}
                            </div>
                          </div>
                          <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                            <div className="text-[10.5px] text-slate-500">چک‌های در جریان</div>
                            <div className="text-xs font-code tabular-nums font-semibold text-amber-700 dark:text-amber-400 mt-1">
                              {formatMoney(pane.data.openChequesTotal, unit)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {toPersianDigits(pane.data.openChequesCount)} فقره · {toPersianDigits(pane.data.invoiceCount)} فاکتور
                            </div>
                          </div>
                        </div>

                        <div>
                          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-2">
                            آخرین گردش‌های دفتر تفصیلی
                          </div>
                          <div className="border border-slate-200/80 dark:border-slate-800 rounded-lg overflow-hidden">
                            <table className="w-full text-right text-[11px] border-collapse">
                              <thead>
                                <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                                  <th className="py-1.5 px-2.5">تاریخ</th>
                                  <th className="py-1.5 px-2.5">شرح</th>
                                  <th className="py-1.5 px-2.5 text-left">گردش</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                {pane.data.ledger.map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    <td className="py-1.5 px-2.5 font-code text-slate-500 whitespace-nowrap">
                                      {toPersianDigits(row.date)}
                                    </td>
                                    <td className="py-1.5 px-2.5 text-slate-700 dark:text-slate-300 truncate max-w-[170px]">
                                      {row.description}
                                    </td>
                                    <td className="py-1.5 px-2.5 text-left font-code tabular-nums whitespace-nowrap">
                                      {row.debit > 0 ? (
                                        <span className="text-amber-700 dark:text-amber-400">
                                          بد {formatMoney(row.debit, unit, false)}
                                        </span>
                                      ) : (
                                        <span className="text-emerald-700 dark:text-emerald-400">
                                          بس {formatMoney(row.credit, unit, false)}
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                                {pane.data.ledger.length === 0 && (
                                  <tr>
                                    <td colSpan={3} className="py-4 text-center text-slate-400">
                                      گردشی ثبت نشده است.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-8 text-center text-xs text-slate-400">طرف‌حسابی موجود نیست.</div>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              {/* Delta Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500">تغییر فروش دوره دوم نسبت به اول</div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="font-code tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                      {statsB.salesTotal - statsA.salesTotal >= 0 ? '+' : '−'}
                      {formatMoney(Math.abs(statsB.salesTotal - statsA.salesTotal), unit)}
                    </span>
                    <span
                      className={`font-code text-xs font-bold ${
                        statsB.salesTotal >= statsA.salesTotal
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {formatDeltaPct(statsA.salesTotal, statsB.salesTotal)}
                    </span>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500">تغییر خرید دوره دوم نسبت به اول</div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="font-code tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                      {statsB.purchaseTotal - statsA.purchaseTotal >= 0 ? '+' : '−'}
                      {formatMoney(Math.abs(statsB.purchaseTotal - statsA.purchaseTotal), unit)}
                    </span>
                    <span className="font-code text-xs font-bold text-slate-600 dark:text-slate-300">
                      {formatDeltaPct(statsA.purchaseTotal, statsB.purchaseTotal)}
                    </span>
                  </div>
                </div>
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                  <div className="text-[11px] text-slate-500">تغییر تراز عملیاتی (فروش منهای خرید)</div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span className="font-code tabular-nums font-bold text-sm text-slate-900 dark:text-white">
                      {statsB.grossSpread - statsA.grossSpread >= 0 ? '+' : '−'}
                      {formatMoney(Math.abs(statsB.grossSpread - statsA.grossSpread), unit)}
                    </span>
                    <span
                      className={`font-code text-xs font-bold ${
                        statsB.grossSpread >= statsA.grossSpread
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {formatDeltaPct(statsA.grossSpread, statsB.grossSpread)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {[
                  {
                    title: 'دوره مالی اول (مبنا)',
                    from: periodAFrom,
                    to: periodATo,
                    setFrom: setPeriodAFrom,
                    setTo: setPeriodATo,
                    stats: statsA,
                  },
                  {
                    title: 'دوره مالی دوم (مقایسه)',
                    from: periodBFrom,
                    to: periodBTo,
                    setFrom: setPeriodBFrom,
                    setTo: setPeriodBTo,
                    stats: statsB,
                  },
                ].map((pane, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden"
                  >
                    <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {pane.title}
                      </span>
                      <div className="flex items-center gap-1.5 text-xs font-code" dir="ltr">
                        <input
                          value={pane.from}
                          onChange={(e) => pane.setFrom(e.target.value)}
                          className="w-24 px-2 py-1 text-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                        <span className="text-slate-400">→</span>
                        <input
                          value={pane.to}
                          onChange={(e) => pane.setTo(e.target.value)}
                          className="w-24 px-2 py-1 text-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                        />
                      </div>
                    </div>

                    <div className="p-4 space-y-4">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                          <div className="text-[10.5px] text-slate-500">جمع فروش خالص</div>
                          <div className="text-sm font-code tabular-nums font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                            {formatMoney(pane.stats.salesTotal, unit)}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                          <div className="text-[10.5px] text-slate-500">جمع خرید خالص</div>
                          <div className="text-sm font-code tabular-nums font-bold text-sky-700 dark:text-sky-400 mt-1">
                            {formatMoney(pane.stats.purchaseTotal, unit)}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                          <div className="text-[10.5px] text-slate-500">ارزش افزوده فروش</div>
                          <div className="text-xs font-code tabular-nums font-semibold text-slate-800 dark:text-slate-200 mt-1">
                            {formatMoney(pane.stats.vatTotal, unit)}
                          </div>
                        </div>
                        <div className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40">
                          <div className="text-[10.5px] text-slate-500">حجم عملیات</div>
                          <div className="text-xs font-code tabular-nums font-semibold text-slate-800 dark:text-slate-200 mt-1">
                            {toPersianDigits(pane.stats.invoiceCount)} فاکتور ·{' '}
                            {toPersianDigits(pane.stats.voucherCount)} سند
                          </div>
                        </div>
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-2">
                          پرتراکنش‌ترین حساب‌های معین در این بازه
                        </div>
                        <div className="border border-slate-200/80 dark:border-slate-800 rounded-lg overflow-hidden">
                          <table className="w-full text-right text-[11px] border-collapse">
                            <thead>
                              <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                                <th className="py-1.5 px-2.5">حساب</th>
                                <th className="py-1.5 px-2.5 text-left">گردش بدهکار</th>
                                <th className="py-1.5 px-2.5 text-left">گردش بستانکار</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {pane.stats.topAccounts.map((acc) => (
                                <tr key={acc.code}>
                                  <td className="py-1.5 px-2.5 truncate max-w-[170px]">
                                    <span className="font-code text-teal-700 dark:text-teal-400 ml-1">
                                      {acc.code}
                                    </span>
                                    <span className="text-slate-700 dark:text-slate-300">{acc.title}</span>
                                  </td>
                                  <td className="py-1.5 px-2.5 text-left font-code tabular-nums">
                                    {formatMoney(acc.debit, unit, false)}
                                  </td>
                                  <td className="py-1.5 px-2.5 text-left font-code tabular-nums">
                                    {formatMoney(acc.credit, unit, false)}
                                  </td>
                                </tr>
                              ))}
                              {pane.stats.topAccounts.length === 0 && (
                                <tr>
                                  <td colSpan={3} className="py-4 text-center text-slate-400">
                                    سندی در این بازه تاریخی ثبت نشده است.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
