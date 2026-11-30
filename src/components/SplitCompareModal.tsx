import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeftRight,
  CheckCircle2,
  GitCompareArrows,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { formatMoney, formatWeight, toPersianDigits } from '../lib/format';

interface SplitCompareModalProps {
  open: boolean;
  mode: 'vouchers' | 'invoices';
  initialLeftId?: string;
  initialRightId?: string;
  onClose: () => void;
}

export const SplitCompareModal: React.FC<SplitCompareModalProps> = ({
  open,
  mode,
  initialLeftId,
  initialRightId,
  onClose,
}) => {
  const { vouchers, invoices, profile } = useAccounting();
  const unit = profile.currencyUnit;

  const sortedVouchers = useMemo(
    () => [...vouchers].sort((a, b) => b.voucherNumber - a.voucherNumber),
    [vouchers]
  );
  const sortedInvoices = useMemo(
    () => [...invoices].sort((a, b) => b.date.localeCompare(a.date)),
    [invoices]
  );

  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    if (mode === 'vouchers') {
      const defLeft = initialLeftId || sortedVouchers[0]?.id || '';
      const defRight =
        initialRightId ||
        sortedVouchers.find((v) => v.id !== defLeft)?.id ||
        sortedVouchers[0]?.id ||
        '';
      setLeftId(defLeft);
      setRightId(defRight);
    } else {
      const defLeft = initialLeftId || sortedInvoices[0]?.id || '';
      const defRight =
        initialRightId ||
        sortedInvoices.find((i) => i.id !== defLeft)?.id ||
        sortedInvoices[0]?.id ||
        '';
      setLeftId(defLeft);
      setRightId(defRight);
    }
  }, [open, mode, initialLeftId, initialRightId, sortedVouchers, sortedInvoices]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const leftVoucher = useMemo(
    () => (mode === 'vouchers' ? sortedVouchers.find((v) => v.id === leftId) : undefined),
    [mode, sortedVouchers, leftId]
  );
  const rightVoucher = useMemo(
    () => (mode === 'vouchers' ? sortedVouchers.find((v) => v.id === rightId) : undefined),
    [mode, sortedVouchers, rightId]
  );

  const leftInvoice = useMemo(
    () => (mode === 'invoices' ? sortedInvoices.find((i) => i.id === leftId) : undefined),
    [mode, sortedInvoices, leftId]
  );
  const rightInvoice = useMemo(
    () => (mode === 'invoices' ? sortedInvoices.find((i) => i.id === rightId) : undefined),
    [mode, sortedInvoices, rightId]
  );

  const voucherDiffRows = useMemo(() => {
    if (!leftVoucher || !rightVoucher) return [];
    const map = new Map<
      string,
      {
        code: string;
        title: string;
        leftDebit: number;
        leftCredit: number;
        rightDebit: number;
        rightCredit: number;
      }
    >();
    const addSide = (
      side: 'left' | 'right',
      lines: typeof leftVoucher.lines
    ) => {
      for (const l of lines) {
        const key = `${l.accountCode}::${l.partyId || ''}`;
        const existing = map.get(key) || {
          code: l.accountCode,
          title: l.partyName ? `${l.accountTitle} (${l.partyName})` : l.accountTitle,
          leftDebit: 0,
          leftCredit: 0,
          rightDebit: 0,
          rightCredit: 0,
        };
        if (side === 'left') {
          existing.leftDebit += Number(l.debit) || 0;
          existing.leftCredit += Number(l.credit) || 0;
        } else {
          existing.rightDebit += Number(l.debit) || 0;
          existing.rightCredit += Number(l.credit) || 0;
        }
        map.set(key, existing);
      }
    };
    addSide('left', leftVoucher.lines);
    addSide('right', rightVoucher.lines);
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [leftVoucher, rightVoucher]);

  const invoiceItemDiffRows = useMemo(() => {
    if (!leftInvoice || !rightInvoice) return [];
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        leftQty: number;
        leftPrice: number;
        leftTotal: number;
        rightQty: number;
        rightPrice: number;
        rightTotal: number;
      }
    >();
    for (const it of leftInvoice.items) {
      const key = it.productId || it.productName;
      const prev = map.get(key) || {
        key,
        name: it.productName,
        leftQty: 0,
        leftPrice: it.unitPrice,
        leftTotal: 0,
        rightQty: 0,
        rightPrice: 0,
        rightTotal: 0,
      };
      prev.leftQty += it.quantity;
      prev.leftPrice = it.unitPrice;
      prev.leftTotal += it.lineTotal;
      map.set(key, prev);
    }
    for (const it of rightInvoice.items) {
      const key = it.productId || it.productName;
      const prev = map.get(key) || {
        key,
        name: it.productName,
        leftQty: 0,
        leftPrice: 0,
        leftTotal: 0,
        rightQty: 0,
        rightPrice: it.unitPrice,
        rightTotal: 0,
      };
      prev.rightQty += it.quantity;
      prev.rightPrice = it.unitPrice;
      prev.rightTotal += it.lineTotal;
      map.set(key, prev);
    }
    return Array.from(map.values());
  }, [leftInvoice, rightInvoice]);

  const swapSides = () => {
    setLeftId(rightId);
    setRightId(leftId);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="split-compare-backdrop"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label={mode === 'vouchers' ? 'مقایسه دو سند حسابداری' : 'مقایسه دو فاکتور'}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 no-print"
        >
          <motion.div
            key="split-compare-panel"
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl max-h-[90dvh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <GitCompareArrows className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {mode === 'vouchers'
                      ? 'مقایسه تطبیقی دو سند حسابداری کنار هم'
                      : 'مقایسه تطبیقی دو فاکتور و تغییر نرخ کالاها'}
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    کشف فوری مغایرت‌های ریالی، آرتیکل‌های جاافتاده یا تغییرات نرخ و مقدار بین دو سند
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Dual Selector Bar */}
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-teal-700 dark:text-teal-400 mb-1">
                  {mode === 'vouchers' ? 'سند اول (الف)' : 'فاکتور اول (الف)'}
                </label>
                <select
                  value={leftId}
                  onChange={(e) => setLeftId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 font-medium"
                >
                  {mode === 'vouchers'
                    ? sortedVouchers.map((v) => (
                        <option key={v.id} value={v.id}>
                          سند #{toPersianDigits(v.voucherNumber)} — {toPersianDigits(v.date)} —{' '}
                          {v.description.slice(0, 48)}
                        </option>
                      ))
                    : sortedInvoices.map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.invoiceNumber} — {toPersianDigits(inv.date)} — {inv.partyName} (
                          {formatMoney(inv.grandTotal, unit)})
                        </option>
                      ))}
                </select>
              </div>

              <button
                type="button"
                onClick={swapSides}
                title="جابه‌جایی طرفین مقایسه"
                className="mt-4 md:mt-5 p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 justify-self-center cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>

              <div>
                <label className="block text-[11px] font-semibold text-indigo-700 dark:text-indigo-400 mb-1">
                  {mode === 'vouchers' ? 'سند دوم (ب)' : 'فاکتور دوم (ب)'}
                </label>
                <select
                  value={rightId}
                  onChange={(e) => setRightId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 font-medium"
                >
                  {mode === 'vouchers'
                    ? sortedVouchers.map((v) => (
                        <option key={v.id} value={v.id}>
                          سند #{toPersianDigits(v.voucherNumber)} — {toPersianDigits(v.date)} —{' '}
                          {v.description.slice(0, 48)}
                        </option>
                      ))
                    : sortedInvoices.map((inv) => (
                        <option key={inv.id} value={inv.id}>
                          {inv.invoiceNumber} — {toPersianDigits(inv.date)} — {inv.partyName} (
                          {formatMoney(inv.grandTotal, unit)})
                        </option>
                      ))}
                </select>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {mode === 'vouchers' && leftVoucher && rightVoucher ? (
                <>
                  {/* Summary Delta Strip */}
                  {(() => {
                    const leftSum = leftVoucher.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
                    const rightSum = rightVoucher.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
                    const delta = rightSum - leftSum;
                    return (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                          <div className="text-[11px] text-slate-500">جمع سند الف (#{toPersianDigits(leftVoucher.voucherNumber)})</div>
                          <div className="text-base font-bold font-code tabular-nums text-slate-900 dark:text-white mt-1">
                            {formatMoney(leftSum, unit)}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-1">
                            {toPersianDigits(leftVoucher.date)} · {toPersianDigits(leftVoucher.lines.length)} آرتیکل
                          </div>
                        </div>
                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                          <div className="text-[11px] text-slate-500">جمع سند ب (#{toPersianDigits(rightVoucher.voucherNumber)})</div>
                          <div className="text-base font-bold font-code tabular-nums text-slate-900 dark:text-white mt-1">
                            {formatMoney(rightSum, unit)}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-1">
                            {toPersianDigits(rightVoucher.date)} · {toPersianDigits(rightVoucher.lines.length)} آرتیکل
                          </div>
                        </div>
                        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                          <div className="text-[11px] text-slate-500">اختلاف ریالی (ب منهای الف)</div>
                          <div
                            className={`text-base font-bold font-code tabular-nums mt-1 flex items-center gap-1.5 ${
                              delta === 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : delta > 0
                                  ? 'text-indigo-700 dark:text-indigo-400'
                                  : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {delta === 0 ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                            ) : delta > 0 ? (
                              <TrendingUp className="w-4 h-4 shrink-0" />
                            ) : (
                              <TrendingDown className="w-4 h-4 shrink-0" />
                            )}
                            <span>
                              {delta === 0
                                ? 'بدون اختلاف (هم‌مبلغ)'
                                : `${delta > 0 ? '+' : '−'}${formatMoney(Math.abs(delta), unit)}`}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Line-by-Line Account Comparison Table */}
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-right border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                            <th className="py-2.5 px-3">کد و عنوان حساب</th>
                            <th className="py-2.5 px-3 text-left">گردش سند الف</th>
                            <th className="py-2.5 px-3 text-left">گردش سند ب</th>
                            <th className="py-2.5 px-3 text-left">اختلاف خالص</th>
                            <th className="py-2.5 px-3">وضعیت تطبیق</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {voucherDiffRows.map((row, i) => {
                            const netLeft = row.leftDebit - row.leftCredit;
                            const netRight = row.rightDebit - row.rightCredit;
                            const diff = netRight - netLeft;
                            const onlyLeft = row.rightDebit === 0 && row.rightCredit === 0;
                            const onlyRight = row.leftDebit === 0 && row.leftCredit === 0;
                            const matched = !onlyLeft && !onlyRight && diff === 0;
                            return (
                              <tr
                                key={`${row.code}-${i}`}
                                className={
                                  matched
                                    ? 'bg-white dark:bg-slate-900'
                                    : onlyLeft || onlyRight
                                      ? 'bg-amber-50/55 dark:bg-amber-950/20'
                                      : 'bg-indigo-50/45 dark:bg-indigo-950/20'
                                }
                              >
                                <td className="py-2.5 px-3">
                                  <span className="font-code font-bold text-teal-700 dark:text-teal-400 ml-1.5">
                                    {row.code}
                                  </span>
                                  <span className="font-medium text-slate-900 dark:text-slate-100">
                                    {row.title}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums">
                                  {row.leftDebit > 0
                                    ? `${formatMoney(row.leftDebit, unit, false)} بد`
                                    : row.leftCredit > 0
                                      ? `${formatMoney(row.leftCredit, unit, false)} بس`
                                      : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums">
                                  {row.rightDebit > 0
                                    ? `${formatMoney(row.rightDebit, unit, false)} بد`
                                    : row.rightCredit > 0
                                      ? `${formatMoney(row.rightCredit, unit, false)} بس`
                                      : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums font-bold">
                                  {diff === 0
                                    ? '۰'
                                    : `${diff > 0 ? '+' : '−'}${formatMoney(Math.abs(diff), unit, false)}`}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap font-semibold">
                                  {matched ? (
                                    <span className="text-emerald-700 dark:text-emerald-400">یکسان</span>
                                  ) : onlyLeft ? (
                                    <span className="text-amber-700 dark:text-amber-400">فقط در سند الف</span>
                                  ) : onlyRight ? (
                                    <span className="text-indigo-700 dark:text-indigo-400">فقط در سند ب</span>
                                  ) : (
                                    <span className="text-rose-600 dark:text-rose-400">اختلاف مبلغ</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : mode === 'invoices' && leftInvoice && rightInvoice ? (
                <>
                  {/* Invoice Summary Delta Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                      <div className="text-[11px] text-slate-500">
                        فاکتور الف ({leftInvoice.invoiceNumber}) · {leftInvoice.partyName}
                      </div>
                      <div className="text-base font-bold font-code tabular-nums text-slate-900 dark:text-white mt-1">
                        {formatMoney(leftInvoice.grandTotal, unit)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1">
                        مالیات: {formatMoney(leftInvoice.vatAmount, unit)} · مانده نسیه:{' '}
                        {formatMoney(leftInvoice.creditAmount, unit)}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                      <div className="text-[11px] text-slate-500">
                        فاکتور ب ({rightInvoice.invoiceNumber}) · {rightInvoice.partyName}
                      </div>
                      <div className="text-base font-bold font-code tabular-nums text-slate-900 dark:text-white mt-1">
                        {formatMoney(rightInvoice.grandTotal, unit)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1">
                        مالیات: {formatMoney(rightInvoice.vatAmount, unit)} · مانده نسیه:{' '}
                        {formatMoney(rightInvoice.creditAmount, unit)}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50">
                      <div className="text-[11px] text-slate-500">تفاوت مبلغ کل (ب نسبت به الف)</div>
                      {(() => {
                        const diff = rightInvoice.grandTotal - leftInvoice.grandTotal;
                        const pct =
                          leftInvoice.grandTotal > 0
                            ? ((diff / leftInvoice.grandTotal) * 100).toFixed(1)
                            : null;
                        return (
                          <div
                            className={`text-base font-bold font-code tabular-nums mt-1 ${
                              diff === 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : diff > 0
                                  ? 'text-indigo-700 dark:text-indigo-400'
                                  : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {diff === 0
                              ? 'بدون تفاوت'
                              : `${diff > 0 ? '+' : '−'}${formatMoney(Math.abs(diff), unit)}`}
                            {pct && diff !== 0 && (
                              <span className="text-xs font-semibold mr-1.5">
                                ({diff > 0 ? '+' : ''}
                                {toPersianDigits(pct)}٪)
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Product-by-Product Quantity & Unit Price Comparison */}
                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-right border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                            <th className="py-2.5 px-3">نام کالا / نخ</th>
                            <th className="py-2.5 px-3 text-left">مقدار و نرخ الف</th>
                            <th className="py-2.5 px-3 text-left">مقدار و نرخ ب</th>
                            <th className="py-2.5 px-3 text-left">تغییر نرخ واحد</th>
                            <th className="py-2.5 px-3 text-left">تفاوت مبلغ ردیف</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {invoiceItemDiffRows.map((row) => {
                            const priceDiff = row.rightPrice - row.leftPrice;
                            const pricePct =
                              row.leftPrice > 0 && row.rightPrice > 0
                                ? ((priceDiff / row.leftPrice) * 100).toFixed(1)
                                : null;
                            const totalDiff = row.rightTotal - row.leftTotal;
                            return (
                              <tr key={row.key}>
                                <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                                  {row.name}
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums">
                                  {row.leftQty > 0 ? (
                                    <>
                                      <div>{formatWeight(row.leftQty)} کیلو</div>
                                      <div className="text-[10.5px] text-slate-500">
                                        فی {formatMoney(row.leftPrice, unit, false)}
                                      </div>
                                    </>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums">
                                  {row.rightQty > 0 ? (
                                    <>
                                      <div>{formatWeight(row.rightQty)} کیلو</div>
                                      <div className="text-[10.5px] text-slate-500">
                                        فی {formatMoney(row.rightPrice, unit, false)}
                                      </div>
                                    </>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums font-semibold">
                                  {row.leftPrice > 0 && row.rightPrice > 0 ? (
                                    priceDiff === 0 ? (
                                      <span className="text-slate-400">ثابت</span>
                                    ) : (
                                      <span
                                        className={
                                          priceDiff > 0
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-emerald-700 dark:text-emerald-400'
                                        }
                                      >
                                        {priceDiff > 0 ? '+' : ''}
                                        {toPersianDigits(pricePct || '0')}٪
                                      </span>
                                    )
                                  ) : (
                                    <span className="text-amber-700 dark:text-amber-400 text-[11px] font-sans">
                                      {row.leftQty === 0 ? 'کالای جدید' : 'حذف‌شده'}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-left font-code tabular-nums font-bold">
                                  {totalDiff === 0
                                    ? '۰'
                                    : `${totalDiff > 0 ? '+' : '−'}${formatMoney(Math.abs(totalDiff), unit, false)}`}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
                <div className="py-10 text-center text-slate-500">
                  برای مقایسه، حداقل یک رکورد باید در سیستم ثبت شده باشد.
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
