import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calculator,
  Camera,
  CheckCircle2,
  CheckSquare,
  Edit3,
  FileSpreadsheet,
  Landmark,
  LayoutGrid,
  Loader2,
  MessageCircle,
  MessageSquare,
  Pin,
  Plus,
  Printer,
  RotateCcw,
  Rows3,
  Rows4,
  Send,
  Sparkles,
  Square,
  Table2,
  Wallet,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { Cheque, ChequeDirection, ChequeStatus } from '../types/accounting';
import {
  calculateChequeRasGiri,
  formatMoney,
  getTodayShamsi,
  toPersianDigits,
} from '../lib/format';
import { addDaysToShamsi, diffShamsiDays, useChequeAlertPreferences } from '../lib/chequeAlerts';
import { fuzzyFilterAndRank } from '../lib/fuzzySearch';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { numberToPersianWords } from '../lib/enterpriseAccounting';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  formatChequeReminderShareMessage,
} from '../lib/apexExtensions';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { MessengerShareActions } from './MessengerShareActions';
import { SmartSearchCombobox, SmartSearchOption } from './SmartSearchCombobox';
import { FuzzyTableOption, FuzzyTableSearch } from './FuzzyTableSearch';
import { localScanDocument } from '../lib/localSmallLlm';
import {
  FILTER_PILL_SPRING,
  ROW_LAYOUT_TRANSITION,
  shouldAnimateTableLayout,
  TABLE_ROW_ANIMATE,
  TABLE_ROW_EXIT,
  TABLE_ROW_INITIAL,
} from '../lib/tableMotion';
import { useTableDensity } from '../lib/accountingUx';
import {
  applyReconciliationDecision,
  loadBankReconciliationSession,
  parseBankStatementInput,
  ReconciledBankRow,
  runBankReconciliation,
  saveBankReconciliationSession,
  SavedReconciliationDecision,
} from '../lib/bankReconciliationEngine';
import { MoneyInput } from './ui/MoneyInput';
import { ChequeCashflowCalendar } from './ChequeCashflowCalendar';
import { PartyLedgerDrawer } from './PartyLedgerDrawer';
import { TableDensityToggle } from './TableDensityToggle';
import { LiveTableTotalsBar } from './LiveTableTotalsBar';
import { CashflowSimulatorCard } from './CashflowSimulatorCard';
import { InlineQuickEditCell } from './InlineQuickEditCell';
import { BatchChequeWizardModal } from './BatchChequeWizardModal';
import { BankSmsParserModal } from './BankSmsParserModal';
import { CashShiftCloseModal } from './CashShiftCloseModal';
import {
  ChequeMaturityBucketKey,
  ChequeMaturityTimeline,
  classifyChequeMaturity,
} from './ChequeMaturityTimeline';
import { SelectionStatusBar } from './SelectionStatusBar';
import { pushUndoAction } from '../lib/undoHistory';
import {
  loadSmartSavedViews,
  saveCustomSmartViews,
  SavedSmartViewsBar,
  SmartSavedView,
} from './SavedSmartViewsBar';
import { TableFocusWrapper } from './TableFocusWrapper';
import { usePinnedRows } from '../hooks/usePinnedRows';

const CHEQUE_STATUS_LABELS: Record<ChequeStatus, string> = {
  in_box: 'نزد صندوق',
  deposited: 'واگذار به بانک',
  endorsed: 'خرج‌شده (واگذار به غیر)',
  cleared: 'پاس / وصول‌شده',
  bounced: 'برگشتی',
  cancelled: 'ابطال‌شده',
};

interface TreasuryViewProps {
  initialIntent?: string;
  clearIntent?: () => void;
}

export const TreasuryView: React.FC<TreasuryViewProps> = ({ initialIntent, clearIntent }) => {
  const {
    cheques,
    parties,
    accounts,
    vouchers,
    trialBalance,
    profile,
    addCheque,
    updateCheque,
    updateChequeStatus,
    recordQuickTreasury,
    recordBankTransfer,
    createVoucher,
    showToast,
  } = useAccounting();
  const unit = profile.currencyUnit;
  const { prefs: alertPrefs } = useChequeAlertPreferences();

  const [tab, setTab] = useState<
    'cheques' | 'calendar' | 'quick' | 'transfer' | 'rasgiri' | 'reconciliation' | 'cheque-print'
  >('cheques');
  const [showAddCheque, setShowAddCheque] = useState(false);
  const [chequeViewMode, setChequeViewMode] = useState<'table' | 'cards'>(() => {
    try {
      return localStorage.getItem('apex_cheques_view_v1') === 'cards' ? 'cards' : 'table';
    } catch {
      return 'table';
    }
  });
  const setPersistedChequeViewMode = (mode: 'table' | 'cards') => {
    setChequeViewMode(mode);
    try {
      localStorage.setItem('apex_cheques_view_v1', mode);
    } catch {
      // ignore storage quota errors
    }
  };
  const [selectedChequeIds, setSelectedChequeIds] = useState<Set<string>>(() => new Set());
  const [showBatchChequeModal, setShowBatchChequeModal] = useState(false);
  const [maturityBucket, setMaturityBucket] = useState<ChequeMaturityBucketKey>('all');
  const [drawerPartyId, setDrawerPartyId] = useState<string | null>(null);
  const drawerParty = useMemo(
    () => (drawerPartyId ? parties.find((p) => p.id === drawerPartyId) ?? null : null),
    [parties, drawerPartyId]
  );

  // Bank Reconciliation state
  const [reconBankCode, setReconBankCode] = useState('10201');
  const [bankCsvText, setBankCsvText] = useState(
    '1405/08/18,واریز تسویه فاکتور فروش نخ,12500000000,0\n1405/08/22,کارمزد صدور ضمانت‌نامه و حواله ساتنا,0,18500000\n1405/08/25,سود سپرده کوتاه‌مدت ماهانه,42000000,0'
  );
  const [reconDecisions, setReconDecisions] = useState<Record<string, SavedReconciliationDecision>>(
    () => loadBankReconciliationSession('10201')
  );
  const [reconCandidateSelection, setReconCandidateSelection] = useState<Record<string, string>>({});

  useEffect(() => {
    setReconDecisions(loadBankReconciliationSession(reconBankCode));
  }, [reconBankCode]);

  // Calibrated Sayadi Cheque Physical Print state
  const [printChequeId, setPrintChequeId] = useState<string>('');
  const [printOffsetXmm, setPrintOffsetXmm] = useState<number>(0);
  const [printOffsetYmm, setPrintOffsetYmm] = useState<number>(0);
  const [printNationalId, setPrintNationalId] = useState<string>('14008912345');
  const [dirFilter, setDirFilter] = useState<'all' | ChequeDirection>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ChequeStatus>('all');
  const [onlyNeedsActionCheques, setOnlyNeedsActionCheques] = useState(false);
  const [minChequeAmount, setMinChequeAmount] = useState(0);
  const [activeChequeViewId, setActiveChequeViewId] = useState<string | null>('ch-all');
  const [chequeSavedViews, setChequeSavedViews] = useState<
    SmartSavedView<{
      dirFilter: 'all' | ChequeDirection;
      statusFilter: 'all' | ChequeStatus;
      onlyNeedsAction: boolean;
      minAmount: number;
      search: string;
    }>[]
  >(() =>
    loadSmartSavedViews('holoo_cheque_smart_views_v1', [
      {
        id: 'ch-all',
        label: 'همه چک‌ها',
        filter: { dirFilter: 'all', statusFilter: 'all', onlyNeedsAction: false, minAmount: 0, search: '' },
        builtIn: true,
      },
      {
        id: 'ch-urgent',
        label: 'نیازمند اقدام',
        filter: { dirFilter: 'all', statusFilter: 'all', onlyNeedsAction: true, minAmount: 0, search: '' },
        builtIn: true,
      },
      {
        id: 'ch-rec-box',
        label: 'دریافتی نزد صندوق',
        filter: { dirFilter: 'receivable', statusFilter: 'in_box', onlyNeedsAction: false, minAmount: 0, search: '' },
        builtIn: true,
      },
      {
        id: 'ch-high-val',
        label: 'بالای ۵۰ میلیون تومان',
        filter: { dirFilter: 'all', statusFilter: 'all', onlyNeedsAction: false, minAmount: 500_000_000, search: '' },
        builtIn: true,
      },
    ])
  );
  const [tableDensity] = useTableDensity();
  const [chequeSearch, setChequeSearch] = useState('');
  const [highlightedChequeId, setHighlightedChequeId] = useState<string | null>(null);
  const [showSmsParserModal, setShowSmsParserModal] = useState(false);
  const [showShiftCloseModal, setShowShiftCloseModal] = useState(false);

  // Cash & Bank Moein Accounts
  const treasuryAccounts = useMemo(
    () =>
      accounts
        .filter((a) => a.level === 'moein' && (a.code.startsWith('101') || a.code.startsWith('102')))
        .sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const bankAccounts = useMemo(
    () => treasuryAccounts.filter((a) => a.code.startsWith('102')),
    [treasuryAccounts]
  );

  const accountBalanceMap = useMemo(() => {
    const map = new Map<string, number>();
    trialBalance.forEach((r) => map.set(r.accountCode, r.balanceDebit - r.balanceCredit));
    return map;
  }, [trialBalance]);

  // Global Fuzzy Search options for Cheques
  const chequeSearchOptions: FuzzyTableOption[] = useMemo(
    () =>
      cheques.map((c) => ({
        id: c.id,
        code: toPersianDigits(c.sayadiId),
        label: `${c.partyName} — ${c.direction === 'receivable' ? 'دریافتی' : 'پرداختی'} (${CHEQUE_STATUS_LABELS[c.status]})`,
        sublabel: `سریال ${c.serial} · ${c.bankName} · سررسید ${toPersianDigits(c.dueDate)}`,
        meta: formatMoney(c.amount, unit),
        metaTone:
          c.status === 'cleared'
            ? 'positive'
            : c.status === 'bounced' || c.status === 'cancelled'
              ? 'negative'
              : 'warning',
        keywords: `${c.sayadiId} ${c.serial} ${c.partyName} ${c.bankName} ${c.dueDate} ${c.amount} ${CHEQUE_STATUS_LABELS[c.status]} ${c.notes || ''}`,
      })),
    [cheques, unit]
  );

  const partyOptions: SmartSearchOption[] = useMemo(
    () =>
      parties.map((p) => ({
        id: p.id,
        code: p.code,
        label: p.name,
        sublabel: p.phone || p.nationalId || 'طرف‌حساب شرکتی',
        keywords: `${p.code} ${p.name} ${p.phone ?? ''} ${p.nationalId ?? ''}`,
      })),
    [parties]
  );

  const treasuryAccountOptions: SmartSearchOption[] = useMemo(
    () =>
      treasuryAccounts.map((acc) => ({
        id: acc.code,
        code: acc.code,
        label: acc.title,
        meta: formatMoney(accountBalanceMap.get(acc.code) ?? 0, unit),
        metaTone: (accountBalanceMap.get(acc.code) ?? 0) < 0 ? 'negative' : 'positive',
        keywords: `${acc.code} ${acc.title}`,
      })),
    [treasuryAccounts, accountBalanceMap, unit]
  );

  // Add Cheque state (no pre-filled sample values)
  const [direction, setDirection] = useState<ChequeDirection>('receivable');
  const [sayadiId, setSayadiId] = useState('');
  const [serial, setSerial] = useState('');
  const [partyId, setPartyId] = useState(parties[0]?.id ?? '');
  const [bankName, setBankName] = useState('');
  const [branch, setBranch] = useState('');
  const [amount, setAmount] = useState(0);
  const [issueDate, setIssueDate] = useState(getTodayShamsi());
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [scanningChequeOcr, setScanningChequeOcr] = useState(false);
  const [scanningSlipOcr, setScanningSlipOcr] = useState(false);

  const matchPartyByName = (hint?: string) => {
    if (!hint || !hint.trim()) return '';
    const ranked = fuzzyFilterAndRank(parties, hint, (p) => [
      { text: p.name, weight: 1.4 },
      { text: p.code, weight: 1.2 },
      { text: p.nationalId, weight: 1.0 },
    ]);
    return ranked[0]?.item.id || '';
  };

  const handleOcrScanCheque = (file: File) => {
    setScanningChequeOcr(true);
    try {
      const data = localScanDocument({
        documentType: 'cheque',
        fileName: file.name,
        currencyUnit: unit,
      });
      if (data.sayadiId) setSayadiId(String(data.sayadiId));
      if (data.serialNumber) setSerial(String(data.serialNumber));
      if (data.bankName) setBankName(String(data.bankName));
      if (data.branchName) setBranch(String(data.branchName));
      if (Number(data.amountIrr) > 0) setAmount(Math.round(Number(data.amountIrr)));
      if (data.dueDate) setDueDate(String(data.dueDate));
      if (data.issueDate) setIssueDate(String(data.issueDate));
      if (data.description) setNotes(String(data.description));
      const matchedParty = matchPartyByName(data.partyName);
      if (matchedParty) setPartyId(matchedParty);
      showToast('چک صیادی به صورت ۱۰۰٪ محلی تحلیل شد (بدون ارسال تصویر به سرویس ابری).');
    } catch {
      showToast('خطا در خواندن محلی فایل چک.');
    } finally {
      setScanningChequeOcr(false);
    }
  };

  const handleOcrScanBankSlip = (file: File) => {
    setScanningSlipOcr(true);
    try {
      const data = localScanDocument({
        documentType: 'bank_slip',
        fileName: file.name,
        currencyUnit: unit,
      });
      if (Number(data.amountIrr) > 0) setTxAmount(Math.round(Number(data.amountIrr)));
      if (data.issueDate || data.dueDate) setTxDate(String(data.issueDate || data.dueDate));
      const refPart = data.trackingCode ? ` (رهگیری ${data.trackingCode})` : '';
      if (data.description || data.bankName) {
        setTxDesc(`${data.description || `حواله ${data.bankName || 'بانکی'}`}${refPart}`);
      }
      const matchedParty = matchPartyByName(data.partyName);
      if (matchedParty) setTxPartyId(matchedParty);
      showToast('فیش واریزی به صورت ۱۰۰٪ محلی تحلیل شد (بدون خروج داده از دستگاه).');
    } catch {
      showToast('خطا در خواندن محلی فایل فیش بانکی.');
    } finally {
      setScanningSlipOcr(false);
    }
  };

  // Edit Cheque modal
  const [editingCheque, setEditingCheque] = useState<Cheque | null>(null);
  const [editBankName, setEditBankName] = useState('');
  const [editBranch, setEditBranch] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // Status Transition Modal (cleared / endorsed / revert from cleared)
  const [pendingTransition, setPendingTransition] = useState<{
    cheque: Cheque;
    targetStatus: ChequeStatus;
  } | null>(null);
  const [transitionBankCode, setTransitionBankCode] = useState('10201');
  const [transitionEndorsePartyId, setTransitionEndorsePartyId] = useState(parties[0]?.id ?? '');

  // Quick Receipt / Payment state
  const [txDir, setTxDir] = useState<'receipt' | 'payment'>('receipt');
  const [txAccountCode, setTxAccountCode] = useState(treasuryAccounts[0]?.code ?? '10201');
  const [txPartyId, setTxPartyId] = useState(parties[0]?.id ?? '');
  const [txAmount, setTxAmount] = useState(0);
  const [txDate, setTxDate] = useState(getTodayShamsi());
  const [txDesc, setTxDesc] = useState('');

  // Bank/Cash Transfer state
  const [fromAccountCode, setFromAccountCode] = useState(treasuryAccounts[0]?.code ?? '10101');
  const [toAccountCode, setToAccountCode] = useState(
    treasuryAccounts[1]?.code ?? treasuryAccounts[0]?.code ?? '10201'
  );
  const [transferAmount, setTransferAmount] = useState(0);
  const [transferDate, setTransferDate] = useState(getTodayShamsi());
  const [transferDesc, setTransferDesc] = useState('');

  // Ras-Giri
  const [baseDate, setBaseDate] = useState(getTodayShamsi());
  const [rasItems, setRasItems] = useState<{ amount: number; dueDate: string }[]>([
    { amount: 0, dueDate: '' },
    { amount: 0, dueDate: '' },
  ]);

  useEffect(() => {
    if (!initialIntent) return;
    if (initialIntent.startsWith('cheque:')) {
      const targetId = initialIntent.slice('cheque:'.length);
      setTab('cheques');
      setDirFilter('all');
      setStatusFilter('all');
      setChequeSearch('');
      setHighlightedChequeId(targetId);
    } else if (initialIntent === 'cheques') {
      setTab('cheques');
    } else if (initialIntent === 'calendar') {
      setTab('calendar');
    } else if (initialIntent === 'needs-action') {
      setTab('cheques');
      setDirFilter('all');
      setStatusFilter('all');
      setOnlyNeedsActionCheques(true);
    } else if (initialIntent === 'new-cheque') {
      setTab('cheques');
      setShowAddCheque(true);
    } else if (initialIntent === 'quick') {
      setTab('quick');
    } else if (initialIntent === 'transfer') {
      setTab('transfer');
    } else if (initialIntent === 'rasgiri') {
      setTab('rasgiri');
    } else if (initialIntent === 'reconciliation') {
      setTab('reconciliation');
    } else if (initialIntent === 'cheque-print') {
      setTab('cheque-print');
    }
    clearIntent?.();
  }, [initialIntent, clearIntent]);

  useEffect(() => {
    if (!txAccountCode && treasuryAccounts.length > 0) {
      setTxAccountCode(treasuryAccounts[0].code);
    }
  }, [treasuryAccounts, txAccountCode]);

  const rasResult = useMemo(
    () => calculateChequeRasGiri(rasItems, baseDate),
    [rasItems, baseDate]
  );

  // Bank Reconciliation Engine (deterministic matching + duplicates + bank-vs-book variance + explicit review)
  const reconReport = useMemo(() => {
    const statementLines = parseBankStatementInput(bankCsvText);
    return runBankReconciliation({
      bankAccountCode: reconBankCode,
      statementLines,
      vouchers,
      priorDecisions: reconDecisions,
    });
  }, [bankCsvText, reconBankCode, vouchers, reconDecisions]);

  const handleReconDecision = (
    row: ReconciledBankRow,
    status: 'confirmed' | 'rejected' | 'adjusted',
    linkedVoucherId?: string,
    linkedVoucherNumber?: number,
    note?: string
  ) => {
    const next = applyReconciliationDecision(reconDecisions, {
      statementRowId: row.statementLine.id,
      reviewStatus: status,
      linkedVoucherId,
      linkedVoucherNumber,
      reviewedBy: profile.displayName || 'مسئول خزانه‌داری',
      reviewNote: note,
    });
    setReconDecisions(next);
    saveBankReconciliationSession(reconBankCode, next);
    showToast(
      status === 'confirmed'
        ? `تطبیق ردیف #${toPersianDigits(row.statementLine.rowIndex)} با سند تأیید و ثبت شد.`
        : status === 'rejected'
          ? `تطبیق پیشنهادی ردیف #${toPersianDigits(row.statementLine.rowIndex)} رد شد.`
          : `سند مغایرت ردیف #${toPersianDigits(row.statementLine.rowIndex)} ثبت و وضعیت به‌روزرسانی شد.`
    );
  };

  const handlePostBankAdjustment = async (row: ReconciledBankRow) => {
    const bankAcc = accounts.find((a) => a.code === reconBankCode);
    const bankTitle = bankAcc?.title || 'حساب بانکی شرکت';
    const { date, description: desc, depositIrr: deposit, withdrawalIrr: withdrawal } =
      row.statementLine;
    let createdVoucherId: string | undefined;
    if (withdrawal > 0) {
      const created = await createVoucher({
        date,
        description: `سند مغایرت‌گیری بانکی (کارمزد/برداشت): ${desc}`,
        voucherType: 'treasury',
        status: 'permanent',
        lines: [
          {
            accountCode: '80901',
            accountTitle: 'زیان تسعیر ارز و کارمزد خدمات بانکی',
            description: desc,
            debit: withdrawal,
            credit: 0,
          },
          {
            accountCode: reconBankCode,
            accountTitle: bankTitle,
            description: `برداشت بانکی — ${desc}`,
            debit: 0,
            credit: withdrawal,
          },
        ],
      });
      createdVoucherId = created?.id;
    } else if (deposit > 0) {
      const created = await createVoucher({
        date,
        description: `سند مغایرت‌گیری بانکی (سود/واریزی): ${desc}`,
        voucherType: 'treasury',
        status: 'permanent',
        lines: [
          {
            accountCode: reconBankCode,
            accountTitle: bankTitle,
            description: desc,
            debit: deposit,
            credit: 0,
          },
          {
            accountCode: '60301',
            accountTitle: 'اضافی انبارگردانی و درآمدهای متفرقه',
            description: `درآمد بانکی — ${desc}`,
            debit: 0,
            credit: deposit,
          },
        ],
      });
      createdVoucherId = created?.id;
    }
    handleReconDecision(row, 'adjusted', createdVoucherId, undefined, 'ثبت سند مغایرت بانکی');
  };

  const selectedPrintCheque = useMemo(() => {
    const target = cheques.find((c) => c.id === printChequeId);
    return target || cheques.find((c) => c.direction === 'payable') || cheques[0] || null;
  }, [cheques, printChequeId]);

  const scopedCheques = useMemo(
    () =>
      cheques.filter((c) => {
        if (dirFilter !== 'all' && c.direction !== dirFilter) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        return true;
      }),
    [cheques, dirFilter, statusFilter]
  );

  const debouncedChequeSearch = useDebouncedValue(chequeSearch, 90);

  const isChequeNeedsAction = (c: Cheque): boolean => {
    if (c.status === 'bounced') return true;
    if (c.status === 'in_box' || c.status === 'deposited') {
      const days = diffShamsiDays(c.dueDate);
      return days !== null && days <= alertPrefs.leadDays;
    }
    return false;
  };

  const needsActionChequesCount = useMemo(
    () => scopedCheques.filter((c) => isChequeNeedsAction(c)).length,
    [scopedCheques, alertPrefs.leadDays]
  );

  const pinnedCheques = usePinnedRows('treasury-cheques');

  const filteredCheques = useMemo(() => {
    const ranked = fuzzyFilterAndRank(scopedCheques, debouncedChequeSearch, (c) => [
      { text: c.sayadiId, weight: 1.45 },
      { text: c.serial, weight: 1.3 },
      { text: c.partyName, weight: 1.25 },
      { text: c.bankName, weight: 1.0 },
      { text: c.dueDate, weight: 1.05 },
      { text: String(c.amount), weight: 0.9 },
      { text: CHEQUE_STATUS_LABELS[c.status], weight: 0.85 },
      { text: c.notes, weight: 0.8 },
    ]);
    const list = ranked.map((r) => r.item).filter((c) => {
      if (onlyNeedsActionCheques && !isChequeNeedsAction(c)) return false;
      if (minChequeAmount > 0 && c.amount < minChequeAmount) return false;
      if (maturityBucket !== 'all' && classifyChequeMaturity(c) !== maturityBucket) return false;
      return true;
    });
    return pinnedCheques.sortWithPinnedFirst(list, (c) => c.id);
  }, [
    scopedCheques,
    debouncedChequeSearch,
    onlyNeedsActionCheques,
    minChequeAmount,
    maturityBucket,
    alertPrefs.leadDays,
    pinnedCheques.sortWithPinnedFirst,
  ]);

  const selectableCheques = useMemo(
    () => filteredCheques.filter((c) => c.status === 'in_box' || c.status === 'deposited'),
    [filteredCheques]
  );

  const selectedChequesList = useMemo(
    () => cheques.filter((c) => selectedChequeIds.has(c.id)),
    [cheques, selectedChequeIds]
  );

  const toggleChequeSelection = (id: string) => {
    setSelectedChequeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllSelectableCheques = () => {
    if (
      selectableCheques.length > 0 &&
      selectableCheques.every((c) => selectedChequeIds.has(c.id))
    ) {
      setSelectedChequeIds(new Set());
    } else {
      setSelectedChequeIds(new Set(selectableCheques.map((c) => c.id)));
    }
  };

  const filteredChequesSummary = useMemo(() => {
    let receivableTotal = 0;
    let payableTotal = 0;
    let activeCount = 0;
    for (const c of filteredCheques) {
      if (c.status === 'cancelled') continue;
      activeCount += 1;
      if (c.direction === 'receivable') receivableTotal += c.amount;
      else payableTotal += c.amount;
    }
    return {
      activeCount,
      receivableTotal,
      payableTotal,
      netTotal: receivableTotal - payableTotal,
    };
  }, [filteredCheques]);

  const handleCreateCheque = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sayadiId.trim().length < 6 || !serial.trim() || amount <= 0) {
      showToast('شناسه صیادی، شماره سریال و مبلغ معتبر چک را وارد کنید.');
      return;
    }
    const p = parties.find((x) => x.id === partyId);
    if (!p) {
      showToast('لطفاً طرف‌حساب را انتخاب کنید.');
      return;
    }
    await addCheque({
      sayadiId: sayadiId.trim(),
      serial: serial.trim(),
      direction,
      partyId: p.id,
      partyName: p.name,
      bankName,
      branch,
      amount,
      issueDate,
      dueDate,
      status: 'in_box',
      notes: notes.trim() || undefined,
    });
    setSayadiId('');
    setSerial('');
    setNotes('');
    setShowAddCheque(false);
  };

  const openEditCheque = (ch: Cheque) => {
    setEditingCheque(ch);
    setEditBankName(ch.bankName);
    setEditBranch(ch.branch ?? '');
    setEditDueDate(ch.dueDate);
    setEditNotes(ch.notes ?? '');
  };

  const handleSaveChequeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCheque) return;
    await updateCheque(editingCheque.id, {
      bankName: editBankName.trim() || editingCheque.bankName,
      branch: editBranch.trim() || undefined,
      dueDate: editDueDate.trim() || editingCheque.dueDate,
      notes: editNotes.trim() || undefined,
    });
    setEditingCheque(null);
  };

  const handleStatusSelectChange = async (ch: Cheque, nextStatus: ChequeStatus) => {
    if (nextStatus === ch.status) return;
    if (nextStatus === 'endorsed') {
      if (ch.direction !== 'receivable') {
        showToast('تنها چک‌های دریافتی قابل خرج کردن (واگذاری به غیر) هستند.');
        return;
      }
      setTransitionEndorsePartyId(parties.find((p) => p.id !== ch.partyId)?.id ?? parties[0]?.id ?? '');
      setPendingTransition({ cheque: ch, targetStatus: 'endorsed' });
      return;
    }
    if (nextStatus === 'cleared' || (ch.status === 'cleared' && nextStatus === 'in_box')) {
      setTransitionBankCode(bankAccounts[0]?.code ?? '10201');
      setPendingTransition({ cheque: ch, targetStatus: nextStatus });
      return;
    }
    await updateChequeStatus(ch.id, nextStatus);
  };

  const confirmPendingTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingTransition) return;
    const { cheque, targetStatus } = pendingTransition;
    if (targetStatus === 'endorsed') {
      if (!transitionEndorsePartyId) {
        showToast('طرف‌حساب دریافت‌کننده چک خرج‌شده را انتخاب کنید.');
        return;
      }
      await updateChequeStatus(cheque.id, 'endorsed', {
        endorsePartyId: transitionEndorsePartyId,
      });
    } else {
      await updateChequeStatus(cheque.id, targetStatus, {
        bankAccountCode: transitionBankCode,
      });
    }
    setPendingTransition(null);
  };

  const handleQuickTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txAmount <= 0 || !txDesc.trim() || !txAccountCode) {
      showToast('حساب خزانه، مبلغ و شرح دریافت/پرداخت را وارد کنید.');
      return;
    }
    await recordQuickTreasury({
      direction: txDir,
      accountCode: txAccountCode,
      partyId: txPartyId,
      amount: txAmount,
      date: txDate,
      description: txDesc.trim(),
    });
    setTxDesc('');
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromAccountCode || !toAccountCode || fromAccountCode === toAccountCode) {
      showToast('حساب مبدأ و مقصد انتقال باید متفاوت باشند.');
      return;
    }
    if (transferAmount <= 0) {
      showToast('مبلغ انتقال باید بزرگ‌تر از صفر باشد.');
      return;
    }
    await recordBankTransfer({
      fromAccountCode,
      toAccountCode,
      amount: transferAmount,
      date: transferDate,
      description: transferDesc.trim() || 'انتقال وجه بین حساب‌های خزانه',
    });
    setTransferDesc('');
  };

  const receivableTotal = cheques
    .filter((c) => c.direction === 'receivable' && c.status !== 'cleared' && c.status !== 'cancelled')
    .reduce((s, c) => s + c.amount, 0);
  const payableTotal = cheques
    .filter((c) => c.direction === 'payable' && c.status !== 'cleared' && c.status !== 'cancelled')
    .reduce((s, c) => s + c.amount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            خزانه‌داری، چک صیادی، بانک و راس‌گیری (F7)
          </h1>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-2">
            <span>
              چک‌های دریافتنی در جریان:{' '}
              <strong className="font-code tabular-nums text-emerald-700 dark:text-emerald-400">
                {formatMoney(receivableTotal, unit)}
              </strong>
            </span>
            <span>·</span>
            <span>
              چک‌های پرداختنی در جریان:{' '}
              <strong className="font-code tabular-nums text-rose-700 dark:text-rose-400">
                {formatMoney(payableTotal, unit)}
              </strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 mt-2.5">
            <button
              type="button"
              onClick={() => setShowSmsParserModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/60 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>تبدیل پیامک بانکی به سند</span>
            </button>
            <button
              type="button"
              onClick={() => setShowShiftCloseModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Wallet className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>بستن شیفت و گزارش Z صندوق</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <LayoutGroup id="treasury-main-tabs">
            {[
              { id: 'cheques', label: 'مدیریت چک صیادی' },
              { id: 'calendar', label: 'تقویم نقدینگی چک‌ها' },
              { id: 'quick', label: 'دریافت و پرداخت سریع' },
              { id: 'transfer', label: 'انتقال بین بانکی' },
              { id: 'rasgiri', label: 'راس‌گیری چک' },
              { id: 'reconciliation', label: 'مغایرت‌گیری بانکی' },
              { id: 'cheque-print', label: 'چاپ چک صیادی' },
            ].map((t) => {
              const isActive = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id as typeof tab)}
                  className={`relative px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                    isActive
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="treasury-active-tab-bg"
                      transition={FILTER_PILL_SPRING}
                      className="absolute inset-0 rounded-md bg-white dark:bg-slate-800 shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </LayoutGroup>
        </div>
      </div>

      {/* Live Cash & Bank Balances Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {treasuryAccounts.map((acc) => {
          const bal = accountBalanceMap.get(acc.code) ?? 0;
          return (
            <div
              key={acc.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate">{acc.title}</span>
                <span className="font-code text-teal-700 dark:text-teal-400">{acc.code}</span>
              </div>
              <div
                className={`mt-1.5 text-sm font-bold font-code tabular-nums ${
                  bal < 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {formatMoney(bal, unit)}
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive 30/60-Day What-If Cashflow Liquidity Simulator */}
      <CashflowSimulatorCard />

      {tab === 'calendar' && (
        <ChequeCashflowCalendar
          onOpenParty={(pid) => setDrawerPartyId(pid)}
          onQuickStatusChange={(ch, next) => void handleStatusSelectChange(ch, next)}
        />
      )}

      {tab === 'cheques' && (
        <div className="space-y-4">
          {/* Visual Cheque Maturity Timeline Gauge */}
          <ChequeMaturityTimeline
            cheques={scopedCheques}
            unit={unit}
            activeBucket={maturityBucket}
            onSelectBucket={setMaturityBucket}
          />

          {/* Holoo Smart Cheque Search Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
            <div className="flex-1 min-w-[260px]">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                جستجوی هوشمند چک (اولین ارقام صیادی، سریال، مبلغ، سررسید یا نام طرف‌حساب را تایپ کنید)
              </label>
              <FuzzyTableSearch
                options={chequeSearchOptions}
                query={chequeSearch}
                onQueryChange={(q) => {
                  setChequeSearch(q);
                  if (!q) setHighlightedChequeId(null);
                }}
                totalCount={scopedCheques.length}
                matchedCount={filteredCheques.length}
                entityLabel="چک صیادی"
                onSelect={(opt) => {
                  const found = cheques.find((c) => c.id === opt.id);
                  if (found) {
                    setHighlightedChequeId(found.id);
                    setChequeSearch(found.sayadiId);
                  }
                }}
                placeholder="جستجوی فازی چک (صیادی، سریال، طرف‌حساب، بانک، سررسید یا مبلغ)..."
                emptyText="چکی با این مشخصات یافت نشد."
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setOnlyNeedsActionCheques((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  onlyNeedsActionCheques
                    ? 'bg-amber-600 text-white'
                    : needsActionChequesCount > 0
                      ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-300 hover:bg-amber-100'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>نیازمند اقدام ({toPersianDigits(needsActionChequesCount)})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedChequesList.length === 0) {
                    if (selectableCheques.length === 0) {
                      showToast('چک فعالی در وضعیت صندوق یا واگذارشده برای عملیات گروهی وجود ندارد.');
                      return;
                    }
                    setSelectedChequeIds(new Set(selectableCheques.map((c) => c.id)));
                  }
                  setShowBatchChequeModal(true);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  selectedChequesList.length > 0
                    ? 'bg-teal-700 hover:bg-teal-800 text-white font-semibold'
                    : 'border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100'
                }`}
              >
                <Landmark className="w-3.5 h-3.5" />
                <span>
                  {selectedChequesList.length > 0
                    ? `واگذاری / وصول گروهی (${toPersianDigits(selectedChequesList.length)})`
                    : 'واگذاری / وصول گروهی'}
                </span>
              </button>
              <TableDensityToggle variant="icon-segmented" rowCount={filteredCheques.length} />
              <select
                value={dirFilter}
                onChange={(e) => setDirFilter(e.target.value as 'all' | ChequeDirection)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="all">همه چک‌ها</option>
                <option value="receivable">فقط دریافتی</option>
                <option value="payable">فقط پرداختی</option>
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | ChequeStatus)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="all">همه وضعیت‌ها</option>
                {Object.entries(CHEQUE_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button
                onClick={() => setShowAddCheque(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>ثبت چک صیادی جدید</span>
              </button>
            </div>
          </div>

          <SavedSmartViewsBar
            views={chequeSavedViews}
            activeViewId={activeChequeViewId}
            onApplyView={(view) => {
              setActiveChequeViewId(view.id);
              setDirFilter(view.filter.dirFilter);
              setStatusFilter(view.filter.statusFilter);
              setOnlyNeedsActionCheques(view.filter.onlyNeedsAction);
              setMinChequeAmount(view.filter.minAmount);
              setChequeSearch(view.filter.search);
            }}
            onSaveCurrentView={(label) => {
              const nextView = {
                id: `custom-ch-${Date.now()}`,
                label,
                filter: {
                  dirFilter,
                  statusFilter,
                  onlyNeedsAction: onlyNeedsActionCheques,
                  minAmount: minChequeAmount,
                  search: chequeSearch,
                },
              };
              const next = [...chequeSavedViews, nextView];
              setChequeSavedViews(next);
              saveCustomSmartViews('holoo_cheque_smart_views_v1', next);
              setActiveChequeViewId(nextView.id);
              showToast(`نمای «${label}» برای چک‌ها ذخیره شد.`);
            }}
            onDeleteView={(viewId) => {
              const next = chequeSavedViews.filter((v) => v.id !== viewId);
              setChequeSavedViews(next);
              saveCustomSmartViews('holoo_cheque_smart_views_v1', next);
              if (activeChequeViewId === viewId) setActiveChequeViewId(null);
            }}
          />

          {showAddCheque && (
            <form
              onSubmit={handleCreateCheque}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  ثبت چک صیادی با صدور سند دوبل اتوماتیک
                </h2>
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold cursor-pointer hover:bg-teal-100">
                    {scanningChequeOcr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {scanningChequeOcr ? 'در حال خواندن چک...' : 'اسکن چک صیادی با دوربین (AI OCR)'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      disabled={scanningChequeOcr}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleOcrScanCheque(f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <button type="button" onClick={() => setShowAddCheque(false)}>
                    <X className="w-4 h-4 text-slate-500" />
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1">نوع چک</label>
                  <select
                    value={direction}
                    onChange={(e) => setDirection(e.target.value as ChequeDirection)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="receivable">چک دریافتی از مشتری</option>
                    <option value="payable">چک پرداختی به تأمین‌کننده</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">شناسه ۱۶ رقمی صیادی</label>
                  <input
                    value={sayadiId}
                    onChange={(e) => setSayadiId(e.target.value)}
                    placeholder="ورود شناسه ۱۶ رقمی صیادی"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <div className="mt-1 text-[10px] text-slate-400">کد بالای برگه چک صیادی</div>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">شماره سریال چک</label>
                  <input
                    value={serial}
                    onChange={(e) => setSerial(e.target.value)}
                    placeholder="ورود سریال برگه چک"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">طرف‌حساب (جستجوی هوشمند)</label>
                  <SmartSearchCombobox
                    options={partyOptions}
                    value={partyId}
                    onSelect={(opt) => setPartyId(opt.id)}
                    placeholder="جستجوی طرف‌حساب..."
                    mode="picker"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">بانک</label>
                  <input
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="نام بانک صادرکننده چک"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">شعبه</label>
                  <input
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="نام یا کد شعبه بانک"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">مبلغ چک (ریال)</label>
                  <MoneyInput
                    value={amount}
                    onValueChange={(n) => setAmount(n)}
                    placeholder="ورود مبلغ چک به ریال"
                    unitLabel="ریال"
                    hint="مبلغ دقیق روی چک (جداکننده ۳رقمی خودکار)"
                    className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">تاریخ سررسید</label>
                  <input
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    placeholder="تاریخ سررسید (مثلاً 1405/09/15)"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <div className="mt-1 text-[10px] text-slate-400">تاریخ وصول چک (شمسی)</div>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">تاریخ صدور</label>
                  <input
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    placeholder="تاریخ صدور چک"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="md:col-span-2 lg:col-span-3">
                  <label className="block text-slate-500 mb-1">توضیحات / بابت</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="شرح علت دریافت یا پرداخت چک"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  ثبت چک و صدور سند خزانه
                </button>
              </div>
            </form>
          )}

          <TableFocusWrapper
            tableKey="treasury-cheques"
            title="فهرست چک‌های دریافتی و پرداختی"
            subtitle={`${toPersianDigits(filteredCheques.length)} فقره چک`}
            disableResize={chequeViewMode === 'cards'}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
            toolbarExtra={
              <div className="flex items-center gap-1.5">
                {pinnedCheques.pinnedCount > 0 && (
                  <button
                    type="button"
                    onClick={pinnedCheques.clearPinned}
                    title="برداشتن سنجاق همه چک‌ها"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
                  >
                    <Pin className="w-3 h-3 fill-amber-500" />
                    <span>{toPersianDigits(pinnedCheques.pinnedCount)}</span>
                    <X className="w-3 h-3 opacity-70" />
                  </button>
                )}
                <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setPersistedChequeViewMode('table')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      chequeViewMode === 'table'
                        ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5 shrink-0" />
                    <span>جدول</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPersistedChequeViewMode('cards')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                      chequeViewMode === 'cards'
                        ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                    <span>کارتی</span>
                  </button>
                </div>
              </div>
            }
          >
            {chequeViewMode === 'cards' ? (
              <div className="p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 max-h-[640px] overflow-y-auto">
                {filteredCheques.map((ch) => {
                  const canBatchSelect = ch.status === 'in_box' || ch.status === 'deposited';
                  const isChecked = selectedChequeIds.has(ch.id);
                  const days =
                    ch.status === 'in_box' || ch.status === 'deposited'
                      ? diffShamsiDays(ch.dueDate)
                      : null;
                  const partyPhone = parties.find((p) => p.id === ch.partyId)?.phone;
                  const reminderMsg = formatChequeReminderShareMessage({
                    cheque: ch,
                    companyName: profile.companyName,
                    unit,
                  });
                  return (
                    <div
                      key={ch.id}
                      className={`flex flex-col justify-between gap-3 p-4 rounded-xl border transition-colors ${
                        highlightedChequeId === ch.id || isChecked
                          ? 'border-teal-400 dark:border-teal-700 bg-teal-50/50 dark:bg-teal-950/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {canBatchSelect && (
                              <button
                                type="button"
                                onClick={() => toggleChequeSelection(ch.id)}
                                aria-label={`انتخاب چک ${ch.serial}`}
                                className="text-slate-400 hover:text-teal-700 shrink-0 cursor-pointer"
                              >
                                {isChecked ? (
                                  <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                                ) : (
                                  <Square className="w-4 h-4" />
                                )}
                              </button>
                            )}
                            <div className="min-w-0">
                              <div className="text-xs font-code font-bold text-slate-900 dark:text-white truncate">
                                صیادی {toPersianDigits(ch.sayadiId)}
                              </div>
                              <div className="text-[10.5px] text-slate-500">
                                سریال {ch.serial} ·{' '}
                                <span
                                  className={
                                    ch.direction === 'receivable'
                                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                      : 'text-rose-700 dark:text-rose-400 font-semibold'
                                  }
                                >
                                  {ch.direction === 'receivable' ? 'دریافتی' : 'پرداختی'}
                                </span>
                              </div>
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-semibold whitespace-nowrap ${
                              ch.status === 'cleared'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : ch.status === 'bounced' || ch.status === 'cancelled'
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {CHEQUE_STATUS_LABELS[ch.status]}
                          </span>
                        </div>

                        <div>
                          <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {ch.partyId ? (
                              <button
                                type="button"
                                onClick={() => setDrawerPartyId(ch.partyId)}
                                className="hover:text-teal-700 dark:hover:text-teal-400 hover:underline cursor-pointer"
                              >
                                {ch.partyName}
                              </button>
                            ) : (
                              ch.partyName
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                            {ch.bankName}
                            {ch.branch ? ` · ${ch.branch}` : ''}
                            {ch.notes ? ` · ${ch.notes}` : ''}
                          </div>
                        </div>

                        <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-end justify-between gap-2">
                          <div>
                            <div className="text-[10.5px] text-slate-500">مبلغ چک</div>
                            <div className="text-base font-code tabular-nums font-bold text-slate-900 dark:text-white">
                              {formatMoney(ch.amount, unit)}
                            </div>
                          </div>
                          <div className="text-left">
                            <div className="text-xs font-code font-semibold text-slate-800 dark:text-slate-200">
                              {toPersianDigits(ch.dueDate)}
                            </div>
                            {days !== null && (
                              <div
                                className={`text-[10.5px] font-semibold ${
                                  days <= 0
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : days <= alertPrefs.leadDays
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-slate-400 font-normal'
                                }`}
                              >
                                {days < 0
                                  ? `${toPersianDigits(Math.abs(days))} روز تاخیر`
                                  : days === 0
                                    ? 'سررسید امروز'
                                    : `${toPersianDigits(days)} روز مانده`}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div>
                          {ch.status === 'cleared' ? (
                            <button
                              type="button"
                              onClick={() => handleStatusSelectChange(ch, 'in_box')}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 whitespace-nowrap cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>عودت از وصول</span>
                            </button>
                          ) : ch.status !== 'cancelled' ? (
                            <select
                              value={ch.status}
                              onChange={(e) =>
                                handleStatusSelectChange(ch, e.target.value as ChequeStatus)
                              }
                              className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              {Object.entries(CHEQUE_STATUS_LABELS)
                                .filter(
                                  ([k]) =>
                                    !(
                                      ch.direction === 'payable' &&
                                      (k === 'endorsed' || k === 'deposited')
                                    )
                                )
                                .map(([k, v]) => (
                                  <option key={k} value={k}>
                                    {v}
                                  </option>
                                ))}
                            </select>
                          ) : (
                            <span className="text-[11px] text-slate-400">ابطال‌شده</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          {ch.status !== 'cleared' && ch.status !== 'cancelled' && (
                            <MessengerShareActions
                              text={reminderMsg}
                              phone={partyPhone}
                              compact
                              labelPrefix="ارسال یادآور سررسید چک در"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => openEditCheque(ch)}
                            title="ویرایش مشخصات چک"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-teal-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {filteredCheques.length === 0 && (
                  <div className="col-span-full py-10 text-center text-xs text-slate-500">
                    چکی مطابق جستجو یا فیلتر انتخاب‌شده یافت نشد.
                  </div>
                )}
              </div>
            ) : (
            <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
              <table className={`w-full text-right border-collapse ${tableDensity === 'compact' ? 'text-[11.5px]' : 'text-xs'}`}>
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                    <th className={`${tableDensity === 'compact' ? 'py-2 px-2' : 'py-3 px-3'} w-9 text-center`}>
                      <button
                        type="button"
                        onClick={toggleAllSelectableCheques}
                        title="انتخاب همه چک‌های قابل واگذاری / وصول"
                        aria-label="انتخاب همه چک‌ها"
                        className="inline-flex items-center justify-center text-slate-400 hover:text-teal-700 cursor-pointer"
                      >
                        {selectableCheques.length > 0 &&
                        selectableCheques.every((c) => selectedChequeIds.has(c.id)) ? (
                          <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                        ) : (
                          <Square className="w-4 h-4" />
                        )}
                      </button>
                    </th>
                    <th className={tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'}>شناسه صیادی</th>
                    <th className={tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'}>نوع</th>
                    <th className={tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'}>طرف‌حساب / بانک</th>
                    <th className={tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'}>سررسید</th>
                    <th className={`${tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'} text-left`}>مبلغ</th>
                    <th className={tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'}>وضعیت فعلی</th>
                    <th className={tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'}>عملیات و گردش چک</th>
                    <th className={`${tableDensity === 'compact' ? 'py-2 px-3' : 'py-3 px-4'} text-center`}>ویرایش</th>
                  </tr>
                </thead>
                <LayoutGroup id="treasury-cheques-rows">
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    <AnimatePresence initial={false}>
                      {(() => {
                        const animateChequeRows = shouldAnimateTableLayout(filteredCheques.length);
                        const chPad = tableDensity === 'compact' ? 'py-1.5 px-3' : 'py-3 px-4';
                        return filteredCheques.map((ch) => {
                          const canBatchSelect = ch.status === 'in_box' || ch.status === 'deposited';
                          const isChecked = selectedChequeIds.has(ch.id);
                          return (
                          <motion.tr
                            key={ch.id}
                            layout={animateChequeRows ? 'position' : false}
                            layoutId={animateChequeRows ? `cheque-row-${ch.id}` : undefined}
                            initial={animateChequeRows ? TABLE_ROW_INITIAL : false}
                            animate={TABLE_ROW_ANIMATE}
                            exit={animateChequeRows ? TABLE_ROW_EXIT : undefined}
                            transition={ROW_LAYOUT_TRANSITION}
                            className={`transition-colors ${
                              highlightedChequeId === ch.id || isChecked
                                ? 'bg-teal-50/80 dark:bg-teal-950/40'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className={`${tableDensity === 'compact' ? 'py-1.5 px-2' : 'py-3 px-3'} text-center`}>
                              {canBatchSelect ? (
                                <button
                                  type="button"
                                  onClick={() => toggleChequeSelection(ch.id)}
                                  aria-label={`انتخاب چک ${ch.serial}`}
                                  className="inline-flex items-center justify-center text-slate-400 hover:text-teal-700 cursor-pointer"
                                >
                                  {isChecked ? (
                                    <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                                  ) : (
                                    <Square className="w-4 h-4" />
                                  )}
                                </button>
                              ) : (
                                <span className="text-slate-300 dark:text-slate-700">—</span>
                              )}
                            </td>
                            <td className={`${chPad} font-code font-semibold text-slate-900 dark:text-white`}>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => pinnedCheques.togglePin(ch.id)}
                            title={pinnedCheques.isPinned(ch.id) ? 'برداشتن سنجاق چک' : 'سنجاق چک در بالای لیست'}
                            className={`p-0.5 rounded transition-colors cursor-pointer shrink-0 ${
                              pinnedCheques.isPinned(ch.id)
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-300 dark:text-slate-700 hover:text-amber-600'
                            }`}
                          >
                            <Pin className={`w-3 h-3 ${pinnedCheques.isPinned(ch.id) ? 'fill-amber-500' : ''}`} />
                          </button>
                          <span>{toPersianDigits(ch.sayadiId)}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">سریال {ch.serial}</div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            ch.direction === 'receivable'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-rose-700 dark:text-rose-400 font-medium'
                          }
                        >
                          {ch.direction === 'receivable' ? 'دریافتی' : 'پرداختی'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {ch.partyId ? (
                            <button
                              type="button"
                              onClick={() => setDrawerPartyId(ch.partyId)}
                              title="مشاهده کارت حساب تفصیلی و سابقه نرخ‌ها"
                              className="text-right hover:text-teal-700 dark:hover:text-teal-400 hover:underline underline-offset-2 cursor-pointer"
                            >
                              {ch.partyName}
                            </button>
                          ) : (
                            ch.partyName
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1 mt-0.5">
                          <span>
                            {ch.bankName}
                            {ch.branch ? ` · ${ch.branch}` : ''}
                          </span>
                          <span aria-hidden="true">·</span>
                          <InlineQuickEditCell
                            value={ch.notes || ''}
                            placeholder="افزودن یادداشت..."
                            disabled={ch.status === 'cancelled'}
                            disabledTitle="چک ابطال‌شده قابل ویرایش نیست"
                            inputClassName="w-40"
                            onSave={async (nextNotes) => {
                              const prevNotes = ch.notes || '';
                              await updateCheque(ch.id, { notes: nextNotes });
                              pushUndoAction({
                                label: `ویرایش یادداشت چک ${toPersianDigits(ch.serial)}`,
                                detail: nextNotes || 'حذف یادداشت',
                                undo: async () => {
                                  await updateCheque(ch.id, { notes: prevNotes });
                                },
                              });
                              showToast('یادداشت چک به‌روزرسانی شد.');
                            }}
                          />
                        </div>
                      </td>
                      <td className="py-3 px-4 font-code font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        <div>
                          <InlineQuickEditCell
                            value={ch.dueDate}
                            displayValue={toPersianDigits(ch.dueDate)}
                            dir="ltr"
                            placeholder="1405/09/15"
                            disabled={ch.status === 'cleared' || ch.status === 'cancelled'}
                            disabledTitle="سررسید چک پاس‌شده یا ابطال‌شده قابل ویرایش نیست"
                            inputClassName="w-24 font-code text-center"
                            validate={(val) =>
                              /^\d{4}\/\d{2}\/\d{2}$/.test(val)
                                ? null
                                : 'فرمت تاریخ باید YYYY/MM/DD باشد'
                            }
                            onSave={async (nextDate) => {
                              const prevDate = ch.dueDate;
                              await updateCheque(ch.id, { dueDate: nextDate });
                              pushUndoAction({
                                label: `تغییر سررسید چک ${toPersianDigits(ch.serial)}`,
                                detail: `${toPersianDigits(prevDate)} ← ${toPersianDigits(nextDate)}`,
                                undo: async () => {
                                  await updateCheque(ch.id, { dueDate: prevDate });
                                },
                              });
                              showToast(`سررسید چک به ${toPersianDigits(nextDate)} تغییر یافت.`);
                            }}
                          />
                        </div>
                        {(ch.status === 'in_box' || ch.status === 'deposited') && (() => {
                          const days = diffShamsiDays(ch.dueDate);
                          if (days === null) return null;
                          if (days < 0) {
                            return (
                              <div className="text-[11px] font-sans font-semibold text-rose-700 dark:text-rose-400">
                                {toPersianDigits(Math.abs(days))} روز تاخیر
                              </div>
                            );
                          }
                          if (days === 0) {
                            return (
                              <div className="text-[11px] font-sans font-semibold text-rose-700 dark:text-rose-400">
                                سررسید امروز
                              </div>
                            );
                          }
                          if (days <= alertPrefs.leadDays) {
                            return (
                              <div className="text-[11px] font-sans font-semibold text-amber-700 dark:text-amber-400">
                                {days === 1 ? 'فردا (۱ روز مانده)' : `${toPersianDigits(days)} روز مانده`}
                              </div>
                            );
                          }
                          return (
                            <div className="text-[11px] font-sans font-normal text-slate-400">
                              {toPersianDigits(days)} روز دیگر
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-4 text-left font-code tabular-nums font-bold text-slate-900 dark:text-white">
                        {formatMoney(ch.amount, unit, false)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            ch.status === 'cleared'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : ch.status === 'bounced' || ch.status === 'cancelled'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {CHEQUE_STATUS_LABELS[ch.status]}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {ch.status === 'cleared' ? (
                          <button
                            onClick={() => handleStatusSelectChange(ch, 'in_box')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>عودت از وصول</span>
                          </button>
                        ) : ch.status !== 'cancelled' ? (
                          <select
                            value={ch.status}
                            onChange={(e) =>
                              handleStatusSelectChange(ch, e.target.value as ChequeStatus)
                            }
                            className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            {Object.entries(CHEQUE_STATUS_LABELS)
                              .filter(
                                ([k]) =>
                                  !(ch.direction === 'payable' && (k === 'endorsed' || k === 'deposited'))
                              )
                              .map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                          </select>
                        ) : (
                          <span className="text-slate-400">ابطال‌شده</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <div className="inline-flex items-center gap-1">
                          {ch.status !== 'cleared' && ch.status !== 'cancelled' && (() => {
                            const partyPhone = parties.find((p) => p.id === ch.partyId)?.phone;
                            const reminderMsg = formatChequeReminderShareMessage({
                              cheque: ch,
                              companyName: profile.companyName,
                              unit,
                            });
                            return (
                              <>
                                <MessengerShareActions
                                  text={reminderMsg}
                                  phone={partyPhone}
                                  compact
                                  labelPrefix="ارسال یادآور سررسید چک در"
                                />
                                <a
                                  href={buildSmsUrl(partyPhone, reminderMsg)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="ارسال یادآور سررسید چک با پیامک"
                                  className="p-1.5 rounded-lg text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40"
                                >
                                  <MessageSquare className="w-3.5 h-3.5" />
                                </a>
                              </>
                            );
                          })()}
                          <button
                            onClick={() => openEditCheque(ch)}
                            title="ویرایش مشخصات چک"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-teal-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                            </td>
                          </motion.tr>
                          );
                        });
                      })()}
                      {filteredCheques.length === 0 && (
                        <motion.tr
                          key="cheques-empty"
                          initial={TABLE_ROW_INITIAL}
                          animate={TABLE_ROW_ANIMATE}
                          exit={TABLE_ROW_EXIT}
                          transition={ROW_LAYOUT_TRANSITION}
                        >
                          <td colSpan={9} className="py-8 text-center text-slate-500">
                            چکی مطابق جستجو یا فیلتر انتخاب‌شده یافت نشد.
                          </td>
                        </motion.tr>
                      )}
                    </AnimatePresence>
                  </tbody>
                </LayoutGroup>
                {filteredCheques.length > 0 && (
                  <tfoot className="sticky bottom-0 z-10">
                    <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-100/95 dark:bg-slate-950/95 backdrop-blur-sm text-xs font-bold text-slate-900 dark:text-white">
                      <td colSpan={4} className="py-2.5 px-4">
                        جمع فیلترشده ({toPersianDigits(filteredChequesSummary.activeCount)} چک فعال)
                      </td>
                      <td className="py-2.5 px-4 text-[11px] font-normal text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        دریافتی:{' '}
                        <strong className="font-code tabular-nums text-emerald-700 dark:text-emerald-400">
                          {formatMoney(filteredChequesSummary.receivableTotal, unit, false)}
                        </strong>
                      </td>
                      <td className="py-2.5 px-4 text-left font-code tabular-nums text-teal-800 dark:text-teal-300 whitespace-nowrap">
                        {formatMoney(filteredChequesSummary.receivableTotal + filteredChequesSummary.payableTotal, unit)}
                      </td>
                      <td colSpan={3} className="py-2.5 px-4 text-[11px] font-normal text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        پرداختی:{' '}
                        <strong className="font-code tabular-nums text-rose-700 dark:text-rose-400">
                          {formatMoney(filteredChequesSummary.payableTotal, unit, false)}
                        </strong>
                        <span aria-hidden="true" className="mx-2 text-slate-400">·</span>
                        خالص جریان چک:{' '}
                        <strong
                          className={`font-code tabular-nums ${
                            filteredChequesSummary.netTotal >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {filteredChequesSummary.netTotal >= 0 ? '+' : '−'}
                          {formatMoney(Math.abs(filteredChequesSummary.netTotal), unit)}
                        </strong>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            )}
            {selectedChequesList.length > 0 && (
              <SelectionStatusBar
                amounts={selectedChequesList.map((c) => c.amount)}
                unit={unit}
                entityLabel="چک"
                variant="card-footer"
              />
            )}
            {filteredCheques.length > 0 && (
              <LiveTableTotalsBar
                filteredCount={filteredChequesSummary.activeCount}
                totalCount={cheques.length}
                entityLabel="چک فعال"
                metrics={[
                  {
                    label: 'جمع دریافتی',
                    value: formatMoney(filteredChequesSummary.receivableTotal, unit),
                    tone: 'positive',
                  },
                  {
                    label: 'جمع پرداختی',
                    value: formatMoney(filteredChequesSummary.payableTotal, unit),
                    tone: 'negative',
                  },
                  {
                    label: 'میانگین مبلغ چک',
                    value: formatMoney(
                      filteredChequesSummary.activeCount > 0
                        ? Math.round(
                            (filteredChequesSummary.receivableTotal + filteredChequesSummary.payableTotal) /
                              filteredChequesSummary.activeCount
                          )
                        : 0,
                      unit
                    ),
                  },
                  {
                    label: 'خالص جریان نقدی',
                    value: `${filteredChequesSummary.netTotal >= 0 ? '+' : '−'}${formatMoney(
                      Math.abs(filteredChequesSummary.netTotal),
                      unit
                    )}`,
                    tone: filteredChequesSummary.netTotal >= 0 ? 'positive' : 'negative',
                  },
                ]}
              />
            )}
          </TableFocusWrapper>
        </div>
      )}

      {tab === 'quick' && (
        <form
          onSubmit={handleQuickTx}
          className="max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              عملیات دریافت و پرداخت سریع صندوق، تنخواه و بانک‌ها
            </h2>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold cursor-pointer hover:bg-teal-100">
              {scanningSlipOcr ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {scanningSlipOcr ? 'در حال خواندن فیش...' : 'اسکن فیش بانکی (AI OCR)'}
              </span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={scanningSlipOcr}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleOcrScanBankSlip(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-500 mb-1">نوع تراکنش</label>
              <select
                value={txDir}
                onChange={(e) => setTxDir(e.target.value as 'receipt' | 'payment')}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                <option value="receipt">دریافت وجه از طرف‌حساب</option>
                <option value="payment">پرداخت وجه به طرف‌حساب</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">حساب صندوق / تنخواه / بانک</label>
              <SmartSearchCombobox
                options={treasuryAccountOptions}
                value={txAccountCode}
                onSelect={(opt) => setTxAccountCode(opt.id)}
                placeholder="جستجوی صندوق یا بانک..."
                mode="picker"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">طرف‌حساب (جستجوی هوشمند)</label>
              <SmartSearchCombobox
                options={partyOptions}
                value={txPartyId}
                onSelect={(opt) => setTxPartyId(opt.id)}
                placeholder="نام یا کد طرف‌حساب..."
                mode="picker"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">مبلغ (ریال)</label>
              <MoneyInput
                value={txAmount}
                onValueChange={(n) => setTxAmount(n)}
                placeholder="ورود مبلغ دریافت یا پرداخت"
                unitLabel="ریال"
                hint="مبلغ نقدی یا بانکی به ریال"
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">تاریخ</label>
              <input
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">شرح سند دریافت/پرداخت</label>
              <input
                value={txDesc}
                onChange={(e) => setTxDesc(e.target.value)}
                placeholder="بابت تسویه علی‌الحساب فاکتور..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <Send className="w-4 h-4" />
              <span>ثبت در خزانه و صدور سند دوبل</span>
            </button>
          </div>
        </form>
      )}

      {tab === 'transfer' && (
        <form
          onSubmit={handleTransfer}
          className="max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 text-xs"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <ArrowLeftRight className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              حواله انتقال وجه بین صندوق، تنخواه‌گردان و حساب‌های بانکی
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-slate-500 mb-1">از حساب (بستانکار)</label>
              <SmartSearchCombobox
                options={treasuryAccountOptions}
                value={fromAccountCode}
                onSelect={(opt) => setFromAccountCode(opt.id)}
                placeholder="جستجوی حساب مبدأ..."
                mode="picker"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">به حساب (بدهکار)</label>
              <SmartSearchCombobox
                options={treasuryAccountOptions}
                value={toAccountCode}
                onSelect={(opt) => setToAccountCode(opt.id)}
                placeholder="جستجوی حساب مقصد..."
                mode="picker"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">مبلغ انتقال (ریال)</label>
              <MoneyInput
                value={transferAmount}
                onValueChange={(n) => setTransferAmount(n)}
                placeholder="ورود مبلغ جابجایی وجه"
                unitLabel="ریال"
                hint="مبلغ انتقال از مبدأ به مقصد"
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">تاریخ انتقال</label>
              <input
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-slate-500 mb-1">شرح سند انتقال</label>
              <input
                value={transferDesc}
                onChange={(e) => setTransferDesc(e.target.value)}
                placeholder="مثلاً واریز وجه نقد صندوق به حساب جاری بانک ملت یا شارژ تنخواه"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>ثبت انتقال وجه و صدور سند حسابداری</span>
            </button>
          </div>
        </form>
      )}

      {tab === 'rasgiri' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Calculator className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <span>محاسبه‌گر راس‌گیری چک‌های هلو</span>
              </h2>
              <div className="flex items-center gap-2">
                <span className="text-slate-500">تاریخ مبنا:</span>
                <input
                  value={baseDate}
                  onChange={(e) => setBaseDate(e.target.value)}
                  className="w-28 px-2.5 py-1.5 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="space-y-2">
              {rasItems.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-1 font-code text-slate-400">
                    {toPersianDigits(idx + 1)}
                  </div>
                  <div className="col-span-5">
                    <MoneyInput
                      value={it.amount}
                      onValueChange={(n) =>
                        setRasItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, amount: n } : r))
                        )
                      }
                      placeholder="مبلغ چک به ریال"
                      unitLabel="ریال"
                      className="py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="col-span-5">
                    <input
                      value={it.dueDate}
                      onChange={(e) =>
                        setRasItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, dueDate: e.target.value } : r))
                        )
                      }
                      placeholder="تاریخ سررسید چک (شمسی)"
                      className="w-full px-3 py-1.5 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="col-span-1 text-left">
                    {rasItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRasItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-rose-600 p-1"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() =>
                  setRasItems((prev) => [...prev, { amount: 0, dueDate: '' }])
                }
                className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
              >
                + افزودن فقره چک
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => {
                  const rec = cheques
                    .filter((c) => c.direction === 'receivable' && c.status !== 'cleared' && c.status !== 'cancelled')
                    .map((c) => ({ amount: c.amount, dueDate: c.dueDate }));
                  if (rec.length > 0) setRasItems(rec);
                  else showToast('چک دریافتی در جریانی ثبت نشده است.');
                }}
                className="text-slate-600 dark:text-slate-300 hover:underline"
              >
                بارگذاری چک‌های دریافتی
              </button>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => {
                  const pay = cheques
                    .filter((c) => c.direction === 'payable' && c.status !== 'cleared' && c.status !== 'cancelled')
                    .map((c) => ({ amount: c.amount, dueDate: c.dueDate }));
                  if (pay.length > 0) setRasItems(pay);
                  else showToast('چک پرداختی در جریانی ثبت نشده است.');
                }}
                className="text-slate-600 dark:text-slate-300 hover:underline"
              >
                بارگذاری چک‌های پرداختی
              </button>
            </div>
          </div>

          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>نتیجه راس‌گیری</span>
            </h3>
            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-500">جمع کل مبالغ چک‌ها:</span>
                <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white">
                  {formatMoney(rasResult.totalAmount, unit)}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="text-slate-500">مدت راس از تاریخ مبنا:</span>
                <span className="font-code tabular-nums font-bold text-teal-700 dark:text-teal-400">
                  {toPersianDigits(rasResult.weightedDaysFromBase)} روز
                </span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-500">تاریخ دقیق راس چک‌ها:</span>
                <span className="font-code text-base font-extrabold text-slate-900 dark:text-white">
                  {toPersianDigits(rasResult.averageDueDate)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'reconciliation' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <span>صورت مغایرت بانکی قابل ممیزی (CSV / TSV / JSON)</span>
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  فرمت پیشنهادی: <span className="font-code">تاریخ,شرح,واریز,برداشت[,مانده,شماره پیگیری]</span> یا آرایه JSON. هیچ تطبیق خودکاری بدون تأیید صریح کاربر نهایی نمی‌شود.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={reconBankCode}
                  onChange={(e) => setReconBankCode(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.code}>
                      {b.code} — {b.title}
                    </option>
                  ))}
                </select>
                <label className="cursor-pointer px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium">
                  <span>بارگذاری CSV / JSON بانک</span>
                  <input
                    type="file"
                    accept=".csv,.txt,.tsv,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => setBankCsvText(String(reader.result || ''));
                      reader.readAsText(file);
                    }}
                  />
                </label>
              </div>
            </div>

            <textarea
              rows={4}
              dir="ltr"
              value={bankCsvText}
              onChange={(e) => setBankCsvText(e.target.value)}
              className="w-full p-3 font-code text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-left"
              placeholder="1405/08/22,کارمزد حواله ساتنا,0,18500000"
            />

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-[11px] text-slate-500">مانده دفتر بانک ({toPersianDigits(reconBankCode)})</div>
                <div className="font-code font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {formatMoney(reconReport.summary.bookEndingBalanceIrr, unit)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">خالص گردش / مانده بانک</div>
                <div className="font-code font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                  {formatMoney(
                    reconReport.summary.statementEndingBalanceIrr ??
                      reconReport.summary.statementNetMovementIrr,
                    unit
                  )}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">اختلاف مانده بانک و دفاتر</div>
                <div
                  className={`font-code font-bold mt-0.5 tabular-nums ${
                    reconReport.summary.bankVsBookDifferenceIrr === 0
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {formatMoney(reconReport.summary.bankVsBookDifferenceIrr, unit)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">تطبیق / مبهم / بدون سند</div>
                <div className="font-code font-bold mt-0.5">
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {toPersianDigits(reconReport.summary.matchedAutoCount)}
                  </span>
                  {' / '}
                  <span className="text-amber-700 dark:text-amber-400">
                    {toPersianDigits(reconReport.summary.ambiguousCount)}
                  </span>
                  {' / '}
                  <span className="text-rose-700 dark:text-rose-400">
                    {toPersianDigits(reconReport.summary.unmatchedBankCount)}
                  </span>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">تأییدشده / در انتظار بازبینی</div>
                <div className="font-code font-bold mt-0.5">
                  <span className="text-teal-700 dark:text-teal-400">
                    {toPersianDigits(reconReport.summary.confirmedCount)}
                  </span>
                  {' / '}
                  <span className="text-slate-700 dark:text-slate-300">
                    {toPersianDigits(reconReport.summary.pendingReviewCount)}
                  </span>
                </div>
              </div>
            </div>

            {(reconReport.summary.duplicateStatementCount > 0 ||
              reconReport.summary.duplicateBookCount > 0 ||
              reconReport.summary.unmatchedBookCount > 0) && (
              <div className="flex flex-wrap gap-3 text-[11px] p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
                {reconReport.summary.duplicateStatementCount > 0 && (
                  <span>
                    • هشدار ردیف تکراری در فایل بانک: <strong>{toPersianDigits(reconReport.summary.duplicateStatementCount)}</strong>
                  </span>
                )}
                {reconReport.summary.duplicateBookCount > 0 && (
                  <span>
                    • هشدار ثبت تکراری احتمالی در دفتر بانک: <strong>{toPersianDigits(reconReport.summary.duplicateBookCount)}</strong>
                  </span>
                )}
                {reconReport.summary.unmatchedBookCount > 0 && (
                  <span>
                    • اسناد ثبت‌شده در دفتر که در این صورت‌حساب نیامده (در راه):{' '}
                    <strong>{toPersianDigits(reconReport.summary.unmatchedBookCount)}</strong>
                  </span>
                )}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 bg-slate-50/70 dark:bg-slate-950/60">
                    <th className="py-2.5 px-3">تاریخ</th>
                    <th className="py-2.5 px-3">شرح صورت‌حساب بانک</th>
                    <th className="py-2.5 px-3 text-left">واریز (بدهکار بانک)</th>
                    <th className="py-2.5 px-3 text-left">برداشت (بستانکار بانک)</th>
                    <th className="py-2.5 px-3">پیشنهاد موتور تطبیق</th>
                    <th className="py-2.5 px-3">وضعیت بازبینی</th>
                    <th className="py-2.5 px-3 text-left">تأیید دستی / اقدام</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {reconReport.rows.map((row) => {
                    const selectedKey =
                      reconCandidateSelection[row.statementLine.id] ||
                      row.suggestedMatch?.lineKey ||
                      '';
                    const selectedCand =
                      row.alternativeCandidates.find((c) => c.lineKey === selectedKey) ||
                      row.suggestedMatch;
                    return (
                      <tr key={row.statementLine.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-code">{toPersianDigits(row.statementLine.date)}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-white">
                          <div>{row.statementLine.description}</div>
                          {row.isDuplicateInStatement && (
                            <span className="inline-block mt-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-400">
                              [احتمال ردیف تکراری در صورت‌حساب]
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-left font-code tabular-nums text-emerald-700 dark:text-emerald-400">
                          {row.statementLine.depositIrr > 0
                            ? formatMoney(row.statementLine.depositIrr, unit, false)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-left font-code tabular-nums text-rose-700 dark:text-rose-400">
                          {row.statementLine.withdrawalIrr > 0
                            ? formatMoney(row.statementLine.withdrawalIrr, unit, false)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          {row.confidence === 'ambiguous' ? (
                            <div className="space-y-1">
                              <span className="text-amber-700 dark:text-amber-400 font-semibold block">
                                مبهم ({toPersianDigits(row.alternativeCandidates.length)} گزینه)
                              </span>
                              <select
                                value={selectedKey}
                                onChange={(e) =>
                                  setReconCandidateSelection((prev) => ({
                                    ...prev,
                                    [row.statementLine.id]: e.target.value,
                                  }))
                                }
                                className="px-2 py-1 text-[11px] rounded border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-950"
                              >
                                {row.alternativeCandidates.map((c) => (
                                  <option key={c.lineKey} value={c.lineKey}>
                                    سند #{toPersianDigits(c.voucherNumber)} ({toPersianDigits(c.date)} · امتیاز {toPersianDigits(c.score)})
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : row.suggestedMatch ? (
                            <div>
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                سند #{toPersianDigits(row.suggestedMatch.voucherNumber)} (امتیاز{' '}
                                {toPersianDigits(row.suggestedMatch.score)}٪)
                              </span>
                              <div className="text-[10px] text-slate-500">{row.suggestedMatch.reason}</div>
                            </div>
                          ) : (
                            <span className="text-rose-700 dark:text-rose-400 font-semibold">
                              بدون سند متناظر در دفتر
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {row.reviewStatus === 'confirmed' ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                              تأییدشده (سند #{toPersianDigits(row.linkedVoucherNumber ?? '')})
                            </span>
                          ) : row.reviewStatus === 'adjusted' ? (
                            <span className="text-teal-700 dark:text-teal-400 font-semibold">
                              سند مغایرت ثبت شد
                            </span>
                          ) : row.reviewStatus === 'rejected' ? (
                            <span className="text-rose-700 dark:text-rose-400 font-semibold">رد شده</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-semibold">
                              در انتظار تأیید کاربر
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-left">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {selectedCand && row.reviewStatus !== 'confirmed' && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleReconDecision(
                                    row,
                                    'confirmed',
                                    selectedCand.voucherId,
                                    selectedCand.voucherNumber
                                  )
                                }
                                className="px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                              >
                                تأیید تطبیق
                              </button>
                            )}
                            {selectedCand && row.reviewStatus === 'pending_review' && (
                              <button
                                type="button"
                                onClick={() => handleReconDecision(row, 'rejected')}
                                className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold"
                              >
                                رد
                              </button>
                            )}
                            {row.confidence === 'unmatched' && row.reviewStatus !== 'adjusted' && (
                              <button
                                type="button"
                                onClick={() => handlePostBankAdjustment(row)}
                                className="px-2.5 py-1 rounded bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                              >
                                ثبت سند مغایرت
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'cheque-print' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 text-xs">
          <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Printer className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span>تنظیم و کالیبراسیون چاپ برگه چک صیادی</span>
            </h2>
            <div>
              <label className="block text-slate-500 mb-1">انتخاب چک از لیست خزانه</label>
              <select
                value={selectedPrintCheque?.id || ''}
                onChange={(e) => setPrintChequeId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {cheques.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.sayadiId} — {c.partyName} ({formatMoney(c.amount, unit)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">شناسه / کد ملی ذینفع روی برگه چک</label>
              <input
                value={printNationalId}
                onChange={(e) => setPrintNationalId(e.target.value)}
                className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-500 mb-1">
                  تنظیم افقی X ({toPersianDigits(printOffsetXmm)} mm)
                </label>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  value={printOffsetXmm}
                  onChange={(e) => setPrintOffsetXmm(Number(e.target.value))}
                  className="w-full accent-teal-700"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">
                  تنظیم عمودی Y ({toPersianDigits(printOffsetYmm)} mm)
                </label>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  value={printOffsetYmm}
                  onChange={(e) => setPrintOffsetYmm(Number(e.target.value))}
                  className="w-full accent-teal-700"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!selectedPrintCheque}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              <span>چاپ مستقیم روی برگه چک صیادی</span>
            </button>
          </div>

          <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 overflow-x-auto">
            {selectedPrintCheque ? (
              <div
                className="relative mx-auto bg-purple-50/40 dark:bg-slate-950 border-2 border-dashed border-purple-300 dark:border-purple-900 rounded-lg p-6 text-slate-900 dark:text-slate-100"
                style={{
                  width: '175mm',
                  minHeight: '85mm',
                  transform: `translate(${printOffsetXmm}mm, ${printOffsetYmm}mm)`,
                }}
              >
                <div className="flex items-start justify-between border-b border-purple-200 dark:border-slate-800 pb-3">
                  <div>
                    <div className="text-[11px] text-slate-500">شناسه ۱۶ رقمی صیادی</div>
                    <div className="font-code text-sm font-bold tracking-widest mt-0.5">
                      {toPersianDigits(selectedPrintCheque.sayadiId)}
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="font-bold text-sm">{selectedPrintCheque.bankName}</div>
                    <div className="text-[11px] text-slate-500">{selectedPrintCheque.branch || 'شعبه مرکزی'}</div>
                  </div>
                  <div className="text-left">
                    <div className="text-[11px] text-slate-500">تاریخ سررسید به عدد</div>
                    <div className="font-code font-bold text-sm mt-0.5">
                      {toPersianDigits(selectedPrintCheque.dueDate)}
                    </div>
                  </div>
                </div>

                <div className="mt-4 space-y-3 text-xs">
                  <div className="flex items-baseline gap-2 border-b border-dotted border-slate-300 dark:border-slate-700 pb-1.5">
                    <span className="text-slate-500 shrink-0">به موجب این چک مبلغ:</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {numberToPersianWords(selectedPrintCheque.amount, 'ریال تمام')}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 border-b border-dotted border-slate-300 dark:border-slate-700 pb-1.5">
                    <div>
                      <span className="text-slate-500 ml-2">در وجه:</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {selectedPrintCheque.partyName}
                      </span>
                    </div>
                    <div className="font-code text-[11px] text-slate-600 dark:text-slate-400">
                      شناسه/کد ملی: {toPersianDigits(printNationalId)}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2">
                    <div className="text-[11px] text-slate-500">
                      بابت: {selectedPrintCheque.notes || 'تسویه معاملات تجاری نخ'}
                    </div>
                    <div className="px-4 py-1.5 rounded border border-slate-400 dark:border-slate-600 font-code tabular-nums font-extrabold text-sm">
                      *** {formatMoney(selectedPrintCheque.amount, 'IRR', false)} ریال ***
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-slate-500">چکی برای چاپ موجود نیست.</div>
            )}
          </div>
        </div>
      )}

      {/* Edit Cheque Modal */}
      {editingCheque && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveChequeEdit}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                ویرایش مشخصات چک صیادی {toPersianDigits(editingCheque.sayadiId)}
              </h3>
              <button type="button" onClick={() => setEditingCheque(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-slate-500 mb-1">نام بانک</label>
                <input
                  value={editBankName}
                  onChange={(e) => setEditBankName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">شعبه</label>
                <input
                  value={editBranch}
                  onChange={(e) => setEditBranch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">تاریخ سررسید</label>
                <input
                  value={editDueDate}
                  onChange={(e) => setEditDueDate(e.target.value)}
                  className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">یادداشت / بابت</label>
                <input
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingCheque(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                انصراف
              </button>
              <button
                type="submit"
                className="px-5 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                ذخیره تغییرات
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Cheque Clearing / Endorsement / Revert Modal */}
      {pendingTransition && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <form
            onSubmit={confirmPendingTransition}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {pendingTransition.targetStatus === 'endorsed'
                  ? 'خرج چک دریافتی (واگذاری به غیر)'
                  : pendingTransition.cheque.status === 'cleared'
                    ? 'عودت چک از حالت وصول (اصلاحیه خزانه)'
                    : pendingTransition.cheque.direction === 'receivable'
                      ? 'وصول چک دریافتی به حساب بانکی'
                      : 'پاس شدن چک پرداختی از حساب بانکی'}
              </h3>
              <button type="button" onClick={() => setPendingTransition(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 space-y-1">
              <div>
                شناسه صیادی:{' '}
                <strong className="font-code">{toPersianDigits(pendingTransition.cheque.sayadiId)}</strong>
              </div>
              <div>
                مبلغ چک:{' '}
                <strong className="font-code tabular-nums">
                  {formatMoney(pendingTransition.cheque.amount, unit)}
                </strong>
              </div>
              <div>طرف‌حساب اولیه: {pendingTransition.cheque.partyName}</div>
            </div>

            {pendingTransition.targetStatus === 'endorsed' ? (
              <div>
                <label className="block text-slate-500 mb-1">
                  انتخاب طرف‌حساب دریافت‌کننده چک (جستجوی هوشمند)
                </label>
                <SmartSearchCombobox
                  options={partyOptions}
                  value={transitionEndorsePartyId}
                  onSelect={(opt) => setTransitionEndorsePartyId(opt.id)}
                  placeholder="نام یا کد طرف‌حساب..."
                  mode="picker"
                />
              </div>
            ) : (
              <div>
                <label className="block text-slate-500 mb-1">
                  انتخاب حساب بانکی مرتبط با سند وصول / عودت
                </label>
                <select
                  value={transitionBankCode}
                  onChange={(e) => setTransitionBankCode(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.code}>
                      {b.code} — {b.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingTransition(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                انصراف
              </button>
              <button
                type="submit"
                className="px-5 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                تایید و صدور سند حسابداری
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Interactive Party Ledger Slide-over Drawer */}
      <PartyLedgerDrawer
        party={drawerParty}
        onClose={() => setDrawerPartyId(null)}
      />

      {/* Batch Cheque Deposit / Clearance Wizard */}
      {showBatchChequeModal && (
        <BatchChequeWizardModal
          open={showBatchChequeModal}
          cheques={selectedChequesList}
          onClose={() => setShowBatchChequeModal(false)}
          onSuccess={() => setSelectedChequeIds(new Set())}
        />
      )}

      {/* Smart Iranian Bank SMS -> Treasury Voucher Parser */}
      {showSmsParserModal && (
        <BankSmsParserModal
          open={showSmsParserModal}
          onClose={() => setShowSmsParserModal(false)}
        />
      )}

      {/* End-of-Day Cash Register Shift Close & Z-Report */}
      {showShiftCloseModal && (
        <CashShiftCloseModal
          open={showShiftCloseModal}
          onClose={() => setShowShiftCloseModal(false)}
        />
      )}
    </div>
  );
};
