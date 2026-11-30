import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Copy, PhoneCall, Plus, Trash2, X } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { formatMoney, getTodayShamsi, toPersianDigits } from '../lib/format';
import { MoneyInput } from './ui/MoneyInput';

export type FollowupStatus = 'pending' | 'promised' | 'retry' | 'collected';

export interface CollectionFollowupItem {
  id: string;
  partyId: string;
  partyName: string;
  phone?: string;
  promiseDate: string; // Shamsi YYYY/MM/DD
  promisedAmountIrr: number;
  note: string;
  status: FollowupStatus;
  createdAt: string;
}

const FOLLOWUPS_STORAGE_KEY = 'apex_collection_followups_v1';

const STATUS_LABELS: Record<FollowupStatus, string> = {
  pending: 'در انتظار تماس',
  promised: 'وعده پرداخت ثبت شد',
  retry: 'نیاز به پیگیری مجدد',
  collected: 'وصول شده',
};

export function loadCollectionFollowups(): CollectionFollowupItem[] {
  try {
    const raw = window.localStorage.getItem(FOLLOWUPS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

export function getDueFollowupsCount(todayShamsi: string): number {
  const list = loadCollectionFollowups();
  return list.filter(
    (item) => item.status !== 'collected' && (!item.promiseDate || item.promiseDate <= todayShamsi)
  ).length;
}

interface ReceivablesFollowupDrawerProps {
  open: boolean;
  initialPartyId?: string | null;
  onClose: () => void;
  onCountChange?: (dueCount: number) => void;
}

export const ReceivablesFollowupDrawer: React.FC<ReceivablesFollowupDrawerProps> = ({
  open,
  initialPartyId,
  onClose,
  onCountChange,
}) => {
  const { parties, partyBalances, profile, showToast } = useAccounting();
  const unit = profile.currencyUnit;
  const today = getTodayShamsi();

  const debtorParties = useMemo(
    () =>
      parties
        .filter((p) => (partyBalances.get(p.id) ?? 0) > 0)
        .sort((a, b) => (partyBalances.get(b.id) ?? 0) - (partyBalances.get(a.id) ?? 0)),
    [parties, partyBalances]
  );

  const [items, setItems] = useState<CollectionFollowupItem[]>(loadCollectionFollowups);
  const [filterMode, setFilterMode] = useState<'due' | 'all'>('due');
  const [partyId, setPartyId] = useState<string>(initialPartyId || debtorParties[0]?.id || parties[0]?.id || '');
  const [promiseDate, setPromiseDate] = useState<string>(today);
  const [promisedAmountIrr, setPromisedAmountIrr] = useState<number>(0);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState<FollowupStatus>('promised');

  useEffect(() => {
    if (initialPartyId) {
      setPartyId(initialPartyId);
      const bal = partyBalances.get(initialPartyId) ?? 0;
      if (bal > 0) setPromisedAmountIrr(bal);
    }
  }, [initialPartyId, partyBalances]);

  const persist = (next: CollectionFollowupItem[]) => {
    setItems(next);
    try {
      window.localStorage.setItem(FOLLOWUPS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const due = next.filter(
      (i) => i.status !== 'collected' && (!i.promiseDate || i.promiseDate <= today)
    ).length;
    onCountChange?.(due);
  };

  const filteredItems = useMemo(() => {
    return items
      .filter((item) => {
        if (filterMode === 'due') {
          return item.status !== 'collected' && (!item.promiseDate || item.promiseDate <= today);
        }
        return true;
      })
      .sort((a, b) => a.promiseDate.localeCompare(b.promiseDate));
  }, [items, filterMode, today]);

  if (!open) return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const selected = parties.find((p) => p.id === partyId);
    if (!selected) {
      showToast('طرف‌حساب را انتخاب کنید.');
      return;
    }
    if (!note.trim()) {
      showToast('یادداشت تماس یا نتیجه پیگیری را وارد کنید.');
      return;
    }
    const nextItem: CollectionFollowupItem = {
      id: `col_${Date.now()}`,
      partyId: selected.id,
      partyName: selected.name,
      phone: selected.phone,
      promiseDate: promiseDate.trim() || today,
      promisedAmountIrr: promisedAmountIrr || Math.max(0, partyBalances.get(selected.id) ?? 0),
      note: note.trim(),
      status,
      createdAt: today,
    };
    persist([nextItem, ...items]);
    setNote('');
    showToast(`پیگیری وصول مطالبات «${selected.name}» ثبت شد.`);
  };

  const handleUpdateStatus = (id: string, nextStatus: FollowupStatus) => {
    persist(items.map((it) => (it.id === id ? { ...it, status: nextStatus } : it)));
  };

  const handleDelete = (id: string) => {
    persist(items.filter((it) => it.id !== id));
  };

  const handleCopyReminder = async (item: CollectionFollowupItem) => {
    const curBal = partyBalances.get(item.partyId) ?? item.promisedAmountIrr;
    const msg = `با سلام و احترام، جناب/شرکت ${item.partyName}\nیادآوری تسویه مانده حساب به مبلغ ${formatMoney(
      Math.max(0, curBal),
      unit
    )} مطابق وعده پرداخت مورخ ${toPersianDigits(item.promiseDate)}.\nبا تشکر — واحد مالی ${
      profile.companyName || ''
    }`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast('متن یادآوری تسویه کپی شد؛ آماده ارسال در پیامک یا واتساپ است.');
    } catch {
      showToast('مرورگر اجازه کپی خودکار نداد.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/55 backdrop-blur-xs flex justify-end no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="پیگیری هوشمند وصول مطالبات"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-slate-900 h-full border-r border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                پیگیری هوشمند وصول مطالبات و وعده‌های پرداخت
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ثبت یادداشت تماس، تاریخ وعده تسویه و فهرست پیگیری‌های امروز
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Quick Add Follow-up Form */}
          <form
            onSubmit={handleAdd}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3"
          >
            <div className="font-bold text-slate-900 dark:text-white">ثبت یادداشت تماس و وعده پرداخت</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">مشتری / بدهکار</label>
                <select
                  value={partyId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setPartyId(pid);
                    const bal = partyBalances.get(pid) ?? 0;
                    if (bal > 0) setPromisedAmountIrr(bal);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(debtorParties.length > 0 ? debtorParties : parties).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — مانده: {formatMoney(Math.max(0, partyBalances.get(p.id) ?? 0), unit, false)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">تاریخ وعده پرداخت / تماس بعدی</label>
                <input
                  value={promiseDate}
                  onChange={(e) => setPromiseDate(e.target.value)}
                  placeholder="1404/12/05"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-code"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">مبلغ وعده تسویه (ریال)</label>
                <MoneyInput
                  value={promisedAmountIrr}
                  onValueChange={(n) => setPromisedAmountIrr(Math.max(0, Math.round(n)))}
                  unitLabel="ریال"
                  placeholder="مبلغ مورد توافق"
                  className="py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">وضعیت پیگیری</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as FollowupStatus)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {(Object.entries(STATUS_LABELS) as [FollowupStatus, string][]).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">شرح تماس و نتیجه مذاکره</label>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="مثلاً: قول واریز قسط اول تا ساعت ۱۴ فردا توسط مدیر مالی..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>ثبت در لیست پیگیری</span>
              </button>
            </div>
          </form>

          {/* Filter Tabs */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setFilterMode('due')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  filterMode === 'due'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                پیگیری‌های امروز و معوق
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500'
                }`}
              >
                همه پیگیری‌ها ({toPersianDigits(items.length)})
              </button>
            </div>
          </div>

          {/* Follow-up List */}
          <div className="space-y-2.5">
            {filteredItems.map((it) => {
              const isOverdue = it.status !== 'collected' && it.promiseDate < today;
              const isToday = it.status !== 'collected' && it.promiseDate === today;
              return (
                <div
                  key={it.id}
                  className={`p-3.5 rounded-xl border space-y-2 ${
                    it.status === 'collected'
                      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                      : isOverdue
                        ? 'border-rose-200 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">{it.partyName}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="font-code">وعده: {toPersianDigits(it.promiseDate)}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            isOverdue
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : isToday
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-slate-500'
                          }
                        >
                          {isOverdue ? 'گذشته از موعد' : isToday ? 'موعد امروز' : STATUS_LABELS[it.status]}
                        </span>
                        {it.phone && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-code">{toPersianDigits(it.phone)}</span>
                          </>
                        )}
                      </div>
                    </div>
                    <div className="text-left font-code tabular-nums font-bold text-slate-900 dark:text-white">
                      {formatMoney(it.promisedAmountIrr, unit)}
                    </div>
                  </div>

                  <p className="text-slate-700 dark:text-slate-300 leading-5">{it.note}</p>

                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {it.status !== 'collected' && (
                        <button
                          type="button"
                          onClick={() => handleUpdateStatus(it.id, 'collected')}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>ثبت وصول</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopyReminder(it)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>کپی پیامک یادآور</span>
                      </button>
                      {it.phone && (
                        <a
                          href={`tel:${it.phone}`}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline"
                        >
                          <PhoneCall className="w-3.5 h-3.5" />
                          <span>تماس</span>
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(it.id)}
                      title="حذف یادداشت"
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredItems.length === 0 && (
              <div className="py-10 text-center text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                {filterMode === 'due'
                  ? 'پیگیری معوق یا وعده پرداختی برای امروز ثبت نشده است.'
                  : 'هنوز هیچ پیگیری وصول مطالباتی ثبت نشده است.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
