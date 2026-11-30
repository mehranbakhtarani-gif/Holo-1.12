import React from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileText,
  Lock,
  Scale,
  Send,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Invoice, Voucher } from '../types/accounting';
import { formatMoney, toPersianDigits } from '../lib/format';

interface TimelineNode {
  id: string;
  label: string;
  detail: string;
  state: 'done' | 'active' | 'pending' | 'cancelled';
  Icon: typeof FileText;
}

const TimelineStrip: React.FC<{ nodes: TimelineNode[]; title?: string }> = ({ nodes, title }) => (
  <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-2.5 no-print">
    {title && (
      <div className="text-[11px] font-bold text-slate-600 dark:text-slate-400">{title}</div>
    )}
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {nodes.map((node, idx) => {
        const Icon = node.Icon;
        const iconStyle =
          node.state === 'done'
            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/70'
            : node.state === 'cancelled'
              ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800/70'
              : node.state === 'active'
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800/70'
                : 'bg-slate-100 dark:bg-slate-900 text-slate-400 dark:text-slate-500 border-slate-200 dark:border-slate-800';
        return (
          <div key={node.id} className="relative flex items-start gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${iconStyle}`}
            >
              <Icon className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-slate-800 dark:text-slate-100 truncate">
                {toPersianDigits(idx + 1)}. {node.label}
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                {node.detail}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  </div>
);

export const InvoiceLifecycleTimeline: React.FC<{
  invoice: Invoice;
  linkedVouchers: Voucher[];
  moadianStatus?: string;
  unit: 'IRR' | 'IRT';
}> = ({ invoice, linkedVouchers, moadianStatus, unit }) => {
  const isCancelled = invoice.status === 'cancelled';
  const primaryVoucher = linkedVouchers[0];
  const isOfficialSale = invoice.invoiceType === 'sale';

  const nodes: TimelineNode[] = [
    {
      id: 'issued',
      label: invoice.invoiceType === 'proforma' ? 'صدور پیش‌فاکتور' : 'صدور فاکتور',
      detail: `${toPersianDigits(invoice.date)} · ${invoice.invoiceNumber}`,
      state: isCancelled ? 'cancelled' : 'done',
      Icon: isCancelled ? XCircle : FileText,
    },
    {
      id: 'voucher',
      label: 'سند حسابداری',
      detail: primaryVoucher
        ? `سند #${toPersianDigits(primaryVoucher.voucherNumber)} (${
            primaryVoucher.status === 'permanent' ? 'قطعی' : 'موقت'
          })`
        : invoice.invoiceType === 'proforma'
          ? 'پس از تبدیل به رسمی'
          : 'ثبت نشده',
      state: isCancelled
        ? 'cancelled'
        : primaryVoucher
          ? primaryVoucher.status === 'permanent'
            ? 'done'
            : 'active'
          : 'pending',
      Icon: BookOpen,
    },
    {
      id: 'moadian',
      label: 'سامانه مودیان',
      detail: !isOfficialSale
        ? 'غیرمشمول ارسال'
        : moadianStatus === 'confirmed' || moadianStatus === 'sent'
          ? `ارسال‌شده ${invoice.taxSerial ? `(${invoice.taxSerial})` : ''}`
          : 'آماده ارسال',
      state: isCancelled
        ? 'cancelled'
        : !isOfficialSale
          ? 'done'
          : moadianStatus === 'confirmed' || moadianStatus === 'sent'
            ? 'done'
            : 'active',
      Icon: Send,
    },
    {
      id: 'settlement',
      label: 'تسویه مالی',
      detail: isCancelled
        ? 'ابطال شده'
        : invoice.creditAmount <= 0
          ? 'تسویه کامل'
          : `مانده نسیه: ${formatMoney(invoice.creditAmount, unit)}`,
      state: isCancelled
        ? 'cancelled'
        : invoice.creditAmount <= 0
          ? 'done'
          : 'active',
      Icon: invoice.creditAmount <= 0 ? CheckCircle2 : Wallet,
    },
  ];

  return <TimelineStrip title="چرخه عمر و ردپای حسابرسی فاکتور" nodes={nodes} />;
};

export const VoucherLifecycleTimeline: React.FC<{
  voucher: Voucher;
}> = ({ voucher }) => {
  const sumD = voucher.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const sumC = voucher.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const isBalanced = Math.abs(sumD - sumC) === 0 && voucher.lines.length >= 2 && sumD > 0;
  const isPermanent = voucher.status === 'permanent';

  const nodes: TimelineNode[] = [
    {
      id: 'created',
      label: 'ثبت اولیه سند',
      detail: `${toPersianDigits(voucher.date)} · شماره ${toPersianDigits(voucher.voucherNumber)}`,
      state: 'done',
      Icon: FileCheck2,
    },
    {
      id: 'balance',
      label: 'کنترل تراز دوطرفه',
      detail: isBalanced
        ? `تراز کامل (${toPersianDigits(voucher.lines.length)} آرتیکل)`
        : 'نامتوازن / ناقص',
      state: isBalanced ? 'done' : 'cancelled',
      Icon: Scale,
    },
    {
      id: 'review',
      label: 'بررسی کارتابل',
      detail: isPermanent ? 'تأیید و ثبت نهایی شده' : 'در انتظار دائم‌سازی',
      state: isPermanent ? 'done' : 'active',
      Icon: isPermanent ? CheckCircle2 : Clock,
    },
    {
      id: 'lock',
      label: 'قفل و مهر دیجیتال',
      detail: isPermanent
        ? voucher.integrityHash
          ? `مهر ${voucher.integrityHash.slice(0, 8)}`
          : 'قطعی و غیرقابل تغییر'
        : 'پس از دائم‌سازی قفل می‌شود',
      state: isPermanent ? 'done' : 'pending',
      Icon: Lock,
    },
  ];

  return <TimelineStrip title="خط زمانی چرخه عمر سند حسابداری" nodes={nodes} />;
};
