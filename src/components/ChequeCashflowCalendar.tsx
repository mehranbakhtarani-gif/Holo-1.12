import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Landmark,
  Wallet,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  getJalaliMonthLength,
  parseShamsiDate,
  shamsiToExactDayNumber,
} from '../lib/chequeAlerts';
import { formatCompactMoney, formatMoney, getTodayShamsi, toPersianDigits } from '../lib/format';
import { Cheque } from '../types/accounting';

interface ChequeCashflowCalendarProps {
  onOpenParty?: (partyId: string) => void;
  onQuickStatusChange?: (cheque: Cheque, nextStatus: Cheque['status']) => void;
}

const SHAMSI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

const WEEKDAY_LABELS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

// Anchor: 1403/01/01 (2024-03-20) was Wednesday (index 4 in Sat=0..Fri=6)
const ANCHOR_DAY_NUM = shamsiToExactDayNumber('1403/01/01') ?? 0;

function getPersianWeekdayIndex(dateStr: string): number {
  const num = shamsiToExactDayNumber(dateStr);
  if (num === null) return 0;
  return (((num - ANCHOR_DAY_NUM + 4) % 7) + 7) % 7;
}

const CHEQUE_STATUS_LABELS: Record<Cheque['status'], string> = {
  in_box: 'نزد صندوق / جاری',
  deposited: 'واگذار به بانک',
  endorsed: 'خرج شده',
  cleared: 'پاس شده',
  bounced: 'برگشتی',
  cancelled: 'ابطال شده',
};

export const ChequeCashflowCalendar: React.FC<ChequeCashflowCalendarProps> = ({
  onOpenParty,
  onQuickStatusChange,
}) => {
  const { cheques, trialBalance, profile } = useAccounting();
  const unit = profile.currencyUnit;
  const todayShamsi = useMemo(() => getTodayShamsi(), []);
  const parsedToday = useMemo(
    () => parseShamsiDate(todayShamsi) ?? { year: 1405, month: 8, day: 1 },
    [todayShamsi]
  );

  const [viewYear, setViewYear] = useState(parsedToday.year);
  const [viewMonth, setViewMonth] = useState(parsedToday.month);
  const [selectedDay, setSelectedDay] = useState<number | null>(parsedToday.day);
  const [onlyOpenCheques, setOnlyOpenCheques] = useState(true);

  const currentLiquidBalance = useMemo(() => {
    let total = 0;
    for (const row of trialBalance) {
      if (row.accountCode.startsWith('101') || row.accountCode.startsWith('102')) {
        total += row.balanceDebit - row.balanceCredit;
      }
    }
    return total;
  }, [trialBalance]);

  const monthPrefix = `${viewYear}/${String(viewMonth).padStart(2, '0')}/`;
  const monthLength = getJalaliMonthLength(viewYear, viewMonth);
  const firstWeekdayOffset = getPersianWeekdayIndex(`${monthPrefix}01`);

  const scopedCheques = useMemo(() => {
    return cheques.filter((c) => {
      if (c.status === 'cancelled') return false;
      if (onlyOpenCheques) {
        return c.status === 'in_box' || c.status === 'deposited' || c.status === 'bounced';
      }
      return true;
    });
  }, [cheques, onlyOpenCheques]);

  const calendarData = useMemo(() => {
    const byDay = new Map<
      number,
      {
        dateStr: string;
        cheques: Cheque[];
        receivable: number;
        payable: number;
        net: number;
        projectedEndBalance: number;
        overdraftRisk: boolean;
      }
    >();

    let monthReceivable = 0;
    let monthPayable = 0;
    let runningBalance = currentLiquidBalance;
    let overdraftDaysCount = 0;
    let minProjectedBalance = currentLiquidBalance;

    // Group cheques belonging to the displayed Shamsi month
    const rawByDay = new Map<number, Cheque[]>();
    for (const ch of scopedCheques) {
      if (!ch.dueDate.startsWith(monthPrefix)) continue;
      const parsed = parseShamsiDate(ch.dueDate);
      if (!parsed) continue;
      const arr = rawByDay.get(parsed.day) ?? [];
      arr.push(ch);
      rawByDay.set(parsed.day, arr);
    }

    for (let day = 1; day <= monthLength; day++) {
      const dateStr = `${monthPrefix}${String(day).padStart(2, '0')}`;
      const dayCheques = rawByDay.get(day) ?? [];
      let receivable = 0;
      let payable = 0;
      for (const ch of dayCheques) {
        if (ch.direction === 'receivable') receivable += ch.amount;
        else payable += ch.amount;
      }
      monthReceivable += receivable;
      monthPayable += payable;
      const net = receivable - payable;

      // Apply cashflow projection to open cheques from this day onward
      const openNet = dayCheques.reduce((acc, ch) => {
        if (ch.status === 'cleared' || ch.status === 'endorsed') return acc;
        return acc + (ch.direction === 'receivable' ? ch.amount : -ch.amount);
      }, 0);
      runningBalance += openNet;
      if (runningBalance < minProjectedBalance) minProjectedBalance = runningBalance;
      const overdraftRisk = payable > 0 && runningBalance < 0;
      if (overdraftRisk) overdraftDaysCount += 1;

      byDay.set(day, {
        dateStr,
        cheques: dayCheques,
        receivable,
        payable,
        net,
        projectedEndBalance: runningBalance,
        overdraftRisk,
      });
    }

    return {
      byDay,
      monthReceivable,
      monthPayable,
      monthNet: monthReceivable - monthPayable,
      overdraftDaysCount,
      minProjectedBalance,
    };
  }, [scopedCheques, monthPrefix, monthLength, currentLiquidBalance]);

  const handlePrevMonth = () => {
    setSelectedDay(null);
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    setSelectedDay(null);
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    setViewYear(parsedToday.year);
    setViewMonth(parsedToday.month);
    setSelectedDay(parsedToday.day);
  };

  const selectedDayInfo = selectedDay ? calendarData.byDay.get(selectedDay) ?? null : null;

  return (
    <div className="space-y-4">
      {/* Top Month Controls & Cashflow Summary */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Calendar className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                تقویم نقدینگی و سررسید چک‌ها — {SHAMSI_MONTH_NAMES[viewMonth - 1]}{' '}
                {toPersianDigits(viewYear)}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                پیش‌بینی جریان نقدینگی روزانه بر اساس موجودی نقد/بانک فعلی و سررسید چک‌های دریافتی و پرداختی
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlyOpenCheques}
                onChange={(e) => setOnlyOpenCheques(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>فقط چک‌های باز</span>
            </label>

            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
              <button
                type="button"
                onClick={handlePrevMonth}
                className="px-2.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title="ماه قبل"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleJumpToday}
                className="px-3 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border-x border-slate-200 dark:border-slate-700 transition-colors whitespace-nowrap"
              >
                ماه جاری
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                className="px-2.5 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title="ماه بعد"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* 4 Summary Metrics */}
        <div className="mt-3 grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Wallet className="w-3.5 h-3.5 text-slate-400" />
              <span>موجودی نقد و بانک فعلی</span>
            </div>
            <div className="mt-1 text-sm font-extrabold font-code tabular-nums text-slate-900 dark:text-slate-100">
              {formatMoney(currentLiquidBalance, unit)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50">
            <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
              <ArrowDownLeft className="w-3.5 h-3.5" />
              <span>چک‌های دریافتی این ماه</span>
            </div>
            <div className="mt-1 text-sm font-extrabold font-code tabular-nums text-emerald-700 dark:text-emerald-300">
              {formatMoney(calendarData.monthReceivable, unit)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-900/50">
            <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400 flex items-center gap-1">
              <ArrowUpRight className="w-3.5 h-3.5" />
              <span>چک‌های پرداختی این ماه</span>
            </div>
            <div className="mt-1 text-sm font-extrabold font-code tabular-nums text-amber-700 dark:text-amber-300">
              {formatMoney(calendarData.monthPayable, unit)}
            </div>
          </div>

          <div
            className={`p-3 rounded-xl border ${
              calendarData.overdraftDaysCount > 0
                ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60'
                : 'bg-slate-50 dark:bg-slate-800/60 border-slate-100 dark:border-slate-800'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1">
              {calendarData.overdraftDaysCount > 0 ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              <span>وضعیت پوشش نقدینگی ماه</span>
            </div>
            <div
              className={`mt-1 text-sm font-extrabold font-code tabular-nums ${
                calendarData.overdraftDaysCount > 0
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {calendarData.overdraftDaysCount > 0
                ? `کسری در ${toPersianDigits(calendarData.overdraftDaysCount)} روز (کف ${formatCompactMoney(calendarData.minProjectedBalance, unit)})`
                : 'بدون ریسک کسری نقدینگی'}
            </div>
          </div>
        </div>
      </div>

      {/* Calendar Grid + Day Detail Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Monthly Shamsi Grid */}
        <div className="xl:col-span-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="grid grid-cols-7 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700 text-center">
            {WEEKDAY_LABELS.map((wd, idx) => (
              <div
                key={wd}
                className={`py-2 text-[11px] font-extrabold ${
                  idx === 6
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-px bg-slate-200/70 dark:bg-slate-800">
            {Array.from({ length: firstWeekdayOffset }).map((_, idx) => (
              <div
                key={`pad-${idx}`}
                className="min-h-[82px] bg-slate-50/60 dark:bg-slate-950/40"
              />
            ))}

            {Array.from({ length: monthLength }).map((_, i) => {
              const day = i + 1;
              const info = calendarData.byDay.get(day)!;
              const isToday = info.dateStr === todayShamsi;
              const isSelected = selectedDay === day;
              const isFriday = (firstWeekdayOffset + i) % 7 === 6;
              const hasCheques = info.cheques.length > 0;

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelectedDay(day)}
                  className={`min-h-[82px] p-1.5 text-right flex flex-col justify-between transition-colors relative ${
                    isSelected
                      ? 'bg-emerald-50/90 dark:bg-emerald-950/45 ring-2 ring-inset ring-emerald-500 z-10'
                      : info.overdraftRisk
                        ? 'bg-rose-50/75 dark:bg-rose-950/30 hover:bg-rose-50 dark:hover:bg-rose-950/45'
                        : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`text-xs font-code tabular-nums font-extrabold ${
                        isToday
                          ? 'text-emerald-700 dark:text-emerald-300 underline decoration-2 underline-offset-2'
                          : isFriday
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {toPersianDigits(day)}
                    </span>

                    {info.overdraftRisk ? (
                      <AlertTriangle
                        className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0"
                        aria-label="هشدار کسری نقدینگی"
                      />
                    ) : hasCheques ? (
                      <span className="text-[10px] font-code tabular-nums font-bold text-slate-400">
                        {toPersianDigits(info.cheques.length)} چک
                      </span>
                    ) : null}
                  </div>

                  <div className="space-y-0.5 w-full mt-1">
                    {info.receivable > 0 && (
                      <div className="text-[10px] font-code tabular-nums font-bold text-emerald-700 dark:text-emerald-400 truncate">
                        +{formatCompactMoney(info.receivable, unit)}
                      </div>
                    )}
                    {info.payable > 0 && (
                      <div className="text-[10px] font-code tabular-nums font-bold text-rose-600 dark:text-rose-400 truncate">
                        -{formatCompactMoney(info.payable, unit)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Animated Day Detail Panel */}
        <div className="xl:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <AnimatePresence mode="wait">
            {selectedDayInfo ? (
              <motion.div
                key={selectedDayInfo.dateStr}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="space-y-3"
              >
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 font-code tabular-nums">
                      سررسید {toPersianDigits(selectedDayInfo.dateStr)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      مانده نقدی تجمعی پیش‌بینی‌شده:{' '}
                      <span
                        className={`font-code tabular-nums font-bold ${
                          selectedDayInfo.projectedEndBalance < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formatMoney(selectedDayInfo.projectedEndBalance, unit)}
                      </span>
                    </div>
                  </div>
                </div>

                {selectedDayInfo.overdraftRisk && (
                  <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      در این تاریخ با احتساب چک‌های پرداختی، احتمال کسری نقدینگی به مبلغ{' '}
                      <strong className="font-code tabular-nums">
                        {formatMoney(Math.abs(selectedDayInfo.projectedEndBalance), unit)}
                      </strong>{' '}
                      وجود دارد.
                    </span>
                  </div>
                )}

                {selectedDayInfo.cheques.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    هیچ چکی با سررسید این روز ثبت نشده است.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[420px] overflow-y-auto pl-0.5">
                    {selectedDayInfo.cheques.map((ch) => (
                      <div
                        key={ch.id}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-xs font-bold">
                              <span
                                className={
                                  ch.direction === 'receivable'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                                }
                              >
                                {ch.direction === 'receivable' ? 'دریافتی' : 'پرداختی'}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700">|</span>
                              {onOpenParty ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenParty(ch.partyId)}
                                  className="text-slate-900 dark:text-slate-100 hover:text-emerald-600 dark:hover:text-emerald-400 underline-offset-2 hover:underline truncate"
                                >
                                  {ch.partyName}
                                </button>
                              ) : (
                                <span className="text-slate-900 dark:text-slate-100 truncate">
                                  {ch.partyName}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                              <Landmark className="w-3 h-3 shrink-0" />
                              <span>{ch.bankName}</span>
                              <span>·</span>
                              <span className="font-code tabular-nums">
                                صیادی {toPersianDigits(ch.sayadiId)}
                              </span>
                            </div>
                          </div>

                          <div className="text-left shrink-0">
                            <div className="text-xs font-extrabold font-code tabular-nums text-slate-900 dark:text-slate-100">
                              {formatMoney(ch.amount, unit)}
                            </div>
                            <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              {CHEQUE_STATUS_LABELS[ch.status]}
                            </div>
                          </div>
                        </div>

                        {onQuickStatusChange &&
                          (ch.status === 'in_box' || ch.status === 'deposited') && (
                            <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-slate-200/70 dark:border-slate-700/60">
                              {ch.direction === 'receivable' && ch.status === 'in_box' && (
                                <button
                                  type="button"
                                  onClick={() => onQuickStatusChange(ch, 'deposited')}
                                  className="px-2 py-1 rounded-md border border-sky-200 dark:border-sky-800 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/40 whitespace-nowrap"
                                >
                                  واگذاری به بانک
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onQuickStatusChange(ch, 'cleared')}
                                className="px-2 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold whitespace-nowrap"
                              >
                                ثبت وصول / پاس
                              </button>
                            </div>
                          )}
                      </div>
                    ))}
                  </div>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="empty-day"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="py-12 text-center text-xs text-slate-500 dark:text-slate-400"
              >
                برای مشاهده چک‌ها و تراز نقدینگی تجمعی، روی یکی از روزهای تقویم کلیک کنید.
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
