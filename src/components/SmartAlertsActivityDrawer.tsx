import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpLeft,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  Landmark,
  Package,
  Scale,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { ActiveModule } from '../types/accounting';
import { formatMoney, toPersianDigits } from '../lib/format';
import { computeChequeAlerts } from '../lib/chequeAlerts';

export interface SmartAlertItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  actionLabel: string;
  target: { module: ActiveModule; intent?: string; subKey?: string };
}

export interface ActivityFeedItem {
  id: string;
  kind: 'voucher' | 'invoice' | 'cheque';
  title: string;
  subtitle: string;
  date: string;
  amountIrr: number;
  target: { module: ActiveModule; intent?: string; subKey?: string };
}

interface SmartAlertsActivityDrawerProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (mod: ActiveModule, intent?: string, subKey?: string) => void;
}

export const SmartAlertsActivityDrawer: React.FC<SmartAlertsActivityDrawerProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const {
    profile,
    vouchers,
    invoices,
    cheques,
    products,
    accounts,
    parties,
    trialBalance,
    balanceSheet,
  } = useAccounting();

  const unit = profile.currencyUnit;
  const [activeTab, setActiveTab] = useState<'alerts' | 'activity'>('alerts');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const alerts = useMemo<SmartAlertItem[]>(() => {
    const list: SmartAlertItem[] = [];

    // 1. Balance Sheet imbalance
    if (!balanceSheet.isBalanced) {
      const diff = Math.abs(
        balanceSheet.totalAssets - (balanceSheet.totalLiabilities + balanceSheet.totalEquity)
      );
      list.push({
        id: 'alert-balance-sheet',
        severity: 'critical',
        title: 'عدم تراز ترازنامه کل',
        detail: `اختلاف تراز به مبلغ ${formatMoney(diff, unit)} نیازمند بررسی فوری اسناد است.`,
        actionLabel: 'بررسی در حسابرسی',
        target: { module: 'audit', subKey: 'audit-center' },
      });
    }

    // 2. Unbalanced vouchers
    const unbalancedVouchers = vouchers.filter(
      (v) => Math.abs((v.totalDebit || 0) - (v.totalCredit || 0)) > 0 || v.lines.length < 2
    );
    if (unbalancedVouchers.length > 0) {
      list.push({
        id: 'alert-unbalanced-vouchers',
        severity: 'critical',
        title: `${toPersianDigits(unbalancedVouchers.length)} سند حسابداری نامتوازن`,
        detail: `اولین مورد: سند شماره ${toPersianDigits(unbalancedVouchers[0].voucherNumber)} — ${unbalancedVouchers[0].description}`,
        actionLabel: 'اصلاح اسناد',
        target: { module: 'vouchers', intent: 'unbalanced', subKey: 'voucher-list' },
      });
    }

    // 3. Urgent / Overdue / Bounced Cheques
    const chequeSummary = computeChequeAlerts({
      cheques,
      accounts,
      trialBalance,
      parties,
      leadDays: 7,
      snoozedMap: {},
    });
    for (const alert of chequeSummary.urgentAlerts.slice(0, 5)) {
      list.push({
        id: `alert-cheque-${alert.cheque.id}`,
        severity:
          alert.severity === 'bounced' || alert.severity === 'overdue' || alert.severity === 'today'
            ? 'critical'
            : 'warning',
        title: `چک ${alert.cheque.direction === 'receivable' ? 'دریافتی' : 'پرداختی'} — ${alert.cheque.partyName}`,
        detail: `سررسید ${toPersianDigits(alert.cheque.dueDate)} (${alert.urgencyLabel}) · مبلغ ${formatMoney(alert.cheque.amount, unit)}`,
        actionLabel: 'باز کردن چک',
        target: { module: 'treasury', intent: `cheque:${alert.cheque.id}`, subKey: 'tr-cheques' },
      });
    }

    // 4. Draft vouchers pending finalization
    const draftVouchers = vouchers.filter((v) => v.status === 'draft');
    if (draftVouchers.length > 0) {
      list.push({
        id: 'alert-draft-vouchers',
        severity: 'warning',
        title: `${toPersianDigits(draftVouchers.length)} سند موقت در انتظار دائم‌سازی`,
        detail: 'پیش از گزارش‌گیری رسمی یا بستن دوره، اسناد موقت را کنترل و دائم کنید.',
        actionLabel: 'کارتابل اسناد',
        target: { module: 'vouchers', intent: 'cartable', subKey: 'voucher-cartable' },
      });
    }

    // 5. Low-stock & negative-stock products
    const negStock = products.filter((p) => p.stock < 0);
    if (negStock.length > 0) {
      list.push({
        id: 'alert-neg-stock',
        severity: 'critical',
        title: `${toPersianDigits(negStock.length)} کالا با موجودی منفی انبار`,
        detail: `مانند «${negStock[0].name}»؛ نیاز به ثبت رسید یا اصلاح انبارگردانی.`,
        actionLabel: 'مشاهده انبار',
        target: { module: 'inventory', intent: 'kardex', subKey: 'inv-kardex' },
      });
    } else {
      const lowStock = products.filter((p) => p.stock < p.reorderPoint);
      if (lowStock.length > 0) {
        list.push({
          id: 'alert-low-stock',
          severity: 'warning',
          title: `${toPersianDigits(lowStock.length)} کالا زیر نقطه سفارش`,
          detail: `کالاهایی مانند «${lowStock[0].name}» نیاز به تأمین مجدد دارند.`,
          actionLabel: 'سفارش انبار',
          target: { module: 'inventory', subKey: 'inv-products' },
        });
      }
    }

    // 6. Open credit invoices
    const openCreditInvoices = invoices.filter(
      (i) => i.status === 'issued' && i.invoiceType === 'sale' && i.creditAmount > 0
    );
    if (openCreditInvoices.length > 0) {
      const totalOpen = openCreditInvoices.reduce((s, i) => s + i.creditAmount, 0);
      list.push({
        id: 'alert-open-credit',
        severity: 'info',
        title: `${toPersianDigits(openCreditInvoices.length)} فاکتور فروش نسیه تسویه‌نشده`,
        detail: `مجموع مطالبات باز: ${formatMoney(totalOpen, unit)}`,
        actionLabel: 'پیگیری فاکتورها',
        target: { module: 'invoices', subKey: 'inv-list' },
      });
    }

    return list;
  }, [balanceSheet, vouchers, cheques, accounts, trialBalance, parties, products, invoices, unit]);

  const recentActivity = useMemo<ActivityFeedItem[]>(() => {
    const feed: ActivityFeedItem[] = [];

    for (const v of vouchers.slice(-12)) {
      feed.push({
        id: `act-v-${v.id}`,
        kind: 'voucher',
        title: `سند شماره ${toPersianDigits(v.voucherNumber)} (${v.status === 'permanent' ? 'دائم' : 'موقت'})`,
        subtitle: v.description || 'سند حسابداری',
        date: v.date,
        amountIrr: v.totalDebit,
        target: { module: 'vouchers', subKey: 'voucher-list' },
      });
    }

    for (const inv of invoices.slice(-12)) {
      feed.push({
        id: `act-i-${inv.id}`,
        kind: 'invoice',
        title: `فاکتور ${inv.invoiceNumber} — ${inv.partyName}`,
        subtitle:
          inv.status === 'settled'
            ? 'تسویه‌شده'
            : inv.status === 'cancelled'
              ? 'ابطال‌شده'
              : 'صادرشده',
        date: inv.date,
        amountIrr: inv.grandTotal,
        target: { module: 'invoices', subKey: 'inv-list' },
      });
    }

    for (const ch of cheques.slice(-8)) {
      feed.push({
        id: `act-c-${ch.id}`,
        kind: 'cheque',
        title: `چک ${ch.direction === 'receivable' ? 'دریافتی' : 'پرداختی'} — ${ch.partyName}`,
        subtitle: `سررسید ${toPersianDigits(ch.dueDate)} · شماره ${toPersianDigits(ch.serial || ch.sayadiId || ch.id.slice(-4))}`,
        date: ch.issueDate || ch.dueDate,
        amountIrr: ch.amount,
        target: { module: 'treasury', intent: `cheque:${ch.id}`, subKey: 'tr-cheques' },
      });
    }

    return feed.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 24);
  }, [vouchers, invoices, cheques]);

  const jumpTo = (target: { module: ActiveModule; intent?: string; subKey?: string }) => {
    onClose();
    onNavigate(target.module, target.intent, target.subKey);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="smart-alerts-backdrop"
          dir="rtl"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] flex justify-end no-print"
        >
          <motion.aside
            key="smart-alerts-panel"
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 38, mass: 0.9 }}
            onClick={(e) => e.stopPropagation()}
            aria-label="مرکز اعلان‌های مالی و آخرین اقدامات"
            className="w-full max-w-md h-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-950/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    مرکز اعلان‌های مالی و ردپای تغییرات
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    هشدارهای اولویت‌دار دفاتر و آخرین اسناد ثبت‌شده
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="بستن مرکز اعلان‌ها"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Segmented Tab Switcher */}
            <div className="px-4 pt-3 pb-2 border-b border-slate-200/80 dark:border-slate-800">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('alerts')}
                  className={`py-1.5 px-3 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'alerts'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  هشدارهای اولویت‌دار ({toPersianDigits(alerts.length)})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('activity')}
                  className={`py-1.5 px-3 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'activity'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  آخرین اسناد ({toPersianDigits(recentActivity.length)})
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {activeTab === 'alerts' ? (
                alerts.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      همه کنترل‌های مالی در وضعیت سالم هستند
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      سند نامتوازن، چک معوق یا کسری انبار بحرانی ثبت نشده است.
                    </p>
                  </div>
                ) : (
                  alerts.map((item) => (
                    <div
                      key={item.id}
                      className={`p-3.5 rounded-xl border transition-colors ${
                        item.severity === 'critical'
                          ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-200/90 dark:border-rose-900/70'
                          : item.severity === 'warning'
                            ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200/90 dark:border-amber-900/70'
                            : 'bg-slate-50/80 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {item.severity === 'critical' ? (
                            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                          ) : item.severity === 'warning' ? (
                            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          ) : (
                            <Scale className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                              {item.title}
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 leading-relaxed tabular-nums">
                              {item.detail}
                            </p>
                          </div>
                        </div>
                      </div>
                      <div className="mt-2.5 flex justify-end">
                        <button
                          type="button"
                          onClick={() => jumpTo(item.target)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 hover:border-indigo-400 cursor-pointer whitespace-nowrap"
                        >
                          <span>{item.actionLabel}</span>
                          <ArrowUpLeft className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-b border-slate-100 dark:border-slate-800/80">
                  {recentActivity.map((act) => {
                    const Icon =
                      act.kind === 'voucher'
                        ? BookOpen
                        : act.kind === 'invoice'
                          ? FileText
                          : act.kind === 'cheque'
                            ? Landmark
                            : Package;
                    return (
                      <button
                        key={act.id}
                        type="button"
                        onClick={() => jumpTo(act.target)}
                        className="w-full py-3 px-1.5 flex items-start justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Icon className="w-4 h-4 text-slate-400 dark:text-slate-500 shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {act.title}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {act.subtitle}
                            </div>
                          </div>
                        </div>
                        <div className="text-left shrink-0 font-code tabular-nums">
                          <div className="text-xs font-bold text-slate-900 dark:text-white">
                            {formatMoney(act.amountIrr, unit, false)}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {toPersianDigits(act.date)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
