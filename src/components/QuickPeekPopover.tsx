import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, CheckCircle2, Clock, ExternalLink, Wallet } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { formatMoney, toPersianDigits } from '../lib/format';

interface AccountQuickPeekProps {
  accountCode: string;
  children?: React.ReactNode;
  onOpenLedger?: (code: string) => void;
}

export const AccountQuickPeek: React.FC<AccountQuickPeekProps> = ({
  accountCode,
  children,
  onOpenLedger,
}) => {
  const { accounts, trialBalance, profile } = useAccounting();
  const unit = profile.currencyUnit;
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const info = useMemo(() => {
    const acc = accounts.find((a) => a.code === accountCode);
    const tb = trialBalance.find((r) => r.accountCode === accountCode);
    return { acc, tb };
  }, [accounts, trialBalance, accountCode]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleEnter = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(true), 170);
  };

  const handleLeave = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(false), 120);
  };

  if (!info.acc && !info.tb) {
    return <>{children ?? accountCode}</>;
  }

  const netBalance = (info.tb?.balanceDebit ?? 0) - (info.tb?.balanceCredit ?? 0);

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onFocus={handleEnter}
      onBlur={handleLeave}
    >
      <span className="border-b border-dashed border-teal-500/60 cursor-help">
        {children ?? accountCode}
      </span>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 3, scale: 0.98 }}
            transition={{ duration: 0.13 }}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-full mt-1.5 z-50 w-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-3 text-right font-sans font-normal text-slate-700 dark:text-slate-200"
          >
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <div className="text-[10.5px] font-code text-teal-700 dark:text-teal-400 font-bold">
                  کد حساب: {toPersianDigits(accountCode)}
                </div>
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate mt-0.5">
                  {info.acc?.title || info.tb?.accountTitle || 'سرفصل حساب'}
                </div>
              </div>
              <Wallet className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
            </div>

            <div className="py-2 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">گردش بدهکار:</span>
                <span className="font-code tabular-nums font-semibold">
                  {formatMoney(info.tb?.totalDebit ?? 0, unit)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">گردش بستانکار:</span>
                <span className="font-code tabular-nums font-semibold">
                  {formatMoney(info.tb?.totalCredit ?? 0, unit)}
                </span>
              </div>
              <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-300 font-semibold">مانده جاری:</span>
                <span
                  className={`font-code tabular-nums font-bold ${
                    netBalance > 0
                      ? 'text-slate-900 dark:text-white'
                      : netBalance < 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400'
                  }`}
                >
                  {netBalance === 0
                    ? 'صفر (تسویه)'
                    : `${formatMoney(Math.abs(netBalance), unit)} (${netBalance > 0 ? 'بد' : 'بس'})`}
                </span>
              </div>
            </div>

            {onOpenLedger && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  onOpenLedger(accountCode);
                }}
                className="w-full mt-1 pt-2 border-t border-slate-100 dark:border-slate-800 inline-flex items-center justify-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                <span>مشاهده دفتر معین حساب</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
};

interface VoucherQuickPeekProps {
  voucherId?: string;
  children?: React.ReactNode;
  onOpenVoucher?: (voucherId: string) => void;
}

export const VoucherQuickPeek: React.FC<VoucherQuickPeekProps> = ({
  voucherId,
  children,
  onOpenVoucher,
}) => {
  const { vouchers, profile } = useAccounting();
  const unit = profile.currencyUnit;
  const [open, setOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const voucher = useMemo(
    () => (voucherId ? vouchers.find((v) => v.id === voucherId) : undefined),
    [vouchers, voucherId]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleEnter = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(true), 170);
  };

  const handleLeave = () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setOpen(false), 120);
  };

  if (!voucher) {
    return <>{children ?? null}</>;
  }

  const sumD = voucher.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      <span className="inline-flex items-center gap-1 font-code text-[10.5px] font-semibold text-indigo-700 dark:text-indigo-400 border-b border-dashed border-indigo-400/70 cursor-help">
        {children ?? `سند #${toPersianDigits(voucher.voucherNumber)}`}
      </span>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 3, scale: 0.98 }}
            transition={{ duration: 0.13 }}
            onClick={(e) => e.stopPropagation()}
            className="absolute right-0 top-full mt-1.5 z-50 w-80 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-3 text-right font-sans font-normal text-slate-700 dark:text-slate-200"
          >
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-900 dark:text-white">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>سند شماره {toPersianDigits(voucher.voucherNumber)}</span>
                  <span className="text-slate-400 font-normal">·</span>
                  <span className="font-code text-slate-500 font-normal">
                    {toPersianDigits(voucher.date)}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {voucher.description}
                </div>
              </div>
              <span
                className={`inline-flex items-center gap-0.5 text-[10.5px] font-semibold shrink-0 ${
                  voucher.status === 'permanent'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {voucher.status === 'permanent' ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <Clock className="w-3 h-3" />
                )}
                <span>{voucher.status === 'permanent' ? 'قطعی' : 'موقت'}</span>
              </span>
            </div>

            <div className="py-2 space-y-1 text-[10.5px]">
              {voucher.lines.slice(0, 4).map((l, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-700 dark:text-slate-300">
                    <span className="font-code text-teal-700 dark:text-teal-400 ml-1">
                      {l.accountCode}
                    </span>
                    {l.accountTitle}
                  </span>
                  <span className="font-code tabular-nums font-semibold shrink-0 text-slate-900 dark:text-white">
                    {l.debit > 0
                      ? `${formatMoney(l.debit, unit, false)} بد`
                      : `${formatMoney(l.credit, unit, false)} بس`}
                  </span>
                </div>
              ))}
              {voucher.lines.length > 4 && (
                <div className="text-[10px] text-slate-400 pt-0.5">
                  و {toPersianDigits(voucher.lines.length - 4)} آرتیکل دیگر...
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px]">
              <span className="text-slate-500">جمع گردش سند:</span>
              <strong className="font-code tabular-nums text-slate-900 dark:text-white">
                {formatMoney(sumD, unit)}
              </strong>
            </div>

            {onOpenVoucher && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  onOpenVoucher(voucher.id);
                }}
                className="w-full mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 inline-flex items-center justify-center gap-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                <span>مشاهده کامل در دفتر اسناد</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
};
