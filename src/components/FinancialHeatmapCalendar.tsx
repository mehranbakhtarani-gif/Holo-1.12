import React, { useMemo, useState } from 'react';
import { CalendarDays, Flame, Landmark } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { formatCompactMoney, formatMoney, toPersianDigits } from '../lib/format';

type HeatmapMode = 'sales' | 'cheques';

const SHAMSI_MONTHS = [
  { num: '01', name: 'فروردین', days: 31 },
  { num: '02', name: 'اردیبهشت', days: 31 },
  { num: '03', name: 'خرداد', days: 31 },
  { num: '04', name: 'تیر', days: 31 },
  { num: '05', name: 'مرداد', days: 31 },
  { num: '06', name: 'شهریور', days: 31 },
  { num: '07', name: 'مهر', days: 30 },
  { num: '08', name: 'آبان', days: 30 },
  { num: '09', name: 'آذر', days: 30 },
  { num: '10', name: 'دی', days: 30 },
  { num: '11', name: 'بهمن', days: 30 },
  { num: '12', name: 'اسفند', days: 29 },
];

interface DayCellStat {
  dateKey: string; // YYYY/MM/DD
  count: number;
  amount: number;
  items: { title: string; amount: number }[];
}

export const FinancialHeatmapCalendar: React.FC = () => {
  const { invoices, cheques, profile } = useAccounting();
  const unit = profile.currencyUnit;
  const [mode, setMode] = useState<HeatmapMode>('sales');
  const [selectedDayKey, setSelectedDayKey] = useState<string | null>(null);

  const activeYear = useMemo(() => {
    if (profile.fiscalYear && /^\d{4}$/.test(profile.fiscalYear)) return profile.fiscalYear;
    const latestInv = invoices[0]?.date?.split('/')[0];
    return latestInv || '1405';
  }, [profile.fiscalYear, invoices]);

  const { dayMap, maxAmount, activeDaysCount, totalAmount, peakDay } = useMemo(() => {
    const map = new Map<string, DayCellStat>();

    if (mode === 'sales') {
      for (const inv of invoices) {
        if (inv.status === 'cancelled' || inv.invoiceType !== 'sale') continue;
        if (!inv.date || !inv.date.startsWith(`${activeYear}/`)) continue;
        const cur = map.get(inv.date) || { dateKey: inv.date, count: 0, amount: 0, items: [] };
        cur.count += 1;
        cur.amount += inv.grandTotal;
        cur.items.push({ title: `فاکتور ${inv.invoiceNumber} — ${inv.partyName}`, amount: inv.grandTotal });
        map.set(inv.date, cur);
      }
    } else {
      for (const ch of cheques) {
        if (ch.status === 'cancelled') continue;
        if (!ch.dueDate || !ch.dueDate.startsWith(`${activeYear}/`)) continue;
        const cur = map.get(ch.dueDate) || { dateKey: ch.dueDate, count: 0, amount: 0, items: [] };
        cur.count += 1;
        cur.amount += ch.amount;
        cur.items.push({
          title: `${ch.direction === 'receivable' ? 'چک دریافتی' : 'چک پرداختی'} ${ch.partyName}`,
          amount: ch.amount,
        });
        map.set(ch.dueDate, cur);
      }
    }

    let max = 0;
    let total = 0;
    let peak: DayCellStat | null = null;
    for (const entry of map.values()) {
      total += entry.amount;
      if (entry.amount > max) {
        max = entry.amount;
        peak = entry;
      }
    }

    return {
      dayMap: map,
      maxAmount: max,
      activeDaysCount: map.size,
      totalAmount: total,
      peakDay: peak,
    };
  }, [mode, invoices, cheques, activeYear]);

  const getIntensityClass = (amount: number): string => {
    if (amount <= 0 || maxAmount <= 0) {
      return 'bg-slate-100 dark:bg-slate-800/80 border-slate-200/60 dark:border-slate-800';
    }
    const ratio = amount / maxAmount;
    if (mode === 'sales') {
      if (ratio >= 0.78) return 'bg-emerald-600 dark:bg-emerald-500 border-emerald-700/40';
      if (ratio >= 0.5) return 'bg-emerald-500/85 dark:bg-emerald-500/75 border-emerald-600/30';
      if (ratio >= 0.25) return 'bg-emerald-400/70 dark:bg-emerald-600/55 border-emerald-500/20';
      return 'bg-emerald-200 dark:bg-emerald-900/65 border-emerald-300/40 dark:border-emerald-800';
    }
    if (ratio >= 0.78) return 'bg-amber-600 dark:bg-amber-500 border-amber-700/40';
    if (ratio >= 0.5) return 'bg-amber-500/85 dark:bg-amber-500/75 border-amber-600/30';
    if (ratio >= 0.25) return 'bg-amber-400/70 dark:bg-amber-600/55 border-amber-500/20';
    return 'bg-amber-200 dark:bg-amber-900/65 border-amber-300/40 dark:border-amber-800';
  };

  const selectedDay = selectedDayKey ? dayMap.get(selectedDayKey) || null : null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              mode === 'sales'
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
            }`}
          >
            {mode === 'sales' ? <Flame className="w-4.5 h-4.5" /> : <Landmark className="w-4.5 h-4.5" />}
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
              تقویم حرارتی {mode === 'sales' ? 'شدت فروش روزانه' : 'تراکم سررسید چک‌ها'} — سال {toPersianDigits(activeYear)}
            </h3>
            <p className="text-[11.5px] text-slate-500 dark:text-slate-400 font-code tabular-nums">
              {toPersianDigits(activeDaysCount)} روز فعال · مجموع {formatCompactMoney(totalAmount, unit)}
              {peakDay ? ` · اوج در ${toPersianDigits(peakDay.dateKey)} (${formatCompactMoney(peakDay.amount, unit)})` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-0.5 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
            <button
              type="button"
              onClick={() => {
                setMode('sales');
                setSelectedDayKey(null);
              }}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'sales'
                  ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              شدت فروش
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('cheques');
                setSelectedDayKey(null);
              }}
              className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'cheques'
                  ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              تراکم چک‌ها
            </button>
          </div>
        </div>
      </div>

      {/* 12 Shamsi Months Compact Heatmap Grid */}
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[680px] space-y-1.5">
          {SHAMSI_MONTHS.map((month) => (
            <div key={month.num} className="flex items-center gap-2">
              <div className="w-16 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0 text-right">
                {month.name}
              </div>
              <div className="flex-1 grid grid-cols-[repeat(31,minmax(0,1fr))] gap-1">
                {Array.from({ length: 31 }, (_, i) => {
                  const dayNum = i + 1;
                  if (dayNum > month.days) {
                    return <div key={dayNum} className="h-3.5" />;
                  }
                  const dd = String(dayNum).padStart(2, '0');
                  const key = `${activeYear}/${month.num}/${dd}`;
                  const stat = dayMap.get(key);
                  const isSelected = selectedDayKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setSelectedDayKey(stat ? (isSelected ? null : key) : null)}
                      title={
                        stat
                          ? `${toPersianDigits(key)} · ${toPersianDigits(stat.count)} مورد · ${formatMoney(stat.amount, unit)}`
                          : `${toPersianDigits(key)} · بدون تراکنش`
                      }
                      aria-label={key}
                      className={`h-3.5 rounded-[3px] border transition-transform ${getIntensityClass(
                        stat?.amount ?? 0
                      )} ${
                        stat
                          ? 'cursor-pointer hover:scale-125 hover:z-10'
                          : 'cursor-default'
                      } ${isSelected ? 'ring-2 ring-indigo-500 ring-offset-1 dark:ring-offset-slate-900 scale-110' : ''}`}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Legend + Optional Selected Day Inspector */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-1.5">
          <CalendarDays className="w-3.5 h-3.5" />
          <span>روی هر خانه رنگی کلیک کنید تا جزئیات همان روز نمایش داده شود.</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span>کمتر</span>
          <span className="w-3 h-3 rounded-[3px] bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700" />
          <span
            className={`w-3 h-3 rounded-[3px] ${
              mode === 'sales' ? 'bg-emerald-200 dark:bg-emerald-900/70' : 'bg-amber-200 dark:bg-amber-900/70'
            }`}
          />
          <span
            className={`w-3 h-3 rounded-[3px] ${
              mode === 'sales' ? 'bg-emerald-400/80' : 'bg-amber-400/80'
            }`}
          />
          <span
            className={`w-3 h-3 rounded-[3px] ${
              mode === 'sales' ? 'bg-emerald-600' : 'bg-amber-600'
            }`}
          />
          <span>بیشتر</span>
        </div>
      </div>

      {selectedDay && (
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-white font-code tabular-nums">
              جزئیات تاریخ {toPersianDigits(selectedDay.dateKey)} ({toPersianDigits(selectedDay.count)} مورد)
            </span>
            <span className="font-code tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
              {formatMoney(selectedDay.amount, unit)}
            </span>
          </div>
          <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
            {selectedDay.items.slice(0, 5).map((item, idx) => (
              <div key={idx} className="py-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                <span className="text-slate-700 dark:text-slate-300 truncate">{item.title}</span>
                <span className="font-code tabular-nums font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                  {formatMoney(item.amount, unit)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
