import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CurrencyUnit, Invoice, Voucher } from '../types/accounting';
import { formatMoney, formatWeight, toPersianDigits } from '../lib/format';

interface RowHoverPreviewProps {
  content: React.ReactNode;
  children: React.ReactNode;
  delayMs?: number;
  disabled?: boolean;
  className?: string;
}

export const RowHoverPreview: React.FC<RowHoverPreviewProps> = ({
  content,
  children,
  delayMs = 240,
  disabled = false,
  className = 'inline-flex items-center',
}) => {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => clearTimer, []);

  const handleEnter = () => {
    if (disabled) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      const el = triggerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cardWidth = 320;
      const cardHeight = 230;
      const margin = 12;

      let left = rect.right - cardWidth;
      if (left < margin) left = Math.max(margin, rect.left);
      if (left + cardWidth > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - cardWidth - margin);
      }

      let top = rect.bottom + 8;
      if (top + cardHeight > window.innerHeight - margin) {
        top = Math.max(margin, rect.top - cardHeight - 8);
      }

      setCoords({ top, left });
    }, delayMs);
  };

  const handleLeave = () => {
    clearTimer();
    setCoords(null);
  };

  return (
    <span
      ref={triggerRef}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onMouseDown={handleLeave}
      className={className}
    >
      {children}
      {coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="tooltip"
            dir="rtl"
            style={{ top: coords.top, left: coords.left, width: 320 }}
            className="fixed z-[85] pointer-events-none rounded-xl border border-slate-200 dark:border-slate-700 bg-white/98 dark:bg-slate-900/98 backdrop-blur-md shadow-xl p-3 text-right text-xs text-slate-800 dark:text-slate-100"
          >
            {content}
          </div>,
          document.body
        )}
    </span>
  );
};

const INVOICE_TYPE_LABEL: Record<Invoice['invoiceType'], string> = {
  sale: 'فروش رسمی',
  purchase: 'خرید',
  proforma: 'پیش‌فاکتور',
  sale_return: 'برگشت از فروش',
  purchase_return: 'برگشت از خرید',
  waste: 'ضایعات',
};

export const InvoicePreviewContent: React.FC<{ invoice: Invoice; unit: CurrencyUnit }> = ({
  invoice,
  unit,
}) => {
  const previewItems = invoice.items.slice(0, 4);
  const extraCount = Math.max(0, invoice.items.length - previewItems.length);
  const totalWeight = invoice.items.reduce((s, it) => s + it.quantity, 0);

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
        <div className="min-w-0">
          <div className="font-code font-bold text-slate-900 dark:text-white">
            فاکتور {invoice.invoiceNumber}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {invoice.partyName} · {toPersianDigits(invoice.date)}
          </div>
        </div>
        <span className="text-[10.5px] font-semibold text-teal-700 dark:text-teal-400 shrink-0">
          {INVOICE_TYPE_LABEL[invoice.invoiceType]}
        </span>
      </div>

      <div className="space-y-1">
        {previewItems.map((it, idx) => (
          <div
            key={`${it.productId}-${idx}`}
            className="flex items-center justify-between gap-2 text-[11px]"
          >
            <span className="truncate text-slate-700 dark:text-slate-300">
              {it.productName}
            </span>
            <span className="font-code tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              {formatWeight(it.quantity)} کیلو × {formatMoney(it.unitPrice, unit, false)}
            </span>
          </div>
        ))}
        {extraCount > 0 && (
          <div className="text-[10.5px] text-slate-400">
            و {toPersianDigits(extraCount)} قلم کالای دیگر...
          </div>
        )}
      </div>

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
        <span className="text-slate-500 font-code tabular-nums">
          وزن کل: {formatWeight(totalWeight)} کیلو
        </span>
        <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white">
          {formatMoney(invoice.grandTotal, unit)}
        </span>
      </div>
      {invoice.creditAmount > 0 && (
        <div className="flex items-center justify-between text-[10.5px] text-amber-700 dark:text-amber-400">
          <span>مانده نسیه باز:</span>
          <span className="font-code tabular-nums font-semibold">
            {formatMoney(invoice.creditAmount, unit)}
          </span>
        </div>
      )}
    </div>
  );
};

export const VoucherPreviewContent: React.FC<{ voucher: Voucher; unit: CurrencyUnit }> = ({
  voucher,
  unit,
}) => {
  const previewLines = voucher.lines.slice(0, 4);
  const extraCount = Math.max(0, voucher.lines.length - previewLines.length);

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
        <div className="min-w-0">
          <div className="font-code font-bold text-slate-900 dark:text-white">
            سند حسابداری #{toPersianDigits(voucher.voucherNumber)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {voucher.description}
          </div>
        </div>
        <span className="font-code text-[10.5px] text-slate-500 shrink-0">
          {toPersianDigits(voucher.date)}
        </span>
      </div>

      <div className="space-y-1">
        {previewLines.map((line, idx) => (
          <div key={idx} className="flex items-center justify-between gap-2 text-[11px]">
            <span className="truncate text-slate-700 dark:text-slate-300">
              <span className="font-code text-teal-700 dark:text-teal-400 ml-1">
                {line.accountCode}
              </span>
              {line.accountTitle}
            </span>
            <span
              className={`font-code tabular-nums shrink-0 ${
                line.debit > 0
                  ? 'text-slate-900 dark:text-white font-semibold'
                  : 'text-emerald-700 dark:text-emerald-400 font-semibold'
              }`}
            >
              {line.debit > 0
                ? `بد ${formatMoney(line.debit, unit, false)}`
                : `بس ${formatMoney(line.credit, unit, false)}`}
            </span>
          </div>
        ))}
        {extraCount > 0 && (
          <div className="text-[10.5px] text-slate-400">
            و {toPersianDigits(extraCount)} آرتیکل دیگر...
          </div>
        )}
      </div>

      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
        <span className="text-slate-500">
          {toPersianDigits(voucher.lines.length)} آرتیکل ·{' '}
          {voucher.status === 'permanent' ? 'دائم' : 'موقت'}
        </span>
        <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white">
          {formatMoney(voucher.totalDebit, unit)}
        </span>
      </div>
    </div>
  );
};
