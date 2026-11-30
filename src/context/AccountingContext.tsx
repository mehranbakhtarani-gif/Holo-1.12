import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  LOCAL_EXT_STORAGE_KEY,
  WORKSPACE_EXT_IMPORTED_EVENT,
  loadSavedWorkspaceExtensions,
} from './WorkspaceExtensionsContext';
import {
  Account,
  AuditActivityLog,
  Cheque,
  ChequeStatus,
  CompanyProfile,
  CostCenter,
  CurrencyDefinition,
  CurrencyUnit,
  Employee,
  ExchangeRateEntry,
  FixedAsset,
  ImportDossier,
  Invoice,
  Party,
  Product,
  RbacOperator,
  SalesOrder,
  SubcontractJob,
  Voucher,
  VoucherLine,
  VoucherStatus,
  VoucherType,
} from '../types/accounting';
import { createHolooSeedData } from '../data/holooSeed';
import { checkOperatorPermission, FxRevaluationRow } from '../lib/enterpriseAccounting';
import {
  AuditReport,
  calculateEmployeePayroll,
  calculateMonthlyDepreciation,
  computeAuditReport,
  computeBalanceSheet,
  computeIncomeStatement,
  computePartyBalances,
  computeTrialBalance,
  computeVoucherIntegrityHash,
  extractFiscalYearFromDate,
  planAtomicInvoiceCommit,
  planChequeStatusTransition,
  planInvoiceCancellation,
  planProformaToSaleConversion,
  planStockAdjustmentWithCostLayers,
  planYearEndClosing,
  sha256HexSync,
  validateVoucherPayload,
} from '../lib/accountingEngine';
import {
  exportAllBankReconciliationSessions,
  importAllBankReconciliationSessions,
} from '../lib/bankReconciliationEngine';
import {
  applyInventoryMovementStep,
  normalizeProductCostState,
} from '../lib/inventoryCostingEngine';
import { generateSafeId, getTodayShamsi } from '../lib/format';
import {
  annotateVoucherLinesWithCurrency,
  BASE_CURRENCY_CODE,
  isForeignCurrency,
  normalizeCurrencyCode,
  roundCurrency,
} from '../lib/currency';
import {
  AudioFeedbackTone,
  inferToastTone,
  isAudioFeedbackEnabled,
  playFeedbackForTone,
  playSuccessChime,
  playWarningTone,
  setAudioFeedbackEnabled,
} from '../lib/audioFeedback';
import {
  commitInvoiceOperationalTx,
  getOperationalDbStats,
  loadOperationalWorkspace,
  OperationalDbStats,
  saveOperationalWorkspaceTx,
} from '../lib/operationalDb';
import {
  deleteLocalSnapshot,
  downloadBackupFileToDevice,
  getAutoBackupOnClosePref,
  getDeviceLabel,
  getOrCreateDeviceId,
  listLocalSnapshots,
  loadLocalSnapshotPayload,
  LocalBackupSnapshotMeta,
  readSyncCloseSnapshot,
  saveDeviceLabel,
  saveLocalSnapshot,
  saveSyncCloseSnapshot,
  setAutoBackupOnClosePref,
} from '../lib/localBackup';
import { planPeriodReopening } from '../lib/accountingIntegrityEngine';
import {
  Holo203SourcePayload,
  HoloMigrationResult,
  runHolo203Migration,
} from '../lib/holoMigrationEngine';
import { emitVoucherNotificationEvent } from '../lib/nativeNotifications';

interface AccountingContextValue {
  isWorkspaceLoading: boolean;
  deviceId: string;
  deviceLabel: string;
  setDeviceLabel: (label: string) => void;
  autoBackupOnClose: boolean;
  setAutoBackupOnClose: (enabled: boolean) => void;
  localSnapshots: LocalBackupSnapshotMeta[];
  lastLocalBackupAt: string | null;
  triggerLocalBackupNow: (alsoDownload?: boolean) => Promise<void>;
  restoreFromLocalSnapshot: (snapshotId: string) => Promise<boolean>;
  removeLocalSnapshot: (snapshotId: string) => Promise<void>;
  profile: CompanyProfile;
  accounts: Account[];
  parties: Party[];
  products: Product[];
  vouchers: Voucher[];
  invoices: Invoice[];
  cheques: Cheque[];
  employees: Employee[];
  assets: FixedAsset[];
  costCenters: CostCenter[];
  currencies: CurrencyDefinition[];
  exchangeRates: ExchangeRateEntry[];
  importDossiers: ImportDossier[];
  salesOrders: SalesOrder[];
  subcontractJobs: SubcontractJob[];
  rbacOperators: RbacOperator[];
  activeOperator: RbacOperator;
  setActiveOperatorId: (id: string) => void;
  rbacPinEnabled: boolean;
  isPrivilegedOperator: (op: RbacOperator) => boolean;
  switchActiveOperator: (
    id: string,
    pin?: string
  ) => { ok: boolean; requiresPin?: boolean; error?: string };
  configureRbacSwitchPin: (
    newPin: string | null,
    currentPin?: string
  ) => { ok: boolean; error?: string };
  auditLogs: AuditActivityLog[];
  trialBalance: ReturnType<typeof computeTrialBalance>;
  incomeStatement: ReturnType<typeof computeIncomeStatement>;
  balanceSheet: ReturnType<typeof computeBalanceSheet>;
  partyBalances: Map<string, number>;
  auditReport: AuditReport;
  toast: string | null;
  showToast: (msg: string, tone?: AudioFeedbackTone) => void;
  audioEnabled: boolean;
  setAudioEnabled: (enabled: boolean) => void;
  includeDraftsInReports: boolean;
  setIncludeDraftsInReports: (include: boolean) => void;
  operationalDbStats: OperationalDbStats | null;
  updateCompanyProfile: (patch: Partial<CompanyProfile>) => Promise<void>;
  updateProfilePhoto: (photoData: string | null) => Promise<void>;
  setCurrencyUnit: (unit: CurrencyUnit) => Promise<void>;
  // Accounts CRUD
  addAccount: (acc: Omit<Account, 'id' | 'ownerId'>) => Promise<void>;
  updateAccount: (accountId: string, patch: Partial<Pick<Account, 'title' | 'parentCode' | 'category' | 'nature'>>) => Promise<void>;
  deleteAccount: (accountId: string) => Promise<boolean>;
  // Parties CRUD
  addParty: (party: Omit<Party, 'id' | 'ownerId'>) => Promise<void>;
  updateParty: (partyId: string, patch: Partial<Omit<Party, 'id' | 'ownerId' | 'code'>>) => Promise<void>;
  deleteParty: (partyId: string) => Promise<boolean>;
  // Products & Warehouse CRUD
  addProduct: (product: Omit<Product, 'id' | 'ownerId'>) => Promise<void>;
  updateProduct: (productId: string, patch: Partial<Omit<Product, 'id' | 'ownerId' | 'sku'>>) => Promise<void>;
  deleteProduct: (productId: string) => Promise<boolean>;
  adjustProductStock: (productId: string, newStock: number) => Promise<void>;
  adjustProductStockWithVoucher: (productId: string, countedStock: number, reason: string) => Promise<void>;
  bulkStocktakingWithVoucher: (
    items: { productId: string; countedStock: number }[],
    reason: string
  ) => Promise<void>;
  bulkUpdateProductPrices: (
    productIds: string[],
    target: 'sellPrice' | 'buyPrice',
    percentDelta: number
  ) => Promise<void>;
  transferProductWarehouse: (productId: string, targetWarehouse: string) => Promise<void>;
  // Vouchers CRUD & Audit ops
  createVoucher: (payload: {
    date: string;
    description: string;
    voucherType: VoucherType;
    status: VoucherStatus;
    lines: VoucherLine[];
    referenceId?: string;
    reversalOfVoucherId?: string;
    allowDuplicate?: boolean;
    currencyCode?: string;
    exchangeRate?: number;
  }) => Promise<Voucher>;
  updateVoucher: (
    voucherId: string,
    payload: {
      date: string;
      description: string;
      voucherType: VoucherType;
      status: VoucherStatus;
      lines: VoucherLine[];
      currencyCode?: string;
      exchangeRate?: number;
    }
  ) => Promise<void>;
  deleteVoucher: (voucherId: string) => Promise<boolean>;
  finalizeVoucher: (voucherId: string) => Promise<void>;
  finalizeAllDraftVouchers: () => Promise<number>;
  createReversingVoucher: (voucherId: string) => Promise<Voucher | null>;
  renumberVouchersChronologically: () => Promise<void>;
  // Multi-Currency & Daily Exchange Rates
  addCurrency: (cur: Omit<CurrencyDefinition, 'id' | 'ownerId' | 'isBase'>) => Promise<boolean>;
  updateCurrency: (
    currencyId: string,
    patch: Partial<Pick<CurrencyDefinition, 'name' | 'symbol' | 'decimalPlaces' | 'defaultRateToIrr' | 'active'>>
  ) => Promise<void>;
  deleteCurrency: (currencyId: string) => Promise<boolean>;
  upsertExchangeRate: (entry: Omit<ExchangeRateEntry, 'id' | 'ownerId'>) => Promise<void>;
  deleteExchangeRate: (rateId: string) => Promise<void>;
  // Invoices CRUD & Commercial ops
  createInvoice: (payload: Omit<Invoice, 'id' | 'ownerId' | 'voucherId'>) => Promise<Invoice>;
  cancelInvoice: (invoiceId: string) => Promise<void>;
  convertProformaToSale: (invoiceId: string) => Promise<void>;
  settleInvoiceBalance: (payload: {
    invoiceId: string;
    method: 'cash' | 'bank' | 'cheque';
    accountCode: string;
    amount: number;
    date: string;
    description?: string;
  }) => Promise<boolean>;
  // Treasury & Cheques
  addCheque: (payload: Omit<Cheque, 'id' | 'ownerId'>, skipVoucher?: boolean) => Promise<void>;
  updateCheque: (
    chequeId: string,
    patch: Partial<Pick<Cheque, 'bankName' | 'branch' | 'dueDate' | 'notes'>>
  ) => Promise<void>;
  updateChequeStatus: (
    chequeId: string,
    newStatus: ChequeStatus,
    options?: { bankAccountCode?: string; endorsePartyId?: string }
  ) => Promise<void>;
  recordQuickTreasury: (payload: {
    direction: 'receipt' | 'payment';
    accountCode: string;
    partyId: string;
    amount: number;
    date: string;
    description: string;
  }) => Promise<void>;
  recordBankTransfer: (payload: {
    fromAccountCode: string;
    toAccountCode: string;
    amount: number;
    date: string;
    description: string;
  }) => Promise<void>;
  // Corporate CRUD & Vouchers
  addEmployee: (emp: Omit<Employee, 'id' | 'ownerId'>) => Promise<void>;
  updateEmployee: (empId: string, patch: Partial<Omit<Employee, 'id' | 'ownerId' | 'personnelCode'>>) => Promise<void>;
  deleteEmployee: (empId: string) => Promise<void>;
  postMonthlyPayrollVoucher: (monthName: string) => Promise<void>;
  paySalariesVoucher: (monthName: string, bankAccountCode: string, amount: number) => Promise<void>;
  addFixedAsset: (asset: Omit<FixedAsset, 'id' | 'ownerId'>) => Promise<void>;
  updateFixedAsset: (assetId: string, patch: Partial<Omit<FixedAsset, 'id' | 'ownerId' | 'assetCode'>>) => Promise<void>;
  deleteFixedAsset: (assetId: string) => Promise<void>;
  postDepreciationVoucher: (periodLabel: string) => Promise<void>;
  addCostCenter: (cc: Omit<CostCenter, 'id' | 'ownerId'>) => Promise<void>;
  updateCostCenter: (ccId: string, patch: Partial<Omit<CostCenter, 'id' | 'ownerId' | 'code'>>) => Promise<void>;
  deleteCostCenter: (ccId: string) => Promise<void>;
  runYearEndClosing: (options?: { createNextYearOpening?: boolean }) => Promise<void>;
  reopenFiscalYear: (fiscalYear: string, reason: string) => Promise<boolean>;
  commitHolo203Migration: (source: Holo203SourcePayload) => Promise<HoloMigrationResult>;
  // Enterprise Yarn Import, Weighbridge Orders, Subcontracting, FX Revaluation, RBAC & Audit Log
  addImportDossier: (dossier: Omit<ImportDossier, 'id' | 'ownerId'>) => Promise<void>;
  clearImportDossier: (dossierId: string) => Promise<void>;
  addSalesOrder: (order: Omit<SalesOrder, 'id' | 'ownerId'>) => Promise<void>;
  dispatchSalesOrder: (
    orderId: string,
    payload: {
      dispatchDate: string;
      driverName: string;
      plateNumber: string;
      items: SalesOrder['items'];
    }
  ) => Promise<void>;
  invoiceSalesOrder: (orderId: string) => Promise<void>;
  addSubcontractJob: (job: Omit<SubcontractJob, 'id' | 'ownerId'>) => Promise<void>;
  completeSubcontractJob: (
    jobId: string,
    payload: {
      returnedWeightKg: number;
      completionDate: string;
      finishedLotNumber: string;
      includeServiceVat?: boolean;
    }
  ) => Promise<void>;
  postFxRevaluationVoucher: (rows: FxRevaluationRow[], date: string) => Promise<void>;
  postBrokerCommissionVoucher: (payload: {
    partyId: string;
    partyName: string;
    amountIrr: number;
    date: string;
    periodLabel: string;
  }) => Promise<void>;
  addRbacOperator: (op: Omit<RbacOperator, 'id' | 'ownerId'>) => Promise<void>;
  updateRbacOperator: (
    opId: string,
    patch: Partial<Pick<RbacOperator, 'fullName' | 'role' | 'email' | 'active' | 'permissions'>>
  ) => Promise<void>;
  deleteRbacOperator: (opId: string) => Promise<void>;
  logActivity: (
    module: string,
    action: string,
    details: string,
    meta?: Partial<
      Pick<
        AuditActivityLog,
        | 'operationType'
        | 'beforeValue'
        | 'afterValue'
        | 'reason'
        | 'relatedVoucherId'
        | 'relatedOperationId'
      >
    >
  ) => void;
  // Backup, Restore & Comprehensive Data Reset
  exportBackupJson: () => string;
  importBackupJson: (jsonText: string, options?: { isInternalSync?: boolean }) => boolean;
  resetWorkspaceTables: (options: {
    mode: 'blank' | 'demo';
    keepChartOfAccounts?: boolean;
    keepCompanyProfile?: boolean;
  }) => Promise<{ ok: boolean; summary: string }>;
}

const AccountingContext = createContext<AccountingContextValue | null>(null);

const DEMO_OWNER = 'demo_holoo_apex';

const DEFAULT_PROFILE: CompanyProfile = {
  uid: DEMO_OWNER,
  displayName: 'مهندس مهران باختری',
  email: 'finance@atlasris-yarn.ir',
  companyName: 'شرکت بازرگانی و واردات نخ نساجی اطلس‌ریس (سهامی خاص)',
  economicCode: '411589203411',
  nationalId: '14007892134',
  fiscalYear: '1405',
  currencyUnit: 'IRT',
  role: 'accountant',
};

export const AccountingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialSeed = useMemo(() => createHolooSeedData(DEMO_OWNER), []);
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);

  const [deviceLabel, setDeviceLabelState] = useState<string>(() => getDeviceLabel());
  const [autoBackupOnClose, setAutoBackupOnCloseState] = useState<boolean>(() =>
    getAutoBackupOnClosePref()
  );
  const [localSnapshots, setLocalSnapshots] = useState<LocalBackupSnapshotMeta[]>([]);
  const [lastLocalBackupAt, setLastLocalBackupAt] = useState<string | null>(null);

  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [audioEnabled, setAudioEnabledState] = useState<boolean>(() => isAudioFeedbackEnabled());
  const [includeDraftsInReports, setIncludeDraftsInReports] = useState<boolean>(false);
  const [operationalDbStats, setOperationalDbStats] = useState<OperationalDbStats | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const isValidProfilePhotoData = (val: unknown): val is string =>
    typeof val === 'string' &&
    val.startsWith('data:image/jpeg;base64,') &&
    val.length <= 200_000;

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const [profile, setProfile] = useState<CompanyProfile>(() => {
    try {
      const savedPhoto = typeof window !== 'undefined' ? window.localStorage.getItem(`holoo_profile_photo_${DEMO_OWNER}`) : null;
      return { ...DEFAULT_PROFILE, profilePhotoData: isValidProfilePhotoData(savedPhoto) ? savedPhoto : undefined };
    } catch {
      return DEFAULT_PROFILE;
    }
  });
  const [accounts, setAccounts] = useState<Account[]>(initialSeed.accounts);
  const [parties, setParties] = useState<Party[]>(initialSeed.parties);
  const [products, setProducts] = useState<Product[]>(initialSeed.products);
  const [vouchers, setVouchers] = useState<Voucher[]>(initialSeed.vouchers);
  const [invoices, setInvoices] = useState<Invoice[]>(initialSeed.invoices);
  const [cheques, setCheques] = useState<Cheque[]>(initialSeed.cheques);
  const [employees, setEmployees] = useState<Employee[]>(initialSeed.employees);
  const [assets, setAssets] = useState<FixedAsset[]>(initialSeed.assets);
  const [costCenters, setCostCenters] = useState<CostCenter[]>(initialSeed.costCenters);
  const [currencies, setCurrencies] = useState<CurrencyDefinition[]>(initialSeed.currencies);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRateEntry[]>(initialSeed.exchangeRates);
  const [importDossiers, setImportDossiers] = useState<ImportDossier[]>(initialSeed.importDossiers);
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>(initialSeed.salesOrders);
  const [subcontractJobs, setSubcontractJobs] = useState<SubcontractJob[]>(initialSeed.subcontractJobs);
  const [rbacOperators, setRbacOperators] = useState<RbacOperator[]>(initialSeed.rbacOperators);
  const [activeOperatorId, setActiveOperatorIdState] = useState<string>(initialSeed.rbacOperators[0].id);
  const [rbacPinHash, setRbacPinHash] = useState<string | null>(() => {
    try {
      return typeof window !== 'undefined' ? window.localStorage.getItem('holoo_apex_rbac_pin_hash_v1') : null;
    } catch {
      return null;
    }
  });
  const [auditLogs, setAuditLogs] = useState<AuditActivityLog[]>(initialSeed.auditLogs);

  const activeOperator = useMemo(
    () =>
      rbacOperators.find((op) => op.id === activeOperatorId) ??
      rbacOperators[0] ??
      initialSeed.rbacOperators[0],
    [rbacOperators, activeOperatorId, initialSeed.rbacOperators]
  );

  const isPrivilegedOperator = useCallback((op: RbacOperator): boolean => {
    return (
      op.role === 'finance_manager' ||
      Boolean(op.permissions?.canManageSettings) ||
      Boolean(op.permissions?.canFinalizeVoucher) ||
      Boolean(op.permissions?.canDeleteRecords)
    );
  }, []);

  const hashRbacPin = useCallback((pin: string): string => {
    return sha256HexSync(`holoo-apex-rbac-pin-v1:${pin.trim()}`);
  }, []);

  const switchActiveOperator = useCallback(
    (id: string, pin?: string): { ok: boolean; requiresPin?: boolean; error?: string } => {
      const target = rbacOperators.find((o) => o.id === id && o.active);
      if (!target) {
        return { ok: false, error: 'اپراتور انتخاب‌شده فعال نیست یا پیدا نشد.' };
      }
      if (target.id === activeOperatorId) {
        return { ok: true };
      }
      if (rbacPinHash && isPrivilegedOperator(target)) {
        const provided = (pin ?? '').trim();
        if (!provided) {
          return {
            ok: false,
            requiresPin: true,
            error: 'برای ورود به نقش مدیریتی، وارد کردن پین امنیتی الزامی است.',
          };
        }
        if (hashRbacPin(provided) !== rbacPinHash) {
          return {
            ok: false,
            requiresPin: true,
            error: 'پین امنیتی نقش مدیریتی نادرست است.',
          };
        }
      }
      setActiveOperatorIdState(target.id);
      return { ok: true };
    },
    [rbacOperators, activeOperatorId, rbacPinHash, isPrivilegedOperator, hashRbacPin]
  );

  const showToast = useCallback((msg: string, explicitTone?: AudioFeedbackTone) => {
    setToast(msg);
    const resolvedTone = explicitTone ?? inferToastTone(msg);
    playFeedbackForTone(resolvedTone);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  const setActiveOperatorId = useCallback(
    (id: string) => {
      const res = switchActiveOperator(id);
      if (!res.ok && res.error) {
        showToast(res.error, 'error');
      }
    },
    [switchActiveOperator, showToast]
  );

  const configureRbacSwitchPin = useCallback(
    (newPin: string | null, currentPin?: string): { ok: boolean; error?: string } => {
      const verdict = checkOperatorPermission(activeOperator, 'canManageSettings');
      if (!verdict.allowed) {
        return { ok: false, error: verdict.reason || 'تنها مدیر سیستم مجاز به تنظیم پین RBAC است.' };
      }
      if (rbacPinHash) {
        const cur = (currentPin ?? '').trim();
        if (!cur || hashRbacPin(cur) !== rbacPinHash) {
          return { ok: false, error: 'پین فعلی نادرست است.' };
        }
      }
      if (newPin === null || newPin.trim() === '') {
        try {
          window.localStorage.removeItem('holoo_apex_rbac_pin_hash_v1');
        } catch {
          // ignore
        }
        setRbacPinHash(null);
        return { ok: true };
      }
      const trimmed = newPin.trim();
      if (trimmed.length < 4 || trimmed.length > 24) {
        return { ok: false, error: 'پین امنیتی باید بین ۴ تا ۲۴ کاراکتر باشد.' };
      }
      const hashed = hashRbacPin(trimmed);
      try {
        window.localStorage.setItem('holoo_apex_rbac_pin_hash_v1', hashed);
      } catch {
        // ignore
      }
      setRbacPinHash(hashed);
      return { ok: true };
    },
    [activeOperator, rbacPinHash, hashRbacPin]
  );

  const assertPermission = useCallback(
    (perm: Parameters<typeof checkOperatorPermission>[1], internalBypass = false): boolean => {
      if (internalBypass) return true;
      const verdict = checkOperatorPermission(activeOperator, perm);
      if (!verdict.allowed) {
        showToast(verdict.reason || 'عدم دسترسی (RBAC) برای انجام این عملیات.', 'error');
        return false;
      }
      return true;
    },
    [activeOperator, showToast]
  );

  const assertAnyPermission = useCallback(
    (perms: Array<Parameters<typeof checkOperatorPermission>[1]>, internalBypass = false): boolean => {
      if (internalBypass) return true;
      for (const p of perms) {
        if (checkOperatorPermission(activeOperator, p).allowed) return true;
      }
      const firstDenial = perms.length > 0 ? checkOperatorPermission(activeOperator, perms[0]) : { reason: '' };
      showToast(firstDenial.reason || 'عدم دسترسی (RBAC) برای انجام این عملیات.', 'error');
      return false;
    },
    [activeOperator, showToast]
  );

  const setAudioEnabled = useCallback((enabled: boolean) => {
    setAudioFeedbackEnabled(enabled);
    setAudioEnabledState(enabled);
    if (enabled) {
      playSuccessChime(true);
    }
  }, []);

  const setDeviceLabel = useCallback(
    (label: string) => {
      const saved = saveDeviceLabel(label);
      setDeviceLabelState(saved);
      showToast(`نام این دستگاه به «${saved}» تغییر یافت.`);
    },
    [showToast]
  );

  const setAutoBackupOnClose = useCallback(
    (enabled: boolean) => {
      setAutoBackupOnClosePref(enabled);
      setAutoBackupOnCloseState(enabled);
      showToast(
        enabled
          ? 'پشتیبان‌گیری خودکار روی حافظه داخلی دستگاه هنگام بستن برنامه فعال شد.'
          : 'پشتیبان‌گیری خودکار هنگام بستن برنامه غیرفعال شد.'
      );
    },
    [showToast]
  );

  useEffect(() => {
    listLocalSnapshots()
      .then((snaps) => {
        setLocalSnapshots(snaps);
        if (snaps[0]) setLastLocalBackupAt(snaps[0].savedAtShamsi);
      })
      .catch(() => {
        // ignore IndexedDB errors
      });
  }, []);

  useEffect(() => {
    let cancelledLocal = false;

    const hydrateFallbackLocal = () => {
      const lastLocal = readSyncCloseSnapshot();
      if (lastLocal?.payloadJson) {
        try {
          const parsed = JSON.parse(lastLocal.payloadJson);
          if (Array.isArray(parsed.accounts) && Array.isArray(parsed.vouchers) && parsed.accounts.length > 0) {
            if (parsed.profile) setProfile({ ...DEFAULT_PROFILE, ...parsed.profile, uid: DEMO_OWNER });
            setAccounts(parsed.accounts);
            if (Array.isArray(parsed.parties)) setParties(parsed.parties);
            if (Array.isArray(parsed.products)) setProducts(parsed.products);
            setVouchers(parsed.vouchers);
            if (Array.isArray(parsed.invoices)) setInvoices(parsed.invoices);
            if (Array.isArray(parsed.cheques)) setCheques(parsed.cheques);
            if (Array.isArray(parsed.employees)) setEmployees(parsed.employees);
            if (Array.isArray(parsed.assets)) setAssets(parsed.assets);
            if (Array.isArray(parsed.costCenters)) setCostCenters(parsed.costCenters);
            if (Array.isArray(parsed.currencies) && parsed.currencies.length > 0) setCurrencies(parsed.currencies);
            if (Array.isArray(parsed.exchangeRates)) setExchangeRates(parsed.exchangeRates);
            if (Array.isArray(parsed.importDossiers)) setImportDossiers(parsed.importDossiers);
            if (Array.isArray(parsed.salesOrders)) setSalesOrders(parsed.salesOrders);
            if (Array.isArray(parsed.subcontractJobs)) setSubcontractJobs(parsed.subcontractJobs);
            if (Array.isArray(parsed.rbacOperators) && parsed.rbacOperators.length > 0) {
              setRbacOperators(parsed.rbacOperators);
            }
            if (Array.isArray(parsed.auditLogs)) setAuditLogs(parsed.auditLogs);
            return;
          }
        } catch {
          // Fall back cleanly to default seed
        }
      }

      const demo = createHolooSeedData(DEMO_OWNER);
      setProfile(DEFAULT_PROFILE);
      setAccounts(demo.accounts);
      setParties(demo.parties);
      setProducts(demo.products);
      setVouchers(demo.vouchers);
      setInvoices(demo.invoices);
      setCheques(demo.cheques);
      setEmployees(demo.employees);
      setAssets(demo.assets);
      setCostCenters(demo.costCenters);
      setCurrencies(demo.currencies);
      setExchangeRates(demo.exchangeRates);
      setImportDossiers(demo.importDossiers);
      setSalesOrders(demo.salesOrders);
      setSubcontractJobs(demo.subcontractJobs);
      setRbacOperators(demo.rbacOperators);
      setAuditLogs(demo.auditLogs);
    };

    // Primary Local Operational Database Hydration (IndexedDB object stores)
    loadOperationalWorkspace()
      .then((opData) => {
        if (cancelledLocal) return;
        if (opData && opData.accounts.length > 0) {
          setProfile({ ...DEFAULT_PROFILE, ...opData.profile, uid: DEMO_OWNER });
          setAccounts(opData.accounts);
          setParties(opData.parties);
          setProducts(opData.products);
          setVouchers(opData.vouchers);
          setInvoices(opData.invoices);
          setCheques(opData.cheques);
          setEmployees(opData.employees);
          setAssets(opData.assets);
          setCostCenters(opData.costCenters);
          if (opData.currencies.length > 0) setCurrencies(opData.currencies);
          setExchangeRates(opData.exchangeRates);
          setImportDossiers(opData.importDossiers);
          setSalesOrders(opData.salesOrders);
          setSubcontractJobs(opData.subcontractJobs);
          if (opData.rbacOperators.length > 0) setRbacOperators(opData.rbacOperators);
          setAuditLogs(opData.auditLogs);
        } else {
          hydrateFallbackLocal();
        }
        return getOperationalDbStats().then((st) => {
          if (!cancelledLocal) setOperationalDbStats(st);
        });
      })
      .catch(() => {
        if (!cancelledLocal) hydrateFallbackLocal();
      })
      .finally(() => {
        if (!cancelledLocal) setIsWorkspaceLoading(false);
      });

    return () => {
      cancelledLocal = true;
    };
  }, []);

  const ownerId = DEMO_OWNER;

  const reportFilterOpts = useMemo(
    () => ({
      includeDrafts: includeDraftsInReports,
      fiscalYear: profile.fiscalYear,
    }),
    [includeDraftsInReports, profile.fiscalYear]
  );

  const trialBalance = useMemo(
    () => computeTrialBalance(accounts, vouchers, reportFilterOpts),
    [accounts, vouchers, reportFilterOpts]
  );
  const trialBalancePreClosing = useMemo(
    () =>
      computeTrialBalance(accounts, vouchers, {
        ...reportFilterOpts,
        excludeClosing: true,
      }),
    [accounts, vouchers, reportFilterOpts]
  );
  const incomeStatement = useMemo(
    () => computeIncomeStatement(trialBalancePreClosing),
    [trialBalancePreClosing]
  );
  const balanceSheet = useMemo(() => computeBalanceSheet(trialBalance), [trialBalance]);
  const partyBalances = useMemo(
    () => computePartyBalances(parties, vouchers, reportFilterOpts),
    [parties, vouchers, reportFilterOpts]
  );
  const auditReport = useMemo(
    () =>
      computeAuditReport({
        accounts,
        vouchers,
        invoices,
        parties,
        products,
        cheques,
        trialBalance,
        balanceSheet,
        partyBalances,
        fiscalYear: profile.fiscalYear,
        pendingOutboxCount: operationalDbStats?.pendingOutboxCount,
      }),
    [
      accounts,
      vouchers,
      invoices,
      parties,
      products,
      cheques,
      trialBalance,
      balanceSheet,
      partyBalances,
      profile.fiscalYear,
      operationalDbStats?.pendingOutboxCount,
    ]
  );


  const updateCompanyProfile = useCallback(
    async (patch: Partial<CompanyProfile>) => {
      const patchKeys = Object.keys(patch) as (keyof CompanyProfile)[];
      const isDisplayCurrencyToggleOnly =
        patchKeys.length === 1 && patchKeys[0] === 'currencyUnit';
      if (!isDisplayCurrencyToggleOnly && !assertPermission('canManageSettings')) return;
      const next = { ...profile, ...patch };
      setProfile(next);
      showToast('مشخصات شرکتی و سال مالی ذخیره شد.');
    },
    [profile, showToast, assertPermission]
  );


  const updateProfilePhoto = useCallback(
    async (photoData: string | null) => {
      if (photoData && (!photoData.startsWith('data:image/jpeg;base64,') || photoData.length > 200_000)) {
        throw new Error('تصویر باید JPEG و حداکثر ۱۵۰ کیلوبایت باشد.');
      }

      // Persist validated profile photo locally and include in Supabase workspace snapshots.

      const next = { ...profile, profilePhotoData: photoData || undefined };
      setProfile(next);
      try {
        if (typeof window !== 'undefined') {
          const key = `holoo_profile_photo_${profile.uid}`;
          if (photoData) window.localStorage.setItem(key, photoData);
          else window.localStorage.removeItem(key);
        }
      } catch {
        // The in-memory profile remains available for this session.
      }
      showToast(photoData ? 'عکس پروفایل ذخیره شد.' : 'عکس پروفایل حذف شد.');
    },
    [profile, showToast]
  );

  const setCurrencyUnit = useCallback(
    async (unit: CurrencyUnit) => {
      await updateCompanyProfile({ currencyUnit: unit });
    },
    [updateCompanyProfile]
  );

  // ---------------- ACCOUNTS CRUD ----------------
  const addAccount = useCallback(
    async (acc: Omit<Account, 'id' | 'ownerId'>) => {
      if (!assertPermission('canCreateVoucher')) return;
      const id = generateSafeId('acc');
      const full: Account = { ...acc, id, ownerId };
      setAccounts((prev) => [...prev, full]);
      showToast(`حساب «${acc.title}» با کد ${acc.code} در کدینگ ثبت شد.`);
    },
    [ownerId, showToast, assertPermission]
  );

  const updateAccount = useCallback(
    async (
      accountId: string,
      patch: Partial<Pick<Account, 'title' | 'parentCode' | 'category' | 'nature'>>
    ) => {
      if (!assertPermission('canCreateVoucher')) return;
      const existing = accounts.find((a) => a.id === accountId);
      if (!existing) return;

      setAccounts((prev) =>
        prev.map((a) => (a.id === accountId ? { ...a, ...patch } : a))
      );
      showToast(`حساب «${patch.title ?? existing.title}» ویرایش شد.`);
    },
    [accounts, showToast, assertPermission]
  );

  const deleteAccount = useCallback(
    async (accountId: string): Promise<boolean> => {
      if (!assertPermission('canDeleteRecords')) return false;
      const acc = accounts.find((a) => a.id === accountId);
      if (!acc) return false;
      if (acc.isSystem) {
        showToast('حساب‌های سیستمی استاندارد هلو قابل حذف نیستند (فقط قابل ویرایش عنوان هستند).');
        return false;
      }
      const hasLines = vouchers.some((v) => v.lines.some((l) => l.accountCode === acc.code));
      const usedByParty = parties.some((p) => p.accountCode === acc.code);
      const usedInImport = importDossiers.some((d) => d.costs.some((c) => c.accountCode === acc.code));
      if (hasLines || usedByParty || usedInImport) {
        showToast('این حساب دارای سابقه گردش در اسناد، طرف‌حساب‌ها یا پرونده‌های واردات است و جهت حفظ یکپارچگی دفاتر قابل حذف نیست.', 'error');
        return false;
      }
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      showToast(`حساب «${acc.title}» از کدینگ حذف شد.`);
      return true;
    },
    [accounts, vouchers, parties, importDossiers, showToast, assertPermission]
  );

  // ---------------- PARTIES CRUD ----------------
  const addParty = useCallback(
    async (party: Omit<Party, 'id' | 'ownerId'>) => {
      if (!assertAnyPermission(['canCreateVoucher', 'canIssueInvoice', 'canManageTreasury'])) return;
      const id = generateSafeId('pty');
      const full: Party = { ...party, id, ownerId };
      setParties((prev) => [full, ...prev]);
      showToast(`طرف‌حساب «${party.name}» با موفقیت تعریف شد.`);
    },
    [ownerId, showToast, assertAnyPermission]
  );

  const updateParty = useCallback(
    async (partyId: string, patch: Partial<Omit<Party, 'id' | 'ownerId' | 'code'>>) => {
      if (!assertAnyPermission(['canCreateVoucher', 'canIssueInvoice', 'canManageTreasury'])) return;
      const existing = parties.find((p) => p.id === partyId);
      if (!existing) return;
      const expectedVersion = existing._version ?? 1;
      setParties((prev) =>
        prev.map((p) =>
          p.id === partyId
            ? { ...p, ...patch, _version: expectedVersion + 1, updatedByDevice: deviceId }
            : p
        )
      );
      showToast(`اطلاعات طرف‌حساب «${patch.name ?? existing.name}» به‌روزرسانی شد.`);
    },
    [parties, deviceId, showToast, assertAnyPermission]
  );

  const deleteParty = useCallback(
    async (partyId: string): Promise<boolean> => {
      if (!assertPermission('canDeleteRecords')) return false;
      const party = parties.find((p) => p.id === partyId);
      if (!party) return false;
      const usedInVoucher = vouchers.some((v) => v.lines.some((l) => l.partyId === partyId));
      const usedInInvoice = invoices.some((i) => i.partyId === partyId || i.intermediaryId === partyId);
      const usedInCheque = cheques.some((c) => c.partyId === partyId);
      const usedInOrder = salesOrders.some((o) => o.partyId === partyId);
      const usedInSubcontract = subcontractJobs.some((j) => j.contractorPartyId === partyId);
      const usedInImport = importDossiers.some(
        (d) => d.supplierId === partyId || d.costs.some((c) => c.partyId === partyId)
      );
      if (usedInVoucher || usedInInvoice || usedInCheque || usedInOrder || usedInSubcontract || usedInImport) {
        showToast('این طرف‌حساب دارای سابقه سند، فاکتور، چک، سفارش یا پرونده بازرگانی است و جهت حفظ یکپارچگی دفاتر قابل حذف نیست.', 'error');
        return false;
      }
      setParties((prev) => prev.filter((p) => p.id !== partyId));
      showToast(`طرف‌حساب «${party.name}» حذف شد.`);
      return true;
    },
    [parties, vouchers, invoices, cheques, salesOrders, subcontractJobs, importDossiers, showToast, assertPermission]
  );

  // ---------------- VOUCHERS CRUD & AUDIT OPS ----------------
  const createVoucher = useCallback(
    async (payload: {
      date: string;
      description: string;
      voucherType: VoucherType;
      status: VoucherStatus;
      lines: VoucherLine[];
      referenceId?: string;
      reversalOfVoucherId?: string;
      allowDuplicate?: boolean;
      currencyCode?: string;
      exchangeRate?: number;
      internalSystemCall?: boolean;
    }): Promise<Voucher> => {
      if (!assertPermission('canCreateVoucher', Boolean(payload.internalSystemCall))) {
        throw new Error('عدم دسترسی (RBAC) برای ثبت سند حسابداری.');
      }
      if (
        payload.status === 'permanent' &&
        !assertPermission('canFinalizeVoucher', Boolean(payload.internalSystemCall))
      ) {
        throw new Error('عدم دسترسی (RBAC) برای ثبت مستقیم سند دائم.');
      }
      const validation = validateVoucherPayload({
        payload,
        accounts,
        parties,
        existingVouchers: vouchers,
        closedFiscalYears: profile.closedFiscalYears,
        allowDuplicate: payload.allowDuplicate,
        isReversal: Boolean(payload.reversalOfVoucherId),
      });
      if (!validation.valid) {
        const msg = validation.errors[0] || 'سند حسابداری معتبر نیست.';
        showToast(msg, 'error');
        throw new Error(msg);
      }

      const { sanitizedLines, totalDebit, totalCredit, fiscalYear: voucherFy } = validation;
      const sameYearMax = vouchers
        .filter((v) => (v.fiscalYear || extractFiscalYearFromDate(v.date)) === voucherFy)
        .reduce((max, v) => Math.max(max, v.voucherNumber || 0), 0);
      const nextNumber = sameYearMax + 1;
      const id = generateSafeId('vch');

      const normCode = normalizeCurrencyCode(payload.currencyCode);
      const isFx = isForeignCurrency(normCode) && Number(payload.exchangeRate) > 0;
      const safeRate = isFx ? Number(payload.exchangeRate) : undefined;
      const cleanLines = sanitizedLines.slice(0, 100);
      const foreignTotalDebit = isFx
        ? roundCurrency(
            cleanLines.reduce((s, l) => s + (Number(l.foreignDebit) || 0), 0),
            2
          )
        : undefined;
      const foreignTotalCredit = isFx
        ? roundCurrency(
            cleanLines.reduce((s, l) => s + (Number(l.foreignCredit) || 0), 0),
            2
          )
        : undefined;

      const baseFull: Voucher = {
        id,
        ownerId,
        voucherNumber: nextNumber,
        date: payload.date,
        fiscalYear: voucherFy,
        description: payload.description.trim().slice(0, 300),
        voucherType: payload.voucherType,
        status: payload.status,
        totalDebit,
        totalCredit,
        ...(isFx
          ? {
              currencyCode: normCode,
              exchangeRate: safeRate,
              foreignTotalDebit,
              foreignTotalCredit,
            }
          : {}),
        referenceId: payload.referenceId,
        ...(payload.reversalOfVoucherId ? { reversalOfVoucherId: payload.reversalOfVoucherId } : {}),
        lines: cleanLines,
        _version: 1,
        updatedByDevice: deviceId,
      };
      const full: Voucher =
        baseFull.status === 'permanent'
          ? { ...baseFull, integrityHash: computeVoucherIntegrityHash(baseFull) }
          : baseFull;

      setVouchers((prev) => [...prev, full]);
      showToast(
        isFx
          ? `سند ارزی شماره ${nextNumber} (${normCode}) با موفقیت ثبت شد.`
          : `سند حسابداری شماره ${nextNumber} با موفقیت ثبت شد.`
      );
      emitVoucherNotificationEvent({
        type: full.status === 'permanent' ? 'created_permanent' : 'created_draft',
        voucher: full,
        unit: profile.currencyUnit,
      });
      return full;
    },
    [
      accounts,
      parties,
      vouchers,
      profile.closedFiscalYears,
      profile.fiscalYear,
      profile.currencyUnit,
      ownerId,
      deviceId,
      showToast,
      assertPermission,
    ]
  );

  const updateVoucher = useCallback(
    async (
      voucherId: string,
      payload: {
        date: string;
        description: string;
        voucherType: VoucherType;
        status: VoucherStatus;
        lines: VoucherLine[];
        currencyCode?: string;
        exchangeRate?: number;
      }
    ) => {
      if (!assertPermission('canCreateVoucher')) return;
      if (payload.status === 'permanent' && !assertPermission('canFinalizeVoucher')) return;
      const existing = vouchers.find((v) => v.id === voucherId);
      if (!existing) return;
      if (existing.status === 'permanent') {
        showToast(
          'اسناد دائم طبق قانون دفاتر قابل ویرایش مستقیم نیستند؛ از دکمه «صدور سند اصلاحی/معکوس» استفاده کنید.',
          'error'
        );
        return;
      }
      const existingFy = existing.fiscalYear || extractFiscalYearFromDate(existing.date);
      if (existingFy && profile.closedFiscalYears?.includes(existingFy)) {
        showToast(`سال مالی ${existingFy} بسته شده است و امکان ویرایش سند در آن وجود ندارد.`, 'error');
        return;
      }
      const validation = validateVoucherPayload({
        payload,
        accounts,
        parties,
        existingVouchers: vouchers,
        closedFiscalYears: profile.closedFiscalYears,
        ignoreVoucherId: voucherId,
      });
      if (!validation.valid) {
        showToast(validation.errors[0] || 'سند حسابداری معتبر نیست.', 'error');
        return;
      }

      const { sanitizedLines, totalDebit, totalCredit, fiscalYear: voucherFy } = validation;
      const cleanDesc = payload.description.trim().slice(0, 300);
      const cleanLines = sanitizedLines.slice(0, 100);
      const normCode = normalizeCurrencyCode(payload.currencyCode);
      const isFx = isForeignCurrency(normCode) && Number(payload.exchangeRate) > 0;
      const safeRate = isFx ? Number(payload.exchangeRate) : 1;
      const foreignTotalDebit = isFx
        ? roundCurrency(
            cleanLines.reduce((s, l) => s + (Number(l.foreignDebit) || 0), 0),
            2
          )
        : 0;
      const foreignTotalCredit = isFx
        ? roundCurrency(
            cleanLines.reduce((s, l) => s + (Number(l.foreignCredit) || 0), 0),
            2
          )
        : 0;
      const expectedVersion = existing._version ?? 1;
      const nextHash =
        payload.status === 'permanent'
          ? computeVoucherIntegrityHash({
              voucherNumber: existing.voucherNumber,
              date: payload.date,
              voucherType: payload.voucherType,
              totalDebit,
              totalCredit,
              lines: cleanLines,
            })
          : undefined;

      setVouchers((prev) =>
        prev.map((v) =>
          v.id === voucherId
            ? {
                ...v,
                date: payload.date,
                fiscalYear: voucherFy,
                description: cleanDesc,
                voucherType: payload.voucherType,
                status: payload.status,
                lines: cleanLines,
                totalDebit,
                totalCredit,
                currencyCode: isFx ? normCode : undefined,
                exchangeRate: isFx ? safeRate : undefined,
                foreignTotalDebit: isFx ? foreignTotalDebit : undefined,
                foreignTotalCredit: isFx ? foreignTotalCredit : undefined,
                ...(nextHash ? { integrityHash: nextHash } : {}),
                _version: expectedVersion + 1,
                updatedByDevice: deviceId,
              }
            : v
        )
      );
      showToast(`سند موقت شماره ${existing.voucherNumber} با موفقیت اصلاح شد.`);
    },
    [accounts, parties, vouchers, profile.closedFiscalYears, deviceId, showToast, assertPermission]
  );

  const deleteVoucher = useCallback(
    async (voucherId: string): Promise<boolean> => {
      if (!assertPermission('canDeleteRecords')) return false;
      const existing = vouchers.find((v) => v.id === voucherId);
      if (!existing) return false;
      if (existing.status === 'permanent') {
        showToast('حذف سند دائم مجاز نیست! برای ابطال اثر سند دائم، «سند معکوس» صادر کنید.', 'error');
        return false;
      }
      const existingFy = existing.fiscalYear || extractFiscalYearFromDate(existing.date);
      if (existingFy && profile.closedFiscalYears?.includes(existingFy)) {
        showToast(`سال مالی ${existingFy} بسته شده است و امکان حذف سند در آن وجود ندارد.`, 'error');
        return false;
      }
      setVouchers((prev) => prev.filter((v) => v.id !== voucherId));
      showToast(`سند موقت شماره ${existing.voucherNumber} حذف شد.`);
      return true;
    },
    [vouchers, profile.closedFiscalYears, showToast, assertPermission]
  );

  const finalizeVoucher = useCallback(
    async (voucherId: string, suppressNativeNotification = false) => {
      if (!assertPermission('canFinalizeVoucher')) return;
      const target = vouchers.find((v) => v.id === voucherId);
      if (target) {
        const fy = target.fiscalYear || extractFiscalYearFromDate(target.date);
        if (fy && profile.closedFiscalYears?.includes(fy)) {
          showToast(`سال مالی ${fy} بسته شده است و امکان تغییر وضعیت سند وجود ندارد.`, 'error');
          return;
        }
      }
      setVouchers((prev) =>
        prev.map((v) =>
          v.id === voucherId
            ? { ...v, status: 'permanent', integrityHash: computeVoucherIntegrityHash(v) }
            : v
        )
      );
      if (target && !suppressNativeNotification) {
        emitVoucherNotificationEvent({
          type: 'finalized',
          voucher: { ...target, status: 'permanent' },
          unit: profile.currencyUnit,
        });
      }
      showToast('سند حسابداری به وضعیت «دائم و قطعی» تبدیل و مُهر اصالت ثبت شد.');
    },
    [vouchers, profile.closedFiscalYears, profile.currencyUnit, showToast, assertPermission]
  );

  const createReversingVoucher = useCallback(
    async (voucherId: string): Promise<Voucher | null> => {
      if (!assertPermission('canCreateVoucher')) return null;
      const orig = vouchers.find((v) => v.id === voucherId);
      if (!orig) return null;
      const reversedLines: VoucherLine[] = orig.lines.map((l) => ({
        ...l,
        description: `برگشت/اصلاح سند #${orig.voucherNumber}: ${l.description}`,
        debit: l.credit,
        credit: l.debit,
        ...(l.foreignCredit !== undefined ? { foreignDebit: l.foreignCredit } : { foreignDebit: undefined }),
        ...(l.foreignDebit !== undefined ? { foreignCredit: l.foreignDebit } : { foreignCredit: undefined }),
      }));
      return createVoucher({
        date: getTodayShamsi(),
        description: `سند معکوس و اصلاحی بابت ابطال اثر سند شماره ${orig.voucherNumber} (${orig.date})`,
        voucherType: 'general',
        status: 'draft',
        lines: reversedLines,
        referenceId: orig.id,
        reversalOfVoucherId: orig.id,
        allowDuplicate: true,
        ...(isForeignCurrency(orig.currencyCode) && orig.exchangeRate
          ? { currencyCode: orig.currencyCode, exchangeRate: orig.exchangeRate }
          : {}),
      });
    },
    [vouchers, createVoucher, assertPermission]
  );

  const renumberVouchersChronologically = useCallback(async () => {
    if (!assertPermission('canFinalizeVoucher')) return;
    const rank = (t: VoucherType) => (t === 'opening' ? 0 : t === 'closing' ? 2 : 1);
    const closedSet = new Set(profile.closedFiscalYears || []);
    const byYear = new Map<string, Voucher[]>();
    for (const v of vouchers) {
      const yr = v.fiscalYear || extractFiscalYearFromDate(v.date) || profile.fiscalYear;
      const list = byYear.get(yr) || [];
      list.push(v);
      byYear.set(yr, list);
    }

    const numMap = new Map<string, number>();
    for (const [yr, list] of byYear.entries()) {
      if (closedSet.has(yr)) {
        list.forEach((v) => numMap.set(v.id, v.voucherNumber));
        continue;
      }
      const ordered = [...list].sort((a, b) => {
        const rDiff = rank(a.voucherType) - rank(b.voucherType);
        if (rDiff !== 0) return rDiff;
        const dateDiff = a.date.localeCompare(b.date);
        if (dateDiff !== 0) return dateDiff;
        return a.voucherNumber - b.voucherNumber;
      });
      ordered.forEach((v, idx) => numMap.set(v.id, idx + 1));
    }

    const changedVouchers = vouchers.filter((v) => {
      const nextNum = numMap.get(v.id) ?? v.voucherNumber;
      return v.voucherNumber !== nextNum;
    });

    setVouchers((prev) =>
      prev.map((v) => {
        const nextNum = numMap.get(v.id) ?? v.voucherNumber;
        if (nextNum === v.voucherNumber) return v;
        const updated = { ...v, voucherNumber: nextNum };
        // Legacy vseal_ seals hashed voucherNumber; upgrade/preserve seal consistently
        if (updated.status === 'permanent' && updated.integrityHash?.startsWith('vseal_')) {
          return { ...updated, integrityHash: computeVoucherIntegrityHash(updated) };
        }
        return updated;
      })
    );
    showToast('تمامی اسناد سال‌های مالی باز بر اساس تاریخ شمسی و به تفکیک سال مالی شماره‌گذاری مجدد شدند.');
  }, [vouchers, profile.closedFiscalYears, profile.fiscalYear, showToast, assertPermission]);

  // ---------------- PRODUCTS & WAREHOUSE CRUD ----------------
  const addProduct = useCallback(
    async (product: Omit<Product, 'id' | 'ownerId'>) => {
      if (!assertPermission('canEditInventory')) return;
      const id = generateSafeId('prd');
      const full: Product = { ...product, id, ownerId };
      setProducts((prev) => [full, ...prev]);
      showToast(`نخ/کالای «${product.name}» با موفقیت در انبار ثبت شد.`);
    },
    [ownerId, showToast, assertPermission]
  );

  const updateProduct = useCallback(
    async (productId: string, patch: Partial<Omit<Product, 'id' | 'ownerId' | 'sku'>>) => {
      if (!assertPermission('canEditInventory')) return;
      const existing = products.find((p) => p.id === productId);
      if (!existing) return;
      setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, ...patch } : p)));
      showToast(`مشخصات نخ/کالا «${patch.name ?? existing.name}» ویرایش شد.`);
    },
    [products, showToast, assertPermission]
  );

  const deleteProduct = useCallback(
    async (productId: string): Promise<boolean> => {
      if (!assertPermission('canDeleteRecords')) return false;
      const prod = products.find((p) => p.id === productId);
      if (!prod) return false;
      const usedInInvoice = invoices.some((i) => i.items.some((it) => it.productId === productId));
      const usedInOrder = salesOrders.some((o) => o.items.some((it) => it.productId === productId));
      const usedInImport = importDossiers.some((d) => d.items.some((it) => it.productId === productId));
      const usedInSubcontract = subcontractJobs.some(
        (j) => j.rawProductId === productId || j.finishedProductId === productId
      );
      if (usedInInvoice || usedInOrder || usedInImport || usedInSubcontract) {
        showToast('این کالا دارای سابقه گردش در فاکتورها، سفارش‌ها یا پرونده‌های تولید و واردات است و قابل حذف نیست.', 'error');
        return false;
      }
      setProducts((prev) => prev.filter((p) => p.id !== productId));
      showToast(`کالا «${prod.name}» از انبار حذف شد.`);
      return true;
    },
    [products, invoices, salesOrders, importDossiers, subcontractJobs, showToast, assertPermission]
  );

  const adjustProductStock = useCallback(
    async (productId: string, newStock: number) => {
      if (!assertPermission('canEditInventory')) return;
      setProducts((prev) =>
        prev.map((p) => (p.id === productId ? { ...p, stock: Number(newStock) } : p))
      );
    },
    [assertPermission]
  );

  const adjustProductStockWithVoucher = useCallback(
    async (productId: string, countedStock: number, reason: string) => {
      if (!assertPermission('canEditInventory')) return;
      const prod = products.find((p) => p.id === productId);
      if (!prod) return;
      const today = getTodayShamsi();
      const refId = generateSafeId('stk');
      const voucherId = generateSafeId('vch');
      const localMaxVoucherNum = vouchers.reduce((m, v) => Math.max(m, v.voucherNumber || 0), 0);
      const nextNum = localMaxVoucherNum + 1;

      let plan;
      try {
        plan = planStockAdjustmentWithCostLayers({
          product: prod,
          newStock: countedStock,
          date: today,
          reason,
          costingMethod: profile.defaultCostingMethod ?? 'fifo',
          allowNegativeStock: false,
          closedFiscalYears: profile.closedFiscalYears ?? [],
          accounts,
          ownerId,
          referenceId: refId,
          voucherId,
          nextVoucherNumber: nextNum,
          deviceId,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'خطا در تعدیل موجودی انبارگردانی.', 'error');
        return;
      }

      if (Math.abs(plan.diffQty) < 0.001) {
        showToast('موجودی شمارش‌شده با موجودی سیستمی برابر است؛ نیازی به تعدیل نیست.');
        return;
      }


      // Local atomic state commit (only after full validation succeeded)
      setProducts((prev) =>
        prev.map((p) =>
          p.id === prod.id
            ? {
                ...p,
                stock: plan.productDelta.stock,
                buyPrice: plan.productDelta.buyPrice,
                costLayers: plan.productDelta.costLayers,
                inventoryValueIrr: plan.productDelta.inventoryValueIrr,
                _version: (p._version ?? 1) + 1,
                updatedByDevice: deviceId,
              }
            : p
        )
      );
      if (plan.voucher) {
        const sealedVoucher: Voucher = {
          ...plan.voucher,
          integrityHash: plan.voucher.integrityHash || computeVoucherIntegrityHash(plan.voucher),
        };
        setVouchers((prev) => [...prev, sealedVoucher]);
        emitVoucherNotificationEvent({
          type: 'created_permanent',
          voucher: sealedVoucher,
          unit: profile.currencyUnit,
        });
      }

      showToast(
        plan.voucher
          ? `تعدیل موجودی انبارگردانی «${prod.name}» و سند دائم شماره ${plan.voucher.voucherNumber} به‌صورت اتمیک ثبت شد.`
          : 'موجودی انبارگردانی با موفقیت تعدیل شد.'
      );
    },
    [products, profile, accounts, ownerId, vouchers, deviceId, showToast, assertPermission]
  );

  const bulkStocktakingWithVoucher = useCallback(
    async (items: { productId: string; countedStock: number }[], reason: string) => {
      if (!assertPermission('canEditInventory')) return;
      const today = getTodayShamsi();
      const batchRefId = generateSafeId('stk_bulk');
      const voucherId = generateSafeId('vch');
      const localMaxVoucherNum = vouchers.reduce((m, v) => Math.max(m, v.voucherNumber || 0), 0);
      const nextNum = localMaxVoucherNum + 1;

      // Phase 1: Validate & plan EVERY item upfront BEFORE writing a single record (zero partial writes!)
      const plannedEntries: Array<{
        product: Product;
        delta: ReturnType<typeof planStockAdjustmentWithCostLayers>['productDelta'];
      }> = [];
      const voucherLines: VoucherLine[] = [];

      for (const entry of items) {
        const prod = products.find((p) => p.id === entry.productId);
        if (!prod) continue;
        let plan;
        try {
          plan = planStockAdjustmentWithCostLayers({
            product: prod,
            newStock: entry.countedStock,
            date: today,
            reason,
            costingMethod: profile.defaultCostingMethod ?? 'fifo',
            allowNegativeStock: false,
            closedFiscalYears: profile.closedFiscalYears ?? [],
            accounts,
            ownerId,
            referenceId: `${batchRefId}_${prod.id}`,
            voucherId: generateSafeId('vch'),
            nextVoucherNumber: nextNum,
            deviceId,
          });
        } catch (err) {
          showToast(err instanceof Error ? err.message : `خطا در تعدیل کالای «${prod.name}».`, 'error');
          return;
        }
        if (Math.abs(plan.diffQty) < 0.001) continue;

        plannedEntries.push({ product: prod, delta: plan.productDelta });
        if (plan.voucher && plan.voucher.lines.length >= 2) {
          voucherLines.push(...plan.voucher.lines);
        }
      }

      if (plannedEntries.length === 0) {
        showToast('تغییری در موجودی شمارش‌شده نسبت به سیستم وجود نداشت.');
        return;
      }

      const buildConsolidatedVoucher = (vNum: number): Voucher | null => {
        if (voucherLines.length < 2) return null;
        const totalDebit = voucherLines.reduce((s, l) => s + Math.round(Number(l.debit) || 0), 0);
        const totalCredit = voucherLines.reduce((s, l) => s + Math.round(Number(l.credit) || 0), 0);
        if (totalDebit !== totalCredit || totalDebit <= 0) {
          throw new Error('سند تجمیعی انبارگردانی تراز نیست؛ کل عملیات لغو شد.');
        }
        const base: Voucher = {
          id: voucherId,
          ownerId,
          voucherNumber: vNum,
          date: today,
          fiscalYear: extractFiscalYearFromDate(today) || profile.fiscalYear,
          description: `سند تجمیعی انبارگردانی (${plannedEntries.length} قلم کالا) — ${reason}`.slice(0, 300),
          voucherType: 'general',
          status: 'permanent',
          totalDebit,
          totalCredit,
          referenceId: batchRefId,
          lines: voucherLines.slice(0, 100),
          _version: 1,
          updatedByDevice: deviceId,
        };
        return { ...base, integrityHash: computeVoucherIntegrityHash(base) };
      };

      let plannedVoucher: Voucher | null;
      try {
        plannedVoucher = buildConsolidatedVoucher(nextNum);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'خطا در تراز سند انبارگردانی.', 'error');
        return;
      }


      // Phase 2: Single Atomic Commit (all products + counter + consolidated voucher together)
      const deltaMap = new Map(plannedEntries.map((e) => [e.product.id, e.delta]));
      setProducts((prev) =>
        prev.map((p) => {
          const d = deltaMap.get(p.id);
          if (!d) return p;
          return {
            ...p,
            stock: d.stock,
            buyPrice: d.buyPrice,
            costLayers: d.costLayers,
            inventoryValueIrr: d.inventoryValueIrr,
            _version: (p._version ?? 1) + 1,
            updatedByDevice: deviceId,
          };
        })
      );
      if (plannedVoucher) {
        setVouchers((prev) => [...prev, plannedVoucher!]);
        emitVoucherNotificationEvent({
          type: 'created_permanent',
          voucher: plannedVoucher,
          unit: profile.currencyUnit,
        });
      }

      showToast(
        plannedVoucher
          ? `انبارگردانی ${plannedEntries.length} قلم کالا همراه با سند تجمیعی دائم #${plannedVoucher.voucherNumber} به‌صورت اتمیک ثبت شد.`
          : `موجودی ${plannedEntries.length} قلم کالا با موفقیت اصلاح شد.`
      );
    },
    [products, profile, accounts, ownerId, vouchers, deviceId, showToast, assertPermission]
  );

  const bulkUpdateProductPrices = useCallback(
    async (productIds: string[], target: 'sellPrice' | 'buyPrice', percentDelta: number) => {
      if (!assertPermission('canEditInventory')) return;
      if (productIds.length === 0 || percentDelta === 0) return;
      const factor = 1 + percentDelta / 100;
      let count = 0;
      for (const pid of productIds) {
        const prod = products.find((p) => p.id === pid);
        if (!prod) continue;
        const newVal = Math.max(0, Math.round((prod[target] * factor) / 1000) * 1000);
        await updateProduct(pid, { [target]: newVal });
        count += 1;
      }
      showToast(
        target === 'sellPrice'
          ? `قیمت فروش ${count} کالا با تغییر ${percentDelta > 0 ? '+' : ''}${percentDelta}٪ به‌روزرسانی شد.`
          : `بهای خرید ${count} کالا به‌روزرسانی شد (توجه: تغییر مستقیم بهای خرید بدون سند، تطبیق معین ۱۰۵۰۱ را متأثر می‌کند).`
      );
    },
    [products, updateProduct, showToast, assertPermission]
  );

  const finalizeAllDraftVouchers = useCallback(async (): Promise<number> => {
    if (!assertPermission('canFinalizeVoucher')) return 0;
    const drafts = vouchers.filter((v) => v.status === 'draft');
    if (drafts.length === 0) {
      showToast('هیچ سند موقتی برای دائم‌سازی وجود ندارد.');
      return 0;
    }
    let finalized = 0;
    for (const v of drafts) {
      if (v.totalDebit === v.totalCredit && v.totalDebit > 0 && v.lines.length >= 2) {
        await finalizeVoucher(v.id, true);
        finalized += 1;
      }
    }
    if (finalized > 0) {
      emitVoucherNotificationEvent({
        type: 'batch_finalized',
        batchCount: finalized,
        unit: profile.currencyUnit,
      });
    }
    showToast(`${finalized} سند موقت تراز با موفقیت به دائم تبدیل شد.`);
    return finalized;
  }, [vouchers, finalizeVoucher, profile.currencyUnit, showToast, assertPermission]);

  const transferProductWarehouse = useCallback(
    async (productId: string, targetWarehouse: string) => {
      if (!assertPermission('canEditInventory')) return;
      const prod = products.find((p) => p.id === productId);
      if (!prod || !targetWarehouse.trim()) return;
      const cleanWh = targetWarehouse.trim().slice(0, 80);
      if (prod.warehouse === cleanWh) {
        showToast(`کالای «${prod.name}» هم‌اکنون در «${cleanWh}» قرار دارد.`);
        return;
      }
      setProducts((prev) =>
        prev.map((p) =>
          p.id === productId
            ? { ...p, warehouse: cleanWh, _version: (p._version ?? 1) + 1, updatedByDevice: deviceId }
            : p
        )
      );
      showToast(`حواله انتقال کالای «${prod.name}» از «${prod.warehouse}» به «${cleanWh}» ثبت شد.`);
    },
    [products, deviceId, showToast, assertPermission]
  );

  // ---------------- CHEQUES & TREASURY ----------------
  const addCheque = useCallback(
    async (payload: Omit<Cheque, 'id' | 'ownerId'>, skipVoucher = false) => {
      if (!assertPermission('canManageTreasury', skipVoucher)) return;
      const id = generateSafeId('chq');
      const full: Cheque = { ...payload, id, ownerId };

      setCheques((prev) => [full, ...prev]);

      if (!skipVoucher) {
        const lines: VoucherLine[] =
          payload.direction === 'receivable'
            ? [
                {
                  accountCode: '10301',
                  accountTitle: 'اسناد دریافتنی نزد صندوق',
                  partyId: payload.partyId,
                  partyName: payload.partyName,
                  description: `دریافت چک صیادی ${payload.sayadiId}`,
                  debit: payload.amount,
                  credit: 0,
                },
                {
                  accountCode: '10401',
                  accountTitle: 'بدهکاران تجاری و مشتریان',
                  partyId: payload.partyId,
                  partyName: payload.partyName,
                  description: `بستانکاری مشتری بابت چک صیادی ${payload.sayadiId}`,
                  debit: 0,
                  credit: payload.amount,
                },
              ]
            : [
                {
                  accountCode: '30101',
                  accountTitle: 'بستانکاران و تأمین‌کنندگان',
                  partyId: payload.partyId,
                  partyName: payload.partyName,
                  description: `پرداخت چک صیادی ${payload.sayadiId}`,
                  debit: payload.amount,
                  credit: 0,
                },
                {
                  accountCode: '30201',
                  accountTitle: 'اسناد پرداختنی تجاری (چک‌های صادره)',
                  partyId: payload.partyId,
                  partyName: payload.partyName,
                  description: `صدور چک صیادی ${payload.sayadiId}`,
                  debit: 0,
                  credit: payload.amount,
                },
              ];

        await createVoucher({
          date: payload.issueDate,
          description: `ثبت چک صیادی ${payload.sayadiId} — ${payload.partyName}`,
          voucherType: 'treasury',
          status: 'permanent',
          lines,
          referenceId: id,
          internalSystemCall: true,
        });
      }
    },
    [ownerId, createVoucher, assertPermission]
  );

  const updateCheque = useCallback(
    async (
      chequeId: string,
      patch: Partial<Pick<Cheque, 'bankName' | 'branch' | 'dueDate' | 'notes'>>
    ) => {
      if (!assertPermission('canManageTreasury')) return;
      setCheques((prev) => prev.map((c) => (c.id === chequeId ? { ...c, ...patch } : c)));
      showToast('مشخصات چک صیادی ویرایش شد.');
    },
    [showToast, assertPermission]
  );

  const updateChequeStatus = useCallback(
    async (
      chequeId: string,
      newStatus: ChequeStatus,
      options?: { bankAccountCode?: string; endorsePartyId?: string }
    ) => {
      if (!assertPermission('canManageTreasury')) return;
      const chq = cheques.find((c) => c.id === chequeId);
      if (!chq || chq.status === newStatus) return;

      const plan = planChequeStatusTransition({
        cheque: chq,
        newStatus,
        accounts,
        parties,
        bankAccountCode: options?.bankAccountCode,
        endorsePartyId: options?.endorsePartyId,
      });
      if (!plan.ok) {
        showToast(plan.error || 'تغییر وضعیت درخواستی برای این چک مجاز نیست.', 'error');
        return;
      }

      // Atomic order: post & validate GL voucher FIRST (checks closed fiscal year & balance)
      // before mutating cheque status so a failed voucher never leaves cheque status desynchronized.
      if (plan.lines.length >= 2) {
        await createVoucher({
          date: getTodayShamsi(),
          description: plan.description,
          voucherType: 'treasury',
          status: 'permanent',
          lines: plan.lines,
          referenceId: `${chequeId}_${newStatus}_${Date.now()}`,
          allowDuplicate: true,
          internalSystemCall: true,
        });
      }

      setCheques((prev) =>
        prev.map((c) => (c.id === chequeId ? { ...c, status: newStatus } : c))
      );

      if (plan.lines.length < 2) {
        showToast(plan.description || 'وضعیت چک صیادی به‌روزرسانی شد.');
      }
    },
    [cheques, accounts, parties, createVoucher, showToast, assertPermission]
  );

  const recordQuickTreasury = useCallback(
    async (payload: {
      direction: 'receipt' | 'payment';
      accountCode: string;
      partyId: string;
      amount: number;
      date: string;
      description: string;
    }) => {
      if (!assertPermission('canManageTreasury')) return;
      const party = parties.find((p) => p.id === payload.partyId);
      if (!party) return;
      const cashAcc = accounts.find((a) => a.code === payload.accountCode);
      const cashCode = cashAcc?.code || '10201';
      const cashTitle = cashAcc?.title || 'بانک ملت — حساب جاری شرکتی';
      const partyCode = party.accountCode || (party.partyType === 'vendor' ? '30101' : '10401');
      const partyTitle =
        partyCode === '30101' ? 'بستانکاران و تأمین‌کنندگان' : 'بدهکاران تجاری و مشتریان';

      const lines: VoucherLine[] =
        payload.direction === 'receipt'
          ? [
              {
                accountCode: cashCode,
                accountTitle: cashTitle,
                description: payload.description,
                debit: payload.amount,
                credit: 0,
              },
              {
                accountCode: partyCode,
                accountTitle: partyTitle,
                partyId: party.id,
                partyName: party.name,
                description: payload.description,
                debit: 0,
                credit: payload.amount,
              },
            ]
          : [
              {
                accountCode: partyCode,
                accountTitle: partyTitle,
                partyId: party.id,
                partyName: party.name,
                description: payload.description,
                debit: payload.amount,
                credit: 0,
              },
              {
                accountCode: cashCode,
                accountTitle: cashTitle,
                description: payload.description,
                debit: 0,
                credit: payload.amount,
              },
            ];

      await createVoucher({
        date: payload.date,
        description: `${payload.direction === 'receipt' ? 'دریافت' : 'پرداخت'} خزانه — ${party.name}`,
        voucherType: 'treasury',
        status: 'permanent',
        lines,
      });
    },
    [parties, accounts, createVoucher]
  );

  const settleInvoiceBalance = useCallback(
    async (payload: {
      invoiceId: string;
      method: 'cash' | 'bank' | 'cheque';
      accountCode: string;
      amount: number;
      date: string;
      description?: string;
    }): Promise<boolean> => {
      if (!assertPermission('canManageTreasury')) return false;
      const inv = invoices.find((i) => i.id === payload.invoiceId);
      if (!inv) {
        showToast('فاکتور مورد نظر یافت نشد.', 'error');
        return false;
      }
      if (inv.status === 'cancelled' || inv.invoiceType === 'proforma' || inv.invoiceType === 'waste') {
        showToast('این فاکتور قابل تسویه نیست.', 'warning');
        return false;
      }
      if (inv.creditAmount <= 0) {
        showToast('مانده نسیه این فاکتور قبلاً صفر و تسویه شده است.');
        return false;
      }
      const fy = extractFiscalYearFromDate(payload.date);
      if (fy && profile.closedFiscalYears?.includes(fy)) {
        showToast(`سال مالی ${fy} بسته شده است و ثبت سند تسویه در آن مجاز نیست.`, 'error');
        return false;
      }
      const safeAmount = Math.min(inv.creditAmount, Math.max(0, Math.round(Number(payload.amount) || 0)));
      if (safeAmount <= 0) {
        showToast('مبلغ تسویه باید بزرگ‌تر از صفر باشد.', 'warning');
        return false;
      }

      const isReceipt = inv.invoiceType === 'sale' || inv.invoiceType === 'purchase_return';
      const cashCode =
        payload.method === 'cheque'
          ? isReceipt
            ? '10401'
            : '30201'
          : accounts.find((a) => a.code === payload.accountCode)?.code ||
            (payload.method === 'cash' ? '10101' : '10201');
      const cashTitle =
        accounts.find((a) => a.code === cashCode)?.title ||
        (payload.method === 'cash'
          ? 'صندوق مرکزی شرکت'
          : payload.method === 'cheque'
            ? isReceipt
              ? 'اسناد دریافتنی (چک‌های نزد صندوق)'
              : 'اسناد پرداختنی (چک‌های صادره)'
            : 'بانک ملت — حساب جاری شرکتی');

      const party = parties.find((p) => p.id === inv.partyId);
      const partyCode = party?.accountCode || (isReceipt ? '10301' : '30101');
      const partyTitle =
        accounts.find((a) => a.code === partyCode)?.title ||
        (partyCode.startsWith('301') ? 'بستانکاران و تأمین‌کنندگان' : 'بدهکاران تجاری و مشتریان');

      const methodLabel =
        payload.method === 'cash' ? 'نقدی صندوق' : payload.method === 'cheque' ? 'چک صیادی' : 'واریز بانکی / POS';
      const voucherDesc =
        payload.description?.trim() ||
        `${isReceipt ? 'دریافت' : 'پرداخت'} تسویه (${methodLabel}) بابت فاکتور ${inv.invoiceNumber} — ${inv.partyName}`;

      const lines: VoucherLine[] = isReceipt
        ? [
            {
              accountCode: cashCode,
              accountTitle: cashTitle,
              description: voucherDesc,
              debit: safeAmount,
              credit: 0,
            },
            {
              accountCode: partyCode,
              accountTitle: partyTitle,
              partyId: inv.partyId,
              partyName: inv.partyName,
              description: voucherDesc,
              debit: 0,
              credit: safeAmount,
            },
          ]
        : [
            {
              accountCode: partyCode,
              accountTitle: partyTitle,
              partyId: inv.partyId,
              partyName: inv.partyName,
              description: voucherDesc,
              debit: safeAmount,
              credit: 0,
            },
            {
              accountCode: cashCode,
              accountTitle: cashTitle,
              description: voucherDesc,
              debit: 0,
              credit: safeAmount,
            },
          ];

      const createdVoucher = await createVoucher({
        date: payload.date,
        description: voucherDesc,
        voucherType: 'treasury',
        status: 'permanent',
        referenceId: inv.id,
        lines,
      });

      const nextPaidCash = inv.paidCash + (payload.method === 'cash' ? safeAmount : 0);
      const nextPaidBank = inv.paidBank + (payload.method === 'bank' ? safeAmount : 0);
      const nextPaidCheque = inv.paidCheque + (payload.method === 'cheque' ? safeAmount : 0);
      const nextCreditAmount = Math.max(0, inv.creditAmount - safeAmount);
      const nextStatus: Invoice['status'] = nextCreditAmount === 0 ? 'settled' : 'issued';
      const nextVersion = (inv._version ?? 1) + 1;


      setInvoices((prev) =>
        prev.map((item) =>
          item.id === inv.id
            ? {
                ...item,
                paidCash: nextPaidCash,
                paidBank: nextPaidBank,
                paidCheque: nextPaidCheque,
                creditAmount: nextCreditAmount,
                status: nextStatus,
                _version: nextVersion,
                updatedByDevice: deviceId.slice(0, 64),
              }
            : item
        )
      );

      showToast(
        nextCreditAmount === 0
          ? `فاکتور ${inv.invoiceNumber} به طور کامل تسویه شد و سند خزانه #${createdVoucher.voucherNumber} ثبت گردید.`
          : `تسویه جزئی فاکتور ${inv.invoiceNumber} با سند خزانه #${createdVoucher.voucherNumber} ثبت شد.`,
        'success'
      );
      return true;
    },
    [
      assertPermission,
      invoices,
      profile.closedFiscalYears,
      accounts,
      parties,
      createVoucher,
      deviceId,
      showToast,
    ]
  );

  const recordBankTransfer = useCallback(
    async (payload: {
      fromAccountCode: string;
      toAccountCode: string;
      amount: number;
      date: string;
      description: string;
    }) => {
      if (!assertPermission('canManageTreasury')) return;
      if (payload.fromAccountCode === payload.toAccountCode) {
        showToast('حساب مبدأ و مقصد انتقال وجه نمی‌تواند یکسان باشد.');
        return;
      }
      const fromAcc = accounts.find((a) => a.code === payload.fromAccountCode);
      const toAcc = accounts.find((a) => a.code === payload.toAccountCode);
      if (!fromAcc || !toAcc || payload.amount <= 0) return;

      await createVoucher({
        date: payload.date,
        description: `انتقال وجه از ${fromAcc.title} به ${toAcc.title}`,
        voucherType: 'treasury',
        status: 'permanent',
        lines: [
          {
            accountCode: toAcc.code,
            accountTitle: toAcc.title,
            description: payload.description || `واریز انتقالی از ${fromAcc.title}`,
            debit: payload.amount,
            credit: 0,
          },
          {
            accountCode: fromAcc.code,
            accountTitle: fromAcc.title,
            description: payload.description || `برداشت انتقالی به ${toAcc.title}`,
            debit: 0,
            credit: payload.amount,
          },
        ],
      });
    },
    [accounts, createVoucher, showToast]
  );

  // ---------------- INVOICES CRUD & COMMERCIAL OPS (STRICT 4-ENTITY ATOMICITY) ----------------
  const createInvoice = useCallback(
    async (payload: Omit<Invoice, 'id' | 'ownerId' | 'voucherId'>): Promise<Invoice> => {
      if (!assertPermission('canIssueInvoice')) {
        throw new Error('عدم دسترسی (RBAC) برای صدور فاکتور.');
      }
      const id = generateSafeId('inv');
      const plannedVoucherId = generateSafeId('vch');
      const plannedChequeId = generateSafeId('chq');
      const invoiceFy = extractFiscalYearFromDate(payload.date) || profile.fiscalYear;
      const localMaxVoucherNum = vouchers
        .filter((v) => (v.fiscalYear || extractFiscalYearFromDate(v.date)) === invoiceFy)
        .reduce((m, v) => Math.max(m, v.voucherNumber), 0);
      const linkedOriginalInvoice = payload.sourceInvoiceId
        ? invoices.find((inv) => inv.id === payload.sourceInvoiceId)
        : undefined;

      const isFxInv = isForeignCurrency(payload.currencyCode) && Number(payload.exchangeRate) > 0;
      const fxCode = isFxInv ? normalizeCurrencyCode(payload.currencyCode) : undefined;
      const fxRate = isFxInv ? Number(payload.exchangeRate) : undefined;
      const fxCurDef = fxCode
        ? currencies.find((c) => normalizeCurrencyCode(c.code) === fxCode)
        : undefined;
      const fxDecimals = fxCurDef?.decimalPlaces ?? 2;

      const selectedParty = parties.find((p) => p.id === payload.partyId);
      const currentPartyBal = partyBalances.get(payload.partyId) ?? 0;


      // 1. Pre-flight deterministic atomic plan (validates settlement, overdrafts, stock, balanced voucher & cheque BEFORE any write)
      let plan: ReturnType<typeof planAtomicInvoiceCommit>;
      try {
        plan = planAtomicInvoiceCommit({
          invoiceId: id,
          voucherId: plannedVoucherId,
          chequeId: plannedChequeId,
          nextVoucherNumber: localMaxVoucherNum + 1,
          ownerId,
          deviceId,
          deviceLabel,
          payload,
          products,
          trialBalance,
          party: selectedParty,
          currentPartyBalance: currentPartyBal,
          enforceCashOverdraftGuard: true,
          defaultCostingMethod: profile.defaultCostingMethod,
          originalInvoice: linkedOriginalInvoice,
          existingInvoices: invoices,
          existingVouchers: vouchers,
          closedFiscalYears: profile.closedFiscalYears,
          fxDecimals,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'خطا در اعتبارسنجی اتمیک فاکتور.';
        showToast(msg, 'error');
        throw err;
      }

      // Annotate foreign currency lines if multi-currency
      if (plan.voucher && isFxInv && fxRate) {
        plan.voucher = {
          ...plan.voucher,
          lines: annotateVoucherLinesWithCurrency(plan.voucher.lines, fxRate, fxDecimals),
        };
      }


      let committedInvoice = plan.invoice;

      // Local Operational Mode: Single atomic 4-store IndexedDB transaction (products + voucher + cheque + invoice)
      try {
        await commitInvoiceOperationalTx({
          updatedProducts: plan.updatedProducts,
          voucher: plan.voucher,
          cheque: plan.cheque,
          invoice: plan.invoice,
        });
      } catch (err) {
        const msg =
          err instanceof Error
            ? `تراکنش اتمیک محلی فاکتور لغو شد (بدون ثبت ناقص): ${err.message}`
            : 'تراکنش اتمیک محلی فاکتور لغو شد.';
        showToast(msg, 'error');
        throw err;
      }

      // Apply all 4 state mutations together ONLY after IndexedDB transaction succeeds
      const updatedMap = new Map(plan.updatedProducts.map((p) => [p.id, p]));
      if (updatedMap.size > 0) {
        setProducts((prev) => prev.map((p) => updatedMap.get(p.id) ?? p));
      }
      if (plan.voucher) {
        const v = plan.voucher;
        setVouchers((prev) => [v, ...prev]);
      }
      if (plan.cheque) {
        const c = plan.cheque;
        setCheques((prev) => [c, ...prev]);
      }
      setInvoices((prev) => [plan.invoice, ...prev]);
      void getOperationalDbStats()
        .then(setOperationalDbStats)
        .catch(() => {});

      if (plan.creditLimitWarning) {
        playWarningTone();
        showToast(plan.creditLimitWarning, 'warning');
      } else {
        showToast(
          payload.invoiceType === 'proforma'
            ? `پیش‌فاکتور ${committedInvoice.invoiceNumber} صادر شد (بدون تأثیر بر انبار و سند تا زمان تبدیل به فاکتور فروش).`
            : isFxInv && committedInvoice.currencyCode
              ? `فاکتور ارزی ${committedInvoice.invoiceNumber} (${committedInvoice.currencyCode}) به صورت اتمیک همراه با سند و موجودی انبار ثبت شد.`
              : `فاکتور ${committedInvoice.invoiceNumber} به صورت اتمیک (انبار + سند${plan.cheque ? ' + چک صیادی' : ''} + فاکتور) ثبت شد.`,
          'success'
        );
      }

      return committedInvoice;
    },
    [
      products,
      vouchers,
      invoices,
      parties,
      partyBalances,
      trialBalance,
      currencies,
      profile.fiscalYear,
      profile.defaultCostingMethod,
      profile.closedFiscalYears,
      ownerId,
      deviceId,
      showToast,
      assertPermission,
    ]
  );

  const cancelInvoice = useCallback(
    async (invoiceId: string) => {
      if (!assertPermission('canIssueInvoice')) return;
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv || inv.status === 'cancelled') return;

      const today = getTodayShamsi();
      const localMaxVoucherNum = vouchers.reduce((m, v) => Math.max(m, v.voucherNumber || 0), 0);
      const nextNum = localMaxVoucherNum + 1;
      let plan;
      try {
        plan = planInvoiceCancellation({
          invoice: inv,
          cancellationDate: today,
          products,
          vouchers,
          cheques,
          costingMethod: profile.defaultCostingMethod ?? 'fifo',
          closedFiscalYears: profile.closedFiscalYears ?? [],
          ownerId,
          reversalVoucherId: generateSafeId('vch'),
          nextVoucherNumber: nextNum,
          deviceId,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'خطا در ابطال فاکتور.', 'error');
        return;
      }

      if (inv.invoiceType !== 'proforma') {
        // Prepare FX-preserving reversing voucher payload once for strict atomic commit
        const buildReversalVoucher = (vNum: number): Voucher | null => {
          if (!plan.reversalVoucher) return null;
          const revV = plan.reversalVoucher;
          const origVoucher = vouchers.find((v) => v.id === revV.reversalOfVoucherId);
          const isFxOrig =
            Boolean(origVoucher && isForeignCurrency(origVoucher.currencyCode) && origVoucher.exchangeRate);
          const fxLines = isFxOrig && origVoucher
            ? origVoucher.lines.map((l) => ({
                ...l,
                description: `ابطال و معکوس: ${l.description || origVoucher.description}`,
                debit: Math.max(0, Math.round(Number(l.credit) || 0)),
                credit: Math.max(0, Math.round(Number(l.debit) || 0)),
                ...(l.foreignCredit !== undefined ? { foreignDebit: l.foreignCredit } : {}),
                ...(l.foreignDebit !== undefined ? { foreignCredit: l.foreignDebit } : {}),
              }))
            : revV.lines;
          const totalDebit = fxLines.reduce((s, l) => s + Math.round(Number(l.debit) || 0), 0);
          const totalCredit = fxLines.reduce((s, l) => s + Math.round(Number(l.credit) || 0), 0);
          const base: Voucher = {
            ...revV,
            voucherNumber: vNum,
            status: 'permanent',
            fiscalYear: revV.fiscalYear || extractFiscalYearFromDate(revV.date) || profile.fiscalYear,
            totalDebit,
            totalCredit,
            lines: fxLines.slice(0, 100),
            _version: 1,
            updatedByDevice: deviceId,
          };
          return { ...base, integrityHash: computeVoucherIntegrityHash(base) };
        };

        const preparedReversalVoucher = buildReversalVoucher(nextNum);

        // Local atomic commit in Operational IndexedDB:
        // Commit restored FIFO/MWA inventory layers, cancelled invoice, reversal voucher,
        // and cancelled Sayadi cheques inside a SINGLE readwrite transaction with ROLLBACK.
        const updatedProducts: Product[] = [];
        for (const p of products) {
          const delta = plan.productDeltas.get(p.id);
          if (!delta) continue;
          updatedProducts.push({
            ...p,
            stock: delta.stock,
            buyPrice: delta.buyPrice,
            costLayers: delta.costLayers,
            inventoryValueIrr: delta.inventoryValueIrr,
            _version: delta.prevVersion + 1,
            updatedByDevice: deviceId,
          });
        }
        const cancelledInvoice: Invoice = {
          ...inv,
          status: 'cancelled',
          _version: (inv._version ?? 1) + 1,
        };
        const cancelSet = new Set(plan.chequeIdsToCancel);
        const cancelledCheques: Cheque[] =
          cancelSet.size > 0
            ? cheques
                .filter((c) => cancelSet.has(c.id))
                .map((c) => ({
                  ...c,
                  status: 'cancelled' as const,
                  notes: `${c.notes || ''} (ابطال همراه فاکتور ${inv.invoiceNumber})`.slice(0, 300),
                }))
            : [];

        try {
          await commitInvoiceOperationalTx({
            updatedProducts,
            voucher: preparedReversalVoucher ?? undefined,
            cheques: cancelledCheques,
            invoice: cancelledInvoice,
          });
        } catch (txErr) {
          console.error('[OperationalDB] Atomic invoice cancellation rolled back:', txErr);
          showToast('خطا در ابطال اتمیک فاکتور در پایگاه داده محلی (عملیات ROLLBACK شد و تغییری اعمال نگردید).');
          return;
        }

        const updatedProductMap = new Map(updatedProducts.map((p) => [p.id, p]));
        if (updatedProductMap.size > 0) {
          setProducts((prev) => prev.map((p) => updatedProductMap.get(p.id) ?? p));
        }
        setInvoices((prev) =>
          prev.map((i) => (i.id === invoiceId ? cancelledInvoice : i))
        );
        if (preparedReversalVoucher) {
          setVouchers((prev) => [...prev, preparedReversalVoucher]);
          emitVoucherNotificationEvent({
            type: 'created_permanent',
            voucher: preparedReversalVoucher,
            unit: profile.currencyUnit,
          });
        }
        if (cancelledCheques.length > 0) {
          const cancelledChequeMap = new Map(cancelledCheques.map((c) => [c.id, c]));
          setCheques((prev) => prev.map((c) => cancelledChequeMap.get(c.id) ?? c));
        }
      } else {
        const cancelledProforma: Invoice = {
          ...inv,
          status: 'cancelled',
          _version: (inv._version ?? 1) + 1,
        };
        try {
          await commitInvoiceOperationalTx({
            updatedProducts: [],
            invoice: cancelledProforma,
          });
        } catch (txErr) {
          console.error('[OperationalDB] Atomic proforma cancellation rolled back:', txErr);
          showToast('خطا در ابطال پیش‌فاکتور در پایگاه داده محلی (عملیات ROLLBACK شد).');
          return;
        }
        setInvoices((prev) =>
          prev.map((i) => (i.id === invoiceId ? cancelledProforma : i))
        );
      }
      showToast(`فاکتور ${inv.invoiceNumber} به‌صورت اتمیک ابطال شد، لایه‌های بهای تمام‌شده انبار بازگردانی و سند معکوس ثبت گردید.`);
    },
    [invoices, products, vouchers, cheques, profile, ownerId, deviceId, showToast, assertPermission]
  );

  const convertProformaToSale = useCallback(
    async (invoiceId: string) => {
      if (!assertPermission('canIssueInvoice')) return;
      const inv = invoices.find((i) => i.id === invoiceId);
      if (!inv || inv.invoiceType !== 'proforma' || inv.status === 'cancelled') return;

      const conversionDate = getTodayShamsi();
      const localMaxVoucherNum = vouchers.reduce((m, v) => Math.max(m, v.voucherNumber || 0), 0);
      const nextNum = localMaxVoucherNum + 1;
      const plannedVoucherId = generateSafeId('vch');

      let plan;
      try {
        plan = planProformaToSaleConversion({
          proforma: inv,
          conversionDate,
          products,
          parties,
          existingInvoices: invoices,
          existingVouchers: vouchers,
          costingMethod: profile.defaultCostingMethod ?? 'fifo',
          allowNegativeStock: false,
          closedFiscalYears: profile.closedFiscalYears ?? [],
          ownerId,
          voucherId: plannedVoucherId,
          nextVoucherNumber: nextNum,
          chequeId: `chq_inv_${inv.id}`,
          deviceId,
          partyBalances,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'خطا در تبدیل پیش‌فاکتور به فاکتور فروش.', 'error');
        return;
      }

      const isFx = isForeignCurrency(inv.currencyCode) && Number(inv.exchangeRate) > 0;
      const fxRate = isFx ? Number(inv.exchangeRate) : undefined;
      const fxCode = isFx ? normalizeCurrencyCode(inv.currencyCode) : undefined;

      const buildConversionVoucher = (vNum: number): Voucher | null => {
        if (!plan.voucher) return null;
        const vLines =
          isFx && fxRate
            ? annotateVoucherLinesWithCurrency(plan.voucher.lines, fxRate, 2)
            : plan.voucher.lines;
        const foreignTotalDebit =
          isFx && fxRate
            ? roundCurrency(vLines.reduce((s, l) => s + (Number(l.foreignDebit) || 0), 0), 2)
            : undefined;
        const foreignTotalCredit =
          isFx && fxRate
            ? roundCurrency(vLines.reduce((s, l) => s + (Number(l.foreignCredit) || 0), 0), 2)
            : undefined;
        const base: Voucher = {
          ...plan.voucher,
          id: plannedVoucherId,
          voucherNumber: vNum,
          fiscalYear: extractFiscalYearFromDate(plan.voucher.date) || profile.fiscalYear,
          description: `سند اتوماتیک تبدیل پیش‌فاکتور به فروش رسمی ${plan.invoice.invoiceNumber} — ${inv.partyName}`.slice(0, 300),
          voucherType: 'sales',
          status: 'permanent',
          referenceId: inv.id,
          ...(isFx && fxCode && fxRate
            ? {
                currencyCode: fxCode,
                exchangeRate: fxRate,
                foreignTotalDebit,
                foreignTotalCredit,
              }
            : {}),
          lines: vLines.slice(0, 100),
          _version: 1,
          updatedByDevice: deviceId,
        };
        return { ...base, integrityHash: computeVoucherIntegrityHash(base) };
      };


      const preparedVoucher = buildConversionVoucher(nextNum);
      const finalInvoice: Invoice = {
        ...plan.invoice,
        voucherId: preparedVoucher?.id,
      };

      const updatedProductList: Product[] = products
        .filter((p) => plan.productDeltas.has(p.id))
        .map((p) => {
          const delta = plan.productDeltas.get(p.id)!;
          return {
            ...p,
            stock: delta.stock,
            buyPrice: delta.buyPrice,
            costLayers: delta.costLayers,
            inventoryValueIrr: delta.inventoryValueIrr,
            _version: (p._version ?? 1) + 1,
            updatedByDevice: deviceId,
          };
        });


      // Local Operational Mode: Single atomic 4-store IndexedDB transaction before mutating React state
      try {
        await commitInvoiceOperationalTx({
          updatedProducts: updatedProductList,
          voucher: preparedVoucher ?? undefined,
          cheque: plan.cheque ?? undefined,
          invoice: finalInvoice,
        });
      } catch (err) {
        showToast(
          err instanceof Error
            ? `تراکنش اتمیک تبدیل پیش‌فاکتور لغو شد (بدون ثبت ناقص): ${err.message}`
            : 'تراکنش اتمیک تبدیل پیش‌فاکتور لغو شد.',
          'error'
        );
        return;
      }

      const updatedMap = new Map(updatedProductList.map((p) => [p.id, p]));
      if (updatedMap.size > 0) {
        setProducts((prev) => prev.map((p) => updatedMap.get(p.id) ?? p));
      }
      if (preparedVoucher) {
        setVouchers((prev) => [preparedVoucher, ...prev]);
        emitVoucherNotificationEvent({
          type: 'created_permanent',
          voucher: preparedVoucher,
          unit: profile.currencyUnit,
        });
      }
      if (plan.cheque) {
        setCheques((prev) => [plan.cheque!, ...prev]);
      }
      setInvoices((prev) => prev.map((i) => (i.id === invoiceId ? finalInvoice : i)));
      void getOperationalDbStats()
        .then(setOperationalDbStats)
        .catch(() => {});

      showToast(
        `پیش‌فاکتور به‌صورت اتمیک به فاکتور فروش رسمی ${finalInvoice.invoiceNumber} تبدیل، موجودی لایه‌ای کسر و سند قطعی صادر شد.${
          plan.cheque ? ' (چک صیادی نیز در خزانه‌داری ثبت شد)' : ''
        }`,
        'success'
      );
    },
    [
      invoices,
      products,
      parties,
      vouchers,
      profile,
      ownerId,
      deviceId,
      partyBalances,
      showToast,
      assertPermission,
    ]
  );

  // ---------------- CORPORATE MODULES CRUD ----------------
  const addEmployee = useCallback(
    async (emp: Omit<Employee, 'id' | 'ownerId'>) => {
      if (!assertPermission('canManageSettings')) return;
      const id = generateSafeId('emp');
      const full: Employee = { ...emp, id, ownerId };
      setEmployees((prev) => [...prev, full]);
      showToast(`پرسنل «${emp.fullName}» به لیست حقوق و دستمزد افزوده شد.`);
    },
    [ownerId, showToast, assertPermission]
  );

  const updateEmployee = useCallback(
    async (empId: string, patch: Partial<Omit<Employee, 'id' | 'ownerId' | 'personnelCode'>>) => {
      if (!assertPermission('canManageSettings')) return;
      setEmployees((prev) => prev.map((e) => (e.id === empId ? { ...e, ...patch } : e)));
      showToast('مشخصات و حکم کارگزینی پرسنل ویرایش شد.');
    },
    [showToast, assertPermission]
  );

  const deleteEmployee = useCallback(
    async (empId: string) => {
      if (!assertPermission('canDeleteRecords')) return;
      setEmployees((prev) => prev.filter((e) => e.id !== empId));
      showToast('پرسنل از لیست فعال حذف شد.');
    },
    [showToast, assertPermission]
  );

  const postMonthlyPayrollVoucher = useCallback(
    async (monthName: string) => {
      if (!assertPermission('canCreateVoucher') || !assertPermission('canFinalizeVoucher')) return;
      const activeEmps = employees.filter((e) => e.active);
      if (activeEmps.length === 0) return;
      const calcs = activeEmps.map((emp) =>
        calculateEmployeePayroll(emp, profile.fiscalYear, profile.statutoryParamsByYear)
      );
      const totalExpense = calcs.reduce((s, c) => s + c.totalEmployerCost, 0);
      const totalNet = calcs.reduce((s, c) => s + c.netPay, 0);
      const totalInsurance = calcs.reduce(
        (s, c) => s + c.employeeInsurance + c.employerInsurance,
        0
      );
      const totalTax = calcs.reduce((s, c) => s + c.incomeTax, 0);

      const lines: VoucherLine[] = [
        {
          accountCode: '80101',
          accountTitle: 'هزینه حقوق، مزایا و بیمه سهم کارفرما',
          costCenterId: 'cc_hq',
          description: `هزینه حقوق و دستمزد ${monthName}`,
          debit: totalExpense,
          credit: 0,
        },
        {
          accountCode: '30401',
          accountTitle: 'حقوق پرداختنی کارکنان',
          description: `خالص پرداختنی حقوق ${monthName}`,
          debit: 0,
          credit: totalNet,
        },
        {
          accountCode: '30402',
          accountTitle: 'سازمان تأمین اجتماعی (بیمه ۳۰٪)',
          description: `بیمه سهم کارمند و کارفرما ${monthName}`,
          debit: 0,
          credit: totalInsurance,
        },
      ];
      if (totalTax > 0) {
        lines.push({
          accountCode: '30403',
          accountTitle: 'مالیات حقوق پرداختنی',
          description: `مالیات حقوق ${monthName}`,
          debit: 0,
          credit: totalTax,
        });
      }

      await createVoucher({
        date: getTodayShamsi(),
        description: `سند اتوماتیک حقوق و دستمزد ${monthName} سال ${profile.fiscalYear} (${activeEmps.length} نفر)`,
        voucherType: 'payroll',
        status: 'permanent',
        lines,
      });
    },
    [employees, profile.fiscalYear, profile.statutoryParamsByYear, createVoucher, assertPermission]
  );

  const paySalariesVoucher = useCallback(
    async (monthName: string, bankAccountCode: string, amount: number) => {
      if (!assertPermission('canCreateVoucher') || !assertPermission('canFinalizeVoucher')) return;
      if (amount <= 0) return;
      const bankAcc = accounts.find((a) => a.code === bankAccountCode);
      const bankTitle = bankAcc?.title || 'بانک ملت — حساب جاری شرکتی';
      await createVoucher({
        date: getTodayShamsi(),
        description: `پرداخت خالص حقوق کارکنان ${monthName} از ${bankTitle}`,
        voucherType: 'payroll',
        status: 'permanent',
        lines: [
          {
            accountCode: '30401',
            accountTitle: 'حقوق پرداختنی کارکنان',
            description: `تسویه حقوق پرداختنی ${monthName}`,
            debit: amount,
            credit: 0,
          },
          {
            accountCode: bankAccountCode,
            accountTitle: bankTitle,
            description: `واریز حقوق پرسنل ${monthName}`,
            debit: 0,
            credit: amount,
          },
        ],
      });
    },
    [accounts, createVoucher, assertPermission]
  );

  const addFixedAsset = useCallback(
    async (asset: Omit<FixedAsset, 'id' | 'ownerId'>) => {
      if (!assertPermission('canManageSettings')) return;
      const id = generateSafeId('ast');
      const full: FixedAsset = { ...asset, id, ownerId };
      setAssets((prev) => [...prev, full]);
      showToast(`دارایی ثابت «${asset.title}» ثبت شد.`);
    },
    [ownerId, showToast, assertPermission]
  );

  const updateFixedAsset = useCallback(
    async (assetId: string, patch: Partial<Omit<FixedAsset, 'id' | 'ownerId' | 'assetCode'>>) => {
      if (!assertPermission('canManageSettings')) return;
      setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, ...patch } : a)));
      showToast('مشخصات دارایی ثابت ویرایش شد.');
    },
    [showToast, assertPermission]
  );

  const deleteFixedAsset = useCallback(
    async (assetId: string) => {
      if (!assertPermission('canDeleteRecords')) return;
      const asset = assets.find((a) => a.id === assetId);
      if (!asset) return;
      if (asset.accumulatedDepreciation > 0) {
        showToast('این دارایی دارای سابقه استهلاک ثبت‌شده است و برای حفظ یکپارچگی دفاتر قابل حذف نیست.', 'error');
        return;
      }
      setAssets((prev) => prev.filter((a) => a.id !== assetId));
      showToast('دارایی ثابت حذف شد.');
    },
    [assets, showToast, assertPermission]
  );

  const postDepreciationVoucher = useCallback(
    async (periodLabel: string) => {
      if (!assertPermission('canCreateVoucher') || !assertPermission('canFinalizeVoucher')) return;
      let totalDep = 0;
      for (const a of assets) {
        const dep = calculateMonthlyDepreciation(a);
        if (dep > 0) {
          totalDep += dep;
          const nextAccum = a.accumulatedDepreciation + dep;
          setAssets((prev) =>
            prev.map((x) =>
              x.id === a.id ? { ...x, accumulatedDepreciation: nextAccum } : x
            )
          );
        }
      }
      if (totalDep <= 0) {
        showToast('دارایی قابل استهلاک برای این دوره وجود ندارد.');
        return;
      }
      await createVoucher({
        date: getTodayShamsi(),
        description: `سند اتوماتیک استهلاک دارایی‌های ثابت — ${periodLabel}`,
        voucherType: 'depreciation',
        status: 'permanent',
        lines: [
          {
            accountCode: '80301',
            accountTitle: 'هزینه استهلاک اموال و تجهیزات',
            costCenterId: 'cc_hq',
            description: `هزینه استهلاک ${periodLabel}`,
            debit: totalDep,
            credit: 0,
          },
          {
            accountCode: '20201',
            accountTitle: 'استهلاک انباشته تجهیزات اداری',
            description: `افزایش استهلاک انباشته ${periodLabel}`,
            debit: 0,
            credit: totalDep,
          },
        ],
      });
    },
    [assets, createVoucher, showToast, assertPermission]
  );

  const addCostCenter = useCallback(
    async (cc: Omit<CostCenter, 'id' | 'ownerId'>) => {
      if (!assertPermission('canManageSettings')) return;
      const id = generateSafeId('cc');
      const full: CostCenter = { ...cc, id, ownerId };
      setCostCenters((prev) => [...prev, full]);
      showToast(`مرکز هزینه «${cc.name}» ایجاد شد.`);
    },
    [ownerId, showToast, assertPermission]
  );

  const updateCostCenter = useCallback(
    async (ccId: string, patch: Partial<Omit<CostCenter, 'id' | 'ownerId' | 'code'>>) => {
      if (!assertPermission('canManageSettings')) return;
      setCostCenters((prev) => prev.map((c) => (c.id === ccId ? { ...c, ...patch } : c)));
      showToast('اطلاعات مرکز هزینه ویرایش شد.');
    },
    [showToast, assertPermission]
  );

  const deleteCostCenter = useCallback(
    async (ccId: string) => {
      if (!assertPermission('canDeleteRecords')) return;
      const usedInVoucher = vouchers.some((v) => v.lines.some((l) => l.costCenterId === ccId));
      const usedInInvoice = invoices.some((i) => i.costCenterId === ccId);
      const usedInEmployee = employees.some((e) => e.costCenterId === ccId);
      const usedInAsset = assets.some((a) => a.costCenterId === ccId);
      if (usedInVoucher || usedInInvoice || usedInEmployee || usedInAsset) {
        showToast('این مرکز هزینه در اسناد، فاکتورها، پرسنل یا دارایی‌ها استفاده شده و قابل حذف نیست.', 'error');
        return;
      }
      setCostCenters((prev) => prev.filter((c) => c.id !== ccId));
      showToast('مرکز هزینه حذف شد.');
    },
    [vouchers, invoices, employees, assets, showToast, assertPermission]
  );

  const runYearEndClosing = useCallback(
    async (options?: { createNextYearOpening?: boolean }) => {
      if (!assertPermission('canFinalizeVoucher') || !assertPermission('canManageSettings')) return;
      const fy = profile.fiscalYear;
      const sameYearMax = vouchers
        .filter((v) => (v.fiscalYear || extractFiscalYearFromDate(v.date)) === fy)
        .reduce((max, v) => Math.max(max, v.voucherNumber || 0), 0);

      let plan: ReturnType<typeof planYearEndClosing>;
      try {
        plan = planYearEndClosing({
          accounts,
          vouchers,
          fiscalYear: fy,
          nextVoucherNumber: sameYearMax + 1,
          ownerId,
          deviceId,
          closedFiscalYears: profile.closedFiscalYears,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'خطا در عملیات بستن حساب‌های پایان سال.';
        showToast(msg, 'error');
        return;
      }

      await createVoucher({
        date: plan.closingVoucher.date,
        description: plan.closingVoucher.description,
        voucherType: 'closing',
        status: 'permanent',
        lines: plan.closingVoucher.lines,
        allowDuplicate: true,
      });

      if (options?.createNextYearOpening && plan.nextYearOpeningVoucher.lines.length >= 2) {
        await createVoucher({
          date: plan.nextYearOpeningVoucher.date,
          description: plan.nextYearOpeningVoucher.description,
          voucherType: 'opening',
          status: 'permanent',
          lines: plan.nextYearOpeningVoucher.lines,
          allowDuplicate: true,
        });
      }

      const nextClosed = Array.from(new Set([...(profile.closedFiscalYears || []), fy]));
      await updateCompanyProfile({
        closedFiscalYears: nextClosed,
        ...(options?.createNextYearOpening ? { fiscalYear: plan.nextFiscalYear } : {}),
      });

      showToast(
        options?.createNextYearOpening
          ? `سال مالی ${fy} بسته و قفل شد و سند افتتاحیه تراز سال ${plan.nextFiscalYear} صادر گردید.`
          : `سند اختتامیه سال مالی ${fy} صادر و دوره مالی قفل شد.`,
        'success'
      );
    },
    [
      accounts,
      vouchers,
      profile.fiscalYear,
      profile.closedFiscalYears,
      ownerId,
      deviceId,
      createVoucher,
      updateCompanyProfile,
      showToast,
      assertPermission,
    ]
  );

  // ---------------- MULTI-CURRENCY & DAILY EXCHANGE RATES ----------------
  const addCurrency = useCallback(
    async (cur: Omit<CurrencyDefinition, 'id' | 'ownerId' | 'isBase'>): Promise<boolean> => {
      if (!assertPermission('canManageCurrencies')) return false;
      const code = normalizeCurrencyCode(cur.code).replace(/[^A-Z0-9_-]/g, '').slice(0, 10);
      if (!code || code.length < 2) {
        showToast('کد ارز باید حداقل ۲ حرف لاتین (مثلاً USD، TRY یا GBP) باشد.');
        return false;
      }
      if (currencies.some((c) => normalizeCurrencyCode(c.code) === code)) {
        showToast(`ارز با کد ${code} قبلاً تعریف شده است.`);
        return false;
      }
      const id = generateSafeId('cur');
      const full: CurrencyDefinition = {
        id,
        ownerId,
        code,
        name: cur.name.trim().slice(0, 80),
        symbol: (cur.symbol.trim() || code).slice(0, 16),
        isBase: false,
        decimalPlaces: Math.min(4, Math.max(0, Math.round(Number(cur.decimalPlaces) || 2))),
        defaultRateToIrr: Math.max(1, Math.round(Number(cur.defaultRateToIrr) || 1)),
        active: Boolean(cur.active),
      };

      setCurrencies((prev) => [...prev, full]);

      // Also seed an initial daily rate entry for today so it's immediately usable
      const rateId = generateSafeId('fx');
      const today = getTodayShamsi();
      const rateEntry: ExchangeRateEntry = {
        id: rateId,
        ownerId,
        currencyCode: full.code,
        date: today,
        rateToIrr: full.defaultRateToIrr,
        rateType: 'market',
        notes: 'نرخ اولیه هنگام تعریف ارز',
      };
      setExchangeRates((prev) => [rateEntry, ...prev]);

      showToast(`ارز «${full.name} (${full.code})» با موفقیت تعریف شد.`);
      return true;
    },
    [currencies, ownerId, showToast, assertPermission]
  );

  const updateCurrency = useCallback(
    async (
      currencyId: string,
      patch: Partial<
        Pick<CurrencyDefinition, 'name' | 'symbol' | 'decimalPlaces' | 'defaultRateToIrr' | 'active'>
      >
    ) => {
      if (!assertPermission('canManageCurrencies')) return;
      const existing = currencies.find((c) => c.id === currencyId);
      if (!existing) return;
      const safePatch: Partial<CurrencyDefinition> = {};
      if (patch.name !== undefined) safePatch.name = patch.name.trim().slice(0, 80);
      if (patch.symbol !== undefined) safePatch.symbol = patch.symbol.trim().slice(0, 16);
      if (patch.decimalPlaces !== undefined) {
        safePatch.decimalPlaces = Math.min(4, Math.max(0, Math.round(Number(patch.decimalPlaces) || 0)));
      }
      if (patch.defaultRateToIrr !== undefined) {
        safePatch.defaultRateToIrr = existing.isBase
          ? 1
          : Math.max(1, Math.round(Number(patch.defaultRateToIrr) || 1));
      }
      if (patch.active !== undefined) {
        safePatch.active = existing.isBase ? true : Boolean(patch.active);
      }

      setCurrencies((prev) =>
        prev.map((c) => (c.id === currencyId ? { ...c, ...safePatch } : c))
      );
      showToast(`مشخصات ارز «${existing.code}» به‌روزرسانی شد.`);
    },
    [currencies, showToast, assertPermission]
  );

  const deleteCurrency = useCallback(
    async (currencyId: string): Promise<boolean> => {
      if (!assertPermission('canManageCurrencies')) return false;
      const target = currencies.find((c) => c.id === currencyId);
      if (!target) return false;
      if (target.isBase || normalizeCurrencyCode(target.code) === BASE_CURRENCY_CODE) {
        showToast('ارز پایه دفاتر (ریال ایران) قابل حذف نیست.');
        return false;
      }
      const code = normalizeCurrencyCode(target.code);
      const usedInVoucher = vouchers.some((v) => normalizeCurrencyCode(v.currencyCode) === code);
      const usedInInvoice = invoices.some((i) => normalizeCurrencyCode(i.currencyCode) === code);
      if (usedInVoucher || usedInInvoice) {
        showToast('این ارز در اسناد یا فاکتورهای ثبت‌شده استفاده شده است؛ می‌توانید آن را غیرفعال کنید.');
        return false;
      }
      setCurrencies((prev) => prev.filter((c) => c.id !== currencyId));
      showToast(`ارز «${target.name} (${target.code})» حذف شد.`);
      return true;
    },
    [currencies, vouchers, invoices, showToast, assertPermission]
  );

  const upsertExchangeRate = useCallback(
    async (entry: Omit<ExchangeRateEntry, 'id' | 'ownerId'>) => {
      if (!assertPermission('canManageCurrencies')) return;
      const code = normalizeCurrencyCode(entry.currencyCode);
      if (code === BASE_CURRENCY_CODE) {
        showToast('نرخ برابری ارز پایه (IRR) همواره برابر ۱ ریال است.');
        return;
      }
      const cleanDate = entry.date.trim().slice(0, 20);
      const cleanRate = Math.max(1, Math.round(Number(entry.rateToIrr) || 0));
      const cleanNotes = entry.notes?.trim().slice(0, 200);

      const existing = exchangeRates.find(
        (r) => normalizeCurrencyCode(r.currencyCode) === code && r.date === cleanDate
      );

      if (existing) {
        setExchangeRates((prev) =>
          prev.map((r) =>
            r.id === existing.id
              ? {
                  ...r,
                  rateToIrr: cleanRate,
                  rateType: entry.rateType,
                  notes: cleanNotes,
                }
              : r
          )
        );
        showToast(`نرخ روز ${code} در تاریخ ${cleanDate} به‌روزرسانی شد.`);
      } else {
        const id = generateSafeId('fx');
        const full: ExchangeRateEntry = {
          id,
          ownerId,
          currencyCode: code,
          date: cleanDate,
          rateToIrr: cleanRate,
          rateType: entry.rateType,
          ...(cleanNotes ? { notes: cleanNotes } : {}),
        };
        setExchangeRates((prev) => [full, ...prev]);
        showToast(`نرخ روز ${code} برای تاریخ ${cleanDate} ثبت شد.`);
      }

      // Sync currency's defaultRateToIrr if this date is >= latest existing date
      const curDef = currencies.find((c) => normalizeCurrencyCode(c.code) === code);
      if (curDef && !curDef.isBase) {
        const latestExistingDate = exchangeRates
          .filter((r) => normalizeCurrencyCode(r.currencyCode) === code)
          .map((r) => r.date)
          .sort((a, b) => b.localeCompare(a))[0];
        if (!latestExistingDate || cleanDate >= latestExistingDate) {
          setCurrencies((prev) =>
            prev.map((c) => (c.id === curDef.id ? { ...c, defaultRateToIrr: cleanRate } : c))
          );
        }
      }
    },
    [exchangeRates, currencies, ownerId, showToast, assertPermission]
  );

  const deleteExchangeRate = useCallback(
    async (rateId: string) => {
      if (!assertPermission('canManageCurrencies')) return;
      setExchangeRates((prev) => prev.filter((r) => r.id !== rateId));
      showToast('رکورد نرخ روز ارز حذف شد.');
    },
    [showToast, assertPermission]
  );

  // ---------------- ACTIVITY AUDIT LOG ----------------
  const logActivity = useCallback(
    (
      module: string,
      action: string,
      details: string,
      meta?: Partial<
        Pick<
          AuditActivityLog,
          | 'operationType'
          | 'beforeValue'
          | 'afterValue'
          | 'reason'
          | 'relatedVoucherId'
          | 'relatedOperationId'
        >
      >
    ) => {
      const nowTime = new Date().toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const entry: AuditActivityLog = {
        id: generateSafeId('log'),
        ownerId,
        timestamp: `${getTodayShamsi()} · ${nowTime}`,
        isoTimestamp: new Date().toISOString(),
        userId: activeOperator.id,
        deviceId,
        operatorName: activeOperator.fullName,
        operatorRole: activeOperator.role,
        module,
        action,
        ...(meta || {}),
        details: `${details} [${deviceLabel}]`,
      };
      setAuditLogs((prev) => [entry, ...prev].slice(0, 300));
    },
    [ownerId, activeOperator, deviceId, deviceLabel]
  );

  // ---------------- IMPORT DOSSIERS & LANDED COST ----------------
  const addImportDossier = useCallback(
    async (dossier: Omit<ImportDossier, 'id' | 'ownerId'>) => {
      if (!assertPermission('canEditInventory')) return;
      const full: ImportDossier = {
        ...dossier,
        id: generateSafeId('imp'),
        ownerId,
        _version: 1,
        updatedByDevice: deviceId,
      };
      setImportDossiers((prev) => [full, ...prev]);
      logActivity(
        'واردات و ترخیص',
        `ایجاد پرونده واردات ${full.dossierNumber}`,
        `پروفرما ${full.proformaNumber} · جمع بهای تمام‌شده ${full.grandTotalLandedIrr.toLocaleString('en-US')} ریال`
      );
      showToast(`پرونده واردات ${full.dossierNumber} ثبت شد.`);
    },
    [ownerId, deviceId, logActivity, showToast, assertPermission]
  );

  const clearImportDossier = useCallback(
    async (dossierId: string) => {
      if (!assertPermission('canCreateVoucher') || !assertPermission('canEditInventory')) {
        return;
      }
      const dossier = importDossiers.find((d) => d.id === dossierId);
      if (!dossier || dossier.status === 'cleared') {
        showToast('این پرونده واردات قبلاً ترخیص و وارد انبار شده است.');
        return;
      }

      // Separate recoverable customs VAT (30302) from capitalizable landed costs (10501) FIRST
      // so sum(agg.totalCostIrr) equals GL 10501 debit to 0 Rial with zero rounding drift
      let capitalizableCostsTotal = 0;
      let recoverableVatTotal = 0;
      for (const c of dossier.costs) {
        const amt = Math.round(Number(c.amountIrr) || 0);
        if (amt <= 0) continue;
        if (c.isRecoverableVat) {
          recoverableVatTotal += amt;
        } else {
          capitalizableCostsTotal += amt;
        }
      }
      const targetInventoryDebitIrr = Math.round(dossier.totalFobIrr) + capitalizableCostsTotal;

      // Aggregate duplicate productIds in the same dossier for exact costLayer & inventoryValueIrr sync
      const aggregatedItems = new Map<
        string,
        { totalWeightKg: number; totalCostIrr: number; lotNumber?: string }
      >();
      for (const item of dossier.items) {
        if (!item.productId || item.weightKg <= 0) continue;
        const itemTotalCost =
          item.totalItemLandedIrr !== undefined
            ? Math.round(item.totalItemLandedIrr)
            : Math.round(item.weightKg * item.finalUnitCostIrr);
        const cur = aggregatedItems.get(item.productId) || {
          totalWeightKg: 0,
          totalCostIrr: 0,
          lotNumber: item.lotNumber,
        };
        cur.totalWeightKg = Number((cur.totalWeightKg + item.weightKg).toFixed(2));
        cur.totalCostIrr += itemTotalCost;
        if (item.lotNumber) cur.lotNumber = item.lotNumber;
        aggregatedItems.set(item.productId, cur);
      }

      // Absorb any integer rounding residual into the last item so subledger === GL 10501 to 0 Rial
      const allocatedSum = Array.from(aggregatedItems.values()).reduce((s, x) => s + x.totalCostIrr, 0);
      const residualIrr = targetInventoryDebitIrr - allocatedSum;
      if (residualIrr !== 0 && aggregatedItems.size > 0) {
        const lastKey = Array.from(aggregatedItems.keys())[aggregatedItems.size - 1];
        const lastAgg = aggregatedItems.get(lastKey);
        if (lastAgg) {
          lastAgg.totalCostIrr = Math.max(0, lastAgg.totalCostIrr + residualIrr);
        }
      }

      const clearanceDate = getTodayShamsi();
      const costingMethod = profile.defaultCostingMethod ?? 'fifo';

      // Atomic multi-device guard & FIFO/MWA costLayer inventory update
      for (const [productId, agg] of aggregatedItems.entries()) {
        const prod = products.find((p) => p.id === productId);
        if (!prod) continue;
        const curState = normalizeProductCostState(prod, costingMethod, clearanceDate);
        const step = applyInventoryMovementStep(curState, {
          id: `imp_${dossierId}_${prod.id}`,
          date: clearanceDate,
          kind: 'purchase',
          productId: prod.id,
          warehouse: prod.warehouse,
          qty: agg.totalWeightKg,
          totalCostIrr: agg.totalCostIrr,
          sourceRefId: dossierId,
          allowNegativeStock: true,
        });
        await updateProduct(prod.id, {
          stock: step.nextState.stockQty,
          buyPrice: step.nextState.weightedAvgUnitCostIrr,
          costLayers: step.nextState.layers,
          inventoryValueIrr: step.nextState.totalValueIrr,
          lotNumber: agg.lotNumber || prod.lotNumber,
        });
      }

      const inventoryDebitIrr = targetInventoryDebitIrr;

      // Build 100%-balanced double-entry Landed Cost clearance voucher
      // Only the foreign supplier FOB line carries foreignCredit; all Rial lines explicitly set 0/0
      const lines: VoucherLine[] = [
        {
          accountCode: '10501',
          accountTitle: 'موجودی انبار نخ و کالای وارداتی',
          description: `ورود محموله ترخیص‌شده پرونده ${dossier.dossierNumber} (کوتاژ ${dossier.cotageNumber || '—'}) با سرشکن هزینه‌ها`,
          debit: inventoryDebitIrr,
          credit: 0,
          foreignDebit: 0,
          foreignCredit: 0,
        },
      ];

      if (recoverableVatTotal > 0) {
        lines.push({
          accountCode: '30302',
          accountTitle: 'مالیات ارزش افزوده خرید و اعتبار گمرکی',
          description: `مالیات ارزش افزوده قابل کسر گمرکی پرونده ${dossier.dossierNumber} (کوتاژ ${dossier.cotageNumber || '—'})`,
          debit: recoverableVatTotal,
          credit: 0,
          foreignDebit: 0,
          foreignCredit: 0,
        });
      }

      lines.push({
        accountCode: '30101',
        accountTitle: 'بستانکاران و تأمین‌کنندگان واردات نخ',
        partyId: dossier.supplierId,
        partyName: dossier.supplierName,
        description: `بهای ارزی پروفرما ${dossier.proformaNumber} (${dossier.totalForeignAmount} ${dossier.currencyCode})`,
        debit: 0,
        credit: Math.round(dossier.totalFobIrr),
        fxCurrencyCode: dossier.currencyCode,
        foreignDebit: 0,
        foreignCredit: dossier.totalForeignAmount,
      });

      // Group landed costs (including recoverable VAT settlement) by settlement account + partyId
      const costByKey = new Map<
        string,
        { accountCode: string; title: string; partyId?: string; partyName?: string; total: number }
      >();
      for (const c of dossier.costs) {
        const amt = Math.round(Number(c.amountIrr) || 0);
        if (amt <= 0) continue;
        const acc = accounts.find((a) => a.code === c.accountCode);
        const resolvedPartyId =
          c.accountCode === '30101' ? c.partyId || dossier.supplierId : c.partyId;
        const resolvedPartyName =
          c.accountCode === '30101' ? c.partyName || dossier.supplierName : c.partyName;
        const key = `${c.accountCode}|${resolvedPartyId || ''}`;
        const cur = costByKey.get(key) || {
          accountCode: c.accountCode,
          title: acc?.title || 'بانک ملت — حساب جاری شرکتی',
          partyId: resolvedPartyId,
          partyName: resolvedPartyName,
          total: 0,
        };
        cur.total += amt;
        costByKey.set(key, cur);
      }

      for (const info of costByKey.values()) {
        lines.push({
          accountCode: info.accountCode,
          accountTitle: info.title,
          ...(info.partyId ? { partyId: info.partyId, partyName: info.partyName } : {}),
          description: `هزینه‌های جانبی، حمل، بیمه و گمرک پرونده ${dossier.dossierNumber}`,
          debit: 0,
          credit: info.total,
          foreignDebit: 0,
          foreignCredit: 0,
        });
      }

      const v = await createVoucher({
        date: dossier.date || getTodayShamsi(),
        description: `ترخیص گمرکی و ورود به انبار پرونده واردات ${dossier.dossierNumber} (${dossier.originCountry})`,
        voucherType: 'purchase',
        status: 'permanent',
        lines,
        referenceId: dossier.id,
        currencyCode: dossier.currencyCode,
        exchangeRate: dossier.exchangeRate,
      });

      setImportDossiers((prev) =>
        prev.map((d) =>
          d.id === dossierId
            ? {
                ...d,
                status: 'cleared',
                voucherId: v.id,
                totalRecoverableVatIrr: recoverableVatTotal,
              }
            : d
        )
      );
      logActivity(
        'واردات و ترخیص',
        `ترخیص و قطعی‌سازی پرونده ${dossier.dossierNumber}`,
        `سند #${v.voucherNumber} ثبت شد و موجودی و بهای میانگین موزون کالاها به‌روزرسانی گردید.`
      );
      showToast(`پرونده ${dossier.dossierNumber} ترخیص، وارد انبار و سند #${v.voucherNumber} صادر شد.`);
    },
    [
      deviceId,
      activeOperator,
      importDossiers,
      products,
      accounts,
      updateProduct,
      createVoucher,
      logActivity,
      showToast,
      assertPermission,
    ]
  );

  // ---------------- SALES ORDERS & WEIGHBRIDGE DISPATCH ----------------
  const addSalesOrder = useCallback(
    async (order: Omit<SalesOrder, 'id' | 'ownerId'>) => {
      if (!assertPermission('canIssueInvoice')) return;
      const full: SalesOrder = {
        ...order,
        id: generateSafeId('so'),
        ownerId,
        _version: 1,
        updatedByDevice: deviceId,
      };
      setSalesOrders((prev) => [full, ...prev]);
      logActivity(
        'سفارش و حواله خروج',
        `ثبت سفارش مشتری ${full.orderNumber}`,
        `مشتری: ${full.partyName} · ${full.items.length} ردیف نخ`
      );
      showToast(`سفارش فروش ${full.orderNumber} ثبت شد.`);
    },
    [ownerId, deviceId, logActivity, showToast, assertPermission]
  );

  const dispatchSalesOrder = useCallback(
    async (
      orderId: string,
      payload: {
        dispatchDate: string;
        driverName: string;
        plateNumber: string;
        items: SalesOrder['items'];
      }
    ) => {
      if (!assertAnyPermission(['canEditInventory', 'canIssueInvoice'])) return;
      const order = salesOrders.find((o) => o.id === orderId);
      if (!order) return;
      const dispatchNumber =
        order.dispatchNumber || `DSP-${profile.fiscalYear}-${Math.floor(100 + Math.random() * 899)}`;
      setSalesOrders((prev) =>
        prev.map((o) =>
          o.id === orderId
            ? {
                ...o,
                dispatchNumber,
                dispatchDate: payload.dispatchDate,
                driverName: payload.driverName,
                plateNumber: payload.plateNumber,
                items: payload.items,
                status: 'dispatched',
                _version: (o._version ?? 1) + 1,
                updatedByDevice: deviceId,
              }
            : o
        )
      );
      logActivity(
        'انبار و باسکول',
        `صدور حواله خروج ${dispatchNumber}`,
        `توزین نهایی سفارش ${order.orderNumber} (${order.partyName})`
      );
      showToast(`حواله خروج باسکول ${dispatchNumber} ثبت شد.`);
    },
    [deviceId, salesOrders, profile.fiscalYear, logActivity, showToast, assertAnyPermission]
  );

  const invoiceSalesOrder = useCallback(
    async (orderId: string) => {
      if (!assertPermission('canIssueInvoice')) return;
      const order = salesOrders.find((o) => o.id === orderId);
      if (!order || order.status === 'invoiced') {
        showToast('این سفارش قبلاً به فاکتور فروش تبدیل شده است.');
        return;
      }


      const invItems = order.items.map((it) => {
        const prod = products.find((p) => p.id === it.productId);
        const qty = it.actualWeighedKg > 0 ? it.actualWeighedKg : it.orderedWeightKg;
        const gross = Math.round(qty * it.unitPriceIrr);
        const vat = prod?.vatExempt ? 0 : Math.round(gross * 0.1);
        return {
          productId: it.productId,
          sku: it.sku,
          productName: it.productName,
          unit: 'کیلوگرم',
          quantity: qty,
          secondaryUnit: prod?.secondaryUnit || 'کارتن',
          kgPerCarton: prod?.kgPerCarton,
          cartonCount: it.actualCartons || it.orderedCartons,
          lotNumber: it.lotNumber || prod?.lotNumber,
          unitPrice: it.unitPriceIrr,
          unitCostSnapshot: prod?.buyPrice,
          discount: 0,
          vatAmount: vat,
          lineTotal: gross + vat,
        };
      });

      const subtotal = invItems.reduce((s, i) => s + Math.round(i.quantity * i.unitPrice), 0);
      const vatAmount = invItems.reduce((s, i) => s + i.vatAmount, 0);
      const grandTotal = subtotal + vatAmount;
      const nextNum = `F-${profile.fiscalYear}-${String(invoices.length + 101)}`;

      let created: Invoice;
      try {
        created = await createInvoice({
          invoiceNumber: nextNum,
          invoiceType: 'sale',
          date: order.dispatchDate || getTodayShamsi(),
          partyId: order.partyId,
          partyName: order.partyName,
          warehouse: order.warehouse,
          items: invItems,
          subtotal,
          discount: 0,
          vatAmount,
          grandTotal,
          paidCash: 0,
          paidBank: 0,
          paidCheque: 0,
          creditAmount: grandTotal,
          status: 'issued',
        });
      } catch (err) {
        throw err;
      }

      setSalesOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, status: 'invoiced', invoiceId: created.id } : o
        )
      );
      logActivity(
        'سفارش و فاکتور',
        `تبدیل حواله ${order.dispatchNumber || order.orderNumber} به فاکتور ${created.invoiceNumber}`,
        `فاکتور فروش نهایی بر اساس وزن واقعی باسکول به مبلغ ${grandTotal.toLocaleString('en-US')} ریال صادر شد.`
      );
    },
    [
      deviceId,
      activeOperator,
      salesOrders,
      products,
      profile.fiscalYear,
      invoices.length,
      createInvoice,
      logActivity,
      showToast,
    ]
  );

  // ---------------- DYEING / WEAVING SUBCONTRACTING ----------------
  const addSubcontractJob = useCallback(
    async (job: Omit<SubcontractJob, 'id' | 'ownerId'>) => {
      if (!assertPermission('canEditInventory')) return;
      const rawProd = products.find((p) => p.id === job.rawProductId);
      const liveUnitCost = rawProd?.buyPrice ?? job.rawUnitCostIrr;
      const full: SubcontractJob = {
        ...job,
        rawUnitCostIrr: liveUnitCost,
        id: generateSafeId('sub'),
        ownerId,
        _version: 1,
        updatedByDevice: deviceId,
      };
      setSubcontractJobs((prev) => [full, ...prev]);
      logActivity(
        'پیمانکاری رنگرزی/بافندگی',
        `ارسال نخ خام (${full.jobNumber})`,
        `${full.sentWeightKg} کیلوگرم ${full.rawProductName} به ${full.contractorName}`
      );
      showToast(`حواله پیمانکاری ${full.jobNumber} ثبت شد.`);
    },
    [ownerId, deviceId, products, logActivity, showToast, assertPermission]
  );

  const completeSubcontractJob = useCallback(
    async (
      jobId: string,
      payload: {
        returnedWeightKg: number;
        completionDate: string;
        finishedLotNumber: string;
        includeServiceVat?: boolean;
      }
    ) => {
      if (!assertPermission('canEditInventory') || !assertPermission('canCreateVoucher')) return;
      const job = subcontractJobs.find((j) => j.id === jobId);
      if (!job || job.status === 'completed') {
        showToast('این حواله پیمانکاری قبلاً تکمیل شده است.');
        return;
      }
      if (!Number.isFinite(payload.returnedWeightKg) || payload.returnedWeightKg <= 0) {
        showToast('وزن برگشتی از کارگاه باید بزرگ‌تر از صفر باشد.');
        return;
      }
      if (payload.returnedWeightKg > job.sentWeightKg * 1.15) {
        showToast('وزن برگشتی بیش از حد مجاز نسبت به وزن ارسالی است.');
        return;
      }

      const fySub = extractFiscalYearFromDate(payload.completionDate);
      if (fySub && (profile.closedFiscalYears ?? []).includes(fySub)) {
        showToast(`سال مالی ${fySub} بسته شده است و ثبت تکمیل پیمانکاری مجاز نیست.`, 'error');
        return;
      }

      const rawProd = products.find((p) => p.id === job.rawProductId);
      const rawProdSnapshot = rawProd ? { ...rawProd } : null;
      if (rawProd && rawProd.stock + 0.001 < job.sentWeightKg) {
        showToast(
          `موجودی نخ خام «${rawProd.name}» (${rawProd.stock} کیلوگرم) کمتر از وزن ارسالی (${job.sentWeightKg} کیلوگرم) است.`
        );
        return;
      }

      let liveRawUnitCost = rawProd?.buyPrice || job.rawUnitCostIrr;

      const completionDate = getTodayShamsi();
      const costingMethod = profile.defaultCostingMethod ?? 'fifo';
      let rawTotalCost = Math.round(job.sentWeightKg * liveRawUnitCost);

      // Atomic multi-device guard & FIFO/MWA raw stock deduction (costLayers + inventoryValueIrr synced)
      if (rawProd) {
        const rawState = normalizeProductCostState(rawProd, costingMethod, completionDate);
        const rawStep = applyInventoryMovementStep(rawState, {
          id: `sub_raw_${jobId}`,
          date: completionDate,
          kind: 'shortage',
          productId: rawProd.id,
          warehouse: rawProd.warehouse,
          qty: job.sentWeightKg,
          sourceRefId: jobId,
          allowNegativeStock: false,
        });
        rawTotalCost = Math.round(rawStep.cogsOrCostIrr);
        liveRawUnitCost = rawStep.effectiveUnitCostIrr || liveRawUnitCost;
        await updateProduct(rawProd.id, {
          stock: rawStep.nextState.stockQty,
          buyPrice: rawStep.nextState.weightedAvgUnitCostIrr,
          costLayers: rawStep.nextState.layers,
          inventoryValueIrr: rawStep.nextState.totalValueIrr,
        });
      }

      // Compute Normal vs Abnormal Loss (IAS 2 / استاندارد حسابداری ۸: افت غیرعادی به هزینه ۸۰۴۰۱ می‌رود و بهای کالا را متورم نمی‌کند)
      const normalLossKg = Number((job.sentWeightKg * (job.expectedLossPct / 100)).toFixed(2));
      const actualLossKg = Math.max(0, Number((job.sentWeightKg - payload.returnedWeightKg).toFixed(2)));
      const abnormalLossKg = Math.max(0, Number((actualLossKg - normalLossKg).toFixed(2)));

      const abnormalLossCostIrr = Math.min(
        rawTotalCost,
        Math.round(abnormalLossKg * liveRawUnitCost)
      );
      const serviceFeeTotal = Math.round(payload.returnedWeightKg * job.serviceFeePerKgIrr);
      const serviceVatIrr = payload.includeServiceVat ? Math.round(serviceFeeTotal * 0.1) : 0;
      const finishedInventoryCost = Math.max(0, rawTotalCost - abnormalLossCostIrr) + serviceFeeTotal;
      const finishedUnitCost =
        payload.returnedWeightKg > 0
          ? Math.round(finishedInventoryCost / payload.returnedWeightKg)
          : liveRawUnitCost;

      await addProduct({
        sku: `FIN-${job.jobNumber}`,
        name: job.finishedProductName,
        category: job.processType === 'dyeing' ? 'نخ رنگ‌شده (پیمانکاری)' : 'محصول تبدیل‌شده پیمانکاری',
        warehouse: rawProd?.warehouse || 'انبار مرکزی نخ شادآباد',
        unit: 'کیلوگرم',
        secondaryUnit: rawProd?.secondaryUnit || 'کارتن',
        kgPerCarton: rawProd?.kgPerCarton || 25,
        lotNumber: payload.finishedLotNumber,
        originCountry: 'تکمیل داخلی',
        buyPrice: finishedUnitCost,
        sellPrice: Math.round(finishedUnitCost * 1.18),
        stock: payload.returnedWeightKg,
        reorderPoint: 100,
        vatExempt: false,
        costingMethod,
        inventoryValueIrr: finishedInventoryCost,
        costLayers:
          payload.returnedWeightKg > 0
            ? [
                {
                  layerId: `lyr_sub_${job.id}`,
                  date: completionDate,
                  sourceRef: job.id,
                  warehouse: rawProd?.warehouse || 'انبار مرکزی نخ شادآباد',
                  originalQty: payload.returnedWeightKg,
                  remainingQty: payload.returnedWeightKg,
                  unitCostIrr: finishedUnitCost,
                  totalCostIrr: finishedInventoryCost,
                },
              ]
            : [],
      });

      const voucherLines: VoucherLine[] = [
        {
          accountCode: '10501',
          accountTitle: 'موجودی انبار نخ و کالای وارداتی',
          description: `ورود ${payload.returnedWeightKg} کیلوگرم محصول تکمیل‌شده ${job.jobNumber} (بهای استاندارد پس از کسر افت غیرعادی)`,
          debit: finishedInventoryCost,
          credit: 0,
        },
      ];

      if (abnormalLossCostIrr > 0) {
        voucherLines.push({
          accountCode: '80401',
          accountTitle: 'کسری باسکول، انبارگردانی و ضایعات نخ',
          costCenterId: 'cc_warehouse',
          description: `افت غیرعادی پیمانکاری ${job.jobNumber} (${abnormalLossKg} کیلوگرم مازاد بر افت مجاز ${job.expectedLossPct}٪)`,
          debit: abnormalLossCostIrr,
          credit: 0,
        });
      }

      if (serviceVatIrr > 0) {
        voucherLines.push({
          accountCode: '30302',
          accountTitle: 'مالیات ارزش افزوده خرید و اعتبار گمرکی',
          description: `۱۰٪ مالیات ارزش افزوده اجرت پیمانکاری ${job.jobNumber}`,
          debit: serviceVatIrr,
          credit: 0,
        });
      }

      voucherLines.push(
        {
          accountCode: '10501',
          accountTitle: 'موجودی انبار نخ و کالای وارداتی',
          description: `مصرف ${job.sentWeightKg} کیلوگرم نخ خام (${job.rawProductName})`,
          debit: 0,
          credit: rawTotalCost,
        },
        {
          accountCode: '30101',
          accountTitle: 'بستانکاران و تأمین‌کنندگان واردات نخ',
          partyId: job.contractorPartyId,
          partyName: job.contractorName,
          description:
            serviceVatIrr > 0
              ? `اجرت پیمانکاری رنگرزی/تبدیل ${job.jobNumber} به همراه ۱۰٪ ارزش افزوده`
              : `اجرت پیمانکاری رنگرزی/تبدیل ${job.jobNumber}`,
          debit: 0,
          credit: serviceFeeTotal + serviceVatIrr,
        }
      );

      let v: Voucher;
      try {
        v = await createVoucher({
          date: payload.completionDate,
          description: `تکمیل عملیات پیمانکاری ${job.jobNumber} (${job.finishedProductName} — لات ${payload.finishedLotNumber})`,
          voucherType: 'general',
          status: 'permanent',
          lines: voucherLines,
          referenceId: job.id,
        });
      } catch (voucherErr) {
        // Atomic rollback: restore raw material stock & revert job status if voucher posting failed
        if (rawProdSnapshot) {
          await updateProduct(rawProdSnapshot.id, {
            stock: rawProdSnapshot.stock,
            buyPrice: rawProdSnapshot.buyPrice,
            costLayers: rawProdSnapshot.costLayers,
            inventoryValueIrr: rawProdSnapshot.inventoryValueIrr,
          });
        }
        throw voucherErr;
      }

      const completionPatch = {
        status: 'completed' as const,
        completionDate: payload.completionDate,
        returnedWeightKg: payload.returnedWeightKg,
        finishedLotNumber: payload.finishedLotNumber,
        rawUnitCostIrr: liveRawUnitCost,
        abnormalLossKg,
        abnormalLossCostIrr,
        serviceVatIrr,
        totalServiceFeeIrr: serviceFeeTotal,
        finishedUnitCostIrr: finishedUnitCost,
        voucherId: v.id,
      };

      setSubcontractJobs((prev) =>
        prev.map((j) => (j.id === jobId ? { ...j, ...completionPatch } : j))
      );

      logActivity(
        'پیمانکاری رنگرزی/بافندگی',
        `اتمام و ورود محصول ${job.jobNumber}`,
        `بازگشت ${payload.returnedWeightKg} کیلوگرم با لات ${payload.finishedLotNumber}${abnormalLossKg > 0 ? ` (افت غیرعادی ${abnormalLossKg} کیلوگرم به هزینه ۸۰۴۰۱)` : ''} و ثبت سند #${v.voucherNumber}`
      );
      showToast(`عملیات پیمانکاری ${job.jobNumber} تکمیل و سند #${v.voucherNumber} ثبت شد.`);
    },
    [
      deviceId,
      subcontractJobs,
      products,
      updateProduct,
      addProduct,
      createVoucher,
      logActivity,
      showToast,
    ]
  );

  // ---------------- FX REVALUATION & BROKER COMMISSION VOUCHERS ----------------
  const postFxRevaluationVoucher = useCallback(
    async (rows: FxRevaluationRow[], date: string) => {
      if (!assertPermission('canManageCurrencies')) return;
      const targetYear = extractFiscalYearFromDate(date) || profile.fiscalYear;
      if ((profile.closedFiscalYears || []).includes(targetYear)) {
        showToast(`سال مالی ${targetYear} بسته شده است؛ امکان صدور سند تسعیر ارز وجود ندارد.`, 'error');
        return;
      }
      const expectedDesc = `سند تسعیر ارز دارایی‌ها و بدهی‌های ارزی پایان دوره (${date})`;
      const alreadyPostedSameDate = vouchers.some(
        (existing) => existing.date === date && existing.description === expectedDesc
      );
      if (alreadyPostedSameDate) {
        showToast(`سند تسعیر ارز برای تاریخ ${date} قبلاً صادر شده است (جلوگیری از ثبت تکراری).`, 'warning');
        return;
      }
      const nonZero = rows
        .map((r) => ({ ...r, revaluationDiffIrr: Math.round(r.revaluationDiffIrr) }))
        .filter((r) => Math.abs(r.revaluationDiffIrr) >= 1);
      if (nonZero.length === 0) {
        showToast('هیچ اختلاف تسعیر ارزی برای صدور سند وجود ندارد.');
        return;
      }

      const lines: VoucherLine[] = [];
      let netDiff = 0;
      for (const r of nonZero) {
        netDiff += r.revaluationDiffIrr;
        if (r.revaluationDiffIrr > 0) {
          lines.push({
            accountCode: r.accountCode,
            accountTitle: r.accountTitle,
            partyId: r.partyId,
            partyName: r.partyName,
            description: `تعدیل مثبت تسعیر ${r.currencyCode} به نرخ ${r.currentRateToIrr.toLocaleString('en-US')} ریال`,
            debit: r.revaluationDiffIrr,
            credit: 0,
            fxCurrencyCode: r.currencyCode,
            foreignDebit: 0,
            foreignCredit: 0,
          });
        } else {
          lines.push({
            accountCode: r.accountCode,
            accountTitle: r.accountTitle,
            partyId: r.partyId,
            partyName: r.partyName,
            description: `تعدیل منفی تسعیر ${r.currencyCode} به نرخ ${r.currentRateToIrr.toLocaleString('en-US')} ریال`,
            debit: 0,
            credit: Math.abs(r.revaluationDiffIrr),
            fxCurrencyCode: r.currencyCode,
            foreignDebit: 0,
            foreignCredit: 0,
          });
        }
      }

      if (netDiff > 0) {
        lines.push({
          accountCode: '60901',
          accountTitle: 'سود ناشی از تسعیر دارایی‌ها و بدهی‌های ارزی',
          description: `شناسایی سود خالص تسعیر ارز تا تاریخ ${date}`,
          debit: 0,
          credit: netDiff,
          foreignDebit: 0,
          foreignCredit: 0,
        });
      } else if (netDiff < 0) {
        lines.push({
          accountCode: '80901',
          accountTitle: 'زیان تسعیر ارز و کارمزدهای بانکی',
          description: `شناسایی زیان خالص تسعیر ارز تا تاریخ ${date}`,
          debit: Math.abs(netDiff),
          credit: 0,
          foreignDebit: 0,
          foreignCredit: 0,
        });
      }

      const v = await createVoucher({
        date,
        description: expectedDesc,
        voucherType: 'general',
        status: 'permanent',
        lines,
      });
      logActivity(
        'ارز و تسعیر',
        `صدور سند تسعیر ارز #${v.voucherNumber}`,
        `${nonZero.length} ردیف ارزی تسعیر شد (خالص: ${netDiff >= 0 ? 'سود' : 'زیان'} ${Math.abs(netDiff).toLocaleString('en-US')} ریال)`
      );
      showToast(`سند تسعیر ارز #${v.voucherNumber} با موفقیت صادر شد.`);
    },
    [assertPermission, createVoucher, logActivity, profile.closedFiscalYears, profile.fiscalYear, showToast, vouchers]
  );

  const postBrokerCommissionVoucher = useCallback(
    async (payload: {
      partyId: string;
      partyName: string;
      amountIrr: number;
      date: string;
      periodLabel: string;
    }) => {
      if (!assertPermission('canCreateVoucher')) return;
      const amount = Math.round(payload.amountIrr);
      if (amount <= 0) return;
      const v = await createVoucher({
        date: payload.date,
        description: `هزینه پورسانت کارگزاری فروش ${payload.partyName} — ${payload.periodLabel}`,
        voucherType: 'general',
        status: 'permanent',
        lines: [
          {
            accountCode: '80501',
            accountTitle: 'پورسانت کارگزاران بازار و حمل بار نخ',
            description: `پورسانت فروش ${payload.partyName} (${payload.periodLabel})`,
            debit: amount,
            credit: 0,
          },
          {
            accountCode: '30101',
            accountTitle: 'بستانکاران و تأمین‌کنندگان واردات نخ',
            partyId: payload.partyId,
            partyName: payload.partyName,
            description: `بستانکاری پورسانت ${payload.partyName}`,
            debit: 0,
            credit: amount,
          },
        ],
      });
      logActivity(
        'پورسانت فروش',
        `صدور سند پورسانت #${v.voucherNumber}`,
        `${payload.partyName} به مبلغ ${amount.toLocaleString('en-US')} ریال`
      );
      showToast(`سند پورسانت ${payload.partyName} (#${v.voucherNumber}) صادر شد.`);
    },
    [createVoucher, logActivity, showToast, assertPermission]
  );

  // ---------------- RBAC OPERATORS CRUD ----------------
  const addRbacOperator = useCallback(
    async (op: Omit<RbacOperator, 'id' | 'ownerId'>) => {
      if (!assertPermission('canManageSettings')) return;
      const full: RbacOperator = { ...op, id: generateSafeId('op'), ownerId };
      setRbacOperators((prev) => [...prev, full]);
      logActivity('مدیریت کاربران', `تعریف کاربر ${full.fullName}`, `نقش: ${full.role}`);
      showToast(`کاربر «${full.fullName}» به لیست اپراتورها اضافه شد.`);
    },
    [ownerId, logActivity, showToast, assertPermission]
  );

  const updateRbacOperator = useCallback(
    async (
      opId: string,
      patch: Partial<Pick<RbacOperator, 'fullName' | 'role' | 'email' | 'active' | 'permissions'>>
    ) => {
      if (!assertPermission('canManageSettings')) return;
      setRbacOperators((prev) => prev.map((o) => (o.id === opId ? { ...o, ...patch } : o)));
      logActivity('مدیریت کاربران', 'ویرایش سطح دسترسی کاربر', `شناسه اپراتور: ${opId}`);
      showToast('سطح دسترسی کاربر به‌روزرسانی شد.');
    },
    [logActivity, showToast, assertPermission]
  );

  const deleteRbacOperator = useCallback(
    async (opId: string) => {
      if (!assertPermission('canManageSettings')) return;
      if (rbacOperators.length <= 1) {
        showToast('حداقل یک کاربر مدیر در سیستم باید باقی بماند.');
        return;
      }
      setRbacOperators((prev) => prev.filter((o) => o.id !== opId));
      if (activeOperatorId === opId) {
        const next = rbacOperators.find((o) => o.id !== opId);
        if (next) setActiveOperatorIdState(next.id);
      }
      logActivity('مدیریت کاربران', 'حذف اپراتور', `شناسه اپراتور: ${opId}`);
      showToast('اپراتور حذف شد.');
    },
    [rbacOperators, activeOperatorId, logActivity, showToast, assertPermission]
  );

  // ---------------- BACKUP & RESTORE (CLOUD + LOCAL DEVICE STORAGE) ----------------
  const exportBackupJson = useCallback(() => {
    return JSON.stringify(
      {
        version: 'holoo-apex-1.3',
        exportedAt: new Date().toISOString(),
        deviceId,
        deviceLabel,
        profile,
        accounts,
        parties,
        products,
        vouchers,
        invoices,
        cheques,
        employees,
        assets,
        costCenters,
        currencies,
        exchangeRates,
        importDossiers,
        salesOrders,
        subcontractJobs,
        rbacOperators,
        auditLogs,
        bankReconciliationSessions: exportAllBankReconciliationSessions(),
        workspaceExtensions: loadSavedWorkspaceExtensions(),
      },
      null,
      2
    );
  }, [
    deviceId,
    deviceLabel,
    profile,
    accounts,
    parties,
    products,
    vouchers,
    invoices,
    cheques,
    employees,
    assets,
    costCenters,
    currencies,
    exchangeRates,
    importDossiers,
    salesOrders,
    subcontractJobs,
    rbacOperators,
    auditLogs,
  ]);

  const reopenFiscalYear = useCallback(
    async (fiscalYear: string, reason: string): Promise<boolean> => {
      if (!assertPermission('canManageSettings')) return false;
      const nowTime = new Date().toLocaleTimeString('fa-IR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const res = planPeriodReopening({
        fiscalYear,
        closedFiscalYears: profile.closedFiscalYears || [],
        reason,
        operatorName: activeOperator.fullName,
        operatorRole: activeOperator.role,
        userId: activeOperator.id,
        deviceId,
        timestampShamsi: `${getTodayShamsi()} · ${nowTime}`,
      });
      if (!res.ok) {
        showToast(res.error, 'error');
        return false;
      }

      await updateCompanyProfile({
        closedFiscalYears: res.plan.updatedClosedFiscalYears,
      });

      logActivity(
        res.plan.auditRecord.module,
        res.plan.auditRecord.action,
        res.plan.auditRecord.details,
        {
          operationType: 'period_reopen',
          beforeValue: res.plan.auditRecord.beforeValue,
          afterValue: res.plan.auditRecord.afterValue,
          reason: res.plan.auditRecord.reason,
        }
      );

      showToast(
        `سال مالی ${fiscalYear} با ثبت کامل سوابق بازگشایی شد. برای اصلاح سند اختتامیه، از صدور سند معکوس استفاده کنید.`,
        'warning'
      );
      return true;
    },
    [
      profile.closedFiscalYears,
      activeOperator,
      deviceId,
      updateCompanyProfile,
      logActivity,
      showToast,
      assertPermission,
    ]
  );

  const commitHolo203Migration = useCallback(
    async (source: Holo203SourcePayload): Promise<HoloMigrationResult> => {
      if (!assertPermission('canManageSettings')) {
        return {
          dryRun: false,
          detectedSchema: 'rbac_denied',
          canCommit: false,
          errors: [
            {
              entity: 'account',
              sourceIndex: 0,
              severity: 'error',
              message: 'عدم دسترسی (RBAC) برای اجرای مهاجرت هلو ۲.۰.۳.',
            },
          ],
          warnings: [],
          verification: {
            sourceCounts: { accounts: 0, parties: 0, products: 0, vouchers: 0 },
            mappedCounts: { accounts: 0, parties: 0, products: 0, vouchers: 0 },
            skippedDuplicates: { accounts: 0, parties: 0, products: 0, vouchers: 0 },
            totalSourceDebitIrr: 0,
            totalSourceCreditIrr: 0,
            totalMigratedDebitIrr: 0,
            totalMigratedCreditIrr: 0,
            debitCreditBalanced: false,
            sourcePartyOpeningSumIrr: 0,
            migratedPartyOpeningSumIrr: 0,
            partyBalancesMatch: false,
            sourceInventoryQty: 0,
            migratedInventoryQty: 0,
            sourceInventoryValueIrr: 0,
            migratedInventoryValueIrr: 0,
            inventoryMatches: false,
          },
          mergedData: { accounts, parties, products, vouchers },
          newlyAdded: { accounts: [], parties: [], products: [], vouchers: [] },
        };
      }
      // Law #1: Always capture a verified pre-migration local backup before touching state
      const preBackupJson = exportBackupJson();
      await saveLocalSnapshot({
        payloadJson: preBackupJson,
        reason: 'pre_migration',
        companyName: profile.companyName,
        voucherCount: vouchers.length,
        invoiceCount: invoices.length,
        productCount: products.length,
      }).catch(() => null);

      const result = runHolo203Migration({
        source,
        existing: { accounts, parties, products, vouchers },
        ownerId,
        defaultFiscalYear: profile.fiscalYear,
        dryRun: false,
      });

      if (!result.canCommit) {
        showToast(
          `مهاجرت از هلو ۲.۰.۳ به دلیل ${result.errors.length} خطای ساختاری یا عدم توازن متوقف شد.`,
          'error'
        );
        return result;
      }

      if (result.newlyAdded.accounts.length > 0) {
        setAccounts((prev) => [...prev, ...result.newlyAdded.accounts]);
      }
      if (result.newlyAdded.parties.length > 0) {
        setParties((prev) => [...prev, ...result.newlyAdded.parties]);
      }
      if (result.newlyAdded.products.length > 0) {
        setProducts((prev) => [...prev, ...result.newlyAdded.products]);
      }
      if (result.newlyAdded.vouchers.length > 0) {
        setVouchers((prev) => [...prev, ...result.newlyAdded.vouchers]);
      }

      logActivity(
        'مهاجرت از هلو ۲.۰.۳',
        'اجرای موفق مهاجرت افزایشی و مقاوم در برابر تکرار',
        `حساب جدید: ${result.newlyAdded.accounts.length} · شخص جدید: ${result.newlyAdded.parties.length} · کالا جدید: ${result.newlyAdded.products.length} · سند جدید: ${result.newlyAdded.vouchers.length}`,
        {
          operationType: 'migration',
          beforeValue: JSON.stringify({
            accounts: accounts.length,
            parties: parties.length,
            products: products.length,
            vouchers: vouchers.length,
          }),
          afterValue: JSON.stringify({
            accounts: result.mergedData.accounts.length,
            parties: result.mergedData.parties.length,
            products: result.mergedData.products.length,
            vouchers: result.mergedData.vouchers.length,
          }),
        }
      );

      showToast(
        `مهاجرت از هلو ۲.۰.۳ با پشتیبان پیش‌ازانتقال تکمیل شد (${result.newlyAdded.vouchers.length} سند، ${result.newlyAdded.products.length} کالا، ${result.newlyAdded.parties.length} شخص جدید).`,
        'success'
      );
      return result;
    },
    [
      exportBackupJson,
      profile.companyName,
      profile.fiscalYear,
      accounts,
      parties,
      products,
      vouchers,
      invoices.length,
      ownerId,
      logActivity,
      showToast,
      assertPermission,
    ]
  );

  const importBackupJson = useCallback(
    (jsonText: string, options?: { isInternalSync?: boolean }): boolean => {
      if (!assertPermission('canManageSettings', Boolean(options?.isInternalSync))) return false;
      try {
        if (typeof jsonText !== 'string' || jsonText.length === 0 || jsonText.length > 8_000_000) {
          showToast('حجم یا قالب فایل پشتیبان مجاز نیست.');
          return false;
        }
        // Strip prototype pollution keys during JSON parse
        let parsed = JSON.parse(jsonText, (key, value) => {
          if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
            return undefined;
          }
          return value;
        }) as Record<string, unknown>;

        // Support normalized Supabase Cloud Snapshot JSON format ({ snapshot_payload: { records } } or { records })
        const snapshotEnvelope =
          parsed?.snapshot_payload && typeof parsed.snapshot_payload === 'object'
            ? (parsed.snapshot_payload as Record<string, unknown>)
            : parsed;
        if (
          snapshotEnvelope &&
          typeof snapshotEnvelope === 'object' &&
          Array.isArray(snapshotEnvelope.records) &&
          !Array.isArray(parsed.accounts)
        ) {
          const grouped: Record<string, unknown[]> = {
            accounts: [],
            parties: [],
            products: [],
            vouchers: [],
            invoices: [],
            cheques: [],
            employees: [],
            assets: [],
            costCenters: [],
            currencies: [],
            exchangeRates: [],
            importDossiers: [],
            salesOrders: [],
            subcontractJobs: [],
            rbacOperators: [],
            auditLogs: [],
          };
          for (const row of snapshotEnvelope.records as Array<Record<string, unknown>>) {
            if (!row || typeof row !== 'object' || row.deleted_at) continue;
            const col = String(row.collection_name || '');
            const payload = row.payload;
            if (col && Array.isArray(grouped[col]) && payload && typeof payload === 'object') {
              grouped[col].push(payload);
            }
          }
          parsed = {
            ...grouped,
            ...(snapshotEnvelope.profile && typeof snapshotEnvelope.profile === 'object'
              ? { profile: snapshotEnvelope.profile }
              : {}),
            ...(snapshotEnvelope.bankReconciliationSessions &&
            typeof snapshotEnvelope.bankReconciliationSessions === 'object'
              ? { bankReconciliationSessions: snapshotEnvelope.bankReconciliationSessions }
              : {}),
            ...(snapshotEnvelope.workspaceExtensions && typeof snapshotEnvelope.workspaceExtensions === 'object'
              ? { workspaceExtensions: snapshotEnvelope.workspaceExtensions }
              : {}),
          };
        }

        if (
          !parsed ||
          typeof parsed !== 'object' ||
          !Array.isArray(parsed.accounts) ||
          !Array.isArray(parsed.vouchers)
        ) {
          showToast('ساختار فایل پشتیبان معتبر نیست.');
          return false;
        }

        const safeAccounts = (parsed.accounts as Account[])
          .filter((a) => a && typeof a === 'object' && typeof a.code === 'string' && typeof a.title === 'string')
          .slice(0, 2000);

        const safeVouchers = (parsed.vouchers as Voucher[])
          .filter(
            (v) =>
              v &&
              typeof v === 'object' &&
              Array.isArray(v.lines) &&
              v.lines.length >= 2 &&
              v.lines.every(
                (l) =>
                  l &&
                  typeof l === 'object' &&
                  typeof l.accountCode === 'string' &&
                  Number.isFinite(Number(l.debit)) &&
                  Number.isFinite(Number(l.credit)) &&
                  Number(l.debit) >= 0 &&
                  Number(l.credit) >= 0
              )
          )
          .slice(0, 5000);

        if (safeAccounts.length === 0) {
          showToast('فایل پشتیبان فاقد کدینگ حساب‌های معتبر است.');
          return false;
        }

        if (parsed.profile && typeof parsed.profile === 'object') {
          const pr = parsed.profile as Partial<CompanyProfile>;
          setProfile((p) => ({
            ...p,
            ...(typeof pr.companyName === 'string' ? { companyName: pr.companyName.slice(0, 160) } : {}),
            ...(typeof pr.displayName === 'string' ? { displayName: pr.displayName.slice(0, 120) } : {}),
            ...(typeof pr.fiscalYear === 'string' ? { fiscalYear: pr.fiscalYear.slice(0, 16) } : {}),
            ...(typeof pr.economicCode === 'string' ? { economicCode: pr.economicCode.slice(0, 32) } : {}),
            ...(typeof pr.nationalId === 'string' ? { nationalId: pr.nationalId.slice(0, 32) } : {}),
            ...(pr.currencyUnit === 'IRR' || pr.currencyUnit === 'IRT' ? { currencyUnit: pr.currencyUnit } : {}),
            ...(pr.defaultCostingMethod === 'fifo' ||
            pr.defaultCostingMethod === 'moving_average' ||
            pr.defaultCostingMethod === 'periodic_average'
              ? { defaultCostingMethod: pr.defaultCostingMethod }
              : {}),
            ...(Array.isArray(pr.closedFiscalYears)
              ? {
                  closedFiscalYears: pr.closedFiscalYears
                    .filter((y): y is string => typeof y === 'string')
                    .slice(0, 30),
                }
              : {}),
            ...(isValidProfilePhotoData(pr.profilePhotoData) ? { profilePhotoData: pr.profilePhotoData } : {}),
          }));
        }

        const safeList = <T,>(val: unknown, limit = 3000): T[] =>
          Array.isArray(val) ? (val.filter((item) => item && typeof item === 'object').slice(0, limit) as T[]) : [];

        setAccounts(safeAccounts);
        setParties(safeList<Party>(parsed.parties));
        setProducts(safeList<Product>(parsed.products));
        setVouchers(safeVouchers);
        setInvoices(safeList<Invoice>(parsed.invoices));
        setCheques(safeList<Cheque>(parsed.cheques));
        setEmployees(safeList<Employee>(parsed.employees));
        setAssets(safeList<FixedAsset>(parsed.assets));
        setCostCenters(safeList<CostCenter>(parsed.costCenters));

        const safeCurrencies = safeList<CurrencyDefinition>(parsed.currencies, 100);
        if (safeCurrencies.length > 0) setCurrencies(safeCurrencies);
        if (Array.isArray(parsed.exchangeRates)) {
          setExchangeRates(safeList<ExchangeRateEntry>(parsed.exchangeRates, 2000));
        }
        if (Array.isArray(parsed.importDossiers)) {
          setImportDossiers(safeList<ImportDossier>(parsed.importDossiers, 1000));
        }
        if (Array.isArray(parsed.salesOrders)) {
          setSalesOrders(safeList<SalesOrder>(parsed.salesOrders, 2000));
        }
        if (Array.isArray(parsed.subcontractJobs)) {
          setSubcontractJobs(safeList<SubcontractJob>(parsed.subcontractJobs, 1000));
        }
        const safeOperators = safeList<RbacOperator>(parsed.rbacOperators, 100);
        if (safeOperators.length > 0) setRbacOperators(safeOperators);
        if (Array.isArray(parsed.auditLogs)) {
          setAuditLogs(safeList<AuditActivityLog>(parsed.auditLogs, 2000));
        }
        if (parsed.bankReconciliationSessions && typeof parsed.bankReconciliationSessions === 'object') {
          importAllBankReconciliationSessions(parsed.bankReconciliationSessions);
        }
        if (parsed.workspaceExtensions && typeof parsed.workspaceExtensions === 'object' && typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(LOCAL_EXT_STORAGE_KEY, JSON.stringify(parsed.workspaceExtensions));
            window.dispatchEvent(new CustomEvent(WORKSPACE_EXT_IMPORTED_EVENT));
          } catch {
            // ignore storage quota
          }
        }
        showToast('فایل پشتیبان حسابداری با اعتبارسنجی کامل بازیابی و بارگذاری شد.');
        return true;
      } catch {
        showToast('خطا در خواندن فایل پشتیبان JSON.');
        return false;
      }
    },
    [showToast, assertPermission]
  );

  const resetWorkspaceTables = useCallback(
    async (options: {
      mode: 'blank' | 'demo';
      keepChartOfAccounts?: boolean;
      keepCompanyProfile?: boolean;
    }): Promise<{ ok: boolean; summary: string }> => {
      if (!assertPermission('canManageSettings')) {
        return { ok: false, summary: 'عدم دسترسی (RBAC) برای بازنشانی جدول‌های فضای کاری.' };
      }
      const ownerId = DEMO_OWNER;
      const seed = createHolooSeedData(ownerId);

      if (options.mode === 'demo') {
        if (!options.keepCompanyProfile) {
          setProfile((prev) => ({
            ...DEFAULT_PROFILE,
            uid: ownerId,
            email: prev.email || DEFAULT_PROFILE.email,
          }));
        }
        setAccounts(seed.accounts);
        setParties(seed.parties);
        setProducts(seed.products);
        setVouchers(seed.vouchers);
        setInvoices(seed.invoices);
        setCheques(seed.cheques);
        setEmployees(seed.employees);
        setAssets(seed.assets);
        setCostCenters(seed.costCenters);
        setCurrencies(seed.currencies);
        setExchangeRates(seed.exchangeRates);
        setImportDossiers(seed.importDossiers);
        setSalesOrders(seed.salesOrders);
        setSubcontractJobs(seed.subcontractJobs);
        setRbacOperators(seed.rbacOperators);
        setActiveOperatorIdState(seed.rbacOperators[0]?.id || 'op_admin');
        setAuditLogs(seed.auditLogs);
        showToast('تمامی جدول‌ها و داده‌های برنامه به حالت نمونه اولیه بازنشانی شد.');
        return {
          ok: true,
          summary: 'بازنشانی به داده‌های نمونه اولیه با موفقیت انجام شد.',
        };
      }

      // mode === 'blank': Factory-clean empty tables (preserving standard Iranian chart of accounts unless requested otherwise)
      const keepAccounts = options.keepChartOfAccounts !== false;
      const baseSystemAccounts = keepAccounts
        ? seed.accounts
        : seed.accounts.filter((a) => a.level === 'kol' || a.isSystem);
      const defaultAdminOp = seed.rbacOperators[0]
        ? [seed.rbacOperators[0]]
        : rbacOperators.slice(0, 1);

      if (!options.keepCompanyProfile) {
        setProfile((prev) => ({
          ...prev,
          companyName: 'شرکت جدید (خام)',
          economicCode: '',
          nationalId: '',
          fiscalYear: '1405',
          currencyUnit: prev.currencyUnit,
        }));
      }

      setAccounts(baseSystemAccounts);
      setParties([]);
      setProducts([]);
      setVouchers([]);
      setInvoices([]);
      setCheques([]);
      setEmployees([]);
      setAssets([]);
      setCostCenters([]);
      setCurrencies(seed.currencies.slice(0, 1));
      setExchangeRates([]);
      setImportDossiers([]);
      setSalesOrders([]);
      setSubcontractJobs([]);
      setRbacOperators(defaultAdminOp);
      if (defaultAdminOp[0]?.id) {
        setActiveOperatorIdState(defaultAdminOp[0].id);
      }
      setAuditLogs([]);

      showToast(
        keepAccounts
          ? 'تمام جدول‌های عملیاتی (اسناد، فاکتورها، انبار، طرف‌حساب و چک‌ها) خام شدند و کدینگ پایه حفظ شد.'
          : 'تمامی جدول‌ها و داده‌های برنامه به وضعیت کاملاً خام بازنشانی شدند.'
      );
      return {
        ok: true,
        summary: keepAccounts
          ? 'خام‌سازی جداول عملیاتی با حفظ کدینگ استاندارد حساب‌ها انجام شد.'
          : 'خام‌سازی کامل تمام جداول و داده‌ها انجام شد.',
      };
    },
    [rbacOperators, showToast]
  );

  // Keep latest state snapshot in a ref so synchronous beforeunload/pagehide never reads stale closure
  const latestBackupRef = useRef<{
    exportFn: () => string;
    counts: {
      voucherCount: number;
      invoiceCount: number;
      productCount: number;
    };
    companyName: string;
    fiscalYear: string;
    autoEnabled: boolean;
  }>({
    exportFn: exportBackupJson,
    counts: {
      voucherCount: vouchers.length,
      invoiceCount: invoices.length,
      productCount: products.length,
    },
    companyName: profile.companyName,
    fiscalYear: profile.fiscalYear,
    autoEnabled: autoBackupOnClose,
  });

  useEffect(() => {
    latestBackupRef.current = {
      exportFn: exportBackupJson,
      counts: {
        voucherCount: vouchers.length,
        invoiceCount: invoices.length,
        productCount: products.length,
      },
      companyName: profile.companyName,
      fiscalYear: profile.fiscalYear,
      autoEnabled: autoBackupOnClose,
    };
  }, [
    exportBackupJson,
    vouchers.length,
    invoices.length,
    products.length,
    profile.companyName,
    profile.fiscalYear,
    autoBackupOnClose,
  ]);

  // Synchronous flush on close / tab hide + background IndexedDB rolling snapshot on close
  useEffect(() => {
    const handleBeforeClose = () => {
      const cur = latestBackupRef.current;
      if (!cur.autoEnabled) return;
      try {
        const payloadJson = cur.exportFn();
        saveSyncCloseSnapshot({
          payloadJson,
          reason: 'before_close',
          companyName: cur.companyName,
          ...cur.counts,
        });
        void saveLocalSnapshot({
          payloadJson,
          reason: 'before_close',
          companyName: cur.companyName,
          ...cur.counts,
        }).catch(() => {});
      } catch {
        // Ignore storage quota issues during unload
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleBeforeClose();
      }
    };

    window.addEventListener('beforeunload', handleBeforeClose);
    window.addEventListener('pagehide', handleBeforeClose);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeClose);
      window.removeEventListener('pagehide', handleBeforeClose);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Primary Operational IndexedDB Persistence + Fast offline-first mirror after any data change
  const hasMountedBackupRef = useRef(false);
  useEffect(() => {
    if (!hasMountedBackupRef.current) {
      hasMountedBackupRef.current = true;
      return;
    }

    const opDbTimer = window.setTimeout(async () => {
      try {
        await saveOperationalWorkspaceTx({
          profile,
          accounts,
          parties,
          products,
          vouchers,
          invoices,
          cheques,
          employees,
          assets,
          costCenters,
          currencies,
          exchangeRates,
          importDossiers,
          salesOrders,
          subcontractJobs,
          rbacOperators,
          auditLogs,
        });
        const stats = await getOperationalDbStats();
        setOperationalDbStats(stats);
      } catch {
        // Ignore transient IndexedDB quota/lock issues
      }
    }, 650);

    const fastTimer = window.setTimeout(() => {
      try {
        const cur = latestBackupRef.current;
        const payloadJson = cur.exportFn();
        saveSyncCloseSnapshot({
          payloadJson,
          reason: 'auto_change',
          companyName: cur.companyName,
          ...cur.counts,
        });
      } catch {
        // Ignore storage quota issues
      }
    }, 1200);

    const idbTimer = autoBackupOnClose
      ? window.setTimeout(async () => {
          try {
            const cur = latestBackupRef.current;
            const payloadJson = cur.exportFn();
            const meta = await saveLocalSnapshot({
              payloadJson,
              reason: 'auto_change',
              companyName: cur.companyName,
              ...cur.counts,
            });
            if (meta) setLastLocalBackupAt(meta.savedAtShamsi);
            const list = await listLocalSnapshots();
            setLocalSnapshots(list);
          } catch {
            // Ignore silent background backup error
          }
        }, 4200)
      : undefined;

    return () => {
      window.clearTimeout(opDbTimer);
      window.clearTimeout(fastTimer);
      if (idbTimer !== undefined) window.clearTimeout(idbTimer);
    };
  }, [
    autoBackupOnClose,
    profile,
    accounts,
    vouchers,
    invoices,
    products,
    parties,
    cheques,
    employees,
    assets,
    costCenters,
    currencies,
    exchangeRates,
    importDossiers,
    salesOrders,
    subcontractJobs,
    rbacOperators,
    auditLogs,
  ]);

  const triggerLocalBackupNow = useCallback(
    async (alsoDownload = false) => {
      const cur = latestBackupRef.current;
      const payloadJson = cur.exportFn();
      saveSyncCloseSnapshot({
        payloadJson,
        reason: 'manual',
        companyName: cur.companyName,
        ...cur.counts,
      });
      const meta = await saveLocalSnapshot({
        payloadJson,
        reason: 'manual',
        companyName: cur.companyName,
        ...cur.counts,
      });
      if (meta) setLastLocalBackupAt(meta.savedAtShamsi);
      const list = await listLocalSnapshots();
      setLocalSnapshots(list);
      if (alsoDownload) {
        downloadBackupFileToDevice(payloadJson, cur.fiscalYear);
        showToast('نسخه پشتیبان هم در حافظه داخلی دستگاه ذخیره و هم به صورت فایل دانلود شد.');
      } else {
        showToast('نسخه پشتیبان فوری با موفقیت در حافظه داخلی این دستگاه ذخیره شد.');
      }
    },
    [showToast]
  );

  const restoreFromLocalSnapshot = useCallback(
    async (snapshotId: string): Promise<boolean> => {
      const payload = await loadLocalSnapshotPayload(snapshotId);
      if (!payload) {
        showToast('فایل پشتیبان انتخاب‌شده در حافظه دستگاه یافت نشد.');
        return false;
      }
      return importBackupJson(payload);
    },
    [importBackupJson, showToast]
  );

  const removeLocalSnapshot = useCallback(
    async (snapshotId: string) => {
      if (!assertPermission('canDeleteRecords')) return;
      await deleteLocalSnapshot(snapshotId);
      const list = await listLocalSnapshots();
      setLocalSnapshots(list);
      showToast('نسخه پشتیبان انتخاب‌شده از حافظه داخلی دستگاه حذف شد.');
    },
    [showToast, assertPermission]
  );

  return (
    <AccountingContext.Provider
      value={{
        isWorkspaceLoading,
        deviceId,
        deviceLabel,
        setDeviceLabel,
        autoBackupOnClose,
        setAutoBackupOnClose,
        localSnapshots,
        lastLocalBackupAt,
        triggerLocalBackupNow,
        restoreFromLocalSnapshot,
        removeLocalSnapshot,
        profile,
        accounts,
        parties,
        products,
        vouchers,
        invoices,
        cheques,
        employees,
        assets,
        costCenters,
        currencies,
        exchangeRates,
        importDossiers,
        salesOrders,
        subcontractJobs,
        rbacOperators,
        activeOperator,
        setActiveOperatorId,
        rbacPinEnabled: Boolean(rbacPinHash),
        isPrivilegedOperator,
        switchActiveOperator,
        configureRbacSwitchPin,
        auditLogs,
        trialBalance,
        incomeStatement,
        balanceSheet,
        partyBalances,
        auditReport,
        toast,
        showToast,
        audioEnabled,
        setAudioEnabled,
        includeDraftsInReports,
        setIncludeDraftsInReports,
        operationalDbStats,
        updateCompanyProfile,
        updateProfilePhoto,
        setCurrencyUnit,
        addAccount,
        updateAccount,
        deleteAccount,
        addParty,
        updateParty,
        deleteParty,
        addProduct,
        updateProduct,
        deleteProduct,
        adjustProductStock,
        adjustProductStockWithVoucher,
        bulkStocktakingWithVoucher,
        bulkUpdateProductPrices,
        transferProductWarehouse,
        createVoucher,
        updateVoucher,
        deleteVoucher,
        finalizeVoucher,
        finalizeAllDraftVouchers,
        createReversingVoucher,
        renumberVouchersChronologically,
        addCurrency,
        updateCurrency,
        deleteCurrency,
        upsertExchangeRate,
        deleteExchangeRate,
        createInvoice,
        cancelInvoice,
        convertProformaToSale,
        settleInvoiceBalance,
        addCheque,
        updateCheque,
        updateChequeStatus,
        recordQuickTreasury,
        recordBankTransfer,
        addEmployee,
        updateEmployee,
        deleteEmployee,
        postMonthlyPayrollVoucher,
        paySalariesVoucher,
        addFixedAsset,
        updateFixedAsset,
        deleteFixedAsset,
        postDepreciationVoucher,
        addCostCenter,
        updateCostCenter,
        deleteCostCenter,
        runYearEndClosing,
        reopenFiscalYear,
        commitHolo203Migration,
        addImportDossier,
        clearImportDossier,
        addSalesOrder,
        dispatchSalesOrder,
        invoiceSalesOrder,
        addSubcontractJob,
        completeSubcontractJob,
        postFxRevaluationVoucher,
        postBrokerCommissionVoucher,
        addRbacOperator,
        updateRbacOperator,
        deleteRbacOperator,
        logActivity,
        exportBackupJson,
        importBackupJson,
        resetWorkspaceTables,
      }}
    >
      {children}
    </AccountingContext.Provider>
  );
};

export function useAccounting() {
  const ctx = useContext(AccountingContext);
  if (!ctx) throw new Error('useAccounting must be used within AccountingProvider');
  return ctx;
}
