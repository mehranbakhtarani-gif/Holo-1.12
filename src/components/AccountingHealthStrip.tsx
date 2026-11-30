import React, { useMemo } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FileEdit,
  PackageMinus,
  ShieldCheck,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { diffShamsiDays } from '../lib/chequeAlerts';
import { getTodayShamsi, toPersianDigits } from '../lib/format';

export type HealthIssueKey = 'unbalanced' | 'drafts' | 'negative-stock' | 'due-cheques';

interface AccountingHealthStripProps {
  onSelectIssue?: (issue: HealthIssueKey) => void;
  activeIssue?: HealthIssueKey | null;
  className?: string;
}

export const AccountingHealthStrip: React.FC<AccountingHealthStripProps> = ({
  onSelectIssue,
  activeIssue = null,
  className = '',
}) => {
  const { vouchers, products, cheques, profile } = useAccounting();

  const metrics = useMemo(() => {
    const fyPrefix = profile?.fiscalYear ? `${profile.fiscalYear}/` : '';
    const today = getTodayShamsi();

    let unbalancedCount = 0;
    let draftCount = 0;

    for (const v of vouchers) {
      if (fyPrefix && v.date && !v.date.startsWith(fyPrefix)) continue;
      if (v.status === 'draft') draftCount += 1;
      const sumD = v.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
      const sumC = v.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
      if (Math.abs(sumD - sumC) > 0 || v.lines.length < 2 || sumD <= 0) {
        unbalancedCount += 1;
      }
    }

    let negativeStockCount = 0;
    for (const p of products) {
      if ((Number(p.stock) || 0) < 0) negativeStockCount += 1;
    }

    let dueChequesCount = 0;
    for (const c of cheques) {
      if (c.status !== 'in_box' && c.status !== 'deposited' && c.status !== 'bounced') continue;
      if (c.status === 'bounced') {
        dueChequesCount += 1;
        continue;
      }
      const diff = diffShamsiDays(c.dueDate, today);
      if (diff !== null && diff <= 0) {
        dueChequesCount += 1;
      }
    }

    const totalAttention = unbalancedCount + draftCount + negativeStockCount + dueChequesCount;
    return {
      unbalancedCount,
      draftCount,
      negativeStockCount,
      dueChequesCount,
      totalAttention,
      hasCritical: unbalancedCount > 0 || negativeStockCount > 0,
    };
  }, [vouchers, products, cheques, profile?.fiscalYear]);

  const items: {
    key: HealthIssueKey;
    label: string;
    count: number;
    severity: 'critical' | 'warning' | 'ok';
    icon: React.FC<{ className?: string }>;
  }[] = [
    {
      key: 'unbalanced',
      label: 'اسناد ناتراز',
      count: metrics.unbalancedCount,
      severity: metrics.unbalancedCount > 0 ? 'critical' : 'ok',
      icon: AlertOctagon,
    },
    {
      key: 'drafts',
      label: 'اسناد موقت',
      count: metrics.draftCount,
      severity: metrics.draftCount > 0 ? 'warning' : 'ok',
      icon: FileEdit,
    },
    {
      key: 'negative-stock',
      label: 'موجودی منفی انبار',
      count: metrics.negativeStockCount,
      severity: metrics.negativeStockCount > 0 ? 'critical' : 'ok',
      icon: PackageMinus,
    },
    {
      key: 'due-cheques',
      label: 'چک‌های سررسید امروز/معوق',
      count: metrics.dueChequesCount,
      severity: metrics.dueChequesCount > 0 ? 'warning' : 'ok',
      icon: CalendarClock,
    },
  ];

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 ${className}`}
    >
      {/* Status Headline */}
      <div className="flex items-center gap-2 shrink-0">
        {metrics.totalAttention === 0 ? (
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        ) : metrics.hasCritical ? (
          <AlertOctagon className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
        ) : (
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
        )}
        <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100 whitespace-nowrap">
          ممیزی زنده دفاتر
        </span>
        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          {metrics.totalAttention === 0
            ? '— همه کنترل‌ها سالم و تراز'
            : `— ${toPersianDigits(metrics.totalAttention)} مورد نیازمند بررسی`}
        </span>
      </div>

      {/* Inline Hairline-Separated Audit Signals */}
      <div className="flex flex-wrap items-center divide-x divide-x-reverse divide-slate-200 dark:divide-slate-800">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeIssue === item.key;
          const colorClass =
            item.severity === 'critical'
              ? 'text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30'
              : item.severity === 'warning'
                ? 'text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60';

          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectIssue?.(item.key)}
              disabled={!onSelectIssue}
              className={`px-2.5 py-1 text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap first:pr-1 last:pl-1 ${colorClass} ${
                isActive ? 'underline underline-offset-4 font-extrabold' : 'font-semibold'
              } ${onSelectIssue ? 'cursor-pointer' : 'cursor-default'}`}
              title={`بررسی ${item.label}`}
            >
              {item.count === 0 ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              ) : (
                <Icon className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{item.label}:</span>
              <span className="font-code tabular-nums font-extrabold">
                {toPersianDigits(item.count)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
