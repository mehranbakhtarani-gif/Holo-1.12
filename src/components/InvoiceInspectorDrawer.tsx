import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  FileEdit,
  FileText,
  Layers,
  Printer,
  Wallet,
  X,
} from 'lucide-react';
import {
  Account,
  Cheque,
  CurrencyDefinition,
  CurrencyUnit,
  Invoice,
  InvoiceType,
  Product,
  Voucher,
} from '../types/accounting';
import { formatMoney, formatWeight, getTodayShamsi, toPersianDigits } from '../lib/format';
import { formatForeignMoney, isForeignCurrency } from '../lib/currency';
import { getInvoiceAttentionInfo } from '../lib/accountingUx';
import { MoneyInput } from './ui/MoneyInput';
import { InvoiceLifecycleTimeline } from './DocumentLifecycleTimeline';

const TYPE_LABELS: Record<InvoiceType, string> = {
  sale: 'فاکتور فروش رسمی',
  purchase: 'فاکتور خرید / واردات',
  proforma: 'پیش‌فاکتور فروش',
  sale_return: 'برگشت از فروش',
  purchase_return: 'برگشت از خرید',
  waste: 'فاکتور ضایعات انبار',
};

const STATUS_LABELS: Record<Invoice['status'], string> = {
  issued: 'صادرشده',
  settled: 'تسویه‌شده',
  cancelled: 'ابطال‌شده',
};

const CHEQUE_STATUS_LABELS: Record<Cheque['status'], string> = {
  in_box: 'نزد صندوق',
  deposited: 'واگذار به بانک',
  endorsed: 'خرج‌شده',
  cleared: 'وصول‌شده',
  bounced: 'برگشتی',
  cancelled: 'ابطال‌شده',
};

interface InvoiceInspectorDrawerProps {
  invoice: Invoice | null;
  initialFocusSettle?: boolean;
  currentIndex?: number;
  totalCount?: number;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenPrintPreview?: (inv: Invoice) => void;
  onClose: () => void;
  vouchers: Voucher[];
  products: Product[];
  cheques: Cheque[];
  accounts: Account[];
  currencies: CurrencyDefinition[];
  unit: CurrencyUnit;
  moadianLinks: Record<string, { submissionStatus?: string; taxId22?: string } | undefined>;
  onPrint: (inv: Invoice) => void;
  onConvertProforma: (invoiceId: string) => void;
  onCorrective: (inv: Invoice) => void;
  onCancelInvoice: (inv: Invoice) => void;
  onQuickSettle: (payload: {
    invoiceId: string;
    method: 'cash' | 'bank' | 'cheque';
    accountCode: string;
    amount: number;
    date: string;
    description?: string;
  }) => Promise<boolean>;
}

export const InvoiceInspectorDrawer: React.FC<InvoiceInspectorDrawerProps> = ({
  invoice,
  initialFocusSettle = false,
  currentIndex,
  totalCount,
  onPrev,
  onNext,
  onOpenPrintPreview,
  onClose,
  vouchers,
  products,
  cheques,
  accounts,
  currencies,
  unit,
  moadianLinks,
  onPrint,
  onConvertProforma,
  onCorrective,
  onCancelInvoice,
  onQuickSettle,
}) => {
  const [showSettleForm, setShowSettleForm] = useState(initialFocusSettle);
  const [settleMethod, setSettleMethod] = useState<'cash' | 'bank' | 'cheque'>('bank');
  const [settleAccountCode, setSettleAccountCode] = useState('10201');
  const [settleAmount, setSettleAmount] = useState(0);
  const [settleDate, setSettleDate] = useState(getTodayShamsi());
  const [settleNote, setSettleNote] = useState('');
  const [settling, setSettling] = useState(false);

  // Option 5: Persisted drag-resizable inspector drawer width (420px - 840px, double-click resets to 576px)
  const [drawerWidth, setDrawerWidth] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('apex_invoice_drawer_w_v1'));
      if (Number.isFinite(saved) && saved >= 420 && saved <= 840) return saved;
    } catch {
      // ignore storage errors
    }
    return 576;
  });
  const [isResizingDrawer, setIsResizingDrawer] = useState(false);

  const handleDrawerResizeStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = drawerWidth;
    setIsResizingDrawer(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    let latestWidth = startWidth;

    const onMouseMove = (moveEv: MouseEvent) => {
      // In RTL flex justify-end, the drawer sits on the left edge; dragging right widens it
      const delta = moveEv.clientX - startX;
      const maxAllowed = Math.min(840, Math.max(460, window.innerWidth - 48));
      latestWidth = Math.max(420, Math.min(maxAllowed, startWidth + delta));
      setDrawerWidth(latestWidth);
    };

    const onMouseUp = () => {
      setIsResizingDrawer(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      try {
        window.localStorage.setItem('apex_invoice_drawer_w_v1', String(Math.round(latestWidth)));
      } catch {
        // ignore storage errors
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleResetDrawerWidth = () => {
    setDrawerWidth(576);
    try {
      window.localStorage.setItem('apex_invoice_drawer_w_v1', '576');
    } catch {
      // ignore storage errors
    }
  };

  const cashAccounts = useMemo(
    () => accounts.filter((a) => a.level === 'moein' && a.code.startsWith('101')),
    [accounts]
  );
  const bankAccounts = useMemo(
    () => accounts.filter((a) => a.level === 'moein' && a.code.startsWith('102')),
    [accounts]
  );

  useEffect(() => {
    if (!invoice) return;
    setShowSettleForm(initialFocusSettle && invoice.creditAmount > 0 && invoice.status !== 'cancelled');
    setSettleAmount(invoice.creditAmount);
    setSettleDate(getTodayShamsi());
    setSettleNote('');
    setSettleMethod('bank');
    setSettleAccountCode(bankAccounts[0]?.code || '10201');
  }, [invoice?.id, invoice?.creditAmount, initialFocusSettle, bankAccounts]);

  useEffect(() => {
    if (!invoice) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      const isTyping =
        activeEl &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'TEXTAREA' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.isContentEditable);
      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      const lower = e.key.toLowerCase();
      if ((lower === 'j' || e.key === 'ArrowLeft') && onNext) {
        e.preventDefault();
        onNext();
      } else if ((lower === 'k' || e.key === 'ArrowRight') && onPrev) {
        e.preventDefault();
        onPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [invoice, onClose, onNext, onPrev]);

  const handleMethodChange = (next: 'cash' | 'bank' | 'cheque') => {
    setSettleMethod(next);
    if (next === 'cash') {
      setSettleAccountCode(cashAccounts[0]?.code || '10101');
    } else if (next === 'bank') {
      setSettleAccountCode(bankAccounts[0]?.code || '10201');
    } else {
      const isReceipt = invoice?.invoiceType === 'sale' || invoice?.invoiceType === 'purchase_return';
      setSettleAccountCode(isReceipt ? '10401' : '30201');
    }
  };

  const linkedVouchers = useMemo(() => {
    if (!invoice) return [];
    const seen = new Set<string>();
    const list: Voucher[] = [];
    for (const v of vouchers) {
      if (v.id === invoice.voucherId || v.referenceId === invoice.id) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          list.push(v);
        }
      }
    }
    return list.sort((a, b) => a.voucherNumber - b.voucherNumber);
  }, [invoice, vouchers]);

  const partyCheques = useMemo(() => {
    if (!invoice) return [];
    return cheques
      .filter((c) => c.partyId === invoice.partyId && c.status !== 'cancelled')
      .slice(0, 6);
  }, [invoice, cheques]);

  const attention = useMemo(
    () => (invoice ? getInvoiceAttentionInfo(invoice, moadianLinks) : null),
    [invoice, moadianLinks]
  );

  const canSettle =
    Boolean(invoice) &&
    invoice!.status !== 'cancelled' &&
    invoice!.invoiceType !== 'proforma' &&
    invoice!.invoiceType !== 'waste' &&
    invoice!.creditAmount > 0;

  const isReceiptDirection =
    invoice?.invoiceType === 'sale' || invoice?.invoiceType === 'purchase_return';

  const handleSubmitSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || !canSettle || settleAmount <= 0) return;
    setSettling(true);
    try {
      const ok = await onQuickSettle({
        invoiceId: invoice.id,
        method: settleMethod,
        accountCode: settleAccountCode,
        amount: Math.min(settleAmount, invoice.creditAmount),
        date: settleDate,
        description: settleNote.trim() || undefined,
      });
      if (ok) {
        setShowSettleForm(false);
        setSettleNote('');
      }
    } finally {
      setSettling(false);
    }
  };

  return (
    <AnimatePresence>
      {invoice && (
        <motion.div
          key="invoice-inspector-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[1px] flex justify-end no-print"
        >
          <motion.aside
            key={`invoice-inspector-panel-${invoice.id}`}
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }}
            onClick={(e) => e.stopPropagation()}
            aria-label="پنل بازرسی سریع فاکتور"
            style={{ width: `min(100vw, ${drawerWidth}px)` }}
            className="relative h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Option 5: Drag-to-resize inner edge handle (double-click resets to default 576px) */}
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="تغییر عرض پنل بازرسی فاکتور"
              title="بکشید برای تغییر عرض پنل جزئیات · دوبار کلیک برای بازنشانی"
              data-resizing={isResizingDrawer ? 'true' : undefined}
              onMouseDown={handleDrawerResizeStart}
              onDoubleClick={handleResetDrawerWidth}
              className="hidden sm:block apex-pane-resizer absolute top-0 bottom-0 right-0 z-30"
            />
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/80 dark:bg-slate-950/60">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{TYPE_LABELS[invoice.invoiceType]}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      invoice.status === 'cancelled'
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : invoice.status === 'settled'
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-amber-700 dark:text-amber-400 font-semibold'
                    }
                  >
                    {STATUS_LABELS[invoice.status]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-code">{toPersianDigits(invoice.date)}</span>
                </div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white mt-1 flex items-center gap-2">
                  <span className="font-code">{invoice.invoiceNumber}</span>
                  <span className="text-slate-400 font-normal">—</span>
                  <span className="truncate">{invoice.partyName}</span>
                </h2>
                {invoice.taxSerial && (
                  <div className="text-[11px] font-code text-slate-500 dark:text-slate-400 mt-0.5">
                    شناسه مالیاتی مودیان: {invoice.taxSerial}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {typeof currentIndex === 'number' && typeof totalCount === 'number' && totalCount > 1 && (
                  <div
                    className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px]"
                    title="مرور سریع فاکتورها (کلیدهای K قبلی · J بعدی)"
                  >
                    <button
                      type="button"
                      disabled={!onPrev || currentIndex <= 0}
                      onClick={onPrev}
                      aria-label="فاکتور قبلی (K)"
                      title="فاکتور قبلی (کلید K)"
                      className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 font-code tabular-nums text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {toPersianDigits(currentIndex + 1)} / {toPersianDigits(totalCount)}
                    </span>
                    <button
                      type="button"
                      disabled={!onNext || currentIndex >= totalCount - 1}
                      onClick={onNext}
                      aria-label="فاکتور بعدی (J)"
                      title="فاکتور بعدی (کلید J)"
                      className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {onOpenPrintPreview && (
                  <button
                    type="button"
                    onClick={() => onOpenPrintPreview(invoice)}
                    title="پیش‌نمایش کاغذی A4/A5 با مهر وضعیت"
                    aria-label="پیش‌نمایش کاغذی فاکتور"
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="بستن پنل بازرسی"
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Visual Audit Lifecycle Timeline */}
              <InvoiceLifecycleTimeline
                invoice={invoice}
                linkedVouchers={linkedVouchers}
                moadianStatus={moadianLinks[invoice.id]?.submissionStatus}
                unit={unit}
              />

              {/* Attention / Aging Warnings */}
              {attention?.needsAction && (
                <div className="p-3 rounded-lg bg-amber-50/85 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-900/70 text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>موارد نیازمند بررسی مالی</span>
                  </div>
                  <div className="text-[11px] text-amber-800 dark:text-amber-300">
                    {attention.reasons.join(' · ')}
                  </div>
                </div>
              )}

              {/* Financial Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div>
                  <div className="text-[11px] text-slate-500">جمع کل فاکتور</div>
                  <div className="font-code tabular-nums font-bold text-sm text-slate-900 dark:text-white mt-0.5">
                    {formatMoney(invoice.grandTotal, unit)}
                  </div>
                  {isForeignCurrency(invoice.currencyCode) && invoice.foreignGrandTotal !== undefined && (
                    <div className="text-[10.5px] font-code text-teal-700 dark:text-teal-400 mt-0.5">
                      {formatForeignMoney(invoice.foreignGrandTotal, invoice.currencyCode!, currencies)}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">مالیات و تخفیف</div>
                  <div className="font-code tabular-nums font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                    {formatMoney(invoice.vatAmount, unit, false)}
                  </div>
                  <div className="text-[10.5px] text-slate-500">
                    تخفیف: {formatMoney(invoice.discount, unit, false)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">تسویه‌شده</div>
                  <div className="font-code tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {formatMoney(invoice.paidCash + invoice.paidBank + invoice.paidCheque, unit)}
                  </div>
                  <div className="text-[10.5px] text-slate-500">
                    نقد {formatMoney(invoice.paidCash, unit, false)} · بانک {formatMoney(invoice.paidBank, unit, false)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">مانده نسیه باز</div>
                  <div
                    className={`font-code tabular-nums font-bold text-sm mt-0.5 ${
                      invoice.creditAmount > 0
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatMoney(invoice.creditAmount, unit)}
                  </div>
                  {attention?.aging.bucket !== 'none' && attention?.aging.label && (
                    <div
                      className={`text-[10.5px] mt-0.5 font-medium ${
                        attention.aging.isOverdue
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-slate-500'
                      }`}
                    >
                      سن مانده: {attention.aging.label}
                    </div>
                  )}
                </div>
              </div>

              {/* Feature #5: Inline One-Click Partial / Full Settlement */}
              {canSettle && (
                <div className="border border-teal-200 dark:border-teal-900/70 rounded-xl bg-teal-50/45 dark:bg-teal-950/20 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-bold text-teal-900 dark:text-teal-200">
                      <Wallet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                      <span>
                        {isReceiptDirection
                          ? 'ثبت دریافت سریع و تسویه فاکتور'
                          : 'ثبت پرداخت سریع و تسویه فاکتور'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowSettleForm((v) => !v)}
                      className="text-[11px] font-semibold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer"
                    >
                      {showSettleForm ? 'بستن فرم' : 'باز کردن فرم تسویه'}
                    </button>
                  </div>

                  {showSettleForm && (
                    <form onSubmit={handleSubmitSettle} className="space-y-3 pt-1">
                      <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        {(
                          [
                            { id: 'bank', label: 'بانک / کارتخوان' },
                            { id: 'cash', label: 'صندوق نقد' },
                            { id: 'cheque', label: 'اسناد چک' },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handleMethodChange(m.id)}
                            className={`flex-1 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                              settleMethod === m.id
                                ? 'bg-teal-700 text-white'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                            مبلغ تسویه (ریال)
                          </label>
                          <MoneyInput
                            value={settleAmount}
                            onValueChange={(v) => setSettleAmount(Math.min(invoice.creditAmount, Math.max(0, v)))}
                            placeholder="مبلغ به ریال"
                            unitLabel="ریال"
                            className="py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                          <div className="flex items-center gap-2 mt-1 text-[10.5px]">
                            <button
                              type="button"
                              onClick={() => setSettleAmount(invoice.creditAmount)}
                              className="text-teal-700 dark:text-teal-400 hover:underline font-medium cursor-pointer"
                            >
                              تسویه کامل
                            </button>
                            <span className="text-slate-300">·</span>
                            <button
                              type="button"
                              onClick={() => setSettleAmount(Math.round(invoice.creditAmount / 2))}
                              className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                            >
                              ۵۰٪
                            </button>
                            <span className="text-slate-300">·</span>
                            <button
                              type="button"
                              onClick={() => setSettleAmount(Math.round(invoice.creditAmount / 4))}
                              className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                            >
                              ۲۵٪
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                            {settleMethod === 'cheque' ? 'حساب اسناد چک' : 'حساب خزانه (معین)'}
                          </label>
                          {settleMethod === 'cheque' ? (
                            <input
                              readOnly
                              value={
                                isReceiptDirection
                                  ? '10401 — اسناد دریافتنی (چک‌های نزد صندوق)'
                                  : '30201 — اسناد پرداختنی (چک‌های صادره)'
                              }
                              className="w-full px-2.5 py-2 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300"
                            />
                          ) : (
                            <select
                              value={settleAccountCode}
                              onChange={(e) => setSettleAccountCode(e.target.value)}
                              className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              {(settleMethod === 'cash' ? cashAccounts : bankAccounts).map((acc) => (
                                <option key={acc.id} value={acc.code}>
                                  {acc.code} — {acc.title}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                            تاریخ سند تسویه
                          </label>
                          <input
                            value={settleDate}
                            onChange={(e) => setSettleDate(e.target.value)}
                            className="w-full px-2.5 py-1.5 font-code rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                            شرح دلخواه سند خزانه
                          </label>
                          <input
                            value={settleNote}
                            onChange={(e) => setSettleNote(e.target.value)}
                            placeholder={`تسویه بابت فاکتور ${invoice.invoiceNumber}`}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="submit"
                          disabled={settling || settleAmount <= 0}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {settling
                              ? 'در حال صدور سند...'
                              : settleAmount >= invoice.creditAmount
                                ? 'تسویه کامل و صدور سند خزانه'
                                : 'ثبت تسویه جزئی و صدور سند'}
                          </span>
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}

              {/* Linked Double-Entry Vouchers Drill-down */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>اسناد حسابداری متصل ({toPersianDigits(linkedVouchers.length)})</span>
                  </h3>
                </div>
                {linkedVouchers.length === 0 ? (
                  <div className="text-slate-500 py-3 border-t border-slate-100 dark:border-slate-800">
                    {invoice.invoiceType === 'proforma'
                      ? 'پیش‌فاکتور تا پیش از تبدیل به فروش قطعی، سند حسابداری ندارد.'
                      : 'سند حسابداری متناظر یافت نشد.'}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {linkedVouchers.map((v) => (
                      <div
                        key={v.id}
                        className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                      >
                        <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            سند #{toPersianDigits(v.voucherNumber)}{' '}
                            <span className="font-normal text-slate-500">
                              · {toPersianDigits(v.date)}
                            </span>
                          </div>
                          <span className="font-code tabular-nums text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                            {formatMoney(v.totalDebit, unit)}
                          </span>
                        </div>
                        <div className="divide-y divide-slate-100 dark:divide-slate-800">
                          {v.lines.map((line, i) => (
                            <div
                              key={i}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0">
                                <span className="font-code font-semibold text-teal-700 dark:text-teal-400 ml-1.5">
                                  {line.accountCode}
                                </span>
                                <span className="text-slate-800 dark:text-slate-200 font-medium">
                                  {line.accountTitle}
                                </span>
                                {line.partyName && (
                                  <span className="text-slate-500"> ({line.partyName})</span>
                                )}
                              </div>
                              <div className="font-code tabular-nums shrink-0 text-left">
                                {line.debit > 0 ? (
                                  <span className="text-slate-900 dark:text-white">
                                    بد: {formatMoney(line.debit, unit, false)}
                                  </span>
                                ) : (
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    بس: {formatMoney(line.credit, unit, false)}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Line Items + Active FIFO Cost Layers */}
              <div className="space-y-2.5">
                <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>اقلام کالا و لایه‌های بهای تمام‌شده FIFO ({toPersianDigits(invoice.items.length)})</span>
                </h3>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                  {invoice.items.map((item, idx) => {
                    const prod = products.find((p) => p.id === item.productId);
                    const activeLayers = (prod?.costLayers || []).filter((l) => l.remainingQty > 0);
                    return (
                      <div key={`${item.productId}-${idx}`} className="p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {item.productName}
                            </div>
                            <div className="text-[11px] text-slate-500 font-code">
                              {item.sku} · {formatWeight(item.quantity)} {item.unit}
                              {item.cartonCount ? ` (${formatWeight(item.cartonCount)} کارتن)` : ''}
                              {item.lotNumber ? ` · لات ${item.lotNumber}` : ''}
                            </div>
                          </div>
                          <div className="text-left font-code tabular-nums shrink-0">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {formatMoney(item.lineTotal, unit, false)}
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              فی {formatMoney(item.unitPrice, unit, false)}
                            </div>
                          </div>
                        </div>
                        {prod && (
                          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                            <span>
                              موجودی فعلی: <strong className="font-code text-slate-700 dark:text-slate-300">{formatWeight(prod.stock)} کیلو</strong>
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              بهای خرید پایه: <strong className="font-code text-slate-700 dark:text-slate-300">{formatMoney(prod.buyPrice, unit, false)}</strong>
                            </span>
                            {activeLayers.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {toPersianDigits(activeLayers.length)} لایه فعال FIFO (اولین لایه:{' '}
                                  <strong className="font-code text-teal-700 dark:text-teal-400">
                                    {formatMoney(activeLayers[0].unitCostIrr, unit, false)}
                                  </strong>
                                  )
                                </span>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Related Party Cheques */}
              {partyCheques.length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>چک‌های ثبت‌شده این طرف‌حساب ({toPersianDigits(partyCheques.length)})</span>
                  </h3>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                    {partyCheques.map((ch) => (
                      <div key={ch.id} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                        <div>
                          <span className="font-code font-semibold text-slate-800 dark:text-slate-200">
                            صیادی {toPersianDigits(ch.sayadiId)}
                          </span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span className="text-slate-500">سررسید {toPersianDigits(ch.dueDate)}</span>
                          <span className="text-slate-400 mx-1.5">·</span>
                          <span
                            className={
                              ch.status === 'bounced'
                                ? 'text-rose-600 font-semibold'
                                : ch.status === 'cleared'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }
                          >
                            {CHEQUE_STATUS_LABELS[ch.status]}
                          </span>
                        </div>
                        <span className="font-code tabular-nums font-semibold text-slate-900 dark:text-white">
                          {formatMoney(ch.amount, unit, false)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer Action Bar */}
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onPrint(invoice);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>چاپ / طراحی</span>
                </button>
                {invoice.invoiceType === 'proforma' && invoice.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => {
                      onConvertProforma(invoice.id);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-medium cursor-pointer"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>تبدیل به فروش</span>
                  </button>
                )}
                {invoice.invoiceType === 'sale' && invoice.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onCorrective(invoice);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 font-medium cursor-pointer"
                  >
                    <FileEdit className="w-3.5 h-3.5" />
                    <span>اصلاحی مودیان</span>
                  </button>
                )}
              </div>
              {invoice.status !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => {
                    onCancelInvoice(invoice);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-medium cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>ابطال فاکتور</span>
                </button>
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
