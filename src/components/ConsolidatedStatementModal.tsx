import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CheckSquare,
  Copy,
  FileSpreadsheet,
  Percent,
  Printer,
  Square,
  Users,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  formatMoney,
  getTodayShamsi,
  numberToPersianWords,
  toPersianDigits,
} from '../lib/format';
import { MessengerShareActions } from './MessengerShareActions';

interface ConsolidatedStatementModalProps {
  open: boolean;
  onClose: () => void;
  initialPartyId?: string;
  initialInvoiceIds?: string[];
}

export const ConsolidatedStatementModal: React.FC<ConsolidatedStatementModalProps> = ({
  open,
  onClose,
  initialPartyId,
  initialInvoiceIds,
}) => {
  const { parties, invoices, profile, showToast } = useAccounting();

  const [partyId, setPartyId] = useState<string>(initialPartyId || '');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [cashDiscountPct, setCashDiscountPct] = useState<number>(0);
  const [includeSettled, setIncludeSettled] = useState<boolean>(false);
  const [copied, setCopied] = useState(false);

  const partiesWithInvoices = useMemo(() => {
    const ids = new Set(
      invoices
        .filter((inv) => inv.status !== 'cancelled' && (inv.invoiceType === 'sale' || inv.invoiceType === 'proforma'))
        .map((inv) => inv.partyId)
    );
    return parties.filter((p) => ids.has(p.id) || p.partyType === 'customer' || p.partyType === 'both');
  }, [invoices, parties]);

  // Sync defaults whenever modal opens
  useEffect(() => {
    if (!open) return;
    let resolvedParty = initialPartyId || '';
    if (!resolvedParty && initialInvoiceIds && initialInvoiceIds.length > 0) {
      const firstInv = invoices.find((i) => initialInvoiceIds.includes(i.id));
      if (firstInv) resolvedParty = firstInv.partyId;
    }
    if (!resolvedParty && partiesWithInvoices.length > 0) {
      resolvedParty = partiesWithInvoices[0].id;
    }
    setPartyId(resolvedParty);
    setCashDiscountPct(0);

    const partySales = invoices.filter(
      (i) =>
        i.partyId === resolvedParty &&
        i.status !== 'cancelled' &&
        (i.invoiceType === 'sale' || i.invoiceType === 'proforma')
    );

    if (initialInvoiceIds && initialInvoiceIds.length > 0) {
      const matching = partySales.filter((i) => initialInvoiceIds.includes(i.id));
      if (matching.some((i) => i.creditAmount <= 0)) {
        setIncludeSettled(true);
      }
      setSelectedIds(new Set(matching.map((i) => i.id)));
    } else {
      const openOnes = partySales.filter((i) => i.creditAmount > 0);
      if (openOnes.length > 0) {
        setIncludeSettled(false);
        setSelectedIds(new Set(openOnes.map((i) => i.id)));
      } else {
        setIncludeSettled(true);
        setSelectedIds(new Set(partySales.slice(0, 5).map((i) => i.id)));
      }
    }
  }, [open, initialPartyId, initialInvoiceIds, invoices, partiesWithInvoices]);

  const activeParty = useMemo(
    () => parties.find((p) => p.id === partyId) || null,
    [parties, partyId]
  );

  const partyInvoices = useMemo(() => {
    return invoices
      .filter(
        (i) =>
          i.partyId === partyId &&
          i.status !== 'cancelled' &&
          (i.invoiceType === 'sale' || i.invoiceType === 'proforma') &&
          (includeSettled || i.creditAmount > 0)
      )
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [invoices, partyId, includeSettled]);

  const handlePartyChange = (nextPartyId: string) => {
    setPartyId(nextPartyId);
    const nextSales = invoices.filter(
      (i) =>
        i.partyId === nextPartyId &&
        i.status !== 'cancelled' &&
        (i.invoiceType === 'sale' || i.invoiceType === 'proforma')
    );
    const openOnes = nextSales.filter((i) => i.creditAmount > 0);
    if (openOnes.length > 0) {
      setIncludeSettled(false);
      setSelectedIds(new Set(openOnes.map((i) => i.id)));
    } else {
      setIncludeSettled(true);
      setSelectedIds(new Set(nextSales.slice(0, 5).map((i) => i.id)));
    }
  };

  const toggleInvoice = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    if (partyInvoices.every((i) => selectedIds.has(i.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(partyInvoices.map((i) => i.id)));
    }
  };

  const selectedList = useMemo(
    () => partyInvoices.filter((i) => selectedIds.has(i.id)),
    [partyInvoices, selectedIds]
  );

  const totals = useMemo(() => {
    let grossTotal = 0;
    let totalPaid = 0;
    let openBalance = 0;
    for (const inv of selectedList) {
      grossTotal += inv.grandTotal;
      totalPaid += inv.paidCash + inv.paidBank + inv.paidCheque;
      openBalance += inv.creditAmount;
    }
    const basePayable = openBalance > 0 ? openBalance : grossTotal;
    const discountAmount = Math.round((basePayable * Math.max(0, Math.min(35, cashDiscountPct))) / 100);
    const netPayable = Math.max(0, basePayable - discountAmount);
    return { grossTotal, totalPaid, openBalance, basePayable, discountAmount, netPayable };
  }, [selectedList, cashDiscountPct]);

  const todayShamsi = getTodayShamsi();

  const shareText = useMemo(() => {
    if (!activeParty || selectedList.length === 0) return '';
    const lines = [
      `صورتحساب تجمیعی فاکتورها — ${profile.companyName}`,
      `مشتری گرامی: ${activeParty.name}`,
      `تاریخ گزارش: ${toPersianDigits(todayShamsi)}`,
      '────────────────────',
      ...selectedList.map(
        (inv, idx) =>
          `${toPersianDigits(idx + 1)}. فاکتور ${toPersianDigits(inv.invoiceNumber)} (${toPersianDigits(inv.date)}) | کل: ${formatMoney(inv.grandTotal, profile.currencyUnit)} | مانده: ${formatMoney(inv.creditAmount, profile.currencyUnit)}`
      ),
      '────────────────────',
      `جمع کل فاکتورها: ${formatMoney(totals.grossTotal, profile.currencyUnit)}`,
      `جمع پرداخت‌شده: ${formatMoney(totals.totalPaid, profile.currencyUnit)}`,
      ...(totals.discountAmount > 0
        ? [
            `تخفیف تسویه نقدی (${toPersianDigits(cashDiscountPct)}٪): ${formatMoney(totals.discountAmount, profile.currencyUnit)}`,
          ]
        : []),
      `خالص قابل پرداخت: ${formatMoney(totals.netPayable, profile.currencyUnit)}`,
      `به حروف: ${numberToPersianWords(totals.netPayable)} ریال`,
    ];
    return lines.join('\n');
  }, [activeParty, selectedList, profile.companyName, profile.currencyUnit, todayShamsi, totals, cashDiscountPct]);

  const handleCopyText = async () => {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      showToast('متن صورتحساب تجمیعی در کلیپ‌بورد کپی شد.');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('امکان کپی خودکار در این مرورگر فعال نبود.');
    }
  };

  const printableSheet =
    open && activeParty && typeof document !== 'undefined'
      ? createPortal(
          <div className="hidden print:block p-6 bg-white text-slate-900" dir="rtl">
            <div className="border-b-2 border-slate-900 pb-3 mb-4 flex items-center justify-between">
              <div>
                <h1 className="text-lg font-extrabold">صورتحساب تجمیعی مشتری</h1>
                <p className="text-xs text-slate-600 mt-0.5">
                  {profile.companyName} · سال مالی {toPersianDigits(profile.fiscalYear)}
                </p>
              </div>
              <div className="text-left text-xs font-code tabular-nums space-y-0.5">
                <div>تاریخ صدور: {toPersianDigits(todayShamsi)}</div>
                <div>طرف حساب: {activeParty.name}</div>
                {activeParty.phone && <div>تلفن: {toPersianDigits(activeParty.phone)}</div>}
              </div>
            </div>

            <table className="w-full text-xs border-collapse border border-slate-400">
              <thead>
                <tr className="bg-slate-100">
                  <th className="border border-slate-400 px-2 py-1.5 text-right">ردیف</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">شماره فاکتور</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-right">تاریخ</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-left">مبلغ کل</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-left">دریافت‌شده</th>
                  <th className="border border-slate-400 px-2 py-1.5 text-left">مانده باز</th>
                </tr>
              </thead>
              <tbody>
                {selectedList.map((inv, idx) => (
                  <tr key={inv.id}>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums">
                      {toPersianDigits(idx + 1)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums font-semibold">
                      {toPersianDigits(inv.invoiceNumber)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 font-code tabular-nums">
                      {toPersianDigits(inv.date)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 text-left font-code tabular-nums">
                      {formatMoney(inv.grandTotal, profile.currencyUnit)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 text-left font-code tabular-nums">
                      {formatMoney(inv.paidCash + inv.paidBank + inv.paidCheque, profile.currencyUnit)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1.5 text-left font-code tabular-nums font-bold">
                      {formatMoney(inv.creditAmount, profile.currencyUnit)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 p-3 border border-slate-400 bg-slate-50 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span>جمع کل فاکتورهای انتخاب‌شده:</span>
                <span className="font-code tabular-nums font-semibold">
                  {formatMoney(totals.grossTotal, profile.currencyUnit)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>مجموع مبالغ دریافتی تاکنون:</span>
                <span className="font-code tabular-nums">
                  {formatMoney(totals.totalPaid, profile.currencyUnit)}
                </span>
              </div>
              {totals.discountAmount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>تخفیف تسویه نقدی ({toPersianDigits(cashDiscountPct)}٪):</span>
                  <span className="font-code tabular-nums font-semibold">
                    - {formatMoney(totals.discountAmount, profile.currencyUnit)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-1.5 border-t border-slate-300 text-sm font-extrabold">
                <span>خالص قابل پرداخت:</span>
                <span className="font-code tabular-nums">
                  {formatMoney(totals.netPayable, profile.currencyUnit)}
                </span>
              </div>
              <div className="text-[11px] text-slate-600">
                به حروف: {numberToPersianWords(totals.netPayable)} ریال
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {printableSheet}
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
              className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
            >
              {/* Header */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <FileSpreadsheet className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                      صورتحساب تجمیعی چندفاکتوره مشتری
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      تجمیع فاکتورهای باز مشتری، اعمال تخفیف تسویه نقدی و ارسال مستقیم در پیام‌رسان‌ها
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      انتخاب مشتری / طرف حساب
                    </label>
                    <div className="relative">
                      <Users className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <select
                        value={partyId}
                        onChange={(e) => handlePartyChange(e.target.value)}
                        className="w-full pr-8 pl-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                      >
                        {partiesWithInvoices.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({toPersianDigits(p.code)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      تخفیف تسویه نقدی (٪)
                    </label>
                    <div className="relative">
                      <Percent className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="number"
                        min={0}
                        max={35}
                        step={0.5}
                        value={cashDiscountPct}
                        onChange={(e) => setCashDiscountPct(Number(e.target.value) || 0)}
                        className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-code tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={toggleAllVisible}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                  >
                    {partyInvoices.length > 0 && partyInvoices.every((i) => selectedIds.has(i.id)) ? (
                      <CheckSquare className="w-3.5 h-3.5" />
                    ) : (
                      <Square className="w-3.5 h-3.5" />
                    )}
                    <span>
                      انتخاب همه ({toPersianDigits(selectedList.length)} از {toPersianDigits(partyInvoices.length)})
                    </span>
                  </button>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeSettled}
                      onChange={(e) => setIncludeSettled(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-700 text-indigo-600"
                    />
                    <span>نمایش فاکتورهای تسویه‌شده</span>
                  </label>
                </div>

                {/* Invoice Selector Table */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950/70 text-[11px] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-3 py-2 w-9" />
                        <th className="px-3 py-2 text-right font-semibold">شماره فاکتور</th>
                        <th className="px-3 py-2 text-right font-semibold">تاریخ</th>
                        <th className="px-3 py-2 text-left font-semibold">مبلغ کل</th>
                        <th className="px-3 py-2 text-left font-semibold">دریافتی</th>
                        <th className="px-3 py-2 text-left font-semibold">مانده باز</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {partyInvoices.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-6 text-center text-slate-400">
                            فاکتوری برای این مشتری با فیلتر فعلی یافت نشد.
                          </td>
                        </tr>
                      ) : (
                        partyInvoices.map((inv) => {
                          const checked = selectedIds.has(inv.id);
                          return (
                            <tr
                              key={inv.id}
                              onClick={() => toggleInvoice(inv.id)}
                              className={`cursor-pointer transition-colors ${
                                checked
                                  ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                                  : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <td className="px-3 py-2 text-center">
                                {checked ? (
                                  <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                                ) : (
                                  <Square className="w-4 h-4 text-slate-300 dark:text-slate-600 mx-auto" />
                                )}
                              </td>
                              <td className="px-3 py-2 font-code tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                {toPersianDigits(inv.invoiceNumber)}
                              </td>
                              <td className="px-3 py-2 font-code tabular-nums text-slate-600 dark:text-slate-300">
                                {toPersianDigits(inv.date)}
                              </td>
                              <td className="px-3 py-2 text-left font-code tabular-nums text-slate-700 dark:text-slate-200">
                                {formatMoney(inv.grandTotal, profile.currencyUnit)}
                              </td>
                              <td className="px-3 py-2 text-left font-code tabular-nums text-slate-500 dark:text-slate-400">
                                {formatMoney(inv.paidCash + inv.paidBank + inv.paidCheque, profile.currencyUnit)}
                              </td>
                              <td className="px-3 py-2 text-left font-code tabular-nums font-bold text-slate-900 dark:text-slate-100">
                                {formatMoney(inv.creditAmount, profile.currencyUnit)}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Live Calculation Summary */}
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">جمع فاکتورها</div>
                      <div className="font-code tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                        {formatMoney(totals.grossTotal, profile.currencyUnit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">دریافت‌شده</div>
                      <div className="font-code tabular-nums font-bold text-slate-700 dark:text-slate-200 mt-0.5">
                        {formatMoney(totals.totalPaid, profile.currencyUnit)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">تخفیف تسویه نقدی</div>
                      <div className="font-code tabular-nums font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                        {totals.discountAmount > 0
                          ? `- ${formatMoney(totals.discountAmount, profile.currencyUnit)}`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">خالص قابل پرداخت</div>
                      <div className="font-code tabular-nums text-sm font-extrabold text-indigo-700 dark:text-indigo-300 mt-0.5">
                        {formatMoney(totals.netPayable, profile.currencyUnit)}
                      </div>
                    </div>
                  </div>
                  {totals.netPayable > 0 && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                      مبلغ به حروف: <span className="font-medium text-slate-700 dark:text-slate-200">{numberToPersianWords(totals.netPayable)} ریال</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer Actions */}
              <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {selectedList.length > 0 && (
                    <MessengerShareActions
                      text={shareText}
                      phone={activeParty?.phone}
                      onShared={(platform) =>
                        showToast(`متن صورتحساب تجمیعی برای ارسال در ${platform} آماده و کپی شد.`)
                      }
                    />
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={selectedList.length === 0}
                    onClick={() => void handleCopyText()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'کپی شد' : 'کپی متن'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedList.length === 0}
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>چاپ صورتحساب</span>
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
