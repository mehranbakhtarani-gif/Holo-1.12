import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileWarning,
  ShieldCheck,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { useWorkspaceExtensions } from '../context/WorkspaceExtensionsContext';
import { formatMoney, toPersianDigits } from '../lib/format';
import { ActiveModule } from '../types/accounting';

type SeasonKey = 'all' | 'q1' | 'q2' | 'q3' | 'q4';

const SEASON_LABELS: Record<SeasonKey, { label: string; months: string[] }> = {
  all: { label: 'کل سال مالی', months: [] },
  q1: { label: 'فصل بهار (۰۱ تا ۰۳)', months: ['01', '02', '03'] },
  q2: { label: 'فصل تابستان (۰۴ تا ۰۶)', months: ['04', '05', '06'] },
  q3: { label: 'فصل پاییز (۰۷ تا ۰۹)', months: ['07', '08', '09'] },
  q4: { label: 'فصل زمستان (۱۰ تا ۱۲)', months: ['10', '11', '12'] },
};

interface VatReadinessTrackerProps {
  onNavigate?: (mod: ActiveModule, intent?: string) => void;
}

export const VatReadinessTracker: React.FC<VatReadinessTrackerProps> = ({ onNavigate }) => {
  const { invoices, parties, auditReport, profile } = useAccounting();
  const { moadianLinks } = useWorkspaceExtensions();
  const unit = profile.currencyUnit;
  const [season, setSeason] = useState<SeasonKey>('all');

  const analysis = useMemo(() => {
    const fyPrefix = profile.fiscalYear ? `${profile.fiscalYear}/` : '';
    const allowedMonths = SEASON_LABELS[season].months;
    const partyMap = new Map(parties.map((p) => [p.id, p]));

    const scoped = invoices.filter((inv) => {
      if (inv.status === 'cancelled' || inv.invoiceType === 'proforma' || inv.invoiceType === 'waste') {
        return false;
      }
      if (fyPrefix && inv.date && !inv.date.startsWith(fyPrefix)) return false;
      if (allowedMonths.length > 0) {
        const m = inv.date.split('/')[1] || '';
        if (!allowedMonths.includes(m)) return false;
      }
      return true;
    });

    let salesVat = 0;
    let purchaseVat = 0;
    const missingEconomicCode: typeof scoped = [];
    const unsubmittedMoadian: typeof scoped = [];

    for (const inv of scoped) {
      if (inv.invoiceType === 'sale') {
        salesVat += inv.vatAmount;
        const p = partyMap.get(inv.partyId);
        if (!p?.economicCode && !p?.nationalId) {
          missingEconomicCode.push(inv);
        }
        const link = moadianLinks[inv.id];
        if (!link || link.submissionStatus === 'ready') {
          unsubmittedMoadian.push(inv);
        }
      } else if (inv.invoiceType === 'sale_return') {
        salesVat -= inv.vatAmount;
      } else if (inv.invoiceType === 'purchase') {
        purchaseVat += inv.vatAmount;
      } else if (inv.invoiceType === 'purchase_return') {
        purchaseVat -= inv.vatAmount;
      }
    }

    const glSalesOk =
      Math.abs(auditReport.reconciliation.glSalesVat - auditReport.reconciliation.invSalesVat) < 1;
    const glPurchaseOk =
      Math.abs(auditReport.reconciliation.glPurchaseVat - auditReport.reconciliation.invPurchaseVat) < 1;

    const checks = [
      {
        id: 'gl-match',
        passed: glSalesOk && glPurchaseOk,
        label: 'تطابق مانده دفاتر کل ۳۰۳۰۱ و ۳۰۳۰۲ با فاکتورها',
        detail: glSalesOk && glPurchaseOk ? 'تطابق کامل برقرار است' : 'اختلاف بین دفتر کل و فاکتورها نیاز به اصلاح دارد',
      },
      {
        id: 'economic-id',
        passed: missingEconomicCode.length === 0,
        label: 'تکمیل شناسه ملی / کد اقتصادی خریداران در فاکتورهای فروش',
        detail:
          missingEconomicCode.length === 0
            ? 'تمام خریداران دارای شناسه معتبر هستند'
            : `${toPersianDigits(missingEconomicCode.length)} فاکتور فروش فاقد کد اقتصادی/شناسه ملی خریدار`,
      },
      {
        id: 'moadian-sent',
        passed: unsubmittedMoadian.length === 0,
        label: 'ارسال فاکتورهای فروش رسمی فصل به سامانه مودیان',
        detail:
          unsubmittedMoadian.length === 0
            ? 'همه فاکتورهای فروش این فصل ارسال شده‌اند'
            : `${toPersianDigits(unsubmittedMoadian.length)} فاکتور فروش هنوز به مودیان ارسال نشده`,
      },
    ];

    const passedCount = checks.filter((c) => c.passed).length;
    const readinessPct = Math.round((passedCount / checks.length) * 100);

    return {
      scopedCount: scoped.length,
      salesVat,
      purchaseVat,
      netVat: salesVat - purchaseVat,
      missingEconomicCode,
      unsubmittedMoadian,
      checks,
      readinessPct,
    };
  }, [invoices, parties, moadianLinks, auditReport.reconciliation, profile.fiscalYear, season]);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 no-print">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              تابلوی آمادگی اظهارنامه ارزش افزوده فصلی
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              پایش زنده نواقص کد اقتصادی خریداران، ارسال مودیان و تطابق دفاتر پیش از ارسال اظهارنامه
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px]">
          {(Object.keys(SEASON_LABELS) as SeasonKey[]).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setSeason(key)}
              className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                season === key
                  ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {SEASON_LABELS[key].label}
            </button>
          ))}
        </div>
      </div>

      {/* Season KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">آمادگی اظهارنامه فصل</div>
          <div
            className={`text-base font-bold font-code tabular-nums mt-1 ${
              analysis.readinessPct === 100
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {toPersianDigits(analysis.readinessPct)}٪
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">مالیات فروش فصل</div>
          <div className="text-sm font-bold font-code tabular-nums text-rose-700 dark:text-rose-400 mt-1">
            {formatMoney(analysis.salesVat, unit)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">اعتبار مالیاتی خرید فصل</div>
          <div className="text-sm font-bold font-code tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {formatMoney(analysis.purchaseVat, unit)}
          </div>
        </div>
        <div className="p-3 rounded-lg bg-slate-50/70 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
          <div className="text-[11px] text-slate-500">خالص قابل پرداخت / بستانکاری</div>
          <div className="text-sm font-bold font-code tabular-nums text-indigo-700 dark:text-indigo-400 mt-1">
            {formatMoney(analysis.netVat, unit)}
          </div>
        </div>
      </div>

      {/* Checklist Rows */}
      <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden text-xs">
        {analysis.checks.map((chk) => (
          <div
            key={chk.id}
            className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900"
          >
            <div className="flex items-start gap-2 min-w-0">
              {chk.passed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="font-semibold text-slate-900 dark:text-white">{chk.label}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{chk.detail}</div>
              </div>
            </div>
            {!chk.passed && onNavigate && (
              <button
                type="button"
                onClick={() =>
                  onNavigate(
                    chk.id === 'economic-id' ? 'parties' : 'invoices',
                    chk.id === 'moadian-sent' ? 'filter-needs-action' : undefined
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-[11px] font-semibold cursor-pointer whitespace-nowrap"
              >
                <span>رفع نقص</span>
                <ArrowLeft className="w-3 h-3" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Incomplete Invoices Preview */}
      {(analysis.missingEconomicCode.length > 0 || analysis.unsubmittedMoadian.length > 0) && (
        <div className="space-y-2">
          <div className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <FileWarning className="w-3.5 h-3.5 text-amber-600" />
            <span>نمونه فاکتورهای نیازمند تکمیل پیش از اظهارنامه</span>
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-[11px]">
            {Array.from(
              new Map(
                [...analysis.missingEconomicCode, ...analysis.unsubmittedMoadian].map((inv) => [
                  inv.id,
                  inv,
                ])
              ).values()
            )
              .slice(0, 8)
              .map((inv) => {
                const missEcon = analysis.missingEconomicCode.some((x) => x.id === inv.id);
                const missMoad = analysis.unsubmittedMoadian.some((x) => x.id === inv.id);
                return (
                  <div
                    key={inv.id}
                    className="px-3 py-1.5 flex items-center justify-between gap-2 bg-slate-50/40 dark:bg-slate-950/40"
                  >
                    <div className="truncate">
                      <span className="font-code font-bold text-slate-900 dark:text-white ml-1.5">
                        {inv.invoiceNumber}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">{inv.partyName}</span>
                      <span className="text-slate-400 mr-1.5 font-code">
                        · {toPersianDigits(inv.date)}
                      </span>
                    </div>
                    <div className="text-amber-700 dark:text-amber-400 font-medium shrink-0">
                      {[missEcon ? 'کد اقتصادی ناقص' : '', missMoad ? 'ارسال‌نشده به مودیان' : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};
