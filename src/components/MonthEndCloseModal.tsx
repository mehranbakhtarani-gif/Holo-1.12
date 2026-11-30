import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Circle,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { useWorkspaceExtensions } from '../context/WorkspaceExtensionsContext';
import { diffShamsiDays } from '../lib/chequeAlerts';
import { getTodayShamsi, toPersianDigits } from '../lib/format';
import { ActiveModule } from '../types/accounting';
import { PrintPreviewModal } from './PrintPreviewModal';

interface MonthEndCloseModalProps {
  open: boolean;
  onClose: () => void;
  onNavigate?: (mod: ActiveModule, intent?: string) => void;
}

interface CloseCheckpoint {
  id: string;
  title: string;
  description: string;
  passed: boolean;
  issueCount: number;
  statusText: string;
  actionLabel: string;
  targetModule: ActiveModule;
  targetIntent?: string;
}

interface ManualReviewStep {
  id: string;
  label: string;
  hint: string;
}

const MANUAL_STEPS: ManualReviewStep[] = [
  {
    id: 'bank-reconcile',
    label: 'تطبیق صورتحساب بانکی (مغایرت‌گیری ماهانه)',
    hint: 'مانده بانک‌های سیستم با گردش واقعی حساب بانکی کنترل شده است.',
  },
  {
    id: 'depreciation-accrual',
    label: 'ثبت اسناد هزینه استهلاک، حقوق و هزینه‌های معوق ماه',
    hint: 'اسناد حقوق، بیمه، اجاره و استهلاک دوره در دفتر روزنامه ثبت شده‌اند.',
  },
  {
    id: 'backup-snapshot',
    label: 'تهیه نسخه پشتیبان کامل از اطلاعات پایان دوره',
    hint: 'پیش از قفل دوره مالی، یک نسخه پشتیبان محلی یا ابری ذخیره شده است.',
  },
];

export const MonthEndCloseModal: React.FC<MonthEndCloseModalProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const { vouchers, invoices, products, cheques, balanceSheet, profile } = useAccounting();
  const { moadianLinks } = useWorkspaceExtensions();
  const [showAuditPack, setShowAuditPack] = useState(false);

  const storageKey = `holoo_month_end_signoff_${profile.fiscalYear}`;
  const [manualChecked, setManualChecked] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = window.localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const toggleManualStep = (stepId: string) => {
    setManualChecked((prev) => {
      const next = { ...prev, [stepId]: !prev[stepId] };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const checkpoints = useMemo<CloseCheckpoint[]>(() => {
    const fyPrefix = profile.fiscalYear ? `${profile.fiscalYear}/` : '';
    const today = getTodayShamsi();

    let unbalanced = 0;
    let drafts = 0;
    for (const v of vouchers) {
      if (fyPrefix && v.date && !v.date.startsWith(fyPrefix)) continue;
      if (v.status === 'draft') drafts += 1;
      const sumD = v.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
      const sumC = v.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
      if (Math.abs(sumD - sumC) > 0 || v.lines.length < 2 || sumD <= 0) {
        unbalanced += 1;
      }
    }

    const negStock = products.filter((p) => Number(p.stock) < 0).length;

    let dueCheques = 0;
    for (const c of cheques) {
      if (c.status === 'cleared' || c.status === 'cancelled') continue;
      if (c.status === 'bounced') {
        dueCheques += 1;
        continue;
      }
      const diff = diffShamsiDays(c.dueDate, today);
      if (diff !== null && diff <= 0) {
        dueCheques += 1;
      }
    }

    let unsubmittedMoadian = 0;
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.invoiceType !== 'sale') continue;
      if (fyPrefix && inv.date && !inv.date.startsWith(fyPrefix)) continue;
      const link = moadianLinks[inv.id];
      if (!link || link.submissionStatus === 'ready') {
        unsubmittedMoadian += 1;
      }
    }

    return [
      {
        id: 'balanced-vouchers',
        title: 'کنترل تراز دوطرفه تمام اسناد حسابداری',
        description: 'تمام اسناد دوره مالی باید بدهکار و بستانکار مساوی و حداقل دو آرتیکل معتبر داشته باشند.',
        passed: unbalanced === 0,
        issueCount: unbalanced,
        statusText: unbalanced === 0 ? 'همه اسناد متوازن هستند' : `${toPersianDigits(unbalanced)} سند نامتوازن`,
        actionLabel: 'بررسی اسناد نامتوازن',
        targetModule: 'vouchers',
        targetIntent: 'filter-unbalanced',
      },
      {
        id: 'draft-vouchers',
        title: 'دائم‌سازی اسناد موقت کارتابل',
        description: 'پیش از بستن ماه یا تهیه گزارش رسمی، اسناد موقت باید کنترل و دائم‌سازی شوند.',
        passed: drafts === 0,
        issueCount: drafts,
        statusText: drafts === 0 ? 'سند موقتی باقی نمانده' : `${toPersianDigits(drafts)} سند موقت در انتظار`,
        actionLabel: 'باز کردن اسناد موقت',
        targetModule: 'vouchers',
        targetIntent: 'filter-draft',
      },
      {
        id: 'due-cheques',
        title: 'تعیین تکلیف چک‌های سررسیدگذشته و برگشتی',
        description: 'چک‌هایی که سررسید آن‌ها رسیده یا برگشت خورده‌اند باید پاس، واگذار یا اصلاح شوند.',
        passed: dueCheques === 0,
        issueCount: dueCheques,
        statusText: dueCheques === 0 ? 'چک معوقی وجود ندارد' : `${toPersianDigits(dueCheques)} چک نیازمند اقدام`,
        actionLabel: 'ورود به چک‌های نیازمند اقدام',
        targetModule: 'treasury',
        targetIntent: 'needs-action',
      },
      {
        id: 'negative-stock',
        title: 'رفع موجودی منفی انبار پیش از محاسبه بهای تمام‌شده',
        description: 'موجودی منفی کالاها باعث خطا در بهای تمام‌شده FIFO و سود ناخالص دوره می‌شود.',
        passed: negStock === 0,
        issueCount: negStock,
        statusText: negStock === 0 ? 'موجودی تمام کالاها سالم است' : `${toPersianDigits(negStock)} کالا با موجودی منفی`,
        actionLabel: 'اصلاح در انبارداری',
        targetModule: 'inventory',
      },
      {
        id: 'moadian-sales',
        title: 'ارسال فاکتورهای فروش رسمی به سامانه مودیان',
        description: 'فاکتورهای فروش ثبت‌شده دوره باید جهت تطابق مالیات ارزش افزوده به مودیان ارسال شوند.',
        passed: unsubmittedMoadian === 0,
        issueCount: unsubmittedMoadian,
        statusText:
          unsubmittedMoadian === 0
            ? 'همه فاکتورهای فروش ارسال شده‌اند'
            : `${toPersianDigits(unsubmittedMoadian)} فاکتور ارسال‌نشده`,
        actionLabel: 'مشاهده فاکتورها',
        targetModule: 'invoices',
        targetIntent: 'filter-needs-action',
      },
      {
        id: 'balance-sheet-eq',
        title: 'کنترل معادله اساسی ترازنامه (دارایی = بدهی + سرمایه)',
        description: 'اطمینان از تطابق کامل ترازنامه و عدم وجود اختلاف در مانده حساب‌های کل.',
        passed: balanceSheet.isBalanced,
        issueCount: balanceSheet.isBalanced ? 0 : 1,
        statusText: balanceSheet.isBalanced ? 'ترازنامه کاملاً متوازن است' : 'اختلاف در ترازنامه',
        actionLabel: 'مشاهده ترازنامه',
        targetModule: 'reports',
        targetIntent: 'balance',
      },
    ];
  }, [vouchers, invoices, products, cheques, balanceSheet.isBalanced, profile.fiscalYear, moadianLinks]);

  const totalItems = checkpoints.length + MANUAL_STEPS.length;
  const completedAuto = checkpoints.filter((c) => c.passed).length;
  const completedManual = MANUAL_STEPS.filter((s) => Boolean(manualChecked[s.id])).length;
  const completedTotal = completedAuto + completedManual;
  const progressPct = Math.round((completedTotal / totalItems) * 100);

  const handleGo = (mod: ActiveModule, intent?: string) => {
    onClose();
    onNavigate?.(mod, intent);
  };

  return (
    <>
    <AnimatePresence>
      {open && (
        <motion.div
          key="month-end-close-backdrop"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="چک‌لیست تعاملی بستن ماه و پایان دوره"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 no-print"
        >
          <motion.div
            key="month-end-close-card"
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[88dvh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    چک‌لیست هوشمند بستن ماه و پایان دوره مالی {toPersianDigits(profile.fiscalYear)}
                  </h2>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  پایش خودکار وضعیت دفاتر، اسناد، خزانه‌داری، انبار و مودیان پیش از قفل دوره مالی
                </p>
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

            {/* Readiness Progress Strip */}
            <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>آمادگی بستن دوره مالی</span>
                </span>
                <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white">
                  {toPersianDigits(completedTotal)} از {toPersianDigits(totalItems)} ({toPersianDigits(progressPct)}٪)
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    progressPct === 100
                      ? 'bg-emerald-600'
                      : progressPct >= 65
                        ? 'bg-teal-600'
                        : 'bg-amber-500'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>

            {/* Checkpoints List */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Auto Audited Checkpoints */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold text-slate-600 dark:text-slate-400">
                  کنترل‌های سیستمی خودکار (زنده)
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {checkpoints.map((cp) => (
                    <div
                      key={cp.id}
                      className="p-3.5 bg-white dark:bg-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {cp.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {cp.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {cp.description}
                          </div>
                          <div
                            className={`text-[11px] font-semibold mt-1 ${
                              cp.passed
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {cp.statusText}
                          </div>
                        </div>
                      </div>
                      {onNavigate && (
                        <button
                          type="button"
                          onClick={() => handleGo(cp.targetModule, cp.targetIntent)}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            cp.passed
                              ? 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                              : 'bg-teal-700 hover:bg-teal-800 text-white'
                          }`}
                        >
                          <span>{cp.actionLabel}</span>
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Manual Accountant Sign-Off Steps */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold text-slate-600 dark:text-slate-400">
                  تأییدیه‌های کنترل داخلی حسابدار (قابل تیک‌زدن)
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  {MANUAL_STEPS.map((step) => {
                    const checked = Boolean(manualChecked[step.id]);
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => toggleManualStep(step.id)}
                        className="w-full p-3.5 text-right bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/40 flex items-start gap-2.5 transition-colors cursor-pointer"
                      >
                        {checked ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        ) : (
                          <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div
                            className={`text-xs font-semibold ${
                              checked
                                ? 'line-through text-slate-500 dark:text-slate-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {step.label}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {step.hint}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                {completedAuto === checkpoints.length
                  ? 'تمام کنترل‌های سیستمی با موفقیت پاس شدند.'
                  : `${toPersianDigits(checkpoints.length - completedAuto)} مورد سیستمی پیش از بستن دوره نیاز به بررسی دارد.`}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    setShowAuditPack(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>چاپ بسته حسابرسی</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold cursor-pointer"
                >
                  بستن
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    <PrintPreviewModal
      open={showAuditPack}
      onClose={() => setShowAuditPack(false)}
      initialMode="audit-pack"
    />
    </>
  );
};
