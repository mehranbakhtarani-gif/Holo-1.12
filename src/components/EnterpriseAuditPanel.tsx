import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Play,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  runEnterpriseAuditBenchmark,
  type EnterpriseAuditSuiteReport,
} from '../lib/enterpriseAuditRunner';
import { toPersianDigits } from '../lib/format';

interface EnterpriseAuditPanelProps {
  activeWorkspaceId?: string | null;
  pendingQueueCount?: number;
  highlighted?: boolean;
}

export const EnterpriseAuditPanel: React.FC<EnterpriseAuditPanelProps> = ({
  activeWorkspaceId,
  pendingQueueCount = 0,
  highlighted = false,
}) => {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<EnterpriseAuditSuiteReport | null>(null);

  const handleRunAudit = async () => {
    if (running) return;
    setRunning(true);
    try {
      // Yield one frame so the spinner renders smoothly before CPU-intensive 2,500-voucher benchmark
      await new Promise((r) => setTimeout(r, 30));
      const res = await runEnterpriseAuditBenchmark({
        activeWorkspaceId,
        pendingQueueCount,
      });
      setReport(res);
    } finally {
      setRunning(false);
    }
  };

  return (
    <section
      aria-label="تست سلامت، شبیه‌سازی چندکاربری و ممیزی کل سیستم"
      className={`rounded-2xl bg-white dark:bg-slate-900 border transition-all overflow-hidden shadow-[0_2px_12px_-4px_rgba(15,23,42,0.06)] ${
        highlighted
          ? 'border-indigo-500 ring-2 ring-indigo-500/20'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      <div className="p-5 sm:p-6 border-b border-slate-200/80 dark:border-slate-800 bg-gradient-to-l from-indigo-50/70 via-white to-white dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              تست سلامت، شبیه‌سازی ۳ کاربر آفلاین و ممیزی فشار کل سیستم
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-5">
              اجرای ایزوله در حافظه (بدون تغییر در داده‌های واقعی شما): آزمون قفل توازن دوبل، FIFO و موجودی منفی، همگام‌سازی ۳ دستگاه با قطع اینترنت، Rollback اتمیک و آزمون فشار ۲٬۵۰۰ سند.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleRunAudit()}
          disabled={running}
          className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-55 shrink-0 cursor-pointer whitespace-nowrap shadow-xs"
        >
          {running ? (
            <Activity className="w-4 h-4 animate-spin" />
          ) : (
            <Play className="w-4 h-4" />
          )}
          <span>{running ? 'در حال اجرای شبیه‌سازی و ممیزی...' : 'اجرای ممیزی و آزمون فشار کل سیستم'}</span>
        </button>
      </div>

      {report && (
        <div className="p-5 sm:p-6 space-y-4">
          {/* Executive KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">نتیجه کل ممیزی</div>
              <div
                className={`mt-1 font-code tabular-nums text-sm font-extrabold flex items-center gap-1.5 ${
                  report.allPassed
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {report.allPassed ? (
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {toPersianDigits(report.passedCount)} / {toPersianDigits(report.scenarios.length)} تأییدشده
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">اختلاف تراز کل (آزمون فشار)</div>
              <div
                className={`mt-1 font-code tabular-nums text-sm font-extrabold ${
                  report.glDifferenceIrr === 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {toPersianDigits(report.glDifferenceIrr)} ریال
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">اختلاف کاردکس انبار با معین ۱۰۵۰۱</div>
              <div
                className={`mt-1 font-code tabular-nums text-sm font-extrabold ${
                  report.kardexDifferenceIrr === 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {toPersianDigits(report.kardexDifferenceIrr)} ریال
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">زمان کل اجرا ({toPersianDigits(report.stressVouchersCount)} سند)</div>
              <div className="mt-1 font-code tabular-nums text-sm font-extrabold text-indigo-700 dark:text-indigo-400">
                {toPersianDigits(report.totalDurationMs)} ms
              </div>
            </div>
          </div>

          {/* Detailed Scenario Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {report.scenarios.map((sc) => (
              <div
                key={sc.id}
                className={`p-4 rounded-xl border text-right space-y-1.5 ${
                  sc.passed
                    ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                    : 'border-rose-300 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/30'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {sc.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    )}
                    <span className="text-xs font-bold text-slate-900 dark:text-white leading-5">
                      {sc.title}
                    </span>
                  </div>
                  <span className="font-code tabular-nums text-[10.5px] font-semibold px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                    {toPersianDigits(sc.durationMs)} ms
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-5">
                  {sc.summary}
                </p>
                <div className="text-[10.5px] font-code tabular-nums text-slate-500 dark:text-slate-400">
                  {sc.metrics}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
