import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  CheckSquare,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Edit3,
  GitCompareArrows,
  Inbox,
  Keyboard,
  LayoutTemplate,
  ListOrdered,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Plus,
  Printer,
  Repeat,
  RotateCcw,
  Rows3,
  Rows4,
  Scale,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { useWorkspaceExtensions } from '../context/WorkspaceExtensionsContext';
import { ActiveModule, Voucher, VoucherLine, VoucherType } from '../types/accounting';
import {
  exportToCsv,
  formatMoney,
  formatMoneyParts,
  getTodayShamsi,
  numberToPersianWords,
  toPersianDigits,
} from '../lib/format';
import {
  BASE_CURRENCY_CODE,
  convertForeignToIrr,
  convertIrrToForeign,
  formatForeignMoney,
  formatForeignNumber,
  getEffectiveExchangeRate,
  isForeignCurrency,
  normalizeCurrencyCode,
  roundCurrency,
} from '../lib/currency';
import { fuzzyFilterAndRank } from '../lib/fuzzySearch';
import { sumIrr, toExactIrr } from '../lib/moneyMath';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useVirtualList } from '../hooks/useVirtualList';
import { detectVoucherAnomalies } from '../lib/smartIntelligence';
import {
  detectVoucherEntryAnomalies,
  suggestVoucherAccountsOffline,
} from '../lib/offlineIntelligence';
import { localParseVoucher } from '../lib/localSmallLlm';
import { SmartSearchCombobox, SmartSearchOption } from './SmartSearchCombobox';
import { FuzzyTableOption, FuzzyTableSearch } from './FuzzyTableSearch';
import { VoiceInputButton } from './VoiceInputButton';
import { MoneyInput } from './ui/MoneyInput';
import { VoucherTemplateBar } from './VoucherTemplateBar';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { VoucherTemplatesManagerModal } from './VoucherTemplatesManagerModal';
import { ResourcePressureBanner } from './ResourcePressureBanner';
import { AccountingHealthStrip, HealthIssueKey } from './AccountingHealthStrip';
import { PartyLedgerDrawer } from './PartyLedgerDrawer';
import { TableDensityToggle } from './TableDensityToggle';
import { MonthEndCloseModal } from './MonthEndCloseModal';
import { SplitCompareModal } from './SplitCompareModal';
import { AccountQuickPeek } from './QuickPeekPopover';
import { VoucherLifecycleTimeline } from './DocumentLifecycleTimeline';
import { PinnedAccountsBar } from './PinnedAccountsBar';
import { DuplicateWarningBanner } from './DuplicateWarningBanner';
import { InlineQuickEditCell } from './InlineQuickEditCell';
import { RecurringVouchersModal, countDueRecurringVouchers } from './RecurringVouchersModal';
import { SelectionStatusBar } from './SelectionStatusBar';
import { TableFocusWrapper } from './TableFocusWrapper';
import { PrintPreviewModal } from './PrintPreviewModal';
import { RowHoverPreview, VoucherPreviewContent } from './RowHoverPreview';
import { detectDuplicateVouchers } from '../lib/duplicateDetector';
import { pushUndoAction } from '../lib/undoHistory';
import {
  loadSmartSavedViews,
  saveCustomSmartViews,
  SavedSmartViewsBar,
  SmartSavedView,
} from './SavedSmartViewsBar';
import { useMemoryLeakGuard } from '../hooks/useMemoryLeakGuard';
import { isEditableElement, useTableDensity } from '../lib/accountingUx';
import {
  FILTER_PILL_SPRING,
  ROW_LAYOUT_TRANSITION,
  shouldAnimateTableLayout,
  TABLE_ROW_ANIMATE,
  TABLE_ROW_EXIT,
  TABLE_ROW_INITIAL,
} from '../lib/tableMotion';
import type { AppliedVoucherTemplateResult } from '../lib/voucherTemplates';

const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = {
  opening: 'افتتاحیه',
  general: 'عمومی / اصلاحی',
  sales: 'فروش',
  purchase: 'خرید',
  treasury: 'خزانه‌داری',
  payroll: 'حقوق و دستمزد',
  depreciation: 'استهلاک',
  closing: 'اختتامیه',
};

const ALLOWED_AI_VOUCHER_TYPES = new Set<VoucherType>([
  'opening',
  'general',
  'sales',
  'purchase',
  'treasury',
  'payroll',
  'depreciation',
  'closing',
]);

export const VouchersView: React.FC<{
  initialIntent?: string;
  clearIntent?: () => void;
  onNavigate?: (mod: ActiveModule, intent?: string) => void;
}> = ({
  initialIntent,
  clearIntent,
  onNavigate,
}) => {
  const {
    vouchers,
    accounts,
    parties,
    costCenters,
    currencies,
    exchangeRates,
    importDossiers,
    salesOrders,
    profile,
    createVoucher,
    updateVoucher,
    deleteVoucher,
    finalizeVoucher,
    finalizeAllDraftVouchers,
    createReversingVoucher,
    renumberVouchersChronologically,
    showToast,
  } = useAccounting();
  const { setEditingLock, getConflictingDevices } = useWorkspaceExtensions();
  const unit = profile.currencyUnit;

  const [viewMode, setViewMode] = useState<'journal' | 'cartable'>('journal');
  const [selectedId, setSelectedId] = useState<string | null>(
    vouchers[vouchers.length - 1]?.id ?? null
  );
  const [showForm, setShowForm] = useState(false);
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [showTemplateManager, setShowTemplateManager] = useState(false);
  const [managerInitialTemplateId, setManagerInitialTemplateId] = useState<string | null>(null);

  const currentVoucherLockKey = showForm
    ? editingVoucherId
      ? `voucher:${editingVoucherId}`
      : 'voucher:new'
    : '';
  const conflictingDevices = useMemo(
    () => (currentVoucherLockKey ? getConflictingDevices(currentVoucherLockKey) : []),
    [currentVoucherLockKey, getConflictingDevices]
  );

  useEffect(() => {
    if (!showForm) {
      setEditingLock('', '');
      return;
    }
    const label = editingVoucherId
      ? `ویرایش سند #${vouchers.find((v) => v.id === editingVoucherId)?.voucherNumber ?? ''}`
      : 'ثبت سند حسابداری جدید';
    setEditingLock(currentVoucherLockKey, label);
    return () => setEditingLock('', '');
  }, [showForm, editingVoucherId, currentVoucherLockKey, setEditingLock, vouchers]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'draft' | 'permanent'>('all');
  const [onlyUnbalanced, setOnlyUnbalanced] = useState(false);
  const [voucherSortField, setVoucherSortField] = useState<'date' | 'totalDebit' | 'partyName' | null>(null);
  const [voucherSortDir, setVoucherSortDir] = useState<'asc' | 'desc'>('desc');
  const [detailSortField, setDetailSortField] = useState<'account' | 'debit' | 'credit' | null>(null);
  const [detailSortDir, setDetailSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedVoucherIds, setSelectedVoucherIds] = useState<Set<string>>(() => new Set());
  const [bulkFinalizing, setBulkFinalizing] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [drawerPartyId, setDrawerPartyId] = useState<string | null>(null);
  const [showCloseChecklist, setShowCloseChecklist] = useState(false);
  const [showSplitCompare, setShowSplitCompare] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState(false);
  const [dueRecurringCount, setDueRecurringCount] = useState<number>(() => countDueRecurringVouchers());
  const [zenMode, setZenMode] = useState(false);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const cartableSelectAllCheckboxRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!showForm) {
      setZenMode(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key.toLowerCase() === 'z' || e.code === 'KeyZ')) {
        e.preventDefault();
        setZenMode((prev) => !prev);
      } else if (e.key === 'Escape' && zenMode) {
        e.preventDefault();
        setZenMode(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showForm, zenMode]);
  const [activeVoucherViewId, setActiveVoucherViewId] = useState<string | null>('builtin-all');
  const [voucherSavedViews, setVoucherSavedViews] = useState<
    SmartSavedView<{
      statusFilter: 'all' | 'draft' | 'permanent';
      onlyUnbalanced: boolean;
      search: string;
      sortField: 'date' | 'totalDebit' | 'partyName' | null;
      sortDir: 'asc' | 'desc';
    }>[]
  >(() =>
    loadSmartSavedViews('holoo_voucher_smart_views_v1', [
      {
        id: 'builtin-all',
        label: 'همه اسناد',
        filter: { statusFilter: 'all', onlyUnbalanced: false, search: '', sortField: null, sortDir: 'desc' },
        builtIn: true,
      },
      {
        id: 'builtin-drafts',
        label: 'اسناد موقت',
        filter: { statusFilter: 'draft', onlyUnbalanced: false, search: '', sortField: 'date', sortDir: 'desc' },
        builtIn: true,
      },
      {
        id: 'builtin-unbalanced',
        label: 'نامتوازن',
        filter: { statusFilter: 'all', onlyUnbalanced: true, search: '', sortField: 'date', sortDir: 'desc' },
        builtIn: true,
      },
      {
        id: 'builtin-largest',
        label: 'بزرگ‌ترین مبالغ',
        filter: { statusFilter: 'all', onlyUnbalanced: false, search: '', sortField: 'totalDebit', sortDir: 'desc' },
        builtIn: true,
      },
    ])
  );
  const [tableDensity] = useTableDensity();
  const [previewVoucherIds, setPreviewVoucherIds] = useState<string[] | null>(null);
  const voucherFormRef = useRef<HTMLFormElement | null>(null);
  const voucherSearchWrapRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  // Option 5: Persisted drag-resizable split pane ratio (30% - 58%, default 42%)
  const [voucherSplitPct, setVoucherSplitPct] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('apex_voucher_split_pct_v1'));
      if (Number.isFinite(saved) && saved >= 30 && saved <= 58) return saved;
    } catch {
      // ignore storage errors
    }
    return 42;
  });
  const [isResizingSplit, setIsResizingSplit] = useState(false);

  const handleVoucherSplitResizeStart = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0) return;

    const startX = e.clientX;
    const startPct = voucherSplitPct;
    setIsResizingSplit(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    let latestPct = startPct;

    const onMouseMove = (moveEv: MouseEvent) => {
      // In RTL layout, voucher list is on the right side: dragging left widens the right list pane
      const deltaPx = startX - moveEv.clientX;
      const deltaPct = (deltaPx / rect.width) * 100;
      latestPct = Math.max(30, Math.min(58, startPct + deltaPct));
      setVoucherSplitPct(latestPct);
    };

    const onMouseUp = () => {
      setIsResizingSplit(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      try {
        window.localStorage.setItem('apex_voucher_split_pct_v1', String(Math.round(latestPct * 10) / 10));
      } catch {
        // ignore storage errors
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleResetVoucherSplit = () => {
    setVoucherSplitPct(42);
    try {
      window.localStorage.setItem('apex_voucher_split_pct_v1', '42');
    } catch {
      // ignore storage errors
    }
  };

  const toggleVoucherSortField = (field: 'date' | 'totalDebit' | 'partyName') => {
    if (voucherSortField !== field) {
      setVoucherSortField(field);
      setVoucherSortDir(field === 'partyName' ? 'asc' : 'desc');
    } else if (voucherSortDir === 'desc') {
      setVoucherSortDir('asc');
    } else {
      setVoucherSortField(null);
    }
  };

  const toggleDetailSortField = (field: 'account' | 'debit' | 'credit') => {
    if (detailSortField !== field) {
      setDetailSortField(field);
      setDetailSortDir(field === 'account' ? 'asc' : 'desc');
    } else if (detailSortDir === 'desc') {
      setDetailSortDir('asc');
    } else {
      setDetailSortField(null);
    }
  };

  const drawerParty = useMemo(
    () => (drawerPartyId ? parties.find((p) => p.id === drawerPartyId) ?? null : null),
    [parties, drawerPartyId]
  );

  // Holoo Apex 9.6 Voucher Composer State
  const [date, setDate] = useState(getTodayShamsi());
  const [atfNumber, setAtfNumber] = useState(''); // شماره عطف هلو ۹.۶
  const [subNumber, setSubNumber] = useState(''); // شماره فرعی هلو ۹.۶
  const [description, setDescription] = useState('');
  const [voucherType, setVoucherType] = useState<VoucherType>('general');
  const [currencyCode, setCurrencyCode] = useState<string>(BASE_CURRENCY_CODE);
  const [exchangeRate, setExchangeRate] = useState<number>(1);
  const [lines, setLines] = useState<VoucherLine[]>([
    { accountCode: '10101', accountTitle: 'صندوق مرکزی شرکت', description: '', debit: 0, credit: 0 },
    { accountCode: '10201', accountTitle: 'بانک ملت — حساب جاری شرکتی', description: '', debit: 0, credit: 0 },
  ]);

  // AI Natural-Language-to-Voucher State
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiReasoning, setAiReasoning] = useState('');

  const nextVoucherNumber = useMemo(() => {
    const maxNum = vouchers.reduce((m, v) => (v.voucherNumber > m ? v.voucherNumber : m), 0);
    return maxNum + 1;
  }, [vouchers]);

  const duplicateVoucherMatches = useMemo(
    () =>
      showForm
        ? detectDuplicateVouchers(
            { date, description, lines, editingVoucherId },
            vouchers
          )
        : [],
    [showForm, date, description, lines, editingVoucherId, vouchers]
  );

  const handleQuickInsertPinnedAccount = (acc: { code: string; title: string }) => {
    setLines((prev) => {
      const emptyIdx = prev.findIndex((l) => !l.debit && !l.credit && !l.description.trim());
      if (emptyIdx >= 0) {
        return prev.map((l, idx) =>
          idx === emptyIdx ? { ...l, accountCode: acc.code, accountTitle: acc.title } : l
        );
      }
      return [
        ...prev,
        {
          accountCode: acc.code,
          accountTitle: acc.title,
          description: prev[prev.length - 1]?.description || description || '',
          debit: 0,
          credit: 0,
        },
      ];
    });
    showToast(`حساب «${acc.code} — ${acc.title}» در ردیف سند درج شد.`);
  };

  const activeCurrencies = useMemo(
    () => currencies.filter((c) => c.active || c.isBase),
    [currencies]
  );

  const activeCurrencyDef = useMemo(
    () => currencies.find((c) => normalizeCurrencyCode(c.code) === normalizeCurrencyCode(currencyCode)),
    [currencies, currencyCode]
  );

  const isFxMode = isForeignCurrency(currencyCode);
  const fxDecimals = activeCurrencyDef?.decimalPlaces ?? 2;

  const resetComposer = (type: VoucherType = 'general') => {
    setEditingVoucherId(null);
    setDate(type === 'opening' ? `${profile.fiscalYear}/01/01` : getTodayShamsi());
    setAtfNumber('');
    setSubNumber('');
    setDescription('');
    setVoucherType(type);
    setCurrencyCode(BASE_CURRENCY_CODE);
    setExchangeRate(1);
    setAiReasoning('');
    setLines([
      { accountCode: '10101', accountTitle: 'صندوق مرکزی شرکت', description: '', debit: 0, credit: 0 },
      { accountCode: '10201', accountTitle: 'بانک ملت — حساب جاری شرکتی', description: '', debit: 0, credit: 0 },
    ]);
  };

  const handleCurrencyChange = (nextCode: string) => {
    const norm = normalizeCurrencyCode(nextCode);
    setCurrencyCode(norm);
    if (!isForeignCurrency(norm)) {
      setExchangeRate(1);
      setLines((prev) =>
        prev.map((l) => {
          const { foreignDebit: _fd, foreignCredit: _fc, ...rest } = l;
          return rest;
        })
      );
      return;
    }
    const eff = getEffectiveExchangeRate(norm, date, exchangeRates, currencies);
    const nextRate = eff.rateToIrr > 0 ? eff.rateToIrr : 1;
    const nextDef = currencies.find((c) => normalizeCurrencyCode(c.code) === norm);
    const dec = nextDef?.decimalPlaces ?? 2;
    setExchangeRate(nextRate);
    setLines((prev) =>
      prev.map((l) => {
        const fd =
          l.foreignDebit && l.foreignDebit > 0
            ? l.foreignDebit
            : l.debit > 0
              ? convertIrrToForeign(l.debit, nextRate, dec)
              : 0;
        const fc =
          l.foreignCredit && l.foreignCredit > 0
            ? l.foreignCredit
            : l.credit > 0
              ? convertIrrToForeign(l.credit, nextRate, dec)
              : 0;
        return {
          ...l,
          foreignDebit: fd,
          foreignCredit: fc,
          debit: fd > 0 ? convertForeignToIrr(fd, nextRate) : 0,
          credit: fc > 0 ? convertForeignToIrr(fc, nextRate) : 0,
        };
      })
    );
  };

  const handleExchangeRateChange = (nextRate: number) => {
    const safeRate = Math.max(1, Math.round(nextRate || 1));
    setExchangeRate(safeRate);
    if (isFxMode) {
      setLines((prev) =>
        prev.map((l) => ({
          ...l,
          debit: l.foreignDebit && l.foreignDebit > 0 ? convertForeignToIrr(l.foreignDebit, safeRate) : 0,
          credit: l.foreignCredit && l.foreignCredit > 0 ? convertForeignToIrr(l.foreignCredit, safeRate) : 0,
        }))
      );
    }
  };

  const handleRefreshDailyRate = () => {
    if (!isFxMode) return;
    const eff = getEffectiveExchangeRate(currencyCode, date, exchangeRates, currencies);
    handleExchangeRateChange(eff.rateToIrr);
    showToast(
      eff.rateDate
        ? `نرخ ${currencyCode} از تاریخ ${toPersianDigits(eff.rateDate)} بارگذاری شد.`
        : `نرخ پیش‌فرض ${currencyCode} اعمال شد.`
    );
  };

  useEffect(() => {
    if (initialIntent === 'new-voucher') {
      setViewMode('journal');
      resetComposer('general');
      setShowForm(true);
      clearIntent?.();
    } else if (initialIntent === 'new-opening') {
      setViewMode('journal');
      resetComposer('opening');
      setShowForm(true);
      clearIntent?.();
    } else if (initialIntent === 'drafts' || initialIntent === 'filter-draft') {
      setViewMode('journal');
      setOnlyUnbalanced(false);
      setStatusFilter('draft');
      clearIntent?.();
    } else if (initialIntent === 'filter-unbalanced') {
      setViewMode('journal');
      setStatusFilter('all');
      setOnlyUnbalanced(true);
      clearIntent?.();
    } else if (initialIntent === 'cartable') {
      setViewMode('cartable');
      clearIntent?.();
    } else if (initialIntent?.startsWith('voucher:') || initialIntent?.startsWith('select-voucher:')) {
      const targetId = initialIntent.startsWith('select-voucher:')
        ? initialIntent.slice('select-voucher:'.length)
        : initialIntent.slice('voucher:'.length);
      setViewMode('journal');
      setStatusFilter('all');
      setOnlyUnbalanced(false);
      if (targetId) {
        setSelectedId(targetId);
      }
      clearIntent?.();
    }
  }, [initialIntent, clearIntent]);

  const moeinAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 'moein' || a.level === 'tafsili')
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const accountPickerOptions: SmartSearchOption[] = useMemo(
    () =>
      moeinAccounts.map((a) => ({
        id: a.code,
        code: a.code,
        label: a.title,
        sublabel: `سطح: ${a.level === 'moein' ? 'معین' : 'تفصیلی'} · گروه: ${a.category}`,
        keywords: `${a.code} ${a.title} ${a.parentCode || ''}`,
      })),
    [moeinAccounts]
  );

  const partyPickerOptions: SmartSearchOption[] = useMemo(
    () => [
      { id: '', label: 'بدون طرف‌حساب', sublabel: 'ثبت بدون کد تفصیلی شخص' },
      ...parties.map((p) => ({
        id: p.id,
        code: p.code,
        label: p.name,
        sublabel: p.nationalId ? `شناسه: ${p.nationalId}` : p.phone || '',
        keywords: `${p.code} ${p.name} ${p.nationalId || ''} ${p.phone || ''}`,
      })),
    ],
    [parties]
  );

  const voucherSearchOptions: FuzzyTableOption[] = useMemo(
    () =>
      [...vouchers]
        .sort((a, b) => b.voucherNumber - a.voucherNumber)
        .map((v) => ({
          id: v.id,
          code: `#${toPersianDigits(v.voucherNumber)}`,
          label: v.description,
          sublabel: `${toPersianDigits(v.date)} · ${VOUCHER_TYPE_LABELS[v.voucherType]} · ${
            v.status === 'permanent' ? 'دائم' : 'موقت'
          }`,
          meta: formatMoney(v.totalDebit, unit),
          metaTone: v.status === 'draft' ? 'warning' : 'default',
          keywords: [
            String(v.voucherNumber),
            v.date,
            v.description,
            VOUCHER_TYPE_LABELS[v.voucherType],
            String(v.totalDebit),
            ...v.lines.map((l) => `${l.accountCode} ${l.accountTitle} ${l.partyName || ''}`),
          ].join(' '),
        })),
    [vouchers, unit]
  );

  const draftVouchers = useMemo(
    () => vouchers.filter((v) => v.status === 'draft').sort((a, b) => b.voucherNumber - a.voucherNumber),
    [vouchers]
  );
  const draftCount = draftVouchers.length;

  const pendingImports = useMemo(
    () => importDossiers.filter((d) => d.status !== 'cleared'),
    [importDossiers]
  );

  const pendingDispatches = useMemo(
    () => salesOrders.filter((o) => o.status === 'ordered' || o.status === 'dispatched'),
    [salesOrders]
  );

  const cartableTotalCount = draftCount + pendingImports.length + pendingDispatches.length;

  const statusScopedVouchers = useMemo(
    () =>
      [...vouchers]
        .filter((v) => statusFilter === 'all' || v.status === statusFilter)
        .sort((a, b) => b.voucherNumber - a.voucherNumber),
    [vouchers, statusFilter]
  );

  const debouncedSearch = useDebouncedValue(search, 90);

  const sortedVouchers = useMemo(() => {
    const ranked = fuzzyFilterAndRank(statusScopedVouchers, debouncedSearch, (v) => [
      { text: String(v.voucherNumber), weight: 1.45 },
      { text: v.description, weight: 1.25 },
      { text: v.date, weight: 1.05 },
      { text: VOUCHER_TYPE_LABELS[v.voucherType], weight: 0.95 },
      { text: String(v.totalDebit), weight: 0.85 },
      {
        text: v.lines.map((l) => `${l.accountCode} ${l.accountTitle} ${l.partyName || ''}`).join(' '),
        weight: 1.0,
      },
    ]);
    let list = ranked.map((r) => r.item);
    if (onlyUnbalanced) {
      list = list.filter((v) => {
        const sumD = v.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
        const sumC = v.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
        return Math.abs(sumD - sumC) > 0 || v.lines.length < 2 || sumD <= 0;
      });
    }
    if (!voucherSortField) return list;
    const dir = voucherSortDir === 'asc' ? 1 : -1;
    const getPartySortKey = (v: Voucher) =>
      v.lines.find((l) => l.partyName)?.partyName || v.description || '';
    return [...list].sort((a, b) => {
      if (voucherSortField === 'date') {
        const cmp = a.date.localeCompare(b.date);
        return cmp !== 0 ? cmp * dir : (a.voucherNumber - b.voucherNumber) * dir;
      }
      if (voucherSortField === 'partyName') {
        return getPartySortKey(a).localeCompare(getPartySortKey(b), 'fa') * dir;
      }
      return (a.totalDebit - b.totalDebit) * dir;
    });
  }, [statusScopedVouchers, debouncedSearch, onlyUnbalanced, voucherSortField, voucherSortDir]);

  const voucherVirtualList = useVirtualList({
    itemCount: sortedVouchers.length,
    estimateRowHeight: tableDensity === 'compact' ? 76 : 96,
    overscan: 3,
    lazyBuffer: 12,
    bufferChunkSize: 4,
    minItemsToVirtualize: 20,
    fallbackViewportHeight: 520,
  });

  const selectedVoucher: Voucher | undefined =
    vouchers.find((v) => v.id === selectedId) ?? sortedVouchers[0];

  const displayedDetailLines = useMemo(() => {
    if (!selectedVoucher) return [];
    const base = selectedVoucher.lines.map((line, origIdx) => ({ line, origIdx }));
    if (!detailSortField) return base;
    const dir = detailSortDir === 'asc' ? 1 : -1;
    return [...base].sort((a, b) => {
      if (detailSortField === 'account') {
        const labelA = `${a.line.partyName || ''} ${a.line.accountTitle}`.trim();
        const labelB = `${b.line.partyName || ''} ${b.line.accountTitle}`.trim();
        return labelA.localeCompare(labelB, 'fa') * dir;
      }
      if (detailSortField === 'debit') {
        return (a.line.debit - b.line.debit) * dir;
      }
      return (a.line.credit - b.line.credit) * dir;
    });
  }, [selectedVoucher, detailSortField, detailSortDir]);

  const activeSelectableVouchers = useMemo(
    () =>
      viewMode === 'journal'
        ? sortedVouchers
        : viewMode === 'cartable'
          ? draftVouchers
          : [],
    [viewMode, sortedVouchers, draftVouchers]
  );

  const selectedVouchersList = useMemo(
    () => activeSelectableVouchers.filter((v) => selectedVoucherIds.has(v.id)),
    [activeSelectableVouchers, selectedVoucherIds]
  );

  // Prune any deleted, filtered-out, or off-view IDs so checkboxes & bulk toolbar stay 100% synced
  useEffect(() => {
    const visibleIdSet = new Set(activeSelectableVouchers.map((v) => v.id));
    setSelectedVoucherIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (visibleIdSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [activeSelectableVouchers]);

  const allVisibleSelected =
    activeSelectableVouchers.length > 0 &&
    activeSelectableVouchers.every((v) => selectedVoucherIds.has(v.id));
  const someVisibleSelected =
    activeSelectableVouchers.length > 0 &&
    !allVisibleSelected &&
    activeSelectableVouchers.some((v) => selectedVoucherIds.has(v.id));

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
    if (cartableSelectAllCheckboxRef.current) {
      cartableSelectAllCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected, viewMode, activeSelectableVouchers.length]);

  const voucherFilterAnimKey = `${statusFilter}|${onlyUnbalanced ? '1' : '0'}|${debouncedSearch}|${
    voucherSortField || 'default'
  }|${voucherSortDir}|${vouchers.length}`;

  const selectedVouchersBulkSummary = useMemo(() => {
    let debit = 0;
    const draftIds: string[] = [];
    const permanentIds: string[] = [];
    for (const v of selectedVouchersList) {
      debit += v.totalDebit;
      if (v.status === 'draft') draftIds.push(v.id);
      else permanentIds.push(v.id);
    }
    return {
      count: selectedVouchersList.length,
      debit,
      draftIds,
      permanentIds,
    };
  }, [selectedVouchersList]);

  const toggleVoucherSelection = (id: string) => {
    setSelectedVoucherIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisibleVouchers = () => {
    const visibleIds = activeSelectableVouchers.map((v) => v.id);
    if (visibleIds.length === 0) return;
    const allChecked = visibleIds.every((id) => selectedVoucherIds.has(id));
    setSelectedVoucherIds(allChecked ? new Set() : new Set(visibleIds));
  };

  const handleBulkFinalizeSelected = async () => {
    if (selectedVouchersBulkSummary.draftIds.length === 0 || bulkFinalizing) return;
    setBulkFinalizing(true);
    let done = 0;
    try {
      for (const id of selectedVouchersBulkSummary.draftIds) {
        await finalizeVoucher(id);
        done += 1;
      }
      setSelectedVoucherIds(new Set());
      showToast(`${toPersianDigits(done)} سند موقت منتخب با موفقیت دائم‌سازی شد.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در دائم‌سازی گروهی اسناد.');
    } finally {
      setBulkFinalizing(false);
    }
  };

  const handleBulkPrintSelected = () => {
    if (selectedVouchersList.length === 0) return;
    setPreviewVoucherIds(selectedVouchersList.map((v) => v.id));
  };

  const handleConfirmBulkDeleteSelected = async () => {
    if (selectedVouchersBulkSummary.draftIds.length === 0 || bulkDeleting) return;
    setBulkDeleting(true);
    let deletedCount = 0;
    const deletedDraftIds = new Set<string>();
    try {
      for (const id of selectedVouchersBulkSummary.draftIds) {
        await deleteVoucher(id);
        deletedDraftIds.add(id);
        deletedCount += 1;
      }
      setSelectedVoucherIds((prev) => {
        const next = new Set(prev);
        for (const id of deletedDraftIds) next.delete(id);
        return next;
      });
      setShowBulkDeleteConfirm(false);
      const skippedPermanent = selectedVouchersBulkSummary.permanentIds.length;
      if (deletedCount > 0) {
        showToast(
          skippedPermanent > 0
            ? `${toPersianDigits(deletedCount)} سند موقت حذف شد (${toPersianDigits(skippedPermanent)} سند دائم برای حفظ اصالت دفاتر قابل حذف مستقیم نیست).`
            : `${toPersianDigits(deletedCount)} سند حسابداری منتخب با موفقیت حذف شد.`
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در حذف گروهی اسناد.');
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleExportSelectedVouchers = () => {
    if (selectedVouchersList.length === 0) return;
    const rows: (string | number)[][] = [];
    selectedVouchersList.forEach((v) => {
      v.lines.forEach((l) => {
        rows.push([
          v.voucherNumber,
          v.date,
          VOUCHER_TYPE_LABELS[v.voucherType],
          v.status === 'permanent' ? 'دائم' : 'موقت',
          l.accountCode,
          l.accountTitle,
          l.partyName || '-',
          l.description,
          l.debit,
          l.credit,
        ]);
      });
    });
    exportToCsv(
      `vouchers-selected-${getTodayShamsi().replace(/\//g, '-')}.csv`,
      ['شماره سند', 'تاریخ', 'نوع سند', 'وضعیت', 'کد حساب', 'عنوان حساب', 'طرف‌حساب', 'شرح', 'بدهکار', 'بستانکار'],
      rows
    );
    showToast(`خروجی اکسل ${toPersianDigits(selectedVouchersList.length)} سند منتخب دریافت شد.`);
  };

  const handleHealthStripIssue = (issue: HealthIssueKey) => {
    if (issue === 'drafts') {
      setViewMode('journal');
      setOnlyUnbalanced(false);
      setStatusFilter((prev) => (prev === 'draft' ? 'all' : 'draft'));
    } else if (issue === 'unbalanced') {
      setViewMode('journal');
      setStatusFilter('all');
      setOnlyUnbalanced((prev) => !prev);
    } else if (issue === 'negative-stock') {
      onNavigate?.('inventory');
    } else if (issue === 'due-cheques') {
      onNavigate?.('treasury', 'needs-action');
    }
  };

  // Exact integer Rial totals (guarantees 100% alignment with validateVoucherPayload integer rounding)
  const totalDebit = sumIrr(lines.map((l) => Math.max(0, toExactIrr(l.debit))));
  const totalCredit = sumIrr(lines.map((l) => Math.max(0, toExactIrr(l.credit))));
  const balanceDiff = totalDebit - totalCredit;
  const foreignTotalDebit = roundCurrency(
    lines.reduce((s, l) => s + (Number.isFinite(Number(l.foreignDebit)) ? Math.max(0, Number(l.foreignDebit)) : 0), 0),
    fxDecimals
  );
  const foreignTotalCredit = roundCurrency(
    lines.reduce((s, l) => s + (Number.isFinite(Number(l.foreignCredit)) ? Math.max(0, Number(l.foreignCredit)) : 0), 0),
    fxDecimals
  );
  const foreignBalanceDiff = roundCurrency(foreignTotalDebit - foreignTotalCredit, fxDecimals);
  const isBalanced = balanceDiff === 0 && totalDebit > 0 && lines.length >= 2;

  const smartWarnings = useMemo(
    () =>
      showForm
        ? detectVoucherAnomalies({
            date,
            lines,
            totalDebit,
            vouchers,
            accounts,
            editingVoucherId,
          })
        : [],
    [showForm, date, lines, totalDebit, vouchers, accounts, editingVoucherId]
  );

  // Auto-balance specific row (Holoo 9.6 F9 shortcut) — uses functional state update to avoid stale closures
  const autoBalanceRow = (idx: number) => {
    if (idx < 0) return;
    setLines((prev) => {
      if (idx >= prev.length) return prev;
      const otherDebit = sumIrr(
        prev.map((l, i) => (i === idx ? 0 : Math.max(0, toExactIrr(l.debit))))
      );
      const otherCredit = sumIrr(
        prev.map((l, i) => (i === idx ? 0 : Math.max(0, toExactIrr(l.credit))))
      );
      const diff = otherDebit - otherCredit;
      if (diff === 0) return prev;
      return prev.map((r, i) => {
        if (i !== idx) return r;
        const nextDebit = diff < 0 ? Math.abs(diff) : 0;
        const nextCredit = diff > 0 ? diff : 0;
        return {
          ...r,
          debit: nextDebit,
          credit: nextCredit,
          ...(isFxMode
            ? {
                foreignDebit: nextDebit > 0 ? convertIrrToForeign(nextDebit, exchangeRate, fxDecimals) : 0,
                foreignCredit: nextCredit > 0 ? convertIrrToForeign(nextCredit, exchangeRate, fxDecimals) : 0,
              }
            : {}),
        };
      });
    });
  };

  const appendBalancedLine = () => {
    setLines((prev) => {
      const curD = sumIrr(prev.map((l) => Math.max(0, toExactIrr(l.debit))));
      const curC = sumIrr(prev.map((l) => Math.max(0, toExactIrr(l.credit))));
      const diff = curD - curC;
      const curFxD = roundCurrency(
        prev.reduce((s, l) => s + (Number.isFinite(Number(l.foreignDebit)) ? Math.max(0, Number(l.foreignDebit)) : 0), 0),
        fxDecimals
      );
      const curFxC = roundCurrency(
        prev.reduce((s, l) => s + (Number.isFinite(Number(l.foreignCredit)) ? Math.max(0, Number(l.foreignCredit)) : 0), 0),
        fxDecimals
      );
      const fxDiff = roundCurrency(curFxD - curFxC, fxDecimals);
      return [
        ...prev,
        {
          accountCode: '10202',
          accountTitle: 'بانک سامان — حساب عملیاتی و ارزی',
          description: description.trim(),
          debit: diff < 0 ? Math.abs(diff) : 0,
          credit: diff > 0 ? diff : 0,
          ...(isFxMode
            ? {
                foreignDebit: fxDiff < 0 ? Math.abs(fxDiff) : 0,
                foreignCredit: fxDiff > 0 ? fxDiff : 0,
              }
            : {}),
        },
      ];
    });
  };

  // Holoo 9.6 Form-level Keyboard Shortcuts (Insert = add line, F9/Alt+B = auto balance, Alt+S = save, Enter = next cell)
  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Insert') {
      e.preventDefault();
      appendBalancedLine();
    } else if (e.key === 'F9' || (e.altKey && (e.key.toLowerCase() === 'b' || e.code === 'KeyB'))) {
      e.preventDefault();
      e.stopPropagation();
      autoBalanceRow(lines.length - 1);
      showToast('اختلاف سند روی آخرین آرتیکل به‌صورت خودکار تراز شد.');
    } else if (e.altKey && (e.key.toLowerCase() === 's' || e.code === 'KeyS')) {
      e.preventDefault();
      if (isBalanced) {
        voucherFormRef.current?.requestSubmit();
      } else {
        showToast('پیش از ثبت سند، اختلاف بدهکار و بستانکار را با F9 تراز کنید.', 'warning');
      }
    } else if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      e.target instanceof HTMLInputElement &&
      e.target.type !== 'submit' &&
      !e.target.dataset.aiPromptInput
    ) {
      const form = voucherFormRef.current;
      if (form) {
        const focusables = Array.from(
          form.querySelectorAll<HTMLElement>(
            'input:not([disabled]):not([readonly]):not([type="hidden"]), select:not([disabled])'
          )
        );
        const curIdx = focusables.indexOf(e.target);
        if (curIdx >= 0 && curIdx < focusables.length - 1) {
          e.preventDefault();
          focusables[curIdx + 1]?.focus();
        } else if (curIdx === focusables.length - 1) {
          e.preventDefault();
          appendBalancedLine();
          window.setTimeout(() => {
            const updatedFocusables = Array.from(
              form.querySelectorAll<HTMLElement>(
                'input:not([disabled]):not([readonly]):not([type="hidden"]), select:not([disabled])'
              )
            );
            updatedFocusables[curIdx + 1]?.focus();
          }, 30);
        }
      }
    }
  };

  // Embedded Local-SLM Natural Language -> Balanced Double-Entry Voucher (100% Local & Offline)
  const handleAiGenerateVoucher = async () => {
    if (aiPrompt.trim().length < 4 || aiLoading) {
      showToast('شرح فارسی رویداد مالی را وارد کنید (مثلاً: پرداخت ۳۵ میلیون تومان اجاره انبار از بانک ملت).');
      return;
    }
    setAiLoading(true);
    setAiReasoning('');
    try {
      const data = localParseVoucher({
        text: aiPrompt.trim(),
        date,
        currencyUnit: unit,
        accounts: moeinAccounts.map((a) => ({
          code: a.code,
          title: a.title,
          category: a.category,
        })),
        parties: parties.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
        })),
      });

      const accMap = new Map(moeinAccounts.map((a) => [a.code, a]));
      const partyMap = new Map(parties.map((p) => [p.id, p]));
      const mappedLines: VoucherLine[] = data.lines.map((l) => {
        const acc = accMap.get(l.accountCode) ?? moeinAccounts[0];
        const party = l.partyId ? partyMap.get(l.partyId) : undefined;
        return {
          accountCode: acc?.code || l.accountCode,
          accountTitle: acc?.title || 'حساب معین',
          ...(party ? { partyId: party.id, partyName: party.name } : {}),
          description: l.description || data.description || aiPrompt.trim(),
          debit: Math.max(0, Math.round(Number(l.debitIrr) || 0)),
          credit: Math.max(0, Math.round(Number(l.creditIrr) || 0)),
        };
      });

      if (mappedLines.length >= 2) {
        setCurrencyCode(BASE_CURRENCY_CODE);
        setExchangeRate(1);
        setDescription(data.description || aiPrompt.trim());
        if (ALLOWED_AI_VOUCHER_TYPES.has(data.voucherType)) {
          setVoucherType(data.voucherType);
        }
        setLines(mappedLines);
        setAiReasoning(`${data.reasoning} (موتور بومی Local-SLM — بدون خروج داده از دستگاه)`);
        showToast('سند دوبل تراز به صورت ۱۰۰٪ محلی و آفلاین توسط موتور بومی Local-SLM تکمیل شد.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در تحلیل محلی متن سند.');
    } finally {
      setAiLoading(false);
    }
  };

  const openEditDraft = (v: Voucher) => {
    if (v.status === 'permanent') {
      showToast('سند دائم قابل ویرایش مستقیم نیست؛ از دکمه «صدور سند اصلاحی / معکوس» استفاده کنید.');
      return;
    }
    setViewMode('journal');
    setEditingVoucherId(v.id);
    setDate(v.date);
    setAtfNumber(String(v.voucherNumber));
    setSubNumber('1');
    setDescription(v.description);
    setVoucherType(v.voucherType);
    const vCode = normalizeCurrencyCode(v.currencyCode);
    setCurrencyCode(vCode);
    setExchangeRate(isForeignCurrency(vCode) && v.exchangeRate ? v.exchangeRate : 1);
    setLines(v.lines.map((l) => ({ ...l })));
    setAiReasoning('');
    setShowForm(true);
  };

  const handleSave = async (
    e: React.FormEvent,
    status: 'draft' | 'permanent',
    saveAndNew = false
  ) => {
    e.preventDefault();
    if (!isBalanced) {
      showToast('اختلاف بدهکار و بستانکار باید دقیقاً صفر و جمع سند بزرگ‌تر از صفر باشد.');
      return;
    }
    if (!description.trim()) {
      showToast('شرح کلی سند حسابداری را وارد کنید.');
      return;
    }
    const cleanLines: VoucherLine[] = lines.map((l) => ({
      accountCode: l.accountCode,
      accountTitle: l.accountTitle,
      ...(l.partyId ? { partyId: l.partyId } : {}),
      ...(l.partyName ? { partyName: l.partyName } : {}),
      ...(l.costCenterId ? { costCenterId: l.costCenterId } : {}),
      debit: Math.max(0, Math.round(Number(l.debit) || 0)),
      credit: Math.max(0, Math.round(Number(l.credit) || 0)),
      ...(isFxMode && (Number(l.foreignDebit) || 0) > 0
        ? { foreignDebit: roundCurrency(Number(l.foreignDebit), fxDecimals) }
        : {}),
      ...(isFxMode && (Number(l.foreignCredit) || 0) > 0
        ? { foreignCredit: roundCurrency(Number(l.foreignCredit), fxDecimals) }
        : {}),
      description: l.description.trim() || description.trim(),
    }));

    const fxPayload = isFxMode
      ? { currencyCode: normalizeCurrencyCode(currencyCode), exchangeRate }
      : { currencyCode: BASE_CURRENCY_CODE, exchangeRate: 1 };

    try {
      if (editingVoucherId) {
        await updateVoucher(editingVoucherId, {
          date,
          description,
          voucherType,
          status,
          lines: cleanLines,
          ...fxPayload,
        });
        setSelectedId(editingVoucherId);
      } else {
        const created = await createVoucher({
          date,
          description,
          voucherType,
          status,
          lines: cleanLines,
          ...(isFxMode ? fxPayload : {}),
        });
        setSelectedId(created.id);
      }

      if (saveAndNew) {
        resetComposer('general');
        setAiPrompt('');
      } else {
        setShowForm(false);
        setEditingVoucherId(null);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در ثبت سند حسابداری؛ لطفاً آرتیکل‌ها را بررسی کنید.');
    }
  };

  const handleReversePermanent = async (v: Voucher) => {
    const rev = await createReversingVoucher(v.id);
    if (rev) {
      setSelectedId(rev.id);
      showToast(
        `سند معکوس موقت #${rev.voucherNumber} برای ابطال/اصلاح سند #${v.voucherNumber} ساخته شد. می‌توانید آن را ویرایش یا دائم کنید.`
      );
    }
  };

  const handleDeleteDraft = async (v: Voucher) => {
    const snapshot = {
      date: v.date,
      description: v.description,
      voucherType: v.voucherType,
      status: 'draft' as const,
      lines: v.lines.map((l) => ({ ...l })),
      referenceId: v.referenceId,
      allowDuplicate: true,
      currencyCode: v.currencyCode,
      exchangeRate: v.exchangeRate,
    };
    const ok = await deleteVoucher(v.id);
    if (ok) {
      if (selectedId === v.id) {
        setSelectedId(null);
      }
      pushUndoAction({
        label: `حذف سند موقت #${toPersianDigits(v.voucherNumber)}`,
        detail: v.description,
        undo: async () => {
          await createVoucher(snapshot);
        },
      });
    }
  };

  const handleExportJournal = () => {
    const rows: (string | number)[][] = [];
    sortedVouchers.forEach((v) => {
      const vCur = normalizeCurrencyCode(v.currencyCode);
      const vRate = isForeignCurrency(vCur) && v.exchangeRate ? v.exchangeRate : 1;
      v.lines.forEach((l) => {
        rows.push([
          v.voucherNumber,
          v.date,
          VOUCHER_TYPE_LABELS[v.voucherType],
          v.status === 'permanent' ? 'دائم' : 'موقت',
          vCur,
          vRate,
          l.accountCode,
          l.accountTitle,
          l.partyName || '-',
          l.description,
          l.foreignDebit ?? 0,
          l.foreignCredit ?? 0,
          l.debit,
          l.credit,
        ]);
      });
    });
    exportToCsv(
      `holoo-journal-${profile.fiscalYear}.csv`,
      [
        'شماره سند',
        'تاریخ',
        'نوع سند',
        'وضعیت',
        'ارز',
        'نرخ برابری (ریال)',
        'کد حساب',
        'عنوان حساب',
        'طرف‌حساب',
        'شرح آرتیکل',
        'بدهکار ارزی',
        'بستانکار ارزی',
        'بدهکار (ریال)',
        'بستانکار (ریال)',
      ],
      rows
    );
  };

  const viewContainerRef = useRef<HTMLDivElement | null>(null);
  const {
    assessment: memoryAssessment,
    isAlertVisible: showMemoryAlert,
    dismissAlert: dismissMemoryAlert,
    resetMonitor: resetMemoryMonitor,
  } = useMemoryLeakGuard({
    componentLabel: 'دفتر روزنامه و اسناد حسابداری',
    renderedRowCount: Math.max(0, voucherVirtualList.visibleEnd - voucherVirtualList.visibleStart),
    containerRef: viewContainerRef,
  });

  const filteredVouchersSummary = useMemo(() => {
    let debit = 0;
    let credit = 0;
    let unbalancedCount = 0;
    for (const v of sortedVouchers) {
      debit += v.totalDebit;
      credit += v.totalCredit;
      if (v.totalDebit !== v.totalCredit) unbalancedCount += 1;
    }
    return {
      count: sortedVouchers.length,
      debit,
      credit,
      diff: debit - credit,
      unbalancedCount,
    };
  }, [sortedVouchers]);

  // Global keyboard-first shortcuts for VouchersView (/ search, Alt+N new voucher, ArrowUp/Down navigate)
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key.toLowerCase() === 'n' || e.code === 'KeyN')) {
        e.preventDefault();
        setViewMode('journal');
        resetComposer('general');
        setShowForm(true);
        return;
      }
      if (isEditableElement(e.target)) return;
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const input = voucherSearchWrapRef.current?.querySelector('input');
        input?.focus();
      } else if (
        viewMode === 'journal' &&
        !showForm &&
        (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
        sortedVouchers.length > 0
      ) {
        e.preventDefault();
        const idx = sortedVouchers.findIndex((v) => v.id === (selectedVoucher?.id ?? selectedId));
        const nextIdx =
          e.key === 'ArrowDown'
            ? Math.min(sortedVouchers.length - 1, idx + 1)
            : Math.max(0, idx - 1);
        const nextVoucher = sortedVouchers[nextIdx];
        if (nextVoucher) setSelectedId(nextVoucher.id);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [viewMode, showForm, sortedVouchers, selectedVoucher?.id, selectedId]);

  const handleOptimizeVouchersMemory = () => {
    voucherVirtualList.scrollToIndex(0, 'auto');
    setShowTemplateManager(false);
    resetMemoryMonitor();
    showToast('اسکرول لیست مجازی اسناد بازنشانی شد و حافظه بهینه‌سازی گردید.');
  };

  return (
    <div ref={viewContainerRef} className="space-y-5">
      <ResourcePressureBanner
        assessment={memoryAssessment}
        visible={showMemoryAlert}
        onOptimize={handleOptimizeVouchersMemory}
        optimizeLabel="بازنشانی لیست مجازی"
        onDismiss={dismissMemoryAlert}
      />
      {/* Header & Holoo Apex 9.6 Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            اسناد حسابداری، دفتر روزنامه و کارتابل اسناد (هلو ۹.۶ · F3)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            فرم استاندارد ورود سند هلو اپکس ۹.۶ با تراز خودکار (F9)، ثبت هوشمند از متن فارسی و کارتابل اسناد و حواله‌ها
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LayoutGroup id="vouchers-view-mode">
            <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setViewMode('journal')}
                className={`relative px-3 py-1.5 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  viewMode === 'journal'
                    ? 'text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {viewMode === 'journal' && (
                  <motion.span
                    layoutId="vouchers-view-mode-bg"
                    transition={FILTER_PILL_SPRING}
                    className="absolute inset-0 rounded-md bg-white dark:bg-slate-800 shadow-sm"
                  />
                )}
                <span className="relative z-10">دفتر روزنامه ({toPersianDigits(vouchers.length)})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cartable')}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  viewMode === 'cartable'
                    ? 'text-teal-800 dark:text-teal-300 font-semibold'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {viewMode === 'cartable' && (
                  <motion.span
                    layoutId="vouchers-view-mode-bg"
                    transition={FILTER_PILL_SPRING}
                    className="absolute inset-0 rounded-md bg-white dark:bg-slate-800 shadow-sm"
                  />
                )}
                <Inbox className="w-3.5 h-3.5 relative z-10" />
                <span className="relative z-10">کارتابل اسناد ({toPersianDigits(cartableTotalCount)})</span>
              </button>
            </div>
          </LayoutGroup>

          {draftCount > 0 && (
            <button
              onClick={() => finalizeAllDraftVouchers()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>دائم‌سازی ({toPersianDigits(draftCount)})</span>
            </button>
          )}
          <button
            onClick={() => renumberVouchersChronologically()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ListOrdered className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>مرتب‌سازی</span>
          </button>
          <button
            onClick={handleExportJournal}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>اکسل</span>
          </button>
          <button
            type="button"
            onClick={() => setShowRecurringModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Repeat
              className={`w-4 h-4 ${
                dueRecurringCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            />
            <span>
              اسناد تکرارشونده
              {dueRecurringCount > 0 ? ` (${toPersianDigits(dueRecurringCount)})` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setManagerInitialTemplateId(null);
              setShowTemplateManager(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <LayoutTemplate className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>مدیریت قالب‌ها</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSplitCompare(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <GitCompareArrows className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>مقایسه دو سند</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCloseChecklist(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <span>بستن دوره</span>
          </button>
          <button
            onClick={() => {
              setViewMode('journal');
              resetComposer('general');
              setShowForm(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 shadow-xs rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>ثبت سند جدید</span>
          </button>
        </div>
      </div>

      {/* Live Accounting Health Strip */}
      <AccountingHealthStrip
        className="no-print"
        activeIssue={onlyUnbalanced ? 'unbalanced' : statusFilter === 'draft' ? 'drafts' : null}
        onSelectIssue={handleHealthStripIssue}
      />

      {/* Authentic Holoo Apex 9.6 Double-Entry Voucher Composer Window */}
      {showForm && (
        <form
          ref={voucherFormRef}
          onSubmit={(e) => handleSave(e, 'permanent', false)}
          onKeyDown={handleFormKeyDown}
          className={
            zenMode
              ? 'fixed inset-0 z-40 overflow-y-auto bg-slate-50 dark:bg-slate-950 p-4 sm:p-6 no-print'
              : 'bg-white dark:bg-slate-900 border-2 border-teal-700/25 dark:border-teal-800/70 rounded-xl overflow-hidden shadow-sm no-print'
          }
        >
          <div
            className={
              zenMode
                ? 'max-w-6xl mx-auto bg-white dark:bg-slate-900 border-2 border-teal-700/35 dark:border-teal-800/80 rounded-2xl overflow-hidden shadow-2xl'
                : ''
            }
          >
          {/* Holoo 9.6 Classic Title Bar */}
          <div className="px-5 py-3 bg-slate-800 dark:bg-slate-950 text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <ClipboardList className="w-4 h-4 text-teal-400" />
              <span className="font-bold text-sm">
                {editingVoucherId
                  ? `ویرایش سند حسابداری موقت`
                  : `فرم ورود اطلاعات سند حسابداری — هلو اپکس ۹.۶`}
              </span>
              <span className="text-slate-400 hidden sm:inline">·</span>
              <span className="text-[11px] text-slate-300 hidden sm:inline font-code">
                Enter: فیلد بعدی · Insert: آرتیکل جدید · F9 / Alt+B: تراز خودکار · Alt+Z: تمرکز · Alt+S: ثبت
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZenMode((prev) => !prev)}
                title="حالت تمرکز بدون حواس‌پرتی (Alt+Z)"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  zenMode
                    ? 'bg-teal-500 text-slate-950'
                    : 'bg-slate-700 text-slate-200 hover:bg-slate-600'
                }`}
              >
                {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                <span>{zenMode ? 'خروج از تمرکز' : 'حالت تمرکز'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setZenMode(false);
                  setShowForm(false);
                  setEditingVoucherId(null);
                }}
                className="p-1 rounded-md text-slate-300 hover:bg-slate-700 cursor-pointer"
                aria-label="بستن فرم سند"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Option 3: Live Balance Ribbon (Real-time Debit/Credit Visual Progress Bar) */}
          {(() => {
            const combined = totalDebit + totalCredit;
            const debitShare = combined > 0 ? Math.min(100, Math.max(0, (totalDebit / combined) * 100)) : 50;
            const creditShare = combined > 0 ? Math.min(100, Math.max(0, 100 - debitShare)) : 50;
            const hasValues = totalDebit > 0 || totalCredit > 0;
            const perfectlyBalanced = isBalanced && totalDebit > 0;

            return (
              <div
                aria-label="نوار پیشرفت تراز سند زنده"
                className={`px-5 py-2 border-b transition-colors ${
                  perfectlyBalanced
                    ? 'bg-emerald-50/85 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70'
                    : hasValues
                      ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200/80 dark:border-amber-800/60'
                      : 'bg-slate-50/80 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-1.5">
                  <div className="flex items-center gap-2 font-code tabular-nums">
                    <span className="text-slate-600 dark:text-slate-300">
                      بدهکار:{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {formatMoney(totalDebit, unit)}
                      </strong>
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <span className="text-slate-600 dark:text-slate-300">
                      بستانکار:{' '}
                      <strong className="text-slate-900 dark:text-white">
                        {formatMoney(totalCredit, unit)}
                      </strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 font-semibold">
                    {perfectlyBalanced ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>تراز کامل آماده ثبت</span>
                      </span>
                    ) : hasValues ? (
                      <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300 font-code tabular-nums">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          اختلاف تراز: {formatMoney(Math.abs(balanceDiff), unit)} (
                          {balanceDiff > 0 ? 'کمبود بستانکار' : 'کمبود بدهکار'})
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-500 dark:text-slate-400">
                        در انتظار ورود مبالغ بدهکار و بستانکار
                      </span>
                    )}
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full overflow-hidden bg-slate-200/90 dark:bg-slate-800 flex">
                  <div
                    className={`h-full transition-all duration-300 ${
                      perfectlyBalanced
                        ? 'bg-emerald-500'
                        : hasValues
                          ? 'bg-indigo-500'
                          : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                    style={{ width: `${debitShare}%` }}
                  />
                  <div
                    className={`h-full transition-all duration-300 ${
                      perfectlyBalanced
                        ? 'bg-emerald-400'
                        : hasValues
                          ? 'bg-amber-500'
                          : 'bg-slate-300/60 dark:bg-slate-700/60'
                    }`}
                    style={{ width: `${creditShare}%` }}
                  />
                </div>
              </div>
            );
          })()}

          <div className="p-5 space-y-4">
            {/* Multi-Device Concurrent Edit Warning Banner */}
            {conflictingDevices.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                <div>
                  <div className="font-bold">هشدار ویرایش همزمان روی دستگاه دیگر</div>
                  <div className="text-[11px] mt-0.5">
                    دستگاه «{conflictingDevices.map((d) => `${d.deviceLabel} (${d.operatorName})`).join('، ')}» هم‌اکنون در حال ثبت یا ویرایش همین سند است. برای جلوگیری از تداخل شماره سند، پیش از ثبت هماهنگ کنید.
                  </div>
                </div>
              </div>
            )}

            {/* Smart AI Natural-Language-to-Voucher Bar (with Persian Voice Input) */}
            <div className="p-3 rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900/70 space-y-2">
              <div className="flex flex-col md:flex-row md:items-center gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-teal-900 dark:text-teal-200 shrink-0">
                  <Sparkles className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                  <span>ثبت هوشمند صوتی/متنی سند:</span>
                </div>
                <input
                  data-ai-prompt-input="true"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAiGenerateVoucher();
                    }
                  }}
                  placeholder="به فارسی بگویید یا بنویسید؛ مثلاً: پرداخت ۴۵ میلیون تومان اجاره انبار شادآباد از بانک ملت..."
                  className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-teal-300/80 dark:border-teal-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
                <VoiceInputButton
                  compact
                  label="ورود صوتی"
                  onTranscript={(spoken) => {
                    setAiPrompt((prev) => (prev ? `${prev} ${spoken}` : spoken));
                    showToast('متن فارسی از صدای شما دریافت شد؛ دکمه «تبدیل به سند دوبل» را بزنید.');
                  }}
                  onError={(msg) => showToast(msg)}
                />
                <button
                  type="button"
                  onClick={() => void handleAiGenerateVoucher()}
                  disabled={aiLoading}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg whitespace-nowrap shrink-0"
                >
                  {aiLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{aiLoading ? 'در حال سندزدن...' : 'تبدیل به سند دوبل'}</span>
                </button>
              </div>
              {aiReasoning && (
                <div className="text-[11px] text-teal-800 dark:text-teal-300">
                  منطق سند پیشنهادی: {aiReasoning}
                </div>
              )}
            </div>

            {/* Smart Double-Entry Accounting Voucher Templates Bar */}
            <VoucherTemplateBar
              accounts={accounts}
              parties={parties}
              costCenters={costCenters}
              vouchers={vouchers}
              unit={unit}
              date={date}
              currentVoucherType={voucherType}
              currentDescription={description}
              currentLines={lines}
              onApplyTemplate={(applied: AppliedVoucherTemplateResult, templateName: string) => {
                setCurrencyCode(BASE_CURRENCY_CODE);
                setExchangeRate(1);
                setVoucherType(applied.voucherType);
                setDescription(applied.description);
                setLines(applied.lines);
                setAiReasoning('');
                showToast(
                  applied.isBalanced
                    ? `الگوی «${templateName}» با تراز کامل (${formatMoney(applied.totalDebit, unit)}) روی سند اعمال شد.`
                    : `سرفصل‌های الگوی «${templateName}» روی سند بارگذاری شد؛ مبلغ را وارد یا با F9 تراز کنید.`
                );
              }}
              onOpenManager={(tplId) => {
                setManagerInitialTemplateId(tplId ?? null);
                setShowTemplateManager(true);
              }}
              onNotify={(msg) => showToast(msg)}
            />

            {/* Pinned Favorite Accounts One-Click Bar */}
            <PinnedAccountsBar
              accounts={accounts}
              onQuickInsertAccount={handleQuickInsertPinnedAccount}
            />

            {/* Authentic Holoo 9.6 Voucher Header Metadata Box */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-3 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-xs">
              <div className="lg:col-span-1">
                <label className="block text-[11px] text-slate-500 mb-1">شماره سند</label>
                <input
                  readOnly
                  value={editingVoucherId ? `#${toPersianDigits(vouchers.find((x) => x.id === editingVoucherId)?.voucherNumber ?? 0)}` : `#${toPersianDigits(nextVoucherNumber)}`}
                  className="w-full px-2.5 py-1.5 font-code font-bold text-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-teal-800 dark:text-teal-300"
                />
              </div>
              <div className="lg:col-span-1">
                <label className="block text-[11px] text-slate-500 mb-1">شماره عطف</label>
                <input
                  value={atfNumber}
                  onChange={(e) => setAtfNumber(e.target.value)}
                  placeholder="شماره عطف"
                  className="w-full px-2 py-1.5 font-code text-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="lg:col-span-1">
                <label className="block text-[11px] text-slate-500 mb-1">شماره فرعی</label>
                <input
                  value={subNumber}
                  onChange={(e) => setSubNumber(e.target.value)}
                  placeholder="شماره فرعی"
                  className="w-full px-2 py-1.5 font-code text-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">تاریخ سند (شمسی)</label>
                <input
                  value={date}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    setDate(nextDate);
                    if (isFxMode && /^\d{4}\/\d{2}\/\d{2}$/.test(nextDate)) {
                      const eff = getEffectiveExchangeRate(currencyCode, nextDate, exchangeRates, currencies);
                      if (eff.rateToIrr > 0) handleExchangeRateChange(eff.rateToIrr);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 font-code rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">نوع سند</label>
                <select
                  value={voucherType}
                  onChange={(e) => setVoucherType(e.target.value as VoucherType)}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {Object.entries(VOUCHER_TYPE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">ارز سند</label>
                <select
                  value={currencyCode}
                  onChange={(e) => handleCurrencyChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                >
                  {activeCurrencies.map((c) => (
                    <option key={c.id} value={c.code}>
                      {c.isBase ? `${c.code} — ریال پایه` : `${c.code} (${c.symbol})`}
                    </option>
                  ))}
                </select>
              </div>
              {isFxMode ? (
                <div className="lg:col-span-3">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] text-slate-500">نرخ برابری (ریال)</label>
                    <button
                      type="button"
                      onClick={handleRefreshDailyRate}
                      className="text-[10.5px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      نرخ روز
                    </button>
                  </div>
                  <MoneyInput
                    value={exchangeRate}
                    onValueChange={(num) => handleExchangeRateChange(num)}
                    placeholder="نرخ برابری به ریال"
                    unitLabel="ریال"
                    className="py-1.5 rounded-md border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900"
                  />
                </div>
              ) : (
                <div className="lg:col-span-3">
                  <label className="block text-[11px] text-slate-500 mb-1">توضیح و شرح کلی سند</label>
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="شرح کلی سند حسابداری..."
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              )}
              {isFxMode && (
                <div className="col-span-2 sm:col-span-4 lg:col-span-12">
                  <label className="block text-[11px] text-slate-500 mb-1">شرح کلی سند ارزی</label>
                  <input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={`مثلاً: تسویه حواله ارزی (${currencyCode}) بابت خرید نخ وارداتی`}
                    className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              )}

              {/* Option 7: Offline Smart Account & Party Suggestions from Voucher Description */}
              {description.trim().length >= 2 && (() => {
                const headerSuggestions = suggestVoucherAccountsOffline({
                  queryText: description,
                  vouchers,
                  accounts,
                  parties,
                  maxResults: 3,
                });
                if (headerSuggestions.length === 0) return null;
                return (
                  <div className="col-span-2 sm:col-span-4 lg:col-span-12 flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-indigo-700 dark:text-indigo-300 ml-1">
                      <Sparkles className="w-3 h-3 shrink-0" />
                      <span>پیشنهاد آفلاین حساب معین:</span>
                    </span>
                    {headerSuggestions.map((sug) => (
                      <button
                        key={`hdr-sug-${sug.accountCode}`}
                        type="button"
                        title={`${sug.reason} — کلیک برای درج در ردیف خالی سند`}
                        onClick={() => {
                          setLines((prev) => {
                            const targetIdx = prev.findIndex((r) => !r.accountCode);
                            if (targetIdx >= 0) {
                              return prev.map((r, i) =>
                                i === targetIdx
                                  ? {
                                      ...r,
                                      accountCode: sug.accountCode,
                                      accountTitle: sug.accountTitle,
                                      partyId: sug.partyId ?? r.partyId,
                                      partyName: sug.partyName ?? r.partyName,
                                      description: r.description || description,
                                    }
                                  : r
                              );
                            }
                            return [
                              ...prev,
                              {
                                accountCode: sug.accountCode,
                                accountTitle: sug.accountTitle,
                                partyId: sug.partyId,
                                partyName: sug.partyName,
                                description: description,
                                debit: 0,
                                credit: 0,
                              },
                            ];
                          });
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50/90 dark:bg-indigo-950/50 border border-indigo-200/80 dark:border-indigo-800/80 text-[11px] font-medium text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer"
                      >
                        <span className="font-code font-bold apex-privacy-unblur">
                          {toPersianDigits(sug.accountCode)}
                        </span>
                        <span>{sug.accountTitle}</span>
                        {sug.partyName && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            ({sug.partyName})
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* Classic Holoo 9.6 Bordered Voucher Data Grid */}
            <div className="border border-slate-300 dark:border-slate-700 rounded-lg overflow-visible">
              <div className="hidden lg:grid lg:grid-cols-12 bg-slate-100 dark:bg-slate-950 text-[11px] font-bold text-slate-600 dark:text-slate-300 border-b border-slate-300 dark:border-slate-700 rounded-t-lg">
                <div className="col-span-1 py-2 px-2 text-center border-l border-slate-200 dark:border-slate-800">
                  ردیف
                </div>
                <div className="col-span-3 py-2 px-2.5 border-l border-slate-200 dark:border-slate-800">
                  کد و عنوان حساب معین
                </div>
                <div className="col-span-2 py-2 px-2.5 border-l border-slate-200 dark:border-slate-800">
                  تفصیلی / مرکز هزینه
                </div>
                <div className="col-span-2 py-2 px-2.5 border-l border-slate-200 dark:border-slate-800">
                  شرح آرتیکل
                </div>
                <div className="col-span-2 py-2 px-2.5 text-left border-l border-slate-200 dark:border-slate-800">
                  {isFxMode ? `بدهکار (${currencyCode})` : 'بدهکار (ریال)'}
                </div>
                <div className="col-span-2 py-2 px-2.5 text-left">
                  {isFxMode ? `بستانکار (${currencyCode})` : 'بستانکار (ریال)'}
                </div>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {lines.map((line, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 lg:grid-cols-12 items-start text-xs bg-white dark:bg-slate-900 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                  >
                    {/* Row Index & Mini Actions */}
                    <div className="lg:col-span-1 p-2 flex lg:flex-col items-center justify-between lg:justify-center gap-1 lg:border-l border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30">
                      <span className="font-code font-bold text-slate-500">
                        {toPersianDigits(idx + 1)}
                      </span>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => autoBalanceRow(idx)}
                          title="تراز خودکار اختلاف روی این ردیف (F9)"
                          className="p-1 rounded text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50"
                        >
                          <Scale className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setLines((prev) => [
                              ...prev.slice(0, idx + 1),
                              { ...line },
                              ...prev.slice(idx + 1),
                            ])
                          }
                          title="کپی این ردیف"
                          className="p-1 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        {lines.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                            title="حذف ردیف"
                            className="p-1 rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Account Picker */}
                    <div className="lg:col-span-3 p-2 lg:border-l border-slate-200 dark:border-slate-800">
                      <label className="lg:hidden block text-[11px] text-slate-500 mb-1">حساب معین</label>
                      <SmartSearchCombobox
                        mode="picker"
                        compact
                        options={accountPickerOptions}
                        value={line.accountCode}
                        placeholder="کد یا نام حساب معین..."
                        onSelect={(opt) => {
                          const acc = moeinAccounts.find((a) => a.code === opt.id);
                          setLines((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? {
                                    ...r,
                                    accountCode: opt.id,
                                    accountTitle: acc?.title || opt.label,
                                  }
                                : r
                            )
                          );
                        }}
                      />
                    </div>

                    {/* Party & Cost Center */}
                    <div className="lg:col-span-2 p-2 space-y-1 lg:border-l border-slate-200 dark:border-slate-800">
                      <SmartSearchCombobox
                        mode="picker"
                        compact
                        options={partyPickerOptions}
                        value={line.partyId || ''}
                        placeholder="تفصیلی طرف‌حساب..."
                        onSelect={(opt) => {
                          const p = parties.find((x) => x.id === opt.id);
                          setLines((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, partyId: p?.id, partyName: p?.name } : r
                            )
                          );
                        }}
                      />
                      <select
                        value={line.costCenterId || ''}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, costCenterId: e.target.value || undefined } : r
                            )
                          )
                        }
                        className="w-full px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                      >
                        <option value="">بدون مرکز هزینه</option>
                        {costCenters.map((cc) => (
                          <option key={cc.id} value={cc.id}>
                            {cc.code} — {cc.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Line Description */}
                    <div className="lg:col-span-2 p-2 lg:border-l border-slate-200 dark:border-slate-800">
                      <label className="lg:hidden block text-[11px] text-slate-500 mb-1">شرح آرتیکل</label>
                      <div className="flex items-center gap-1">
                        <input
                          value={line.description}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, description: e.target.value } : r
                              )
                            )
                          }
                          onKeyDown={(e) => {
                            if (
                              idx > 0 &&
                              (e.ctrlKey || e.metaKey) &&
                              (e.key === "'" || e.code === 'Quote' || e.key.toLowerCase() === 'd')
                            ) {
                              e.preventDefault();
                              const aboveDesc = lines[idx - 1]?.description || '';
                              if (aboveDesc) {
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, description: aboveDesc } : r
                                  )
                                );
                              }
                            }
                          }}
                          placeholder={idx > 0 ? "شرح ردیف (Ctrl+' تکرار بالا)" : 'شرح ردیف سند...'}
                          className="w-full px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                          {idx > 0 && lines[idx - 1]?.description && (
                          <button
                            type="button"
                            onClick={() =>
                              setLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx ? { ...r, description: prev[idx - 1]?.description || '' } : r
                                )
                              )
                            }
                            title="تکرار شرح سطر بالا (Ctrl+')"
                            className="p-1.5 rounded border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 shrink-0 cursor-pointer"
                          >
                            <Copy className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {/* Per-line Offline Smart Account Autocomplete */}
                      {line.description.trim().length >= 2 && (() => {
                        const lineSugs = suggestVoucherAccountsOffline({
                          queryText: line.description,
                          vouchers,
                          accounts,
                          parties,
                          maxResults: 2,
                        }).filter((s) => s.accountCode !== line.accountCode);
                        if (lineSugs.length === 0) return null;
                        return (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {lineSugs.map((sug) => (
                              <button
                                key={`line-${idx}-sug-${sug.accountCode}`}
                                type="button"
                                title={sug.reason}
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((r, i) =>
                                      i === idx
                                        ? {
                                            ...r,
                                            accountCode: sug.accountCode,
                                            accountTitle: sug.accountTitle,
                                            partyId: sug.partyId ?? r.partyId,
                                            partyName: sug.partyName ?? r.partyName,
                                          }
                                        : r
                                    )
                                  )
                                }
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50/90 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/80 text-[10px] font-medium text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100 cursor-pointer"
                              >
                                <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                <span className="truncate max-w-[140px]">
                                  {toPersianDigits(sug.accountCode)} {sug.accountTitle}
                                </span>
                              </button>
                            ))}
                          </div>
                        );
                      })()}
                    </div>

                    {/* Debit */}
                    <div className="lg:col-span-2 p-2 lg:border-l border-slate-200 dark:border-slate-800">
                      <label className="lg:hidden block text-[11px] text-slate-500 mb-1">
                        {isFxMode ? `مبلغ بدهکار (${currencyCode})` : 'مبلغ بدهکار (ریال)'}
                      </label>
                      {isFxMode ? (
                        <>
                          <MoneyInput
                            value={line.foreignDebit ?? 0}
                            allowDecimal
                            onValueChange={(fVal) => {
                              setLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        foreignDebit: fVal,
                                        foreignCredit: 0,
                                        debit: convertForeignToIrr(fVal, exchangeRate),
                                        credit: 0,
                                      }
                                    : r
                                )
                              );
                            }}
                            placeholder={`بدهکار (${currencyCode})`}
                            unitLabel={currencyCode}
                            className="py-1.5 rounded border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-950"
                          />
                          <div className="text-[10px] text-slate-500 mt-0.5 font-code tabular-nums text-left">
                            {line.debit > 0 ? formatMoney(line.debit, unit) : '—'}
                          </div>
                        </>
                      ) : (
                        <MoneyInput
                          value={line.debit}
                          onValueChange={(num) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, debit: num, credit: 0 } : r
                              )
                            )
                          }
                          placeholder="مبلغ بدهکار"
                          unitLabel="ریال"
                          hint="مبلغ بدهکار به ریال"
                          className="py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      )}
                    </div>

                    {/* Credit */}
                    <div className="lg:col-span-2 p-2">
                      <label className="lg:hidden block text-[11px] text-slate-500 mb-1">
                        {isFxMode ? `مبلغ بستانکار (${currencyCode})` : 'مبلغ بستانکار (ریال)'}
                      </label>
                      {isFxMode ? (
                        <>
                          <MoneyInput
                            value={line.foreignCredit ?? 0}
                            allowDecimal
                            onValueChange={(fVal) => {
                              setLines((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        foreignCredit: fVal,
                                        foreignDebit: 0,
                                        credit: convertForeignToIrr(fVal, exchangeRate),
                                        debit: 0,
                                      }
                                    : r
                                )
                              );
                            }}
                            placeholder={`بستانکار (${currencyCode})`}
                            unitLabel={currencyCode}
                            className="py-1.5 rounded border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-950"
                          />
                          <div className="text-[10px] text-slate-500 mt-0.5 font-code tabular-nums text-left">
                            {line.credit > 0 ? formatMoney(line.credit, unit) : '—'}
                          </div>
                        </>
                      ) : (
                        <div className="flex items-center gap-1">
                          <div className="flex-1 min-w-0">
                            <MoneyInput
                              value={line.credit}
                              onValueChange={(num) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, credit: num, debit: 0 } : r
                                  )
                                )
                              }
                              placeholder="مبلغ بستانکار"
                              unitLabel="ریال"
                              hint="مبلغ بستانکار به ریال"
                              className="py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                          </div>
                          {balanceDiff !== 0 && (
                            <button
                              type="button"
                              onClick={() => autoBalanceRow(idx)}
                              title="تراز خودکار اختلاف سند روی این ردیف (F9)"
                              className="p-1.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 shrink-0 cursor-pointer"
                            >
                              <Scale className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Holoo 9.6 Classic Grid Footer Totals Bar */}
              <div className="bg-slate-100 dark:bg-slate-950 border-t-2 border-slate-300 dark:border-slate-700 px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={appendBalancedLine}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded-md hover:bg-teal-100 dark:hover:bg-teal-950"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>آرتیکل جدید (Insert)</span>
                  </button>
                  {balanceDiff !== 0 && (
                    <button
                      type="button"
                      onClick={() => autoBalanceRow(lines.length - 1)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-amber-900 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 rounded-md hover:bg-amber-200/80"
                    >
                      <Scale className="w-3.5 h-3.5" />
                      <span>تراز خودکار اختلاف (F9)</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-5">
                  {isFxMode && (
                    <span className="text-teal-800 dark:text-teal-300 font-code tabular-nums">
                      جمع ارزی: <strong>{formatForeignMoney(foreignTotalDebit, currencyCode, currencies, fxDecimals)}</strong>
                    </span>
                  )}
                  <span>
                    جمع بدهکار:{' '}
                    <strong className="font-code tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(totalDebit, unit)}
                    </strong>
                  </span>
                  <span>
                    جمع بستانکار:{' '}
                    <strong className="font-code tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(totalCredit, unit)}
                    </strong>
                  </span>
                  <span
                    className={`font-bold ${
                      isBalanced
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {isBalanced
                      ? 'تراز سند کامل است'
                      : `اختلاف تراز: ${formatMoney(Math.abs(balanceDiff), unit)}`}
                  </span>
                </div>
              </div>
            </div>

            {/* Smart Anomaly Warnings Strip */}
            {smartWarnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/70 space-y-1 text-xs">
                {smartWarnings.map((w, i) => (
                  <div
                    key={i}
                    className={`flex items-center gap-2 ${
                      w.severity === 'warning'
                        ? 'text-amber-900 dark:text-amber-200 font-medium'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>{w.message}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Smart Duplicate Entry Detector */}
            <DuplicateWarningBanner
              matches={duplicateVoucherMatches}
              unit={unit}
              entityLabel="سند"
              onInspect={(dupId) => {
                setSelectedId(dupId);
                setShowForm(false);
              }}
            />

            {/* Option 6: Offline Statistical & Human-Error Anomaly Guard */}
            {(() => {
              const offlineAlerts = detectVoucherEntryAnomalies({
                lines,
                date,
                description,
                vouchers,
                unit,
                editingVoucherId,
              });
              if (offlineAlerts.length === 0) return null;
              return (
                <div className="p-3 rounded-xl bg-amber-50/85 dark:bg-amber-950/35 border border-amber-300/80 dark:border-amber-800/80 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2 font-bold text-amber-900 dark:text-amber-200">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>نگهبان هوشمند خطای انسانی قبل از ثبت سند (آفلاین)</span>
                    </span>
                    <span className="text-[11px] font-code apex-privacy-unblur">
                      {toPersianDigits(offlineAlerts.length)} مورد
                    </span>
                  </div>
                  {offlineAlerts.map((alert) => (
                    <div
                      key={alert.id}
                      className={`px-2.5 py-1.5 rounded-lg border text-[11.5px] leading-relaxed ${
                        alert.severity === 'critical'
                          ? 'bg-rose-50/90 dark:bg-rose-950/45 border-rose-200 dark:border-rose-900/70 text-rose-900 dark:text-rose-200'
                          : alert.severity === 'warning'
                            ? 'bg-white/80 dark:bg-slate-900/60 border-amber-200/80 dark:border-amber-900/60 text-amber-950 dark:text-amber-100'
                            : 'bg-slate-50/80 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="font-bold">{alert.title}: </span>
                      <span>{alert.detail}</span>
                    </div>
                  ))}
                </div>
              );
            })()}

            {/* Amount in Words & Holoo Save Buttons */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500">
                {totalDebit > 0 && (
                  <span>
                    مبلغ به حروف:{' '}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {numberToPersianWords(totalDebit, unit)}
                    </strong>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={!isBalanced}
                  onClick={(e) => handleSave(e, 'draft', false)}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {editingVoucherId ? 'ذخیره اصلاحات (موقت)' : 'ذخیره در کارتابل موقت'}
                </button>
                {!editingVoucherId && (
                  <button
                    type="button"
                    disabled={!isBalanced}
                    onClick={(e) => handleSave(e, 'permanent', true)}
                    className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/70 disabled:opacity-50 whitespace-nowrap"
                  >
                    ثبت و سند بعدی
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!isBalanced}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>ثبت و دائم‌سازی سند</span>
                </button>
              </div>
            </div>
          </div>
          </div>
        </form>
      )}

      {/* Holoo Apex 9.6 Voucher & Dispatch Cartable View */}
      {viewMode === 'cartable' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">اسناد موقت در انتظار تأیید</div>
              <div className="text-2xl font-bold font-code tabular-nums text-amber-700 dark:text-amber-400 mt-1">
                {toPersianDigits(draftCount)} سند
              </div>
              <div className="text-[11px] text-slate-500 mt-1">قابل ویرایش، حذف یا دائم‌سازی گروهی</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">پرونده‌های وارداتی در جریان ترخیص</div>
              <div className="text-2xl font-bold font-code tabular-nums text-cyan-700 dark:text-cyan-400 mt-1">
                {toPersianDigits(pendingImports.length)} پرونده
              </div>
              <div className="text-[11px] text-slate-500 mt-1">در انتظار ثبت سند ترخیص و بهای تمام‌شده</div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500">حواله‌ها و سفارش‌های فروش باز</div>
              <div className="text-2xl font-bold font-code tabular-nums text-indigo-700 dark:text-indigo-400 mt-1">
                {toPersianDigits(pendingDispatches.length)} حواله
              </div>
              <div className="text-[11px] text-slate-500 mt-1">در انتظار توزین باسکول یا صدور فاکتور</div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {draftVouchers.length > 0 && (
                  <input
                    ref={cartableSelectAllCheckboxRef}
                    type="checkbox"
                    aria-label="انتخاب همه اسناد کارتابل"
                    aria-checked={allVisibleSelected ? 'true' : someVisibleSelected ? 'mixed' : 'false'}
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisibleVouchers}
                    className="rounded border-slate-300 dark:border-slate-600 text-teal-600 focus:ring-teal-500 cursor-pointer"
                  />
                )}
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  اسناد حسابداری موقت در کارتابل بررسی ({toPersianDigits(draftCount)})
                </h2>
              </div>
              {draftCount > 0 && (
                <button
                  type="button"
                  onClick={() => finalizeAllDraftVouchers()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>تأیید و دائم‌سازی همه اسناد کارتابل</span>
                </button>
              )}
            </div>
            {draftVouchers.length === 0 ? (
              <div className="p-8 text-center text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                کارتابل اسناد موقت پاک است؛ تمامی اسناد حسابداری بررسی و دائم‌سازی شده‌اند.
              </div>
            ) : (
              <LayoutGroup id="vouchers-cartable-drafts">
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <AnimatePresence initial={false} mode="popLayout">
                    {draftVouchers.map((v) => (
                      <motion.div
                        key={v.id}
                        layout="position"
                        layoutId={`cartable-draft-${v.id}`}
                        initial={TABLE_ROW_INITIAL}
                        animate={TABLE_ROW_ANIMATE}
                        exit={TABLE_ROW_EXIT}
                        transition={ROW_LAYOUT_TRANSITION}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedVoucherIds.has(v.id)}
                            onChange={() => toggleVoucherSelection(v.id)}
                            aria-label={`انتخاب سند شماره ${v.voucherNumber}`}
                            className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-teal-600 focus:ring-teal-500 cursor-pointer shrink-0"
                          />
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-code font-bold text-slate-900 dark:text-white">
                                سند #{toPersianDigits(v.voucherNumber)}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="font-code text-slate-500">{toPersianDigits(v.date)}</span>
                              <span className="text-slate-400">·</span>
                              <span className="text-amber-700 dark:text-amber-400 font-medium">
                                {VOUCHER_TYPE_LABELS[v.voucherType]}
                              </span>
                            </div>
                            <div className="text-slate-700 dark:text-slate-300 truncate">{v.description}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {(() => {
                            const { numberText, unitLabel } = formatMoneyParts(v.totalDebit, unit);
                            return (
                              <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white ml-2">
                                {numberText}
                                <span className="apex-currency-unit">{unitLabel}</span>
                              </span>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => openEditDraft(v)}
                            className="px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                          >
                            ویرایش
                          </button>
                          <button
                            type="button"
                            onClick={() => finalizeVoucher(v.id)}
                            className="px-3 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                          >
                            دائم‌سازی
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              </LayoutGroup>
            )}
          </div>
        </div>
      ) : (
        /* Split Layout: Voucher Register + Active Voucher Detail (Option 5: Drag-Resizable Split Pane on Desktop) */
        <div
          ref={splitContainerRef}
          className="flex flex-col xl:flex-row items-stretch gap-5 xl:gap-0"
        >
          <div
            style={{ ['--voucher-split-pct' as string]: `${voucherSplitPct}%` }}
            className="w-full xl:w-[var(--voucher-split-pct)] xl:shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col no-print"
          >
            <div ref={voucherSearchWrapRef} className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
              <FuzzyTableSearch
                options={voucherSearchOptions}
                query={search}
                onQueryChange={setSearch}
                totalCount={statusScopedVouchers.length}
                matchedCount={sortedVouchers.length}
                entityLabel="سند"
                onSelect={(opt) => {
                  setSelectedId(opt.id);
                }}
                placeholder="جستجوی فازی سند (کلید / برای فوکوس · شماره، کد معین، شرح)..."
                emptyText="سندی با این مشخصات یافت نشد."
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <LayoutGroup id="vouchers-status-filter">
                  <div className="flex items-center gap-1 text-[11px]">
                    {(
                      [
                        { id: 'all', label: `همه (${toPersianDigits(vouchers.length)})` },
                        {
                          id: 'permanent',
                          label: `دائم (${toPersianDigits(vouchers.filter((v) => v.status === 'permanent').length)})`,
                        },
                        {
                          id: 'draft',
                          label: `موقت (${toPersianDigits(vouchers.filter((v) => v.status === 'draft').length)})`,
                        },
                      ] as const
                    ).map((t) => {
                      const isActive = statusFilter === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setStatusFilter(t.id)}
                          className={`relative px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                            isActive
                              ? 'text-teal-800 dark:text-teal-300'
                              : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="vouchers-status-active-bg"
                              transition={FILTER_PILL_SPRING}
                              className="absolute inset-0 rounded-md bg-teal-50 dark:bg-teal-950/50"
                            />
                          )}
                          <span className="relative z-10">{t.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </LayoutGroup>

                {/* Unified Table Density Switcher */}
                <TableDensityToggle variant="icon-segmented" rowCount={sortedVouchers.length} />
              </div>
              <SavedSmartViewsBar
                views={voucherSavedViews}
                activeViewId={activeVoucherViewId}
                onApplyView={(view) => {
                  setActiveVoucherViewId(view.id);
                  setStatusFilter(view.filter.statusFilter);
                  setOnlyUnbalanced(view.filter.onlyUnbalanced);
                  setSearch(view.filter.search);
                  setVoucherSortField(view.filter.sortField);
                  setVoucherSortDir(view.filter.sortDir);
                }}
                onSaveCurrentView={(label) => {
                  const newView = {
                    id: `custom-v-${Date.now()}`,
                    label,
                    filter: {
                      statusFilter,
                      onlyUnbalanced,
                      search,
                      sortField: voucherSortField,
                      sortDir: voucherSortDir,
                    },
                  };
                  const next = [...voucherSavedViews, newView];
                  setVoucherSavedViews(next);
                  saveCustomSmartViews('holoo_voucher_smart_views_v1', next);
                  setActiveVoucherViewId(newView.id);
                  showToast(`نمای «${label}» ذخیره شد.`);
                }}
                onDeleteView={(viewId) => {
                  const next = voucherSavedViews.filter((v) => v.id !== viewId);
                  setVoucherSavedViews(next);
                  saveCustomSmartViews('holoo_voucher_smart_views_v1', next);
                  if (activeVoucherViewId === viewId) setActiveVoucherViewId(null);
                }}
              />
              <div className="hidden sm:flex items-center gap-1.5 text-[10px] text-slate-400 font-code">
                <Keyboard className="w-3 h-3" />
                <span>↑↓ پیمایش اسناد · / جستجو · Alt+N سند جدید</span>
              </div>

              {/* Context-Aware Bulk Action Toolbar (always rendered; Print & Delete disabled gracefully when inapplicable) */}
              <div
                data-testid="vouchers-bulk-action-toolbar"
                className={`px-2.5 py-2 rounded-lg border transition-colors flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                  selectedVouchersBulkSummary.count > 0
                    ? 'bg-teal-50/80 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800/80 text-teal-900 dark:text-teal-100'
                    : 'bg-slate-50/80 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CheckSquare
                    className={`w-3.5 h-3.5 shrink-0 ${
                      selectedVouchersBulkSummary.count > 0
                        ? 'text-teal-700 dark:text-teal-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                  <span className="font-semibold truncate">
                    {selectedVouchersBulkSummary.count > 0
                      ? selectedVouchersBulkSummary.permanentIds.length > 0 &&
                        selectedVouchersBulkSummary.draftIds.length === 0
                        ? `${toPersianDigits(selectedVouchersBulkSummary.count)} سند دائم انتخاب شد`
                        : selectedVouchersBulkSummary.permanentIds.length > 0
                          ? `${toPersianDigits(selectedVouchersBulkSummary.count)} سند (${toPersianDigits(selectedVouchersBulkSummary.draftIds.length)} موقت)`
                          : `${toPersianDigits(selectedVouchersBulkSummary.count)} سند انتخاب شد`
                      : 'عملیات گروهی (۰ سند انتخاب شده)'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {selectedVouchersBulkSummary.count > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedVoucherIds(new Set())}
                      title="لغو انتخاب همه ردیف‌ها"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                      <span>لغو</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={selectedVouchersBulkSummary.count === 0}
                    aria-disabled={selectedVouchersBulkSummary.count === 0}
                    onClick={handleBulkPrintSelected}
                    title={
                      selectedVouchersBulkSummary.count === 0
                        ? 'ابتدا حداقل یک سند را انتخاب کنید'
                        : 'چاپ اسناد انتخاب‌شده'
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 disabled:text-slate-400 disabled:cursor-not-allowed disabled:pointer-events-none font-medium transition-opacity cursor-pointer"
                  >
                    <Printer className="w-3 h-3" />
                    <span>چاپ</span>
                  </button>
                  <button
                    type="button"
                    disabled={
                      selectedVouchersBulkSummary.count === 0 ||
                      selectedVouchersBulkSummary.draftIds.length === 0
                    }
                    aria-disabled={
                      selectedVouchersBulkSummary.count === 0 ||
                      selectedVouchersBulkSummary.draftIds.length === 0
                    }
                    onClick={() => setShowBulkDeleteConfirm(true)}
                    title={
                      selectedVouchersBulkSummary.count === 0
                        ? 'ابتدا حداقل یک سند را انتخاب کنید'
                        : selectedVouchersBulkSummary.draftIds.length === 0
                          ? 'اسناد دائم قابل حذف مستقیم نیستند (تنها اسناد موقت حذف می‌شوند)'
                          : 'حذف گروهی اسناد موقت انتخاب‌شده'
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-45 disabled:border-slate-200 dark:disabled:border-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed disabled:pointer-events-none font-medium transition-opacity cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>حذف</span>
                  </button>
                </div>
              </div>

              {/* Sortable Column Headers with Leading Select-All Checkbox Column */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 shrink-0 flex items-center justify-center pl-1 border-l border-slate-200 dark:border-slate-800">
                    <input
                      ref={selectAllCheckboxRef}
                      type="checkbox"
                      aria-label="انتخاب همه اسناد فیلترشده"
                      aria-checked={allVisibleSelected ? 'true' : someVisibleSelected ? 'mixed' : 'false'}
                      checked={allVisibleSelected}
                      disabled={sortedVouchers.length === 0}
                      onChange={toggleSelectAllVisibleVouchers}
                      className="rounded border-slate-300 dark:border-slate-600 text-teal-600 focus:ring-teal-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleVoucherSortField('date')}
                    className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap ${
                      voucherSortField === 'date' ? 'text-teal-700 dark:text-teal-400 font-bold' : ''
                    }`}
                  >
                    <span>تاریخ</span>
                    {voucherSortField === 'date' ? (
                      voucherSortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-55" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleVoucherSortField('partyName')}
                    className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap ${
                      voucherSortField === 'partyName' ? 'text-teal-700 dark:text-teal-400 font-bold' : ''
                    }`}
                  >
                    <span>طرف‌حساب / شرح</span>
                    {voucherSortField === 'partyName' ? (
                      voucherSortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                    ) : (
                      <ArrowUpDown className="w-3 h-3 opacity-55" />
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => toggleVoucherSortField('totalDebit')}
                  className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer whitespace-nowrap ${
                    voucherSortField === 'totalDebit' ? 'text-teal-700 dark:text-teal-400 font-bold' : ''
                  }`}
                >
                  <span>مبلغ سند</span>
                  {voucherSortField === 'totalDebit' ? (
                    voucherSortDir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />
                  ) : (
                    <ArrowUpDown className="w-3 h-3 opacity-55" />
                  )}
                </button>
              </div>
              {onlyUnbalanced && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-[11px] text-rose-700 dark:text-rose-300">
                  <span className="font-semibold">فیلتر فعال: فقط اسناد نامتوازن</span>
                  <button
                    type="button"
                    onClick={() => setOnlyUnbalanced(false)}
                    className="font-bold hover:underline cursor-pointer"
                  >
                    حذف فیلتر
                  </button>
                </div>
              )}
            </div>

            <LayoutGroup id="vouchers-list-items">
              <div
                ref={voucherVirtualList.containerRef}
                className="max-h-[520px] overflow-y-auto scroll-pt-2 flex-1"
              >
                {voucherVirtualList.topPadding > 0 && (
                  <div
                    aria-hidden="true"
                    style={{ height: voucherVirtualList.topPadding }}
                  />
                )}
                <motion.div
                  key={voucherFilterAnimKey}
                  initial={{ opacity: 0.65 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="divide-y divide-slate-100 dark:divide-slate-800"
                >
                  <AnimatePresence mode="popLayout">
                    {(() => {
                      const visibleVouchersSlice = sortedVouchers.slice(
                        voucherVirtualList.visibleStart,
                        voucherVirtualList.visibleEnd
                      );
                      const animateVoucherRows =
                        !voucherVirtualList.isVirtualized &&
                        shouldAnimateTableLayout(visibleVouchersSlice.length);
                      return visibleVouchersSlice.map((v, sliceIdx) => {
                        const absIdx = voucherVirtualList.visibleStart + sliceIdx;
                        if (voucherVirtualList.isRowDeferred(absIdx)) {
                          return (
                            <div
                              key={v.id}
                              aria-hidden="true"
                              style={{ height: voucherVirtualList.rowHeight }}
                              className="px-4 py-3 flex flex-col justify-between bg-slate-50/40 dark:bg-slate-900/40"
                            >
                              <div className="flex items-center justify-between">
                                <div className="h-3 w-24 rounded bg-slate-200/70 dark:bg-slate-800" />
                                <div className="h-3 w-16 rounded bg-slate-200/60 dark:bg-slate-800/80" />
                              </div>
                              <div className="h-3 w-3/4 rounded bg-slate-200/60 dark:bg-slate-800/70" />
                              <div className="flex items-center justify-between">
                                <div className="h-2.5 w-28 rounded bg-slate-200/50 dark:bg-slate-800/60" />
                                <div className="h-3 w-20 rounded bg-slate-200/70 dark:bg-slate-800" />
                              </div>
                            </div>
                          );
                        }
                        const active = selectedVoucher?.id === v.id;
                        const isUnbalanced = v.totalDebit !== v.totalCredit;
                        const firstParty = v.lines.find((l) => l.partyName)?.partyName;
                        return (
                          <motion.div
                            key={v.id}
                            role="button"
                            tabIndex={0}
                            layout={animateVoucherRows ? 'position' : false}
                            layoutId={animateVoucherRows ? `voucher-item-${v.id}` : undefined}
                            initial={TABLE_ROW_INITIAL}
                            animate={TABLE_ROW_ANIMATE}
                            exit={animateVoucherRows ? TABLE_ROW_EXIT : { opacity: 0 }}
                            transition={
                              animateVoucherRows
                                ? {
                                    ...ROW_LAYOUT_TRANSITION,
                                    opacity: {
                                      duration: 0.18,
                                      delay: Math.min(sliceIdx, 10) * 0.014,
                                      ease: 'easeOut',
                                    },
                                  }
                                : { duration: 0.16, ease: 'easeOut' }
                            }
                          onClick={() => setSelectedId(v.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedId(v.id);
                            }
                          }}
                          className={`relative w-full text-right transition-colors cursor-pointer ${
                            tableDensity === 'compact' ? 'px-3.5 py-2.5' : 'p-4'
                          } ${
                            active
                              ? 'bg-teal-50/75 dark:bg-teal-950/30 ring-1 ring-inset ring-teal-500/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <div className="w-7 shrink-0 flex items-start justify-center pt-0.5 pl-1 border-l border-slate-100 dark:border-slate-800/80">
                              <input
                                type="checkbox"
                                checked={selectedVoucherIds.has(v.id)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => toggleVoucherSelection(v.id)}
                                aria-label={`انتخاب سند شماره ${v.voucherNumber}`}
                                className="rounded border-slate-300 dark:border-slate-600 text-teal-600 focus:ring-teal-500 cursor-pointer shrink-0"
                              />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-code font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                                  <RowHoverPreview
                                    content={<VoucherPreviewContent voucher={v} unit={unit} />}
                                  >
                                    <span className="underline decoration-dotted decoration-slate-300 dark:decoration-slate-600 underline-offset-4 tabular-nums">
                                      سند #{toPersianDigits(v.voucherNumber)}
                                    </span>
                                  </RowHoverPreview>
                                  {isForeignCurrency(v.currencyCode) && (
                                    <span className="text-[10.5px] font-semibold text-teal-700 dark:text-teal-400">
                                      · ارزی {v.currencyCode}
                                    </span>
                                  )}
                                  {isUnbalanced && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-sans font-bold text-rose-700 dark:text-rose-400">
                                      <AlertTriangle className="w-3 h-3 shrink-0" />
                                      <span>نامتوازن</span>
                                    </span>
                                  )}
                                </span>
                                <span className="font-code tabular-nums text-slate-500">{toPersianDigits(v.date)}</span>
                              </div>
                              <div className={`text-xs text-slate-700 dark:text-slate-300 ${tableDensity === 'compact' ? 'mt-0.5' : 'mt-1.5'}`}>
                                <InlineQuickEditCell
                                  value={v.description}
                                  disabled={v.status === 'permanent'}
                                  disabledTitle="اسناد دائم برای حفظ اصالت حسابرسی قفل هستند"
                                  placeholder="شرح سند..."
                                  inputClassName="w-full max-w-[240px]"
                                  validate={(val) => (val.length < 2 ? 'شرح سند نمی‌تواند خالی باشد' : null)}
                                  onSave={async (nextDesc) => {
                                    const prevDesc = v.description;
                                    await updateVoucher(v.id, {
                                      date: v.date,
                                      description: nextDesc,
                                      voucherType: v.voucherType,
                                      status: v.status,
                                      lines: v.lines,
                                      currencyCode: v.currencyCode,
                                      exchangeRate: v.exchangeRate,
                                    });
                                    pushUndoAction({
                                      label: `ویرایش شرح سند #${toPersianDigits(v.voucherNumber)}`,
                                      detail: nextDesc,
                                      undo: async () => {
                                        await updateVoucher(v.id, {
                                          date: v.date,
                                          description: prevDesc,
                                          voucherType: v.voucherType,
                                          status: v.status,
                                          lines: v.lines,
                                          currencyCode: v.currencyCode,
                                          exchangeRate: v.exchangeRate,
                                        });
                                      },
                                    });
                                    showToast(`شرح سند #${toPersianDigits(v.voucherNumber)} به‌روزرسانی شد.`);
                                  }}
                                />
                              </div>
                              <div className={`flex items-center justify-between text-[11px] text-slate-500 ${tableDensity === 'compact' ? 'mt-1' : 'mt-2'}`}>
                                <span className="truncate max-w-[60%] inline-flex items-center gap-1">
                                  <span>{VOUCHER_TYPE_LABELS[v.voucherType]} ·</span>
                                  <span
                                    className={`inline-flex items-center gap-1 font-medium ${
                                      v.status === 'permanent'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {v.status === 'permanent' ? (
                                      <Lock className="w-3 h-3 shrink-0" />
                                    ) : (
                                      <Clock className="w-3 h-3 shrink-0" />
                                    )}
                                    <span>{v.status === 'permanent' ? 'دائم' : 'موقت'}</span>
                                  </span>
                                  {firstParty && (
                                    <span className="text-slate-400 truncate"> · {firstParty}</span>
                                  )}
                                </span>
                                {(() => {
                                  const { numberText, unitLabel } = formatMoneyParts(v.totalDebit, unit);
                                  return (
                                    <span className="font-code tabular-nums font-semibold text-slate-900 dark:text-slate-200 text-left shrink-0">
                                      {numberText}
                                      <span className="apex-currency-unit">{unitLabel}</span>
                                      {isForeignCurrency(v.currencyCode) &&
                                        v.foreignTotalDebit !== undefined &&
                                        v.foreignTotalDebit > 0 && (
                                          <span className="block text-[10px] font-normal text-teal-700 dark:text-teal-400">
                                            {formatForeignMoney(v.foreignTotalDebit, v.currencyCode!, currencies)}
                                          </span>
                                        )}
                                    </span>
                                  );
                                })()}
                              </div>
                            </div>
                          </div>
                        </motion.div>
                      );
                    });
                  })()}
                  </AnimatePresence>
                </motion.div>
                {voucherVirtualList.bottomPadding > 0 && (
                  <div
                    aria-hidden="true"
                    style={{ height: voucherVirtualList.bottomPadding }}
                  />
                )}
              </div>
            </LayoutGroup>
            {voucherVirtualList.isVirtualized && (
              <div className="px-4 py-1.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between text-[10.5px] text-slate-500 font-code tabular-nums">
                <span>
                  نمایش ردیف {toPersianDigits(voucherVirtualList.viewportStart + 1)} تا{' '}
                  {toPersianDigits(Math.min(sortedVouchers.length, voucherVirtualList.viewportEnd))}
                  {voucherVirtualList.bufferRowCount > 0 &&
                    ` · ${toPersianDigits(voucherVirtualList.bufferRowCount)} ردیف بافر آماده`}
                </span>
                <span>از {toPersianDigits(sortedVouchers.length)} سند</span>
              </div>
            )}

            {/* Sticky Dynamic Summary Footer for Filtered Vouchers */}
            <div className="px-4 py-2.5 border-t-2 border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  جمع فیلترشده ({toPersianDigits(filteredVouchersSummary.count)} سند)
                </span>
                <span
                  className={`font-semibold ${
                    filteredVouchersSummary.diff === 0 && filteredVouchersSummary.unbalancedCount === 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {filteredVouchersSummary.diff === 0 && filteredVouchersSummary.unbalancedCount === 0
                    ? 'تراز کامل'
                    : `اختلاف: ${formatMoney(Math.abs(filteredVouchersSummary.diff), unit)}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 font-code tabular-nums text-slate-600 dark:text-slate-400">
                {(() => {
                  const deb = formatMoneyParts(filteredVouchersSummary.debit, unit);
                  const crd = formatMoneyParts(filteredVouchersSummary.credit, unit);
                  return (
                    <>
                      <span>
                        بدهکار:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {deb.numberText}
                          <span className="apex-currency-unit">{deb.unitLabel}</span>
                        </strong>
                      </span>
                      <span>
                        بستانکار:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {crd.numberText}
                          <span className="apex-currency-unit">{crd.unitLabel}</span>
                        </strong>
                      </span>
                    </>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Option 5: Drag-to-resize split divider between Voucher List and Voucher Detail */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="تغییر عرض ستون فهرست و جزئیات سند"
            title="بکشید برای تغییر عرض ستون‌ها · دوبار کلیک برای بازنشانی"
            data-resizing={isResizingSplit ? 'true' : undefined}
            onMouseDown={handleVoucherSplitResizeStart}
            onDoubleClick={handleResetVoucherSplit}
            className="hidden xl:block apex-pane-resizer mx-1.5 rounded-full no-print"
          />

          {/* Selected Voucher Detail + Accountant Actions */}
          <TableFocusWrapper
            tableKey="voucher-lines"
            title={
              selectedVoucher
                ? `آرتیکل‌های سند حسابداری شماره ${toPersianDigits(selectedVoucher.voucherNumber)}`
                : 'آرتیکل‌های سند حسابداری'
            }
            subtitle={selectedVoucher ? `تاریخ ${toPersianDigits(selectedVoucher.date)}` : undefined}
            className="flex-1 min-w-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-container"
            stickySummary={
              selectedVoucher ? (
                <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 text-[11px]">
                  <div className="flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-200">
                    <span>
                      سند {toPersianDigits(selectedVoucher.voucherNumber)} ·{' '}
                      {toPersianDigits(selectedVoucher.lines.length)} آرتیکل
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">|</span>
                    <span
                      className={
                        selectedVoucher.totalDebit === selectedVoucher.totalCredit
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {selectedVoucher.totalDebit === selectedVoucher.totalCredit
                        ? 'تراز کامل'
                        : `اختلاف: ${formatMoney(Math.abs(selectedVoucher.totalDebit - selectedVoucher.totalCredit), unit)}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-code tabular-nums text-slate-600 dark:text-slate-400">
                    {(() => {
                      const deb = formatMoneyParts(selectedVoucher.totalDebit, unit);
                      const crd = formatMoneyParts(selectedVoucher.totalCredit, unit);
                      return (
                        <>
                          <span>
                            جمع بدهکار:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {deb.numberText}
                              <span className="apex-currency-unit">{deb.unitLabel}</span>
                            </strong>
                          </span>
                          <span>
                            جمع بستانکار:{' '}
                            <strong className="text-slate-900 dark:text-white">
                              {crd.numberText}
                              <span className="apex-currency-unit">{crd.unitLabel}</span>
                            </strong>
                          </span>
                        </>
                      );
                    })()}
                  </div>
                </div>
              ) : undefined
            }
          >
            {selectedVoucher ? (
              <>
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white tabular-nums">
                        سند حسابداری شماره {toPersianDigits(selectedVoucher.voucherNumber)}
                        {isForeignCurrency(selectedVoucher.currencyCode) && (
                          <span className="mr-2 font-code text-xs font-semibold text-teal-700 dark:text-teal-400">
                            (ارزی — {selectedVoucher.currencyCode})
                          </span>
                        )}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                          selectedVoucher.status === 'permanent'
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                            : 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {selectedVoucher.status === 'permanent' ? (
                          <Lock className="w-3 h-3 shrink-0" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          {selectedVoucher.status === 'permanent' ? 'دائم و قطعی' : 'موقت'}
                        </span>
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      تاریخ {toPersianDigits(selectedVoucher.date)} · نوع:{' '}
                      {VOUCHER_TYPE_LABELS[selectedVoucher.voucherType]}
                      {isForeignCurrency(selectedVoucher.currencyCode) && selectedVoucher.exchangeRate && (
                        <>
                          {' '}
                          · نرخ برابری:{' '}
                          <span className="font-code tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                            {formatMoney(selectedVoucher.exchangeRate, unit)}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="text-xs text-slate-700 dark:text-slate-300 mt-1">
                      {selectedVoucher.description}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 no-print">
                    <button
                      type="button"
                      onClick={() => setPreviewVoucherIds([selectedVoucher.id])}
                      title="پیش‌نمایش زنده کاغذی A4/A5 با مهر وضعیت خودکار"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>پیش‌نمایش چاپ</span>
                    </button>
                    {selectedVoucher.status === 'draft' ? (
                      <>
                        <button
                          onClick={() => openEditDraft(selectedVoucher)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                          <span>ویرایش</span>
                        </button>
                        <button
                          onClick={() => handleDeleteDraft(selectedVoucher)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                        <button
                          onClick={() => finalizeVoucher(selectedVoucher.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg shadow-xs cursor-pointer whitespace-nowrap"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>دائم‌سازی</span>
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => handleReversePermanent(selectedVoucher)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>صدور سند اصلاحی / معکوس</span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="px-4 pt-3">
                  <VoucherLifecycleTimeline voucher={selectedVoucher} />
                </div>
                <div className="overflow-auto max-h-[540px] scroll-pt-2 mt-3">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-sm">
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <th className="py-2.5 px-4 whitespace-nowrap">کد معین</th>
                        <th className="py-2.5 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleDetailSortField('account')}
                            className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer ${
                              detailSortField === 'account' ? 'text-teal-700 dark:text-teal-400 font-bold' : ''
                            }`}
                          >
                            <span>عنوان حساب، طرف‌حساب و شرح</span>
                            {detailSortField === 'account' ? (
                              detailSortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-55" />
                            )}
                          </button>
                        </th>
                        <th className="py-2.5 px-4 text-left whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleDetailSortField('debit')}
                            className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer ${
                              detailSortField === 'debit' ? 'text-teal-700 dark:text-teal-400 font-bold' : ''
                            }`}
                          >
                            <span>بدهکار</span>
                            {detailSortField === 'debit' ? (
                              detailSortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-55" />
                            )}
                          </button>
                        </th>
                        <th className="py-2.5 px-4 text-left whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleDetailSortField('credit')}
                            className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer ${
                              detailSortField === 'credit' ? 'text-teal-700 dark:text-teal-400 font-bold' : ''
                            }`}
                          >
                            <span>بستانکار</span>
                            {detailSortField === 'credit' ? (
                              detailSortDir === 'asc' ? <ArrowUp className="w-3.5 h-3.5" /> : <ArrowDown className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-55" />
                            )}
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {displayedDetailLines.map(({ line: l, origIdx }, rowIdx) => {
                        const selIsFx = isForeignCurrency(selectedVoucher.currencyCode);
                        return (
                          <motion.tr
                            key={`${selectedVoucher.id}-${origIdx}-${detailSortField || 'none'}-${detailSortDir}`}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{
                              duration: 0.18,
                              delay: Math.min(rowIdx, 12) * 0.015,
                              ease: 'easeOut',
                            }}
                          >
                            <td className="py-3 px-4 font-code font-semibold text-teal-800 dark:text-teal-400">
                              <AccountQuickPeek
                                accountCode={l.accountCode}
                                onOpenLedger={(code) => onNavigate?.('reports', `ledger:${code}`)}
                              >
                                {l.accountCode}
                              </AccountQuickPeek>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {l.accountTitle}
                                {l.partyName && (
                                  <>
                                    {' '}
                                    (
                                    {l.partyId ? (
                                      <button
                                        type="button"
                                        onClick={() => setDrawerPartyId(l.partyId!)}
                                        className="text-teal-700 dark:text-teal-400 hover:underline underline-offset-2 cursor-pointer"
                                        title="مشاهده کارت حساب تفصیلی"
                                      >
                                        {l.partyName}
                                      </button>
                                    ) : (
                                      l.partyName
                                    )}
                                    )
                                  </>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">{l.description}</div>
                            </td>
                            <td className="py-3 px-4 text-left font-code tabular-nums text-slate-900 dark:text-slate-100">
                              <div>{l.debit > 0 ? formatMoney(l.debit, unit, false) : '—'}</div>
                              {selIsFx && l.foreignDebit !== undefined && l.foreignDebit > 0 && (
                                <div className="text-[10.5px] text-teal-700 dark:text-teal-400">
                                  {formatForeignNumber(l.foreignDebit, 2)} {selectedVoucher.currencyCode}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-left font-code tabular-nums text-slate-900 dark:text-slate-100">
                              <div>{l.credit > 0 ? formatMoney(l.credit, unit, false) : '—'}</div>
                              {selIsFx && l.foreignCredit !== undefined && l.foreignCredit > 0 && (
                                <div className="text-[10.5px] text-teal-700 dark:text-teal-400">
                                  {formatForeignNumber(l.foreignCredit, 2)} {selectedVoucher.currencyCode}
                                </div>
                              )}
                            </td>
                          </motion.tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-bold text-slate-900 dark:text-white">
                        <td colSpan={2} className="py-3 px-4">
                          <div>جمع کل سند ({toPersianDigits(selectedVoucher.lines.length)} آرتیکل)</div>
                          <div className="text-[11px] font-normal text-slate-500 mt-0.5">
                            به حروف: {numberToPersianWords(selectedVoucher.totalDebit, unit)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-left font-code tabular-nums">
                          {(() => {
                            const { numberText, unitLabel } = formatMoneyParts(
                              selectedVoucher.totalDebit,
                              unit
                            );
                            return (
                              <div>
                                {numberText}
                                <span className="apex-currency-unit">{unitLabel}</span>
                              </div>
                            );
                          })()}
                          {isForeignCurrency(selectedVoucher.currencyCode) &&
                            selectedVoucher.foreignTotalDebit !== undefined && (
                              <div className="text-[10.5px] text-teal-700 dark:text-teal-400">
                                {formatForeignMoney(
                                  selectedVoucher.foreignTotalDebit,
                                  selectedVoucher.currencyCode!,
                                  currencies
                                )}
                              </div>
                            )}
                        </td>
                        <td className="py-3 px-4 text-left font-code tabular-nums">
                          {(() => {
                            const { numberText, unitLabel } = formatMoneyParts(
                              selectedVoucher.totalCredit,
                              unit
                            );
                            return (
                              <div>
                                {numberText}
                                <span className="apex-currency-unit">{unitLabel}</span>
                              </div>
                            );
                          })()}
                          {isForeignCurrency(selectedVoucher.currencyCode) &&
                            selectedVoucher.foreignTotalCredit !== undefined && (
                              <div className="text-[10.5px] text-teal-700 dark:text-teal-400">
                                {formatForeignMoney(
                                  selectedVoucher.foreignTotalCredit,
                                  selectedVoucher.currencyCode!,
                                  currencies
                                )}
                              </div>
                            )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </>
            ) : (
              <div className="p-10 text-center text-sm text-slate-500">
                یک سند را از فهرست سمت راست انتخاب کنید.
              </div>
            )}
          </TableFocusWrapper>
        </div>
      )}

      {/* Live Paper Print Preview Modal with Auto Draft/Permanent Status Stamp */}
      {previewVoucherIds && previewVoucherIds.length > 0 && (
        <PrintPreviewModal
          open={Boolean(previewVoucherIds && previewVoucherIds.length > 0)}
          onClose={() => setPreviewVoucherIds(null)}
          initialMode="vouchers"
          initialVoucherIds={previewVoucherIds}
        />
      )}

      {/* Templates Manager Modal (Create, Edit, Clone, Delete & One-Click Load) */}
      {showTemplateManager && (
        <VoucherTemplatesManagerModal
          open={showTemplateManager}
          initialTemplateId={managerInitialTemplateId}
          accounts={accounts}
          parties={parties}
          costCenters={costCenters}
          unit={unit}
          date={date}
          onClose={() => {
            setShowTemplateManager(false);
            setManagerInitialTemplateId(null);
          }}
          onLoadTemplateIntoNewVoucher={(applied, templateName) => {
            setViewMode('journal');
            setEditingVoucherId(null);
            setAtfNumber('');
            setSubNumber('');
            setCurrencyCode(BASE_CURRENCY_CODE);
            setExchangeRate(1);
            setVoucherType(applied.voucherType);
            setDescription(applied.description);
            setLines(applied.lines);
            setAiReasoning('');
            setShowForm(true);
            showToast(
              applied.isBalanced
                ? `الگوی «${templateName}» با مقادیر اولیه تراز (${formatMoney(applied.totalDebit, unit)}) در سند جدید بارگذاری شد.`
                : `الگوی «${templateName}» در فرم سند جدید بارگذاری شد؛ مبالغ را تکمیل یا با F9 تراز کنید.`
            );
          }}
          onNotify={(msg) => showToast(msg)}
        />
      )}

      {/* Interactive Party Ledger Slide-over Drawer */}
      <PartyLedgerDrawer
        party={drawerParty}
        onClose={() => setDrawerPartyId(null)}
        onOpenFullReport={
          onNavigate ? (pid) => onNavigate('reports', `party-ledger:${pid}`) : undefined
        }
      />

      {/* Floating Bulk Action Bar for Selected Vouchers */}
      <AnimatePresence>
        {selectedVouchersBulkSummary.count > 0 && (
          <motion.div
            key="vouchers-bulk-bar"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', stiffness: 460, damping: 36 }}
            className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[min(94vw,800px)] rounded-2xl border border-slate-700/80 bg-slate-900/95 dark:bg-slate-950/95 text-white shadow-2xl backdrop-blur-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 no-print"
          >
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-teal-400">
                <CheckSquare className="w-4 h-4" />
                <span>{toPersianDigits(selectedVouchersBulkSummary.count)} سند انتخاب شد</span>
              </span>
              <span className="text-slate-600">|</span>
              <span className="font-code tabular-nums text-slate-200">
                جمع گردش: <strong>{formatMoney(selectedVouchersBulkSummary.debit, unit)}</strong>
              </span>
              {selectedVouchersBulkSummary.draftIds.length > 0 && (
                <>
                  <span className="text-slate-600">|</span>
                  <span className="text-amber-300 font-semibold">
                    {toPersianDigits(selectedVouchersBulkSummary.draftIds.length)} سند موقت
                  </span>
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedVouchersBulkSummary.draftIds.length > 0 && (
                <button
                  type="button"
                  disabled={bulkFinalizing}
                  onClick={() => void handleBulkFinalizeSelected()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                >
                  {bulkFinalizing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                  <span>
                    دائم‌سازی ({toPersianDigits(selectedVouchersBulkSummary.draftIds.length)} سند موقت)
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={selectedVouchersBulkSummary.count === 0}
                onClick={handleBulkPrintSelected}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>چاپ منتخب</span>
              </button>
              <button
                type="button"
                disabled={
                  selectedVouchersBulkSummary.count === 0 ||
                  selectedVouchersBulkSummary.draftIds.length === 0
                }
                title={
                  selectedVouchersBulkSummary.count === 0
                    ? 'ابتدا حداقل یک سند را انتخاب کنید'
                    : selectedVouchersBulkSummary.draftIds.length === 0
                      ? 'اسناد دائم قابل حذف مستقیم نیستند (تنها اسناد موقت حذف می‌شوند)'
                      : 'حذف گروهی اسناد موقت انتخاب‌شده'
                }
                onClick={() => setShowBulkDeleteConfirm(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>حذف منتخب</span>
              </button>
              <button
                type="button"
                onClick={handleExportSelectedVouchers}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل منتخب</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedVoucherIds(new Set())}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>لغو</span>
              </button>
            </div>
            <SelectionStatusBar
              amounts={selectedVouchersList.map((v) => v.totalDebit)}
              unit={unit}
              entityLabel="سند"
              variant="embedded-dark"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bulk Delete Confirmation Dialog */}
      <AnimatePresence>
        {showBulkDeleteConfirm && (
          <motion.div
            key="vouchers-bulk-delete-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 no-print"
            onClick={() => !bulkDeleting && setShowBulkDeleteConfirm(false)}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="bulk-delete-vouchers-title"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4 text-right"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1 flex-1 min-w-0">
                  <h3
                    id="bulk-delete-vouchers-title"
                    className="text-sm font-bold text-slate-900 dark:text-white"
                  >
                    تأیید حذف گروهی اسناد حسابداری
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-5">
                    شما{' '}
                    <strong className="text-rose-700 dark:text-rose-400 font-bold">
                      {toPersianDigits(selectedVouchersBulkSummary.count)} سند حسابداری
                    </strong>{' '}
                    را برای حذف انتخاب کرده‌اید. آیا از ادامه این عملیات اطمینان دارید؟
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-[11px] space-y-1.5 text-slate-600 dark:text-slate-300">
                <div className="flex items-center justify-between">
                  <span>تعداد کل اسناد انتخاب‌شده:</span>
                  <strong className="font-code text-slate-900 dark:text-white">
                    {toPersianDigits(selectedVouchersBulkSummary.count)} سند
                  </strong>
                </div>
                <div className="flex items-center justify-between">
                  <span>اسناد موقت قابل حذف:</span>
                  <strong className="font-code text-emerald-700 dark:text-emerald-400">
                    {toPersianDigits(selectedVouchersBulkSummary.draftIds.length)} سند
                  </strong>
                </div>
                {selectedVouchersBulkSummary.permanentIds.length > 0 && (
                  <div className="pt-1 border-t border-slate-200 dark:border-slate-800 text-amber-700 dark:text-amber-300 leading-5">
                    {toPersianDigits(selectedVouchersBulkSummary.permanentIds.length)} سند دائم در بین موارد انتخاب‌شده وجود دارد که برای حفظ اصالت دفاتر حسابرسی به‌صورت مستقیم حذف نمی‌شود.
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => setShowBulkDeleteConfirm(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={bulkDeleting || selectedVouchersBulkSummary.draftIds.length === 0}
                  onClick={() => void handleConfirmBulkDeleteSelected()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer"
                >
                  {bulkDeleting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    تأیید و حذف ({toPersianDigits(selectedVouchersBulkSummary.draftIds.length)} سند)
                  </span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <MonthEndCloseModal
        open={showCloseChecklist}
        onClose={() => setShowCloseChecklist(false)}
        onNavigate={onNavigate}
      />
      <SplitCompareModal
        open={showSplitCompare}
        mode="vouchers"
        initialLeftId={selectedVoucher?.id}
        onClose={() => setShowSplitCompare(false)}
      />
      <RecurringVouchersModal
        open={showRecurringModal}
        onClose={() => {
          setShowRecurringModal(false);
          setDueRecurringCount(countDueRecurringVouchers());
        }}
        onPosted={() => setDueRecurringCount(countDueRecurringVouchers())}
      />
    </div>
  );
};
