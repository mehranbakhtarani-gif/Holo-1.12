import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Columns2,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  LayoutGrid,
  MessageCircle,
  MessageSquare,
  Percent,
  Plus,
  Printer,
  Send,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { Party, PartyPricingTier, PartyType } from '../types/accounting';
import { computePartyLedger } from '../lib/accountingEngine';
import { PRICING_TIER_LABELS } from '../lib/enterpriseAccounting';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  computeAbcIntelligence,
  formatPartyStatementShareMessage,
} from '../lib/apexExtensions';
import {
  buildTelegramShareUrl,
  buildWhatsAppShareUrl,
  exportToCsv,
  formatMoney,
  formatPartyStatementShareText,
  getTodayShamsi,
  numberToPersianWords,
  shamsiToDayIndex,
  toPersianDigits,
} from '../lib/format';
import { fuzzyFilterAndRank } from '../lib/fuzzySearch';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { loadInvoiceSettings } from '../lib/invoiceSettings';
import { FuzzyTableOption, FuzzyTableSearch } from './FuzzyTableSearch';
import { MessengerShareActions } from './MessengerShareActions';
import { TableDensityToggle } from './TableDensityToggle';
import { LiveTableTotalsBar } from './LiveTableTotalsBar';
import {
  AgingBucketKey,
  AgingBucketSummary,
  AgingDrilldownBar,
  classifyAgeDays,
} from './AgingDrilldownBar';
import { MoneyInput } from './ui/MoneyInput';
import { ConsolidatedStatementModal } from './ConsolidatedStatementModal';
import { buildSixMonthSeries, InlineSparkline } from './InlineSparkline';
import {
  getDueFollowupsCount,
  ReceivablesFollowupDrawer,
} from './ReceivablesFollowupDrawer';
import { BrokerCommissionSettlementPanel } from './BrokerCommissionSettlementPanel';
import { TableFocusWrapper } from './TableFocusWrapper';
import { SplitCompareWorkspaceModal } from './SplitCompareWorkspaceModal';

const PARTY_LABELS: Record<PartyType, string> = {
  customer: 'مشتری (خریدار)',
  vendor: 'تأمین‌کننده (فروشنده)',
  both: 'مشتری و تأمین‌کننده',
  intermediary: 'واسطه / بازاریاب',
};

export const PartiesView: React.FC<{ initialIntent?: string; clearIntent?: () => void }> = ({
  initialIntent,
  clearIntent,
}) => {
  const {
    parties,
    vouchers,
    invoices,
    cheques,
    partyBalances,
    profile,
    addParty,
    updateParty,
    deleteParty,
    showToast,
  } = useAccounting();
  const unit = profile.currencyUnit;

  const customerTierMap = useMemo(() => {
    const report = computeAbcIntelligence({
      products: [],
      parties,
      invoices,
      cheques,
      partyBalances,
    });
    return new Map(report.customers.map((c) => [c.partyId, c]));
  }, [parties, invoices, cheques, partyBalances]);

  const partySparklines = useMemo(() => {
    const grouped = new Map<string, { date: string; amount: number }[]>();
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.invoiceType === 'proforma') continue;
      const list = grouped.get(inv.partyId) || [];
      list.push({ date: inv.date, amount: inv.grandTotal });
      grouped.set(inv.partyId, list);
    }
    const result = new Map<string, number[]>();
    for (const p of parties) {
      const entries = grouped.get(p.id) || [];
      result.set(p.id, buildSixMonthSeries(entries, profile.fiscalYear).values);
    }
    return result;
  }, [invoices, parties, profile.fiscalYear]);

  const [filter, setFilter] = useState<'all' | PartyType>('all');
  const [agingBucket, setAgingBucket] = useState<AgingBucketKey>('all');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>(() => {
    try {
      return localStorage.getItem('apex_parties_view_v1') === 'cards' ? 'cards' : 'table';
    } catch {
      return 'table';
    }
  });
  const setPersistedViewMode = (mode: 'table' | 'cards') => {
    setViewMode(mode);
    try {
      localStorage.setItem('apex_parties_view_v1', mode);
    } catch {
      // ignore storage quota errors
    }
  };
  const [showForm, setShowForm] = useState(false);
  const [editingParty, setEditingParty] = useState<Party | null>(null);

  // Statement Modal
  const [statementParty, setStatementParty] = useState<Party | null>(null);
  const [consolidatedPartyId, setConsolidatedPartyId] = useState<string | null>(null);
  const [includeCheques, setIncludeCheques] = useState(false);

  const [name, setName] = useState('');
  const [partyType, setPartyType] = useState<PartyType>('customer');
  const [nationalId, setNationalId] = useState('');
  const [economicCode, setEconomicCode] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimit, setCreditLimit] = useState(0);
  const [showFollowupDrawer, setShowFollowupDrawer] = useState(false);
  const [showCommissionModal, setShowCommissionModal] = useState(false);
  const [showSplitCompare, setShowSplitCompare] = useState(false);
  const [followupPartyId, setFollowupPartyId] = useState<string | null>(null);
  const [dueFollowupsCount, setDueFollowupsCount] = useState<number>(() =>
    getDueFollowupsCount(getTodayShamsi())
  );
  const [commissionRate, setCommissionRate] = useState(0);
  const [pricingTier, setPricingTier] = useState<PartyPricingTier>('standard');
  const [tierDiscountPct, setTierDiscountPct] = useState(0);

  const openCreate = () => {
    setEditingParty(null);
    setName('');
    setPartyType('customer');
    setNationalId('');
    setEconomicCode('');
    setPhone('');
    setAddress('');
    setCreditLimit(0);
    setCommissionRate(0);
    setPricingTier('standard');
    setTierDiscountPct(0);
    setShowForm(true);
  };

  const openEdit = (p: Party) => {
    setEditingParty(p);
    setName(p.name);
    setPartyType(p.partyType);
    setNationalId(p.nationalId || '');
    setEconomicCode(p.economicCode || '');
    setPhone(p.phone || '');
    setAddress(p.address || '');
    setCreditLimit(p.creditLimit);
    setCommissionRate(p.commissionRate || 0);
    setPricingTier(p.pricingTier || 'standard');
    setTierDiscountPct(p.tierDiscountPct ?? PRICING_TIER_LABELS[p.pricingTier || 'standard'].defaultDiscountPct);
    setShowForm(true);
  };

  useEffect(() => {
    if (initialIntent === 'new-party') {
      openCreate();
      clearIntent?.();
    }
  }, [initialIntent, clearIntent]);

  const partySearchOptions: FuzzyTableOption[] = useMemo(
    () =>
      parties.map((p) => {
        const bal = partyBalances.get(p.id) ?? 0;
        return {
          id: p.id,
          code: p.code,
          label: p.name,
          sublabel: `${PARTY_LABELS[p.partyType]}${p.nationalId ? ` · شناسه: ${p.nationalId}` : ''}${
            p.phone ? ` · ${p.phone}` : ''
          }`,
          meta:
            bal === 0
              ? 'تسویه'
              : `${formatMoney(Math.abs(bal), unit, false)} ${bal > 0 ? 'بد' : 'بس'}`,
          metaTone: bal > 0 ? 'warning' : bal < 0 ? 'positive' : 'default',
          keywords: `${p.code} ${p.name} ${p.nationalId || ''} ${p.economicCode || ''} ${p.phone || ''} ${p.address || ''}`,
        };
      }),
    [parties, partyBalances, unit]
  );

  const typeScopedParties = useMemo(
    () => parties.filter((p) => filter === 'all' || p.partyType === filter),
    [parties, filter]
  );

  const debouncedSearch = useDebouncedValue(search, 90);

  const partyAgingInfo = useMemo(() => {
    const todayIdx = shamsiToDayIndex(getTodayShamsi());
    const partyOldestOpenDays = new Map<string, number>();
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.invoiceType === 'proforma' || inv.creditAmount <= 0) {
        continue;
      }
      const age = Math.max(0, todayIdx - shamsiToDayIndex(inv.date));
      const prev = partyOldestOpenDays.get(inv.partyId);
      if (prev === undefined || age > prev) {
        partyOldestOpenDays.set(inv.partyId, age);
      }
    }

    const partyBucketMap = new Map<string, Exclude<AgingBucketKey, 'all'>>();
    const stats: Record<Exclude<AgingBucketKey, 'all'>, { count: number; amount: number }> = {
      '0-30': { count: 0, amount: 0 },
      '31-60': { count: 0, amount: 0 },
      '61-90': { count: 0, amount: 0 },
      '90+': { count: 0, amount: 0 },
    };

    for (const p of parties) {
      const bal = partyBalances.get(p.id) ?? 0;
      if (bal <= 0) continue;
      const age = partyOldestOpenDays.get(p.id) ?? 15;
      const bucket = classifyAgeDays(age);
      partyBucketMap.set(p.id, bucket);
      stats[bucket].count += 1;
      stats[bucket].amount += bal;
    }

    const buckets: AgingBucketSummary[] = [
      { key: '0-30', label: '۰ تا ۳۰ روز', count: stats['0-30'].count, amount: stats['0-30'].amount, tone: 'emerald' },
      { key: '31-60', label: '۳۱ تا ۶۰ روز', count: stats['31-60'].count, amount: stats['31-60'].amount, tone: 'amber' },
      { key: '61-90', label: '۶۱ تا ۹۰ روز', count: stats['61-90'].count, amount: stats['61-90'].amount, tone: 'orange' },
      { key: '90+', label: 'بالای ۹۰ روز (معوق)', count: stats['90+'].count, amount: stats['90+'].amount, tone: 'rose' },
    ];

    return { partyBucketMap, buckets };
  }, [parties, invoices, partyBalances]);

  const filtered = useMemo(() => {
    const ranked = fuzzyFilterAndRank(typeScopedParties, debouncedSearch, (p) => [
      { text: p.code, weight: 1.3 },
      { text: p.name, weight: 1.25 },
      { text: p.nationalId, weight: 1.1 },
      { text: p.economicCode, weight: 1.0 },
      { text: p.phone, weight: 1.0 },
      { text: p.address, weight: 0.8 },
    ]);
    const list = ranked.map((r) => r.item);
    if (agingBucket === 'all') return list;
    return list.filter((p) => partyAgingInfo.partyBucketMap.get(p.id) === agingBucket);
  }, [typeScopedParties, debouncedSearch, agingBucket, partyAgingInfo.partyBucketMap]);

  const statementEntries = useMemo(
    () => (statementParty ? computePartyLedger(statementParty.id, vouchers, includeCheques) : []),
    [statementParty, vouchers, includeCheques]
  );

  const statementShare = useMemo(() => {
    if (!statementParty) return null;
    const bal = partyBalances.get(statementParty.id) ?? 0;
    const invSettings = loadInvoiceSettings();
    const text = formatPartyStatementShareText({
      companyName: profile.companyName,
      fiscalYear: profile.fiscalYear,
      partyName: statementParty.name,
      partyCode: statementParty.code,
      currentBalance: bal,
      entries: statementEntries,
      unit,
      bankInfo: invSettings.bankInfo,
    });
    return {
      balance: bal,
      text,
      whatsappUrl: buildWhatsAppShareUrl(text, statementParty.phone),
      telegramUrl: buildTelegramShareUrl(text),
    };
  }, [statementParty, partyBalances, profile.companyName, profile.fiscalYear, statementEntries, unit]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('نام شخص یا شرکت طرف‌حساب را وارد کنید.');
      return;
    }

    const safeTierDiscount = Math.max(0, Math.min(50, Number(tierDiscountPct) || 0));

    if (editingParty) {
      await updateParty(editingParty.id, {
        name: name.trim(),
        partyType,
        nationalId: nationalId.trim(),
        economicCode: economicCode.trim(),
        phone: phone.trim(),
        address: address.trim(),
        creditLimit,
        accountCode: partyType === 'vendor' ? '30101' : '10401',
        commissionRate: partyType === 'intermediary' ? commissionRate : 0,
        pricingTier: partyType === 'customer' || partyType === 'both' ? pricingTier : 'standard',
        tierDiscountPct: partyType === 'customer' || partyType === 'both' ? safeTierDiscount : 0,
      });
      setEditingParty(null);
      setShowForm(false);
      return;
    }

    const nextCode = String(1000 + parties.length + 1);
    await addParty({
      code: nextCode,
      name: name.trim(),
      partyType,
      nationalId: nationalId.trim() || undefined,
      economicCode: economicCode.trim() || undefined,
      phone: phone.trim() || undefined,
      address: address.trim() || undefined,
      creditLimit,
      openingBalance: 0,
      accountCode: partyType === 'vendor' ? '30101' : '10401',
      commissionRate: partyType === 'intermediary' ? commissionRate : undefined,
      pricingTier: partyType === 'customer' || partyType === 'both' ? pricingTier : undefined,
      tierDiscountPct: partyType === 'customer' || partyType === 'both' ? safeTierDiscount : undefined,
    });
    setShowForm(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            مدیریت طرف‌حساب‌ها و اشخاص (F5)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            معرفی، ویرایش، کنترل سقف اعتبار و دریافت صورتحساب تفصیلی دقیق مشتریان، تأمین‌کنندگان و واسطه‌ها
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSplitCompare(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <Columns2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
            <span>مقایسه دوتایی</span>
          </button>
          <button
            onClick={() =>
              exportToCsv(
                'holoo-parties.csv',
                [
                  'کد',
                  'نام طرف‌حساب',
                  'نوع',
                  'شناسه ملی',
                  'کد اقتصادی',
                  'تلفن',
                  'سقف اعتبار (ریال)',
                  'مانده جاری (ریال)',
                ],
                filtered.map((p) => [
                  p.code,
                  p.name,
                  PARTY_LABELS[p.partyType],
                  p.nationalId || '-',
                  p.economicCode || '-',
                  p.phone || '-',
                  p.creditLimit,
                  partyBalances.get(p.id) ?? 0,
                ])
              )
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>خروجی CSV</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFollowupPartyId(null);
              setShowFollowupDrawer(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
              dueFollowupsCount > 0
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <CalendarClock className="w-4 h-4" />
            <span>
              پیگیری مطالبات
              {dueFollowupsCount > 0 ? ` (${toPersianDigits(dueFollowupsCount)})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setShowCommissionModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Percent className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>تسویه پورسانت بازاریاب‌ها</span>
          </button>
          <button
            type="button"
            onClick={() => setConsolidatedPartyId('')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>صورتحساب تجمیعی</span>
          </button>
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>طرف‌حساب جدید</span>
          </button>
        </div>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 no-print"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {editingParty
                ? `ویرایش طرف‌حساب کد ${toPersianDigits(editingParty.code)}`
                : 'تعریف طرف‌حساب جدید'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingParty(null);
              }}
              className="p-1 text-slate-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="md:col-span-2">
              <label className="block text-slate-500 mb-1">نام کامل شخص یا شرکت</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ورود نام شخص حقیقی یا شرکت"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="mt-1 text-[10px] text-slate-400">نام رسمی جهت درج در فاکتور و صورتحساب</div>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">نوع طرف‌حساب</label>
              <select
                value={partyType}
                onChange={(e) => setPartyType(e.target.value as PartyType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {Object.entries(PARTY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">شناسه ملی / کد ملی</label>
              <input
                value={nationalId}
                onChange={(e) => setNationalId(e.target.value)}
                placeholder="ورود ۱۰ یا ۱۱ رقم شناسه"
                className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="mt-1 text-[10px] text-slate-400">جهت صدور فاکتور رسمی مودیان</div>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">کد اقتصادی (سامانه مودیان)</label>
              <input
                value={economicCode}
                onChange={(e) => setEconomicCode(e.target.value)}
                placeholder="ورود کد اقتصادی"
                className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">تلفن تماس</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="ورود شماره تماس یا موبایل"
                className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <div className="mt-1 text-[10px] text-slate-400">جهت ارسال یادآور چک و صورتحساب</div>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">سقف اعتبار مجاز (ریال)</label>
              <MoneyInput
                value={creditLimit}
                onValueChange={(n) => setCreditLimit(n)}
                placeholder="ورود سقف اعتبار به ریال"
                unitLabel="ریال"
                hint="حداکثر مانده بدهکاری مجاز مشتری"
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-slate-500 mb-1">نشانی کامل</label>
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="ورود آدرس دقیق پستی یا کارخانه"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            {partyType === 'intermediary' && (
              <div>
                <label className="block text-slate-500 mb-1">درصد پورسانت واسطه</label>
                <MoneyInput
                  allowDecimal
                  value={commissionRate}
                  onValueChange={(n) => setCommissionRate(Math.max(0, Math.min(100, n)))}
                  placeholder="درصد حق‌العمل فروش"
                  unitLabel="٪"
                  hint="بازه ۰ تا ۱۰۰ درصد از مبلغ فروش"
                  className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            )}
            {(partyType === 'customer' || partyType === 'both') && (
              <>
                <div className="md:col-span-2">
                  <label className="block text-slate-500 mb-1">تیپ قیمتی مشتری (هلو)</label>
                  <select
                    value={pricingTier}
                    onChange={(e) => {
                      const nextTier = e.target.value as PartyPricingTier;
                      setPricingTier(nextTier);
                      setTierDiscountPct(PRICING_TIER_LABELS[nextTier].defaultDiscountPct);
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    {(Object.keys(PRICING_TIER_LABELS) as PartyPricingTier[]).map((t) => (
                      <option key={t} value={t}>
                        {PRICING_TIER_LABELS[t].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">درصد تخفیف خودکار فاکتور</label>
                  <MoneyInput
                    allowDecimal
                    value={tierDiscountPct}
                    onValueChange={(n) => setTierDiscountPct(Math.max(0, Math.min(50, n)))}
                    placeholder="ورود درصد تخفیف"
                    unitLabel="٪"
                    hint="تخفیف پیش‌فرض روی فاکتورهای این مشتری"
                    className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingParty(null);
              }}
              className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
            >
              انصراف
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              {editingParty ? 'ذخیره تغییرات' : 'ثبت طرف‌حساب'}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(['all', 'customer', 'vendor', 'both', 'intermediary'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setFilter(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                filter === t
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t === 'all' ? 'همه اشخاص' : PARTY_LABELS[t]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2.5 w-full md:w-auto">
          <TableDensityToggle variant="segmented" rowCount={filtered.length} />
          <div className="flex-1 md:w-80">
            <FuzzyTableSearch
              options={partySearchOptions}
              query={search}
              onQueryChange={setSearch}
              totalCount={typeScopedParties.length}
              matchedCount={filtered.length}
              entityLabel="طرف‌حساب"
              onSelect={(opt) => {
                const found = parties.find((x) => x.id === opt.id);
                if (found) setStatementParty(found);
              }}
            placeholder="جستجوی فازی طرف‌حساب (نام، کد، شناسه ملی، تلفن یا شهر)..."
            emptyText="طرف‌حسابی با این مشخصات یافت نشد."
          />
          </div>
        </div>
      </div>

      <AgingDrilldownBar
        title="سنی‌سازی تعاملی مطالبات طرف‌حساب‌ها"
        subtitle="برای فیلتر فوری بدهکاران هر بازه، روی کارت مربوطه کلیک کنید"
        buckets={partyAgingInfo.buckets}
        activeBucket={agingBucket}
        onSelectBucket={setAgingBucket}
        unit={unit}
        itemUnitLabel="بدهکار"
      />

      <TableFocusWrapper
        tableKey="parties"
        title="فهرست طرف‌حساب‌ها"
        subtitle={`${toPersianDigits(filtered.length)} طرف‌حساب`}
        disableResize={viewMode === 'cards'}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print"
        toolbarExtra={
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setPersistedViewMode('table')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 shrink-0" />
              <span>جدول</span>
            </button>
            <button
              type="button"
              onClick={() => setPersistedViewMode('cards')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                viewMode === 'cards'
                  ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span>کارتی</span>
            </button>
          </div>
        }
      >
        {viewMode === 'cards' ? (
          <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filtered.map((p) => {
              const bal = partyBalances.get(p.id) ?? 0;
              const overLimit = bal > p.creditLimit && p.creditLimit > 0;
              const abcInfo = customerTierMap.get(p.id);
              const usedPct =
                p.creditLimit > 0 ? Math.max(0, Math.round((Math.max(0, bal) / p.creditLimit) * 100)) : 0;
              const barWidth = Math.min(100, usedPct);
              const barTone =
                usedPct > 100 ? 'bg-rose-600' : usedPct >= 80 ? 'bg-amber-500' : 'bg-emerald-500';
              const quickBalanceMsg = formatPartyStatementShareMessage({
                partyName: p.name,
                balanceIrr: bal,
                companyName: profile.companyName,
                unit,
              });
              return (
                <div
                  key={p.id}
                  className="flex flex-col justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-teal-300 dark:hover:border-teal-800 transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[11px] font-code text-teal-800 dark:text-teal-400">
                          <span className="font-semibold">{toPersianDigits(p.code)}</span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-sans text-slate-500 dark:text-slate-400 truncate">
                            {PARTY_LABELS[p.partyType]}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">
                          {p.name}
                        </h3>
                      </div>
                      <InlineSparkline
                        values={partySparklines.get(p.id) || []}
                        unit={unit}
                        width={60}
                        height={20}
                      />
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span>{p.phone || 'بدون شماره تماس'}</span>
                      {abcInfo && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            {abcInfo.tierLabel}
                          </span>
                        </>
                      )}
                      {p.nationalId && (
                        <>
                          <span>·</span>
                          <span className="font-code">{p.nationalId}</span>
                        </>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-end justify-between gap-2">
                      <div>
                        <div className="text-[10.5px] text-slate-500">مانده حساب جاری</div>
                        <div className="text-base font-code tabular-nums font-bold text-slate-900 dark:text-white mt-0.5">
                          {formatMoney(Math.abs(bal), unit)}
                        </div>
                      </div>
                      <div className="text-left text-xs">
                        {bal === 0 ? (
                          <span className="text-slate-500 font-medium">تسویه</span>
                        ) : bal > 0 ? (
                          <span
                            className={
                              overLimit
                                ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                : 'text-amber-700 dark:text-amber-400 font-semibold'
                            }
                          >
                            بدهکار {overLimit ? '(عبور از سقف)' : ''}
                          </span>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            بستانکار
                          </span>
                        )}
                      </div>
                    </div>

                    {p.creditLimit > 0 && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10.5px]">
                          <span className="text-slate-500">
                            سقف اعتبار: <span className="font-code tabular-nums">{formatMoney(p.creditLimit, unit, false)}</span>
                          </span>
                          <span
                            className={`font-code tabular-nums ${
                              usedPct > 100
                                ? 'text-rose-600 dark:text-rose-400 font-bold'
                                : usedPct >= 80
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-slate-500'
                            }`}
                          >
                            {toPersianDigits(usedPct)}٪
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                          <div className={`h-full rounded-full ${barTone}`} style={{ width: `${barWidth}%` }} />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setStatementParty(p)}
                        className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-medium cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>صورتحساب</span>
                      </button>
                      {(p.partyType === 'customer' || p.partyType === 'both') && (
                        <button
                          type="button"
                          onClick={() => setConsolidatedPartyId(p.id)}
                          className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                        >
                          تجمیعی
                        </button>
                      )}
                      {bal > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setFollowupPartyId(p.id);
                            setShowFollowupDrawer(true);
                          }}
                          className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline font-medium cursor-pointer"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          <span>وعده</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <MessengerShareActions
                        text={quickBalanceMsg}
                        phone={p.phone}
                        compact
                        labelPrefix="ارسال مانده حساب در"
                      />
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        title="ویرایش"
                        className="p-1 rounded text-slate-500 hover:text-teal-700 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteParty(p.id)}
                        title="حذف"
                        className="p-1 rounded text-slate-500 hover:text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div className="col-span-full py-10 text-center text-xs text-slate-500">
                طرف‌حسابی مطابق جستجو یا فیلتر انتخابی یافت نشد.
              </div>
            )}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-500">
                <th className="py-3 px-4">کد</th>
                <th className="py-3 px-4">نام طرف‌حساب</th>
                <th className="py-3 px-4">نقش</th>
                <th className="py-3 px-4">شناسه ملی / اقتصادی</th>
                <th className="py-3 px-4 text-left">سقف اعتبار</th>
                <th className="py-3 px-4 text-left">مانده حساب جاری</th>
                <th className="py-3 px-4">وضعیت</th>
                <th className="py-3 px-4">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((p) => {
                const bal = partyBalances.get(p.id) ?? 0;
                const overLimit = bal > p.creditLimit && p.creditLimit > 0;
                const abcInfo = customerTierMap.get(p.id);
                const quickBalanceMsg = formatPartyStatementShareMessage({
                  partyName: p.name,
                  balanceIrr: bal,
                  companyName: profile.companyName,
                  unit,
                });
                return (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-code font-semibold text-teal-800 dark:text-teal-400">
                      {toPersianDigits(p.code)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-white">{p.name}</span>
                          {abcInfo && (
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                abcInfo.tier === 'gold'
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                  : abcInfo.tier === 'silver'
                                    ? 'bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                                    : abcInfo.tier === 'risk'
                                      ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {abcInfo.tierLabel}
                            </span>
                          )}
                        </div>
                        <InlineSparkline
                          values={partySparklines.get(p.id) || []}
                          unit={unit}
                          width={56}
                          height={18}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {p.phone || '—'}
                        {p.commissionRate
                          ? ` · پورسانت ${toPersianDigits(p.commissionRate)}٪`
                          : ''}
                        {(p.partyType === 'customer' || p.partyType === 'both') && p.pricingTier && p.pricingTier !== 'standard'
                          ? ` · ${PRICING_TIER_LABELS[p.pricingTier].label.split('—')[0].trim()}${
                              p.tierDiscountPct ? ` (${toPersianDigits(p.tierDiscountPct)}٪ تخفیف)` : ''
                            }`
                          : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      <div>{PARTY_LABELS[p.partyType]}</div>
                      {(p.partyType === 'customer' || p.partyType === 'both') && (
                        <div className="text-[10.5px] text-teal-700 dark:text-teal-400 mt-0.5">
                          {PRICING_TIER_LABELS[p.pricingTier || 'standard'].label.split('(')[0].trim()}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-code text-slate-500">
                      <div>{p.nationalId || '—'}</div>
                      <div className="text-[11px]">{p.economicCode || ''}</div>
                    </td>
                    <td className="py-3 px-4 text-left font-code tabular-nums text-slate-700 dark:text-slate-300 min-w-[135px]">
                      <div>{formatMoney(p.creditLimit, unit, false)}</div>
                      {p.creditLimit > 0 && (() => {
                        const usedPct = Math.max(0, Math.round((Math.max(0, bal) / p.creditLimit) * 100));
                        const barWidth = Math.min(100, usedPct);
                        const barTone =
                          usedPct > 100
                            ? 'bg-rose-600'
                            : usedPct >= 80
                              ? 'bg-amber-500'
                              : 'bg-emerald-500';
                        const textTone =
                          usedPct > 100
                            ? 'text-rose-600 dark:text-rose-400 font-bold'
                            : usedPct >= 80
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-slate-400';
                        return (
                          <div className="mt-1 space-y-0.5">
                            <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${barTone}`}
                                style={{ width: `${barWidth}%` }}
                              />
                            </div>
                            <div className={`text-[10px] text-right font-sans ${textTone}`}>
                              {toPersianDigits(usedPct)}٪ مصرف‌اعتبار
                              {usedPct > 100 ? ' (عبور از سقف)' : usedPct >= 80 ? ' (هشدار)' : ''}
                            </div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-3 px-4 text-left font-code tabular-nums font-semibold text-slate-900 dark:text-white">
                      {formatMoney(Math.abs(bal), unit, false)}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {bal === 0 ? (
                        <span className="text-slate-500">تسویه</span>
                      ) : bal > 0 ? (
                        <span
                          className={
                            overLimit
                              ? 'text-rose-700 dark:text-rose-400 font-semibold'
                              : 'text-amber-700 dark:text-amber-400 font-medium'
                          }
                        >
                          بدهکار {overLimit ? '(عبور از سقف)' : ''}
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          بستانکار
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setStatementParty(p)}
                          className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline font-medium"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          <span>صورتحساب</span>
                        </button>
                        {(p.partyType === 'customer' || p.partyType === 'both') && (
                          <button
                            type="button"
                            onClick={() => setConsolidatedPartyId(p.id)}
                            title="صورتحساب تجمیعی چندفاکتوره مشتری با تخفیف تسویه"
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline font-medium cursor-pointer"
                          >
                            <span>تجمیعی</span>
                          </button>
                        )}
                        {bal > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setFollowupPartyId(p.id);
                              setShowFollowupDrawer(true);
                            }}
                            title="ثبت وعده پرداخت و یادداشت تماس وصول مطالبات"
                            className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 hover:underline font-medium cursor-pointer"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            <span>وعده</span>
                          </button>
                        )}
                        <MessengerShareActions
                          text={quickBalanceMsg}
                          phone={p.phone}
                          compact
                          labelPrefix="ارسال مانده حساب در"
                        />
                        <a
                          href={buildSmsUrl(p.phone, quickBalanceMsg)}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="ارسال مانده حساب با پیامک"
                          className="p-1 rounded text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </a>
                        <button
                          onClick={() => openEdit(p)}
                          title="ویرایش"
                          className="p-1 rounded text-slate-500 hover:text-teal-700"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => deleteParty(p.id)}
                          title="حذف"
                          className="p-1 rounded text-slate-500 hover:text-rose-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        )}
        {(() => {
          let totalReceivable = 0;
          let totalPayable = 0;
          for (const p of filtered) {
            const bal = partyBalances.get(p.id) ?? 0;
            if (bal > 0) totalReceivable += bal;
            else if (bal < 0) totalPayable += Math.abs(bal);
          }
          const net = totalReceivable - totalPayable;
          return (
            <LiveTableTotalsBar
              filteredCount={filtered.length}
              totalCount={parties.length}
              entityLabel="طرف‌حساب"
              metrics={[
                { label: 'جمع مطالبات (بدهکاران)', value: formatMoney(totalReceivable, unit), tone: 'positive' },
                { label: 'جمع بدهی‌ها (بستانکاران)', value: formatMoney(totalPayable, unit), tone: 'negative' },
                {
                  label: 'مانده خالص فیلتر',
                  value: `${net >= 0 ? '+' : '−'}${formatMoney(Math.abs(net), unit)}`,
                  tone: net >= 0 ? 'accent' : 'warning',
                },
              ]}
            />
          );
        })()}
      </TableFocusWrapper>

      {/* Printable Party Subsidiary Ledger Statement Modal */}
      {statementParty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-4xl max-h-[90dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 p-4 sm:p-6 space-y-5 print-container">
            <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-base font-bold">
                  صورتحساب تفصیلی طرف‌حساب — {statementParty.name}
                </h3>
                <div className="text-xs text-slate-500 mt-1">
                  کد تفصیلی: {toPersianDigits(statementParty.code)} · شرکت: {profile.companyName} · سال
                  مالی {toPersianDigits(profile.fiscalYear)}
                </div>
              </div>
              <div className="flex items-center gap-3 no-print">
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCheques}
                    onChange={(e) => setIncludeCheques(e.target.checked)}
                    className="rounded border-slate-300 text-teal-700"
                  />
                  نمایش گردش حساب چک‌ها (۱۰۳/۳۰۲)
                </label>
                <button
                  onClick={() => setStatementParty(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                    <th className="py-2.5 px-3">سند</th>
                    <th className="py-2.5 px-3">تاریخ</th>
                    <th className="py-2.5 px-3">معین</th>
                    <th className="py-2.5 px-3">شرح عملیات</th>
                    <th className="py-2.5 px-3 text-left">بدهکار</th>
                    <th className="py-2.5 px-3 text-left">بستانکار</th>
                    <th className="py-2.5 px-3 text-left">مانده در خط</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {statementEntries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        گردشی برای این طرف‌حساب ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    statementEntries.map((row, idx) => (
                      <tr key={idx}>
                        <td className="py-2.5 px-3 font-code">
                          #{toPersianDigits(row.voucherNumber)}
                        </td>
                        <td className="py-2.5 px-3 font-code text-slate-500">
                          {toPersianDigits(row.date)}
                        </td>
                        <td className="py-2.5 px-3 font-code text-teal-700 dark:text-teal-400">
                          {row.accountCode}
                        </td>
                        <td className="py-2.5 px-3">{row.description}</td>
                        <td className="py-2.5 px-3 text-left font-code tabular-nums">
                          {row.debit > 0 ? formatMoney(row.debit, unit, false) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-left font-code tabular-nums">
                          {row.credit > 0 ? formatMoney(row.credit, unit, false) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-left font-code tabular-nums font-bold">
                          {formatMoney(Math.abs(row.runningBalance), unit, false)}{' '}
                          {row.runningBalance >= 0 ? 'بد' : 'بس'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {statementShare && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-slate-500">مانده نهایی قابل تسویه: </span>
                  <strong className="font-code text-slate-900 dark:text-white">
                    {formatMoney(Math.abs(statementShare.balance), unit)}{' '}
                    {statementShare.balance === 0
                      ? '(تسویه)'
                      : statementShare.balance > 0
                        ? '(بدهکار)'
                        : '(بستانکار)'}
                  </strong>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  به حروف: <strong>{numberToPersianWords(Math.abs(statementShare.balance), unit)}</strong>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800 no-print">
              <div className="flex flex-wrap items-center gap-1.5">
                {statementShare && (
                  <>
                    <MessengerShareActions
                      text={statementShare.text}
                      phone={statementParty.phone}
                      labelPrefix="ارسال صورتحساب در"
                      onShared={(platform) =>
                        showToast(`متن صورتحساب آماده و در حافظه کپی شد (${platform}).`)
                      }
                    />
                    <a
                      href={buildSmsUrl(statementParty.phone, statementShare.text)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>ارسال پیامک</span>
                    </a>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(statementShare.text);
                          showToast('متن صورتحساب تفصیلی کپی شد و آماده ارسال است.');
                        } catch {
                          showToast('دسترسی کلیپ‌بورد فعال نیست؛ از دکمه مستقیم واتساپ یا تلگرام استفاده کنید.');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>کپی متن صورتحساب</span>
                    </button>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setStatementParty(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  بستن
                </button>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  <Printer className="w-4 h-4" />
                  <span>چاپ صورتحساب</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {consolidatedPartyId !== null && (
        <ConsolidatedStatementModal
          open={consolidatedPartyId !== null}
          initialPartyId={consolidatedPartyId || undefined}
          onClose={() => setConsolidatedPartyId(null)}
        />
      )}

      {showFollowupDrawer && (
        <ReceivablesFollowupDrawer
          open={showFollowupDrawer}
          initialPartyId={followupPartyId}
          onClose={() => setShowFollowupDrawer(false)}
          onCountChange={setDueFollowupsCount}
        />
      )}

      {showCommissionModal && (
        <div
          className="fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowCommissionModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl max-h-[90vh] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-3.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                تسویه پورسانت بازاریابان بر اساس وصول واقعی
              </div>
              <button
                type="button"
                onClick={() => setShowCommissionModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto">
              <BrokerCommissionSettlementPanel compactModal />
            </div>
          </div>
        </div>
      )}

      <SplitCompareWorkspaceModal
        open={showSplitCompare}
        onClose={() => setShowSplitCompare(false)}
        initialMode="parties"
      />
    </div>
  );
};
