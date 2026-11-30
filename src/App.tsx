import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'framer-motion';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  BellOff,
  BellRing,
  BookOpen,
  Calculator,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  Cloud,
  CloudOff,
  Command,
  Compass,
  Database,
  Eye,
  EyeOff,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  GitCompareArrows,
  HardDrive,
  HelpCircle,
  KeyRound,
  Keyboard,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LogIn,
  LogOut,
  Maximize2,
  Menu,
  Minimize2,
  Moon,
  Package,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Sun,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { ModuleSkeletonFallback, DrawerSkeletonFallback } from './components/UnifiedSkeletons';
import { useGlobalTableCrosshairEngine } from './components/TableFocusWrapper';
import { SmartBreadcrumbBar, VisitedNavEntry } from './components/SmartBreadcrumbBar';
import { InteractiveOnboardingTour } from './components/InteractiveOnboardingTour';
import {
  AppearanceStudioPopover,
  useAppearancePreferences,
  usePrivacyBlurMode,
} from './components/AppearanceStudioPopover';
import { ActiveModule } from './types/accounting';
import { useAccounting } from './context/AccountingContext';
import { useWorkspaceExtensions } from './context/WorkspaceExtensionsContext';
import { DashboardView } from './components/DashboardView';
import { MeshInitialSetupModal } from './components/MeshInitialSetupModal';
import { PeerMeshSyncButton } from './components/PeerMeshSyncButton';
import { SyncConflictResolutionModal } from './components/SyncConflictResolutionModal';
import { OfflineIndicator, PwaUpdateBanner } from './components/PWAInstallButton';
import { TableDensityToggle } from './components/TableDensityToggle';
import { WorkspaceTabsBar } from './components/WorkspaceTabsBar';
import {
  TOPBAR_BUTTON_KEYS,
  TOPBAR_GLASS_OPTIONS,
  TOPBAR_PRESETS,
  TopBarPreferences,
  TopBarPresetId,
  countVisibleTopBarButtons,
  detectActiveTopBarPreset,
  useTopBarPreferences,
} from './lib/topBarPreferences';
import { useTableDensity } from './lib/accountingUx';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useDualCloudSync } from './hooks/useDualCloudSync';
import { useLocalFirstMeshSync } from './hooks/useLocalFirstMeshSync';
import { HOLOO_DEVICE_LABELS } from './lib/deviceAuth';
import financeDirectorAvatar from './assets/images/avatar_finance_director_1795265732394.jpg';

import {
  loadAccountsView,
  loadAuditView,
  loadBrandStudioView,
  loadCorporateView,
  loadCurrenciesView,
  loadFinanceOpsView,
  loadImportAndSubcontractView,
  loadInventoryView,
  loadInvoicesView,
  loadOfflineQueueMonitorDrawer,
  loadOfflineSmartGuideDrawer,
  loadPartiesView,
  loadPrintPreviewModal,
  loadReportsView,
  loadSettingsView,
  loadSmartCopilotDrawer,
  loadSystemHealthDrawer,
  loadTreasuryView,
  loadUniversalExcelImportModal,
  loadVouchersView,
  loadWarehouseCrmOpsView,
  prefetchDrawer,
  prefetchModule,
  prefetchModuleGroup,
  startIdleModulePrefetch,
} from './lib/modulePreloader';

// Lazy-loaded secondary views & drawers backed by the shared prefetch cache (instant switch once warm)
const InvoicesView = lazy(loadInvoicesView);
const VouchersView = lazy(loadVouchersView);
const AuditView = lazy(loadAuditView);
const AccountsView = lazy(loadAccountsView);
const PartiesView = lazy(loadPartiesView);
const InventoryView = lazy(loadInventoryView);
const TreasuryView = lazy(loadTreasuryView);
const CorporateView = lazy(loadCorporateView);
const ReportsView = lazy(loadReportsView);
const BrandStudioView = lazy(loadBrandStudioView);
const SettingsView = lazy(loadSettingsView);
const CurrenciesView = lazy(loadCurrenciesView);
const ImportAndSubcontractView = lazy(loadImportAndSubcontractView);
const FinanceOpsView = lazy(loadFinanceOpsView);
const WarehouseCrmOpsView = lazy(loadWarehouseCrmOpsView);
const SmartCopilotDrawer = lazy(loadSmartCopilotDrawer);
const SystemHealthDrawer = lazy(loadSystemHealthDrawer);
const OfflineQueueMonitorDrawer = lazy(loadOfflineQueueMonitorDrawer);
const OfflineSmartGuideDrawer = lazy(loadOfflineSmartGuideDrawer);
const UniversalExcelImportModal = lazy(loadUniversalExcelImportModal);
const PrintPreviewModal = lazy(loadPrintPreviewModal);

function mapActiveModuleToExcelEntity(
  mod: ActiveModule
): 'parties' | 'products' | 'accounts' | 'vouchers' | 'invoices' | 'cheques' | 'employees' | 'costCenters' {
  switch (mod) {
    case 'parties':
      return 'parties';
    case 'inventory':
    case 'warehouse-crm':
      return 'products';
    case 'accounts':
      return 'accounts';
    case 'vouchers':
    case 'audit':
    case 'finance-ops':
      return 'vouchers';
    case 'invoices':
    case 'commercial':
      return 'invoices';
    case 'treasury':
    case 'currencies':
      return 'cheques';
    case 'corporate':
      return 'employees';
    default:
      return 'parties';
  }
}

// Unified Shimmer Skeletons are imported from ./components/UnifiedSkeletons
import { useNativeNotifications } from './hooks/useNativeNotifications';
import { ShortcutHelpModal } from './components/ShortcutHelpModal';
import { FloatingTapeCalculator } from './components/FloatingTapeCalculator';
import { SmartAlertsActivityDrawer } from './components/SmartAlertsActivityDrawer';
import { SmartGlobalSearchModal } from './components/SmartGlobalSearch';
import { AccountingActionPalette } from './components/AccountingActionPalette';
import { UndoHistoryToast } from './components/UndoHistoryToast';
import {
  HOLOO_MENU_TREE,
  findGroupIdForModule,
  getBreadcrumbLabel,
} from './lib/holooMenuTree';
import { formatCompactMoney, toPersianDigits } from './lib/format';
import { computeChequeAlerts, useChequeAlertPreferences } from './lib/chequeAlerts';
import { RBAC_ROLE_LABELS } from './lib/enterpriseAccounting';

// HOLOO_MENU_TREE is imported from ./lib/holooMenuTree (single source of truth for Sidebar + Smart Search)

const ALL_MODULES: ActiveModule[] = [
  'dashboard',
  'invoices',
  'vouchers',
  'audit',
  'accounts',
  'parties',
  'inventory',
  'treasury',
  'currencies',
  'commercial',
  'corporate',
  'finance-ops',
  'warehouse-crm',
  'reports',
  'studio',
  'settings',
];



export default function App() {
  const {
    profile,
    updateProfilePhoto,
    accounts,
    parties,
    cheques,
    vouchers,
    trialBalance,
    balanceSheet,
    auditReport,
    activeOperator,
    deviceId,
    deviceLabel,
    localSnapshots,
    lastLocalBackupAt,
    triggerLocalBackupNow,
    toast,
    showToast,
    audioEnabled,
    setAudioEnabled,
    setCurrencyUnit,
    exportBackupJson,
  } = useAccounting();

  const { onlineDevices, otherOnlineDevices, setPresenceModule } =
    useWorkspaceExtensions();

  useGlobalTableCrosshairEngine();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('apex_sidebar_collapsed_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [zenTableMode, setZenTableMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('holoo_zen_table_mode_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [pinnedMenuKeys, setPinnedMenuKeys] = useState<string[]>(() => {
    try {
      const raw = window.localStorage.getItem('apex_pinned_menu_items_v1');
      if (!raw) return ['inv-sale', 'voucher-new', 'tr-cheques', 'rep-trial'];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return ['inv-sale', 'voucher-new', 'tr-cheques', 'rep-trial'];
    }
  });
  const togglePinMenuKey = useCallback(
    (key: string) => {
      setPinnedMenuKeys((prev) => {
        const exists = prev.includes(key);
        const next = exists ? prev.filter((k) => k !== key) : [key, ...prev].slice(0, 6);
        try {
          window.localStorage.setItem('apex_pinned_menu_items_v1', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    },
    []
  );
  const pinnedMenuEntries = useMemo(() => {
    const allSubs = HOLOO_MENU_TREE.flatMap((g) => g.items ?? []);
    return pinnedMenuKeys
      .map((k) => allSubs.find((it) => it.key === k))
      .filter((it): it is NonNullable<typeof it> => Boolean(it));
  }, [pinnedMenuKeys]);
  const [showOnboardingTour, setShowOnboardingTour] = useState(false);
  const [navHistory, setNavHistory] = useState<VisitedNavEntry[]>([
    { module: 'dashboard', subKey: null, label: 'داشبورد اجرایی و نمای کل' },
  ]);
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('apex_sidebar_collapsed_v1', String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const toggleZenTableMode = useCallback(() => {
    setZenTableMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('holoo_zen_table_mode_v1', String(next));
      } catch {
        // ignore
      }
      showToast(
        next
          ? 'حالت تمام‌عرض جداول فعال شد (Alt+F برای بازگشت به نمای استاندارد).'
          : 'نوار کناری و عرض استاندارد صفحه بازیابی شد.'
      );
      return next;
    });
  }, [showToast]);
  const [hoveredSlimGroupId, setHoveredSlimGroupId] = useState<string | null>(null);

  const isOnline = useOnlineStatus();
  const dualCloud = useDualCloudSync();
  const localMesh = useLocalFirstMeshSync();
  const {
    supabaseStatus,
    supabaseBackups,
    supabaseWorkspaceId,
    setSupabaseWorkspaceId,
    supabaseWorkspaceInitialized,
    isSupabaseAuthenticated,
    supabaseAuthMode,
    isSupabaseAuthLoading,
    supabaseAutoBackupEnabled,
    setSupabaseAutoBackupEnabled,
    lastSupabaseError,
    setupIndependentSupabase,
    loginIndependentSupabase,
    loginWithDeviceAuth,
    logoutIndependentSupabase,
    supabaseDeviceLabel,
    conflictPolicy,
    conflictDefaultMode,
    setConflictDefaultMode,
    pendingConflict,
    isResolvingConflict,
    resolvePendingConflict,
    dismissPendingConflict,
    pendingQueueCount,
    flushOutboxNow,
    clearPendingOutbox,
    lastSupabaseRevision,
    lastSupabaseSyncAt,
    isSupabaseSyncing,
    isSupabaseInitialLoading,
    lastConflictNote,
    lastActivationErrorCode,
    syncSupabaseNow,
    pullFromSupabase,
    refreshSupabaseStatus,
    isTestingServer,
    runServerTest,
    maxCloudBackups,
  } = dualCloud;

  const [sbPasscode, setSbPasscode] = useState('');
  const [deviceEnrollmentCode, setDeviceEnrollmentCode] = useState('');

  const { prefs: chequeAlertPrefs } = useChequeAlertPreferences();

  const chequeAlertSummary = useMemo(
    () =>
      computeChequeAlerts({
        cheques,
        accounts,
        trialBalance,
        parties,
        leadDays: chequeAlertPrefs.leadDays,
        snoozedMap: chequeAlertPrefs.snoozedMap,
      }),
    [cheques, accounts, trialBalance, parties, chequeAlertPrefs.leadDays, chequeAlertPrefs.snoozedMap]
  );

  const pendingDraftVouchers = useMemo(
    () =>
      vouchers
        .filter((v) => v.status === 'draft')
        .sort((a, b) => b.voucherNumber - a.voucherNumber)
        .slice(0, 4),
    [vouchers]
  );
  const totalDraftVoucherCount = useMemo(
    () => vouchers.filter((v) => v.status === 'draft').length,
    [vouchers]
  );

  const [activeModule, setActiveModule] = useState<ActiveModule>('dashboard');
  const [moduleIntent, setModuleIntent] = useState<string | undefined>(undefined);
  const [activeSubKey, setActiveSubKey] = useState<string | null>(null);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    finance: false,
    inventory: false,
    operations: false,
    activity: false,
    settings: false,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [themeMode, setThemeMode] = useState<'dark' | 'light' | 'paper'>(() => {
    if (typeof window === 'undefined') return 'dark';
    const saved = window.localStorage.getItem('holoo_theme_mode');
    if (saved === 'light' || saved === 'paper' || saved === 'dark') return saved;
    return 'dark'; // Dark Mode Default matching Zenith reference
  });
  const darkMode = themeMode === 'dark';
  const [appearancePrefs] = useAppearancePreferences();
  const { privacyBlur, togglePrivacyBlur } = usePrivacyBlurMode();
  const [topBarPrefs, updateTopBarPrefs, applyTopBarPreset, resetTopBarPrefs] =
    useTopBarPreferences();

  // Option 8: Sync active currency unit (IRR/IRT) to root attribute for currency-aware visual cues
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.currencyUnit = profile.currencyUnit;
    }
  }, [profile.currencyUnit]);

  // Option 5: Persisted Resizable Desktop Sidebar Width (210px - 340px, double-click resets to 256px)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return 256;
    const saved = Number(window.localStorage.getItem('apex_sidebar_width_v1'));
    return Number.isFinite(saved) && saved >= 210 && saved <= 340 ? saved : 256;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  const handleSidebarResizeStart = useCallback(
    (ev: React.PointerEvent<HTMLDivElement>) => {
      if (sidebarCollapsed) return;
      ev.preventDefault();
      const startX = ev.clientX;
      const startWidth = sidebarWidth;
      setIsResizingSidebar(true);
      document.body.style.cursor = 'col-resize';
      let latest = startWidth;

      const onMove = (moveEv: PointerEvent) => {
        // In RTL, sidebar is on the right edge: dragging left widens it
        const delta = startX - moveEv.clientX;
        latest = Math.max(210, Math.min(340, Math.round(startWidth + delta)));
        setSidebarWidth(latest);
      };
      const onUp = () => {
        setIsResizingSidebar(false);
        document.body.style.cursor = '';
        try {
          window.localStorage.setItem('apex_sidebar_width_v1', String(latest));
        } catch {
          // ignore
        }
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [sidebarCollapsed, sidebarWidth]
  );

  const cycleThemeMode = useCallback(() => {
    setThemeMode((prev) => {
      const next = prev === 'dark' ? 'light' : prev === 'light' ? 'paper' : 'dark';
      showToast(
        next === 'paper'
          ? 'پوسته «کاغذ حسابداری» (مناسب کار طولانی) فعال شد.'
          : next === 'light'
            ? 'پوسته روشن فعال شد.'
            : 'پوسته تاریک فعال شد.'
      );
      return next;
    });
  }, [showToast]);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showActionPalette, setShowActionPalette] = useState(false);
  const [showQuickAuditPrint, setShowQuickAuditPrint] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [showAlertsDrawer, setShowAlertsDrawer] = useState(false);
  const [showCopilot, setShowCopilot] = useState(false);
  const [showHealthDrawer, setShowHealthDrawer] = useState(false);
  const [showQueueMonitor, setShowQueueMonitor] = useState(false);
  const [showOfflineGuide, setShowOfflineGuide] = useState(false);
  const [showUniversalExcelImport, setShowUniversalExcelImport] = useState(false);
  const [showToolsMenu, setShowToolsMenu] = useState(false);
  const [toolsPopoverTab, setToolsPopoverTab] = useState<'tools' | 'customize'>('tools');
  const [showQuickCreateMenu, setShowQuickCreateMenu] = useState(false);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [showCloudPopover, setShowCloudPopover] = useState(false);
  const [avatarError, setAvatarError] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const handleAvatarFileChange = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('لطفاً یک فایل تصویری انتخاب کنید.');
      return;
    }
    try {
      const imageUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('خواندن تصویر ناموفق بود.'));
        reader.onerror = () => reject(new Error('خواندن تصویر ناموفق بود.'));
        reader.readAsDataURL(file);
      });
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('فایل تصویر معتبر نیست.'));
        element.src = imageUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('پردازش تصویر در این مرورگر پشتیبانی نمی‌شود.');
      const side = Math.min(image.width, image.height);
      context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
      let quality = 0.82;
      let photoData = canvas.toDataURL('image/jpeg', quality);
      while (photoData.length > 200_000 && quality > 0.45) {
        quality -= 0.08;
        photoData = canvas.toDataURL('image/jpeg', quality);
      }
      if (photoData.length > 200_000) throw new Error('حجم عکس انتخابی بیش از حد مجاز است.');
      await updateProfilePhoto(photoData);
      setAvatarError(false);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'ذخیره عکس پروفایل ناموفق بود.');
    }
  }, [showToast, updateProfilePhoto]);

  const combinedPendingQueueCount = localMesh.pendingOutboxCount + pendingQueueCount;

  const systemHealthHasCritical = auditReport.errorCount > 0 || !balanceSheet.isBalanced;
  const systemHealthHasWarning = auditReport.warningCount > 0 || !isOnline;

  const [globalTableDensity, setGlobalTableDensity] = useTableDensity();

  // Sync Tailwind v4 dark & warm-paper classes on <html> and persist preference
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', themeMode === 'dark');
    root.classList.toggle('theme-paper', themeMode === 'paper');
    try {
      window.localStorage.setItem('holoo_theme_mode', themeMode);
    } catch {
      // ignore storage quota errors
    }
  }, [themeMode]);

  const [isModuleTransitionPending, startModuleTransition] = useTransition();

  // Warm secondary accounting modules silently in browser idle time after initial paint
  useEffect(() => {
    return startIdleModulePrefetch();
  }, []);

  useEffect(() => {
    setPresenceModule(activeModule);
  }, [activeModule, setPresenceModule]);

  const navigate = useCallback((mod: ActiveModule, intent?: string, subKey?: string) => {
    prefetchModule(mod);
    setMobileMenuOpen(false);
    const gid = findGroupIdForModule(mod, intent);
    if (gid !== 'dashboard') {
      setOpenGroups((prev) => (prev[gid] ? prev : { ...prev, [gid]: true }));
    }
    const label = getBreadcrumbLabel(mod, subKey ?? null);
    setNavHistory((prev) => {
      const nextEntry: VisitedNavEntry = { module: mod, intent, subKey: subKey ?? null, label };
      const deduped = prev.filter(
        (e) => !(e.module === mod && (e.subKey ?? null) === (subKey ?? null) && e.intent === intent)
      );
      return [nextEntry, ...deduped].slice(0, 8);
    });
    startModuleTransition(() => {
      setActiveModule(mod);
      setModuleIntent(intent);
      setActiveSubKey(subKey ?? null);
    });
  }, [startModuleTransition]);

  const handleGoBack = useCallback(() => {
    if (navHistory.length < 2) return;
    const [, target, ...rest] = navHistory;
    setNavHistory([target, ...rest]);
    prefetchModule(target.module);
    startModuleTransition(() => {
      setActiveModule(target.module);
      setModuleIntent(target.intent);
      setActiveSubKey(target.subKey ?? null);
    });
  }, [navHistory, startModuleTransition]);

  const nativeNotifications = useNativeNotifications({
    chequeAlertSummary,
    companyName: profile.companyName,
    currencyUnit: profile.currencyUnit,
    onNavigate: navigate,
    showToast,
  });

  // Read PWA deep-link shortcut URL params on initial load
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view') as ActiveModule | null;
    const action = params.get('action') || undefined;
    if (view && ALL_MODULES.includes(view)) {
      navigate(view, action);
    }
  }, [navigate]);

  // Global Holoo Sherkati Apex Keyboard Shortcuts (F1 - F10, Ctrl+K, Ctrl+J, Alt+C, Esc)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowShortcuts(false);
        setShowCommandPalette(false);
        setShowActionPalette(false);
        setShowQuickAuditPrint(false);
        setShowAlertsDrawer(false);
        setShowCopilot(false);
        setShowHealthDrawer(false);
        setShowQueueMonitor(false);
        setShowOfflineGuide(false);
        setShowToolsMenu(false);
        setShowAccountMenu(false);
        setShowCloudPopover(false);
        setMobileMenuOpen(false);
        return;
      }

      if (
        (e.altKey && e.key.toLowerCase() === 'p') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k')
      ) {
        e.preventDefault();
        setShowActionPalette((prev) => !prev);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setShowCopilot((prev) => !prev);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setShowHealthDrawer((prev) => !prev);
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        setShowOfflineGuide((prev) => !prev);
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        setShowCalculator((prev) => !prev);
        return;
      }

      if (e.altKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const nextDensity = globalTableDensity === 'compact' ? 'comfortable' : 'compact';
        setGlobalTableDensity(nextDensity);
        showToast(
          nextDensity === 'compact'
            ? 'تراکم جداول مالی به حالت فشرده تغییر یافت.'
            : 'تراکم جداول مالی به حالت راحت (استاندارد) تغییر یافت.'
        );
        return;
      }

      if (e.altKey && (e.key === 'b' || e.key === 'B' || e.key === 'ذ')) {
        e.preventDefault();
        toggleSidebarCollapsed();
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key.toLowerCase() === 'f' || e.key === 'ب')) {
        e.preventDefault();
        toggleZenTableMode();
        return;
      }

      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key.toLowerCase() === 'h' || e.key === 'ا')) {
        e.preventDefault();
        const enabled = togglePrivacyBlur();
        showToast(
          enabled
            ? 'حالت حریم خصوصی فعال شد — تمام مبالغ مالی تار شدند (Alt+H برای خروج).'
            : 'حالت حریم خصوصی غیرفعال شد و مبالغ مالی مجدداً نمایش داده می‌شوند.'
        );
        return;
      }

      switch (e.key) {
        case 'F1':
          e.preventDefault();
          setShowShortcuts((prev) => !prev);
          break;
        case 'F2':
          e.preventDefault();
          navigate('invoices', 'new-sale', 'inv-sale');
          break;
        case 'F3':
          e.preventDefault();
          navigate('vouchers', 'new-voucher', 'voucher-new');
          break;
        case 'F4':
          e.preventDefault();
          navigate('invoices', 'new-purchase', 'inv-purchase');
          break;
        case 'F5':
          e.preventDefault();
          navigate('parties', undefined, 'parties');
          break;
        case 'F6':
          e.preventDefault();
          navigate('inventory', undefined, 'inventory-base');
          break;
        case 'F7':
          e.preventDefault();
          navigate('treasury', 'cheques', 'tr-cheques');
          break;
        case 'F8':
          e.preventDefault();
          navigate('corporate', 'payroll', 'corp-payroll');
          break;
        case 'F9':
          e.preventDefault();
          navigate('reports', 'trial', 'rep-trial');
          break;
        case 'F10':
          e.preventDefault();
          navigate('dashboard');
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate, globalTableDensity, setGlobalTableDensity, showToast, toggleSidebarCollapsed]);

  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderMenuTree = () => (
    <div className="space-y-1.5">
      {pinnedMenuEntries.length > 0 && (
        <div className="mb-2.5 pb-2.5 border-b border-slate-200/75 dark:border-white/[0.07]">
          <div className="px-2.5 pb-1.5 flex items-center justify-between text-[10.5px] font-semibold text-slate-400 dark:text-slate-500">
            <span className="inline-flex items-center gap-1">
              <Star className="w-3 h-3 text-amber-500 fill-amber-400/70" />
              <span>میانبرهای پین‌شده</span>
            </span>
            <span className="font-code">{toPersianDigits(pinnedMenuEntries.length)}</span>
          </div>
          <div className="space-y-0.5">
            {pinnedMenuEntries.map((sub) => {
              const isSubActive = activeSubKey === sub.key;
              return (
                <div key={`pin-${sub.key}`} className="group flex items-center gap-0.5">
                  <button
                    type="button"
                    onMouseEnter={() => prefetchModule(sub.module)}
                    onClick={() => navigate(sub.module, sub.intent, sub.key)}
                    className={`flex-1 min-w-0 flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] transition-colors text-right cursor-pointer ${
                      isSubActive
                        ? 'bg-indigo-500/15 text-indigo-700 dark:text-[#818CF8] font-semibold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="truncate">{sub.label}</span>
                    {sub.shortcut && (
                      <span className="font-code text-[10px] text-slate-400 shrink-0">
                        {sub.shortcut}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePinMenuKey(sub.key)}
                    title="حذف از میانبرهای پین‌شده"
                    aria-label={`حذف ${sub.label} از میانبرها`}
                    className="p-1 rounded text-amber-500 opacity-60 group-hover:opacity-100 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer shrink-0"
                  >
                    <Star className="w-3 h-3 fill-amber-400" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {HOLOO_MENU_TREE.map((group) => {
        const Icon = group.icon;
        if (group.directModule) {
          const isActive = activeModule === group.directModule;
          return (
            <button
              key={group.id}
              type="button"
              onMouseEnter={() => prefetchModule(group.directModule!)}
              onFocus={() => prefetchModule(group.directModule!)}
              onClick={() => navigate(group.directModule!)}
              className={`relative w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-[13px] transition-colors cursor-pointer ${
                isActive
                  ? 'text-[#0F172A] dark:text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/[0.05] hover:text-[#0F172A] dark:hover:text-white font-medium'
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId="desktopActiveNav"
                  transition={{ type: 'spring', stiffness: 260, damping: 28, mass: 0.9 }}
                  className="absolute inset-0 rounded-xl bg-indigo-50/90 dark:bg-white/[0.10] border border-indigo-200/70 dark:border-white/[0.09]"
                />
              )}
              <span className="flex items-center gap-3 min-w-0 relative z-10">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isActive ? 'text-indigo-600 dark:text-white' : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <span className="truncate">{group.label}</span>
              </span>
              {group.shortcut && (
                <span className="font-code text-[10px] text-slate-400 dark:text-slate-500 shrink-0 relative z-10">
                  {group.shortcut}
                </span>
              )}
            </button>
          );
        }

        const isOpen = !!openGroups[group.id];
        const groupHasActive = group.items?.some((it) =>
          activeSubKey ? it.key === activeSubKey : it.module === activeModule
        );
        const prefetchThisGroup = () => {
          if (group.items) {
            prefetchModuleGroup(group.items.map((it) => it.module));
          }
        };

        return (
          <div key={group.id} className="space-y-0.5">
            <button
              type="button"
              onMouseEnter={prefetchThisGroup}
              onFocus={prefetchThisGroup}
              onClick={() => {
                prefetchThisGroup();
                toggleGroup(group.id);
              }}
              className={`relative w-full flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl text-[13px] transition-colors cursor-pointer ${
                groupHasActive
                  ? 'text-[#0F172A] dark:text-white font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/[0.05] hover:text-[#0F172A] dark:hover:text-white font-medium'
              }`}
            >
              {groupHasActive && (
                <motion.div
                  layoutId="desktopActiveNav"
                  transition={{ type: 'spring', stiffness: 260, damping: 28, mass: 0.9 }}
                  className="absolute inset-0 rounded-xl bg-indigo-50/90 dark:bg-white/[0.10] border border-indigo-200/70 dark:border-white/[0.09]"
                />
              )}
              <span className="flex items-center gap-3 min-w-0 relative z-10">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    groupHasActive
                      ? 'text-indigo-600 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                />
                <span className="truncate">{group.label}</span>
              </span>
              <span className="relative z-10">
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                ) : (
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
                )}
              </span>
            </button>

            {isOpen && group.items && (
              <div className="pr-5 pl-1 pt-1 pb-1.5 space-y-0.5 border-r border-slate-200/80 dark:border-white/[0.07] mr-5">
                {group.items.map((sub) => {
                  const isSubActive = activeSubKey
                    ? activeSubKey === sub.key
                    : activeModule === sub.module && !sub.intent;
                  const showAuditAlert =
                    sub.module === 'audit' &&
                    (auditReport.errorCount > 0 || auditReport.warningCount > 0);
                  const showChequeAlert =
                    sub.key === 'tr-cheques' && chequeAlertSummary.urgentAlerts.length > 0;
                  const isPinnedSub = pinnedMenuKeys.includes(sub.key);
                  return (
                    <div key={sub.key} className="group flex items-center gap-0.5">
                      <button
                        type="button"
                        onMouseEnter={() => prefetchModule(sub.module)}
                        onFocus={() => prefetchModule(sub.module)}
                        onClick={() => navigate(sub.module, sub.intent, sub.key)}
                        className={`flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] transition-colors text-right cursor-pointer ${
                          isSubActive
                            ? 'bg-indigo-500/15 text-indigo-700 dark:text-[#818CF8] font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-white/[0.05] hover:text-[#0F172A] dark:hover:text-white'
                        }`}
                      >
                        <span className="truncate">{sub.label}</span>
                        {showAuditAlert ? (
                          <span
                            className={`font-code text-[10px] font-bold shrink-0 ${
                              auditReport.errorCount > 0
                                ? 'text-red-500 dark:text-red-400'
                                : 'text-amber-500 dark:text-amber-400'
                            }`}
                          >
                            {toPersianDigits(
                              auditReport.errorCount > 0
                                ? auditReport.errorCount
                                : auditReport.warningCount
                            )}
                          </span>
                        ) : showChequeAlert ? (
                          <span
                            className={`font-code text-[10px] font-bold shrink-0 ${
                              chequeAlertSummary.overdueCount > 0 ||
                              chequeAlertSummary.dueTodayCount > 0 ||
                              chequeAlertSummary.bouncedCount > 0
                                ? 'text-red-500 dark:text-red-400'
                                : 'text-amber-500 dark:text-amber-400'
                            }`}
                          >
                            {toPersianDigits(chequeAlertSummary.urgentAlerts.length)}
                          </span>
                        ) : sub.shortcut ? (
                          <span className="font-code text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                            {sub.shortcut}
                          </span>
                        ) : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePinMenuKey(sub.key)}
                        title={isPinnedSub ? 'برداشتن پین از بالای منو' : 'پین کردن در بالای منو'}
                        aria-label={isPinnedSub ? `برداشتن پین ${sub.label}` : `پین کردن ${sub.label}`}
                        className={`p-1 rounded transition-opacity cursor-pointer shrink-0 ${
                          isPinnedSub
                            ? 'text-amber-500 opacity-100'
                            : 'text-slate-300 dark:text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-500'
                        }`}
                      >
                        <Star className={`w-3 h-3 ${isPinnedSub ? 'fill-amber-400' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const breadcrumbText = getBreadcrumbLabel(activeModule, activeSubKey);

  return (
    <MotionConfig reducedMotion={appearancePrefs.reducedMotion ? 'always' : 'user'}>
    <div className="h-dvh min-h-0 overflow-hidden flex bg-[#F8FAFC] dark:bg-[#0B0F17] dark:bg-[radial-gradient(ellipse_at_top_right,rgba(99,102,241,0.12),transparent_48%),radial-gradient(ellipse_at_bottom_left,rgba(16,185,129,0.08),transparent_45%)] text-[#0F172A] dark:text-slate-100 transition-colors">
      <a
        href="#main-accounting-viewport"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:right-2 focus:z-[60] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-indigo-600 focus:text-white focus:text-xs focus:font-semibold"
      >
        پرش به محتوای اصلی
      </a>

      {/* Floating Frosted-Glass Desktop RTL Sidebar (Supports Collapsible Slim Rail, Drag Resize & Zen Full-Width Hide) */}
      <aside
        style={!sidebarCollapsed ? { width: `${sidebarWidth}px` } : undefined}
        className={`relative ${
          zenTableMode ? 'hidden' : 'hidden lg:flex lg:flex-col'
        } shrink-0 my-3 mr-3 h-[calc(100dvh-1.5rem)] sticky top-3 rounded-2xl bg-white/85 dark:bg-[#161B26]/80 backdrop-blur-xl border border-slate-200/80 dark:border-white/[0.08] shadow-[0_8px_32px_-12px_rgba(15,23,42,0.12)] dark:shadow-[0_20px_50px_-16px_rgba(0,0,0,0.75)] ${
          isResizingSidebar ? '' : 'transition-[width] duration-200'
        } no-print ${
          sidebarCollapsed ? 'w-[72px] overflow-visible z-40' : 'overflow-hidden'
        }`}
      >
        {!sidebarCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="تغییر عرض نوار کناری"
            title="کشیدن برای تغییر عرض منوی کناری (دوبار کلیک برای بازنشانی)"
            onPointerDown={handleSidebarResizeStart}
            onDoubleClick={() => {
              setSidebarWidth(256);
              try {
                window.localStorage.setItem('apex_sidebar_width_v1', '256');
              } catch {
                // ignore
              }
            }}
            className={`apex-pane-resizer absolute top-0 bottom-0 left-0 w-2 z-30 ${
              isResizingSidebar ? 'is-resizing' : ''
            }`}
          />
        )}
        {/* Brand Header + Collapse Toggle */}
        <div
          className={`py-4 flex items-center border-b border-slate-200/70 dark:border-white/[0.07] ${
            sidebarCollapsed ? 'px-2 flex-col gap-2.5 justify-center' : 'px-4 justify-between gap-2'
          }`}
        >
          <button
            type="button"
            onClick={() => navigate('dashboard')}
            title="داشبورد Holo Accounting"
            className="flex items-center gap-3 min-w-0 text-right cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-600 flex items-center justify-center text-white font-black text-base shadow-lg shadow-indigo-500/30 shrink-0">
              هـ
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-extrabold tracking-tight text-[#0F172A] dark:text-white truncate">
                  Holo Accounting
                </div>
                <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 tabular-nums font-code">
                  Billion.co · سال مالی {toPersianDigits(profile.fiscalYear)}
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={
              sidebarCollapsed
                ? 'گسترش نوار کناری (Alt+B)'
                : 'جمع‌کردن نوار کناری به حالت باریک (Alt+B)'
            }
            aria-label={sidebarCollapsed ? 'گسترش نوار کناری' : 'جمع‌کردن نوار کناری'}
            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelRightOpen className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* Clean 6-Group Navigation (Full Tree or Slim Icon Rail with Hover Popover) */}
        <nav
          data-tour="sidebar-nav"
          className={`flex-1 ${sidebarCollapsed ? 'p-2 overflow-visible' : 'p-3 overflow-y-auto'}`}
          aria-label="منوی اصلی هلو آپکس"
        >
          {sidebarCollapsed ? (
            <div className="space-y-1.5 flex flex-col items-center">
              {HOLOO_MENU_TREE.map((group) => {
                const Icon = group.icon;
                const isDirectActive = group.directModule
                  ? activeModule === group.directModule
                  : false;
                const groupHasActive = group.items?.some((it) =>
                  activeSubKey ? it.key === activeSubKey : it.module === activeModule
                );
                const isActive = isDirectActive || Boolean(groupHasActive);
                const isHovered = hoveredSlimGroupId === group.id;

                return (
                  <div
                    key={group.id}
                    className="relative w-full flex justify-center"
                    onMouseEnter={() => {
                      setHoveredSlimGroupId(group.id);
                      if (group.directModule) prefetchModule(group.directModule);
                      else if (group.items) {
                        prefetchModuleGroup(group.items.map((it) => it.module));
                      }
                    }}
                    onMouseLeave={() => setHoveredSlimGroupId((cur) => (cur === group.id ? null : cur))}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (group.directModule) {
                          navigate(group.directModule);
                        } else if (group.items && group.items[0]) {
                          navigate(group.items[0].module, group.items[0].intent, group.items[0].key);
                        }
                      }}
                      title={group.label}
                      aria-label={group.label}
                      className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-indigo-50 dark:bg-white/[0.12] text-indigo-600 dark:text-white border border-indigo-200/80 dark:border-white/[0.12]'
                          : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-[19px] h-[19px]" />
                    </button>

                    {/* Floating RTL Hover Flyout Menu for Slim Rail */}
                    {isHovered && (
                      <div className="absolute right-full top-0 mr-2 z-50 min-w-[196px] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2 text-right">
                        <div className="px-2.5 py-1.5 text-xs font-bold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                          <span>{group.label}</span>
                          {group.shortcut && (
                            <span className="font-code text-[10px] text-slate-400">{group.shortcut}</span>
                          )}
                        </div>
                        {group.items && group.items.length > 0 ? (
                          <div className="mt-1 space-y-0.5 max-h-72 overflow-y-auto">
                            {group.items.map((sub) => {
                              const isSubActive = activeSubKey
                                ? activeSubKey === sub.key
                                : activeModule === sub.module && !sub.intent;
                              return (
                                <button
                                  key={sub.key}
                                  type="button"
                                  onClick={() => {
                                    navigate(sub.module, sub.intent, sub.key);
                                    setHoveredSlimGroupId(null);
                                  }}
                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[11.5px] transition-colors cursor-pointer ${
                                    isSubActive
                                      ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold'
                                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  <span className="truncate">{sub.label}</span>
                                  {sub.shortcut && (
                                    <span className="font-code text-[10px] text-slate-400 shrink-0">
                                      {sub.shortcut}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (group.directModule) navigate(group.directModule);
                              setHoveredSlimGroupId(null);
                            }}
                            className="mt-1 w-full text-right px-2.5 py-1.5 rounded-lg text-[11.5px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            ورود به {group.label}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            renderMenuTree()
          )}
        </nav>

        {/* Compact Sidebar Utilities Footer (Adapts to Full or Slim Rail) */}
        {sidebarCollapsed ? (
          <div className="p-2 border-t border-slate-200/70 dark:border-white/[0.07] flex flex-col items-center gap-1.5 bg-slate-50/50 dark:bg-white/[0.02]">
            <button
              type="button"
              onClick={() => setShowCopilot(true)}
              title="دستیار هوشمند مالی (Ctrl+J)"
              className="w-10 h-9 rounded-xl flex items-center justify-center border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-[#818CF8] hover:bg-indigo-500/15 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowUniversalExcelImport(true)}
              title="ورود گروهی اکسل"
              className="w-10 h-9 rounded-xl flex items-center justify-center border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowCalculator((p) => !p)}
              title="ماشین‌حساب (Alt+C)"
              className="w-10 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Calculator className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowShortcuts(true)}
              title="میانبرهای صفحه‌کلید (F1)"
              className="w-10 h-8 rounded-lg flex items-center justify-center text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] cursor-pointer"
            >
              <Keyboard className="w-4 h-4" />
            </button>
          </div>
        ) : (
        <div className="p-3 border-t border-slate-200/70 dark:border-white/[0.07] space-y-2 bg-slate-50/50 dark:bg-white/[0.02]">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setShowCopilot(true)}
              title="دستیار هوشمند مالی (Ctrl+J)"
              className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-xl border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-500/10 text-indigo-700 dark:text-[#818CF8] hover:bg-indigo-500/15 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>دستیار AI</span>
            </button>
            <button
              type="button"
              onClick={() => setShowUniversalExcelImport(true)}
              title="ورود گروهی داده از اکسل (.xlsx / .csv)"
              className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/15 transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>ورود اکسل</span>
            </button>
            <button
              type="button"
              onMouseEnter={() => prefetchDrawer('health')}
              onClick={() => setShowHealthDrawer(true)}
              title="پایش هوشمند سلامت و آفلاین (Ctrl+Shift+H)"
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                systemHealthHasCritical
                  ? 'border-red-300 dark:border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400'
                  : 'border-slate-200/80 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07]'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>سلامت</span>
            </button>
            <button
              type="button"
              onMouseEnter={() => prefetchDrawer('queue')}
              onClick={() => setShowQueueMonitor(true)}
              title="مانیتور صف آفلاین (sync_outbox)"
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                combinedPendingQueueCount > 0
                  ? 'border-amber-300 dark:border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                  : 'border-slate-200/80 dark:border-white/[0.08] bg-white/70 dark:bg-white/[0.03] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.07]'
              }`}
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span>صف آفلاین</span>
              {combinedPendingQueueCount > 0 && (
                <span className="font-code tabular-nums text-[10px] font-bold">
                  {toPersianDigits(combinedPendingQueueCount)}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => setShowOnboardingTour(true)}
              title="شروع تور راهنمای تعاملی گام‌به‌گام"
              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-1.5 text-[10.5px] font-medium rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 shrink-0" />
              <span>تور</span>
            </button>
            <button
              type="button"
              onMouseEnter={() => prefetchDrawer('guide')}
              onClick={() => setShowOfflineGuide(true)}
              title="راهنمای هوشمند آفلاین (Alt+G)"
              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-1.5 text-[10.5px] font-medium rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span>راهنما</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCalculator((p) => !p)}
              title="ماشین‌حساب (Alt+C)"
              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-1.5 text-[10.5px] font-medium rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5 shrink-0" />
              <span>حساب</span>
            </button>
            <button
              type="button"
              onClick={() => setShowShortcuts(true)}
              title="میانبرهای صفحه‌کلید (F1)"
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              <Keyboard className="w-3.5 h-3.5 shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => setAudioEnabled(!audioEnabled)}
              title={audioEnabled ? 'قطع صدای برنامه' : 'وصل صدای برنامه'}
              aria-label={audioEnabled ? 'قطع صدای برنامه' : 'وصل صدای برنامه'}
              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="pt-0.5">
            <PeerMeshSyncButton
              variant="header"
              isMeshActive={localMesh.meshSelfOnline || localMesh.connectedPeerCount > 0}
              isSyncing={localMesh.isP2PSyncing}
              connectedPeerCount={localMesh.connectedPeerCount}
              isConfigured={Boolean(localMesh.selectedPeerId)}
              onClick={() => {
                if (!localMesh.selectedPeerId) {
                  localMesh.setNeedsInitialSetup(true);
                } else {
                  navigate('audit', 'p2p_mesh_log', 'audit-center');
                }
              }}
            />
          </div>
        </div>
        )}
      </aside>

      {/* Mobile Drawer Navigation */}
      <AnimatePresence>
      {mobileMenuOpen && (
        <motion.div
          className="fixed inset-0 z-50 lg:hidden flex no-print"
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        >
          <motion.div
            className="w-72 max-w-[84vw] bg-white/95 dark:bg-[#161B26]/95 backdrop-blur-2xl h-full border-l border-slate-200 dark:border-white/10 flex flex-col"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-white/[0.08]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-600 flex items-center justify-center text-white font-black text-sm shadow-md shadow-indigo-500/30">
                  هـ
                </div>
                <span className="font-extrabold text-sm text-[#0F172A] dark:text-white">
                  هلو آپکس
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer"
                aria-label="بستن منو"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3">{renderMenuTree()}</nav>
            <div className="p-3 border-t border-slate-200 dark:border-white/10 space-y-2">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowHealthDrawer(true);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-lg border ${
                    systemHealthHasCritical
                      ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] text-emerald-700 dark:text-emerald-400'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5 shrink-0" />
                  <span>سلامت سیستم</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowQueueMonitor(true);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-lg border ${
                    combinedPendingQueueCount > 0
                      ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                      : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <Database className="w-3.5 h-3.5 shrink-0" />
                  <span>صف آفلاین</span>
                  {combinedPendingQueueCount > 0 && (
                    <span className="px-1 rounded bg-amber-600 text-white font-code text-[10px]">
                      {toPersianDigits(combinedPendingQueueCount)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setCurrencyUnit(profile.currencyUnit === 'IRT' ? 'IRR' : 'IRT')}
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200"
                >
                  <span>واحد: {profile.currencyUnit === 'IRT' ? 'تومان' : 'ریال'}</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={cycleThemeMode}
                    className="flex-1 inline-flex items-center justify-center gap-1 py-2 px-2 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] text-slate-700 dark:text-slate-200"
                    aria-label="تغییر پوسته"
                  >
                    {themeMode === 'dark' ? (
                      <Moon className="w-3.5 h-3.5" />
                    ) : themeMode === 'paper' ? (
                      <BookOpen className="w-3.5 h-3.5 text-amber-700" />
                    ) : (
                      <Sun className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {themeMode === 'dark' ? 'تاریک' : themeMode === 'paper' ? 'کاغذی' : 'روشن'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAudioEnabled(!audioEnabled)}
                    className="p-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.04] text-slate-600 dark:text-slate-300"
                    aria-label={audioEnabled ? 'قطع صدای برنامه' : 'وصل صدای برنامه'}
                  >
                    {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  if (!localMesh.selectedPeerId) {
                    localMesh.setNeedsInitialSetup(true);
                  } else {
                    navigate('audit', 'p2p_mesh_log', 'audit-center');
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  همگام‌سازی P2P Mesh ({toPersianDigits(localMesh.connectedPeerCount)} دستگاه متصل)
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setShowOfflineGuide(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300"
              >
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>راهنمای هوشمند آفلاین</span>
              </button>
            </div>
          </motion.div>
          <motion.div
            className="flex-1 bg-slate-950/45 dark:bg-slate-950/55 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            initial={{ opacity: 0, backdropFilter: "blur(0px)" }}
            animate={{ opacity: 1, backdropFilter: "blur(5px)" }}
            exit={{ opacity: 0, backdropFilter: "blur(0px)" }}
            transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
          />
        </motion.div>
      )}
      </AnimatePresence>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0">
        {/* Sticky navigation stack: utility header, workspace tabs and breadcrumb stay together. */}
        <div
          data-bar-glass={topBarPrefs.glassStyle}
          className="sticky top-0 z-40 mx-3 sm:mx-4 lg:mx-6 mt-2 flex flex-col gap-0 rounded-2xl apex-glass-bar"
        >
        {/* Floating Deep-Frosted Glass Top Utility Bar (Customizable 3-Zone Contract) */}
        <header
          data-bar-glass={topBarPrefs.glassStyle}
          className={`relative z-10 mt-0 ${
            topBarPrefs.compactBar ? 'h-11' : 'h-12'
          } px-3 sm:px-4 ${
            topBarPrefs.showTabsBar || topBarPrefs.showBreadcrumbBar
              ? 'rounded-t-2xl border-b border-slate-200/55 dark:border-white/[0.06]'
              : 'rounded-2xl'
          } flex items-center justify-between gap-2.5 sm:gap-4 no-print transition-[height] duration-150`}
        >
          {isModuleTransitionPending && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-3 bottom-0 h-[2.5px] overflow-hidden rounded-full bg-indigo-500/15"
            >
              <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-indigo-500 via-teal-500 to-indigo-500 apex-top-progress" />
            </div>
          )}

          {/* Zone 1 (Start): Mobile Menu + Single-Line Page Title */}
          <div className="flex items-center gap-2 min-w-0 flex-1 lg:flex-initial lg:max-w-[240px] xl:max-w-[290px]">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-white/50 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              aria-label="منو"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm sm:text-[15px] font-bold text-[#0F172A] dark:text-white tracking-tight truncate">
              {breadcrumbText}
            </h1>
          </div>

          {/* Zone 2 (Center): Flexible Smart Global Search Trigger (Ctrl+K) */}
          {topBarPrefs.showSearch && (
            <button
              type="button"
              data-tour="global-search"
              onClick={() => setShowCommandPalette(true)}
              className="hidden lg:flex flex-1 max-w-[340px] min-w-[180px] h-9 items-center justify-between gap-3 px-3 text-xs text-slate-600 dark:text-slate-300 bg-white/45 dark:bg-white/[0.06] hover:bg-white/70 dark:hover:bg-white/[0.1] backdrop-blur-md rounded-xl border border-white/60 dark:border-white/12 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                <Search className="w-3.5 h-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
                <span className="truncate">جستجو در منوها، اسناد و حساب‌ها...</span>
              </span>
              <kbd className="font-code text-[10px] px-1.5 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.08] border border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-300 shrink-0">
                Ctrl+K
              </kbd>
            </button>
          )}

          {/* Zone 3 (End): Customizable Uniform h-9 Action Cluster + Account Menu */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Compact Search Icon for Mobile & Tablet (< lg) */}
            {topBarPrefs.showSearch && (
              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                title="جستجوی هوشمند منوها، اسناد و حساب‌ها (Ctrl+K)"
                aria-label="جستجوی هوشمند منوها، اسناد و حساب‌ها"
                className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
              >
                <Search className="w-[18px] h-[18px]" />
              </button>
            )}

            {/* Customizable Quick Create (+ جدید) Launcher */}
            {topBarPrefs.showQuickCreate && (
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setShowCloudPopover(false);
                    setShowToolsMenu(false);
                    setShowAccountMenu(false);
                    setShowQuickCreateMenu((p) => !p);
                  }}
                  title="ثبت سریع فاکتور، سند حسابداری یا چک جدید"
                  aria-label="ثبت سریع سند یا فاکتور جدید"
                  aria-expanded={showQuickCreateMenu}
                  className="h-9 px-2.5 inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600/90 hover:bg-indigo-600 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden md:inline">جدید</span>
                </button>

                {showQuickCreateMenu && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setShowQuickCreateMenu(false)}
                      aria-hidden="true"
                    />
                    <div className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 sm:w-56 z-[70] rounded-2xl apex-glass-popover p-1.5 text-right space-y-0.5">
                      <div className="px-2.5 py-1 text-[10.5px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200/60 dark:border-white/[0.08] mb-1">
                        ثبت فوری عملیات مالی
                      </div>
                      {[
                        {
                          label: 'فاکتور فروش جدید',
                          icon: FileText,
                          accent: 'text-emerald-600 dark:text-emerald-400',
                          onClick: () => navigate('invoices', 'new-sale', 'inv-sale'),
                        },
                        {
                          label: 'فاکتور خرید جدید',
                          icon: FileSpreadsheet,
                          accent: 'text-sky-600 dark:text-sky-400',
                          onClick: () => navigate('invoices', 'new-purchase', 'inv-purchase'),
                        },
                        {
                          label: 'سند حسابداری جدید',
                          icon: BookOpen,
                          accent: 'text-indigo-600 dark:text-indigo-400',
                          onClick: () => navigate('vouchers', 'new-voucher', 'voucher-new'),
                        },
                        {
                          label: 'ثبت چک و خزانه',
                          icon: Landmark,
                          accent: 'text-amber-600 dark:text-amber-400',
                          onClick: () => navigate('treasury', 'cheques', 'tr-cheques'),
                        },
                      ].map((action) => {
                        const Icon = action.icon;
                        return (
                          <button
                            key={action.label}
                            type="button"
                            onClick={() => {
                              setShowQuickCreateMenu(false);
                              action.onClick();
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-white/60 dark:hover:bg-white/[0.08] transition-colors cursor-pointer text-right"
                          >
                            <Icon className={`w-4 h-4 shrink-0 ${action.accent}`} />
                            <span className="truncate">{action.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Optional Pinned Action Palette Trigger (Alt+P) */}
            {topBarPrefs.showActionPalette && (
              <button
                type="button"
                onClick={() => setShowActionPalette(true)}
                title="پالت دستورات فوری حسابداری (Alt+P)"
                aria-label="پالت دستورات فوری حسابداری"
                className="hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
              >
                <Command className="w-[17px] h-[17px] text-indigo-600 dark:text-indigo-400" />
              </button>
            )}

            {/* Optional Pinned Table Density Toggle (Alt+D) */}
            {topBarPrefs.showTableDensity && (
              <div className="hidden md:flex shrink-0">
                <TableDensityToggle variant="header-button" className="h-9" />
              </div>
            )}

            {/* Floating Paper-Tape Calculator Toggle (Alt+C) */}
            {topBarPrefs.showCalculator && (
              <button
                type="button"
                onClick={() => setShowCalculator((prev) => !prev)}
                title="ماشین‌حساب حسابداری شناور با نوار کاغذی و تزریق به فیلد مبلغ (Alt+C)"
                aria-label="باز کردن ماشین‌حساب حسابداری"
                className={`hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                  showCalculator
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08]'
                }`}
              >
                <Calculator className="w-[17px] h-[17px]" />
              </button>
            )}

            {/* Single Unified Smart Financial Alerts & Activity Bell */}
            {topBarPrefs.showAlerts && (
              <button
                type="button"
                onClick={() => {
                  setShowCloudPopover(false);
                  setShowQuickCreateMenu(false);
                  setShowToolsMenu(false);
                  setShowAccountMenu(false);
                  setShowAlertsDrawer(true);
                }}
                title="مرکز اعلان‌های هوشمند (چک‌ها، تراز و ردپای آخرین اسناد)"
                aria-label="مرکز اعلان‌های مالی و اقدامات اخیر"
                className="relative h-9 w-9 inline-flex items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
              >
                <Bell className="w-[18px] h-[18px]" />
                {chequeAlertSummary.urgentAlerts.length + auditReport.errorCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-600 text-white text-[9.5px] font-bold font-code tabular-nums flex items-center justify-center leading-none shadow-xs">
                    {toPersianDigits(chequeAlertSummary.urgentAlerts.length + auditReport.errorCount)}
                  </span>
                )}
              </button>
            )}

            {/* Supabase Synchronization Status Indicator & Cloud Sync Trigger */}
            {topBarPrefs.showCloudSync && (
            <div className="relative">
              {(() => {
                const sbReady =
                  supabaseStatus.configured &&
                  supabaseStatus.connected &&
                  supabaseStatus.tableReady;
                const sbConnectedActive = sbReady && isSupabaseAuthenticated;
                const syncState: 'syncing' | 'connected' | 'offline' =
                  isOnline && (isSupabaseSyncing || isSupabaseInitialLoading)
                    ? 'syncing'
                    : isOnline && sbConnectedActive
                      ? 'connected'
                      : 'offline';

                const statusLabel =
                  syncState === 'syncing'
                    ? 'در حال همگام‌سازی'
                    : syncState === 'connected'
                      ? 'متصل'
                      : 'آفلاین';

                const statusTooltip =
                  syncState === 'syncing'
                    ? 'Supabase: در حال همگام‌سازی ابری...'
                    : syncState === 'connected'
                      ? `Supabase: متصل${supabaseStatus.latencyMs ? ` (${toPersianDigits(supabaseStatus.latencyMs)}ms)` : ''} — همگام‌سازی فعال`
                      : !isOnline
                        ? 'Supabase: آفلاین (ذخیره محلی در صف همگام‌سازی)'
                        : 'Supabase: آفلاین (حالت محلی — برای اتصال ابری کلیک کنید)';

                const dotClass =
                  syncState === 'syncing'
                    ? 'bg-sky-500'
                    : syncState === 'connected'
                      ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                      : !isOnline
                        ? 'bg-rose-500'
                        : 'bg-amber-500';

                const buttonToneClass =
                  syncState === 'syncing'
                    ? 'text-sky-700 dark:text-sky-300 bg-sky-500/10 border-sky-500/25 hover:bg-sky-500/15'
                    : syncState === 'connected'
                      ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/25 hover:bg-emerald-500/15'
                      : !isOnline
                        ? 'text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/25 hover:bg-rose-500/15'
                        : 'text-slate-600 dark:text-slate-300 bg-white/45 dark:bg-white/[0.06] border-slate-200/70 dark:border-white/12 hover:bg-white/70 dark:hover:bg-white/[0.1]';

                return (
                  <button
                    type="button"
                    data-supabase-sync-status={syncState}
                    onClick={() => {
                      setShowQuickCreateMenu(false);
                      setShowToolsMenu(false);
                      setShowAccountMenu(false);
                      setShowCloudPopover((p) => !p);
                    }}
                    title={statusTooltip}
                    aria-label={`وضعیت همگام‌سازی Supabase: ${statusLabel}`}
                    aria-expanded={showCloudPopover}
                    className={`relative h-9 px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border text-[11.5px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${buttonToneClass}`}
                  >
                    <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                      {syncState === 'syncing' && (
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
                      )}
                      <span className={`relative inline-flex rounded-full h-2 w-2 ${dotClass}`} />
                    </span>
                    {syncState === 'syncing' ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : syncState === 'connected' ? (
                      <Cloud className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <CloudOff className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="hidden sm:inline leading-none">{statusLabel}</span>
                    {pendingQueueCount > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-white text-[9px] font-bold font-code tabular-nums flex items-center justify-center shadow-xs">
                        {toPersianDigits(pendingQueueCount)}
                      </span>
                    )}
                  </button>
                );
              })()}

              {showCloudPopover && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowCloudPopover(false)}
                    aria-hidden="true"
                  />
                  <div className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:left-0 sm:top-auto sm:mt-2 sm:w-[368px] max-h-[80dvh] overflow-y-auto z-[70] apex-glass-popover rounded-2xl text-right">
                    {/* Popover Header */}
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {isOnline ? (
                          <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : (
                          <WifiOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            همگام‌سازی ابری Supabase PostgreSQL
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-code">
                            {isSupabaseAuthenticated && supabaseWorkspaceId
                              ? `فضای کاری: ${supabaseWorkspaceId}`
                              : `حالت آفلاین-اول روی ${deviceLabel}`}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCloudPopover(false)}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        aria-label="بستن"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="p-3.5 space-y-3 text-xs max-h-[75dvh] overflow-y-auto">
                      {/* Supabase PostgreSQL Block */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                            <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>Supabase PostgreSQL</span>
                            <span className="text-[10px] font-normal text-slate-500">(مستقل · {toPersianDigits(maxCloudBackups)} نسخه)</span>
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              !isOnline
                                ? 'text-amber-700 dark:text-amber-400'
                                : isSupabaseSyncing
                                  ? 'text-sky-700 dark:text-sky-400'
                                  : supabaseStatus.configured &&
                                      supabaseStatus.connected &&
                                      supabaseStatus.tableReady &&
                                      isSupabaseAuthenticated
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : supabaseStatus.configured
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {!isOnline
                              ? 'آفلاین · صف محلی'
                              : isSupabaseSyncing
                                ? 'در حال تبادل...'
                                : supabaseStatus.configured &&
                                    supabaseStatus.connected &&
                                    supabaseStatus.tableReady &&
                                    isSupabaseAuthenticated
                                  ? `${supabaseAuthMode === 'independent' ? 'متصل مستقل' : 'متصل و خودکار'}${supabaseStatus.latencyMs ? ` (${toPersianDigits(supabaseStatus.latencyMs)}ms)` : ''}`
                                  : supabaseStatus.configured && supabaseStatus.errorCode === 'INVALID_ANON_KEY'
                                    ? 'کلید اشتباه (نیاز به Secret/Service Role)'
                                    : supabaseStatus.configured && supabaseStatus.tableReady
                                      ? 'آماده اتصال مستقل'
                                      : supabaseStatus.configured
                                        ? 'نیاز به اجرای SQL'
                                        : 'در انتظار تنظیم کلیدها'}
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {!supabaseStatus.configured ? (
                            <span>
                              متغیرهای <span className="font-code font-semibold">SUPABASE_URL</span> و{' '}
                              <span className="font-code font-semibold">SUPABASE_SERVICE_ROLE_KEY</span>{' '}
                              در تنظیمات سرور قرار گیرند تا سینک مستقل فعال شود.
                            </span>
                          ) : supabaseStatus.errorCode === 'INVALID_ANON_KEY' ? (
                            <div className="px-2.5 py-2 rounded-md bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-rose-800 dark:text-rose-200 space-y-1">
                              <div className="font-bold">کلید عمومی (Publishable/Anon) شناسایی شد</div>
                              <div>
                                در تنظیمات Secrets، مقدار{' '}
                                <span className="font-code font-semibold">SUPABASE_SERVICE_ROLE_KEY</span>{' '}
                                را با کلید مخفی{' '}
                                <span className="font-code font-semibold">Secret key (sb_secret_...)</span>{' '}
                                یا <span className="font-code font-semibold">service_role</span> از بخش{' '}
                                <span className="font-code">Project Settings → API Keys</span> در پنل Supabase
                                جایگزین کنید (جداول SQL شما آماده است).
                              </div>
                            </div>
                          ) : !supabaseStatus.tableReady ? (
                            <span>
                              پروژه <span className="font-code">{supabaseStatus.projectRef}</span> متصل
                              است؛ فایل <span className="font-code">supabase/schema.sql</span> را در SQL
                              Editor اجرا کنید.
                            </span>
                          ) : !isSupabaseAuthenticated ? (
                            <div className="space-y-2.5 pt-1">
                              <div className="text-[10.5px] text-emerald-800 dark:text-emerald-300 font-semibold">
                                ورود سریع دستگاه مدیریتی (نشست امضاشده بدون نیاز به رمز در کار روزمره):
                              </div>
                              <div dir="ltr">
                                <input
                                  type="password"
                                  value={deviceEnrollmentCode}
                                  onChange={(e) => setDeviceEnrollmentCode(e.target.value)}
                                  placeholder="کد ثبت اولیه (فقط اولین اتصال دستگاه جدید)"
                                  className="w-full px-2 py-1.5 text-[11px] font-code rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                                />
                              </div>
                              {(lastActivationErrorCode === 'ENROLLMENT_CODE_REQUIRED' ||
                                lastActivationErrorCode === 'ENROLLMENT_SECRET_NOT_CONFIGURED') && (
                                <div className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold leading-5">
                                  {lastActivationErrorCode === 'ENROLLMENT_SECRET_NOT_CONFIGURED'
                                    ? 'متغیر امنیتی DEVICE_ENROLLMENT_SECRET هنوز روی سرور تنظیم نشده است.'
                                    : 'برای ثبت اولیه این دستگاه جدید، کد ثبت اولیه را وارد کرده و نام دستگاه را بزنید.'}
                                </div>
                              )}
                              <div className="grid grid-cols-3 gap-1.5">
                                {HOLOO_DEVICE_LABELS.map((label) => (
                                  <button
                                    key={label}
                                    type="button"
                                    disabled={isSupabaseAuthLoading}
                                    onClick={() => {
                                      const code = deviceEnrollmentCode.trim();
                                      if (code) {
                                        void loginWithDeviceAuth(label, code);
                                      } else {
                                        void loginWithDeviceAuth(label);
                                      }
                                    }}
                                    className="py-1.5 px-2 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                              <details className="pt-1 border-t border-slate-200/70 dark:border-slate-800">
                                <summary className="text-[10px] text-slate-500 dark:text-slate-400 cursor-pointer select-none">
                                  ورود دستی با رمز فضای کاری (پیشرفته)
                                </summary>
                                <div className="space-y-1.5 pt-2">
                                  <div className="grid grid-cols-2 gap-1.5" dir="ltr">
                                    <input
                                      type="text"
                                      value={supabaseWorkspaceId}
                                      onChange={(e) => setSupabaseWorkspaceId(e.target.value)}
                                      placeholder="Workspace ID (e.g. atlasris_main)"
                                      className="px-2 py-1.5 text-[11px] font-code rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                                    />
                                    <input
                                      type="password"
                                      value={sbPasscode}
                                      onChange={(e) => setSbPasscode(e.target.value)}
                                      placeholder="رمز فضای کاری (حداقل ۶ کاراکتر)"
                                      className="px-2 py-1.5 text-[11px] font-code rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                                    />
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {supabaseWorkspaceInitialized === false ? (
                                      <button
                                        type="button"
                                        disabled={isSupabaseAuthLoading || sbPasscode.trim().length < 6}
                                        onClick={() =>
                                          void setupIndependentSupabase(supabaseWorkspaceId, sbPasscode).then((ok) => {
                                            if (ok) setSbPasscode('');
                                          })
                                        }
                                        className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold disabled:opacity-50"
                                      >
                                        <KeyRound className="w-3 h-3" />
                                        <span>ایجاد و فعال‌سازی مستقل Supabase</span>
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          disabled={isSupabaseAuthLoading || sbPasscode.trim().length < 6}
                                          onClick={() =>
                                            void loginIndependentSupabase(supabaseWorkspaceId, sbPasscode).then((ok) => {
                                              if (ok) setSbPasscode('');
                                            })
                                          }
                                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold disabled:opacity-50"
                                        >
                                          <KeyRound className="w-3 h-3" />
                                          <span>ورود مستقل</span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isSupabaseAuthLoading || sbPasscode.trim().length < 6}
                                          onClick={() =>
                                            void setupIndependentSupabase(supabaseWorkspaceId, sbPasscode).then((ok) => {
                                              if (ok) setSbPasscode('');
                                            })
                                          }
                                          className="px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50"
                                        >
                                          فضای جدید
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </details>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <span>
                                {supabaseDeviceLabel ? `دستگاه: ${supabaseDeviceLabel} · ` : ''}
                                نسخه سرور:{' '}
                                <strong className="font-code text-slate-800 dark:text-slate-200">
                                  #{toPersianDigits(lastSupabaseRevision)}
                                </strong>
                                <span className="mr-1.5 text-[10px] text-emerald-700 dark:text-emerald-400 font-code">
                                  ({toPersianDigits(supabaseBackups.length)}/{toPersianDigits(maxCloudBackups)} نسخه)
                                </span>
                              </span>
                              <span className="font-code text-[10.5px]">
                                {lastSupabaseSyncAt
                                  ? toPersianDigits(lastSupabaseSyncAt)
                                  : 'در حال سینک خودکار...'}
                              </span>
                            </div>
                          )}
                        </div>

                        {lastSupabaseError && (
                          <div className="px-2.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-[10.5px] text-rose-700 dark:text-rose-300 leading-4 space-y-1.5">
                            <div>{lastSupabaseError}</div>
                            <div className="flex items-center justify-between gap-2 pt-1 border-t border-rose-200/70 dark:border-rose-900/60">
                              <span className="text-[10px] text-rose-600/90 dark:text-rose-400">
                                عیب‌یابی خودکار شبکه و کلید API اجرا شد
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowCloudPopover(false);
                                  setActiveModule('settings');
                                }}
                                className="font-bold underline hover:text-rose-900 dark:hover:text-rose-100 cursor-pointer"
                              >
                                مشاهده راهکارها
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-1.5 pt-0.5 text-[10.5px]">
                          <button
                            type="button"
                            onClick={() => void runServerTest()}
                            disabled={isTestingServer}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-50"
                          >
                            <Activity className={`w-3 h-3 ${isTestingServer ? 'animate-pulse' : ''}`} />
                            <span>{isTestingServer ? 'در حال عیب‌یابی...' : 'عیب‌یابی خودکار سرور'}</span>
                          </button>
                          <div className="flex items-center gap-2">
                            {isSupabaseAuthenticated && (
                              <button
                                type="button"
                                onClick={() => setSupabaseAutoBackupEnabled(!supabaseAutoBackupEnabled)}
                                className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                                  supabaseAutoBackupEnabled
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {supabaseAutoBackupEnabled ? 'بکاپ خودکار: روشن' : 'بکاپ خودکار: خاموش'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setShowCloudPopover(false);
                                setActiveModule('settings');
                              }}
                              className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                            >
                              پنل کامل سرور
                            </button>
                          </div>
                        </div>

                        {isSupabaseAuthenticated && (
                          <div className="flex items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => void syncSupabaseNow(false)}
                              disabled={isSupabaseSyncing}
                              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-colors"
                            >
                              <ArrowUpFromLine className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              <span>ارسال به Supabase</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void pullFromSupabase()}
                              disabled={
                                isSupabaseSyncing ||
                                !isOnline ||
                                !supabaseStatus.tableReady
                              }
                              className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-100 disabled:opacity-50 transition-colors"
                            >
                              <ArrowDownToLine className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                              <span>دریافت از Supabase</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void refreshSupabaseStatus()}
                              title="بررسی اتصال و پاکسازی نسخه‌های قدیمی Supabase"
                              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${isSupabaseSyncing ? 'animate-spin' : ''}`}
                              />
                            </button>
                            {supabaseAuthMode === 'independent' && (
                              <button
                                type="button"
                                onClick={logoutIndependentSupabase}
                                title="قطع اتصال مستقل Supabase"
                                className="p-1.5 rounded-md border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}

                        {isSupabaseAuthenticated && supabaseBackups.length > 0 && (
                          <div className="space-y-1 pt-0.5">
                            {supabaseBackups.map((bak, idx) => (
                              <div
                                key={bak.id}
                                className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[10.5px]"
                              >
                                <span className="truncate text-slate-700 dark:text-slate-300 font-code">
                                  #{toPersianDigits(bak.revision)} · {toPersianDigits(bak.savedAtShamsi)}
                                  {idx === 0 ? ' (آخرین)' : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void pullFromSupabase(bak.id)}
                                  disabled={isSupabaseSyncing}
                                  className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline shrink-0"
                                >
                                  بازیابی
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* 3. Offline-First Outbox & Conflict Resolution Policy */}
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100">
                            <GitCompareArrows className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                            <span>سیاست حل تداخل ویرایش همزمان</span>
                          </span>
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={`font-code text-[10.5px] font-semibold ${
                                pendingQueueCount === 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              صف آفلاین: {toPersianDigits(pendingQueueCount)}
                              {pendingQueueCount === 0 ? ' (پاک)' : ''}
                            </span>
                            {pendingQueueCount > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void flushOutboxNow()}
                                  className="px-1.5 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[10px] font-semibold hover:bg-teal-100 dark:hover:bg-teal-900/60"
                                >
                                  ارسال صف
                                </button>
                                <button
                                  type="button"
                                  onClick={clearPendingOutbox}
                                  className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold hover:text-rose-600 dark:hover:text-rose-400"
                                >
                                  پاکسازی
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConflictDefaultMode('ask')}
                            className={`px-2 py-1.5 rounded-md border text-[10.5px] font-semibold transition-colors text-center ${
                              conflictDefaultMode === 'ask'
                                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200'
                                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            پرسش از من
                          </button>
                          <button
                            type="button"
                            onClick={() => setConflictDefaultMode('keep_local')}
                            className={`px-2 py-1.5 rounded-md border text-[10.5px] font-semibold transition-colors text-center ${
                              conflictDefaultMode === 'keep_local'
                                ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200'
                                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            حفظ محلی
                          </button>
                          <button
                            type="button"
                            onClick={() => setConflictDefaultMode('restore_remote')}
                            className={`px-2 py-1.5 rounded-md border text-[10.5px] font-semibold transition-colors text-center ${
                              conflictDefaultMode === 'restore_remote'
                                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200'
                                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            نسخه ابری
                          </button>
                        </div>

                        <p className="text-[10.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          {conflictDefaultMode === 'ask'
                            ? 'هنگام بروز تداخل در اسناد حسابداری، پنجره انتخاب باز می‌شود تا تصمیم بگیرید آخرین تغییر محلی حفظ یا نسخه ابری بازگردانی شود و آن را پیش‌فرض آینده کنید.'
                            : conflictDefaultMode === 'keep_local'
                              ? 'پیش‌فرض ذخیره‌شده: در صورت تداخل، آخرین تغییر محلی به‌صورت خودکار حفظ و جایگزین نسخه ابری/همتا می‌شود.'
                              : 'پیش‌فرض ذخیره‌شده: در صورت تداخل، نسخه ابری / همتا به‌صورت خودکار بازگردانی می‌شود تا از بازنویسی ناخواسته جلوگیری گردد.'}
                        </p>

                        {lastConflictNote && (
                          <div className="px-2.5 py-1.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-[10.5px] text-amber-800 dark:text-amber-200">
                            {lastConflictNote}
                          </div>
                        )}
                      </div>

                      {/* 4. Local Backup Quick Trigger */}
                      <div className="pt-1 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-500 dark:text-slate-400">آخرین پشتیبان دستگاه:</span>
                        <span className="font-code font-semibold text-slate-700 dark:text-slate-200">
                          {lastLocalBackupAt
                            ? toPersianDigits(lastLocalBackupAt)
                            : `${toPersianDigits(localSnapshots.length)} نسخه داخلی`}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          void triggerLocalBackupNow(false);
                          setShowCloudPopover(false);
                        }}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/80 font-semibold transition-colors"
                      >
                        <HardDrive className="w-3.5 h-3.5" />
                        <span>ذخیره پشتیبان فوری روی حافظه دستگاه</span>
                      </button>
                    </div>

                    {/* Footer links */}
                    <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/50 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setShowCloudPopover(false);
                          navigate('settings', 'local-backup', 'tool-local-backup');
                        }}
                        className="font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                      >
                        مدیریت پشتیبان‌ها و RBAC
                      </button>
                      {isSupabaseAuthenticated ? (
                        <button
                          type="button"
                          onClick={() => {
                            setShowCloudPopover(false);
                            void logoutIndependentSupabase();
                          }}
                          className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400 hover:underline"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>خروج از ابر</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {otherOnlineDevices.length > 0
                            ? `${toPersianDigits(otherOnlineDevices.length)} دستگاه دیگر`
                            : 'آفلاین-اول آماده'}
                        </span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
            )}

            {/* Optional Pinned 1-Click Privacy Blur Button (Alt+H) */}
            {topBarPrefs.showQuickPrivacy && (
              <button
                type="button"
                onClick={() => togglePrivacyBlur()}
                title={
                  privacyBlur
                    ? 'حالت حریم خصوصی فعال است — کلیک برای نمایش مبالغ (Alt+H)'
                    : 'مخفی‌سازی سریع مبالغ مالی (Alt+H)'
                }
                aria-label="مخفی‌سازی سریع مبالغ مالی"
                aria-pressed={privacyBlur}
                className={`h-9 w-9 inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                  privacyBlur
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/50'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08]'
                }`}
              >
                {privacyBlur ? (
                  <EyeOff className="w-[17px] h-[17px]" />
                ) : (
                  <Eye className="w-[17px] h-[17px]" />
                )}
              </button>
            )}

            {/* Optional Pinned 1-Click Theme Switch (Dark / Light / Paper) */}
            {topBarPrefs.showQuickTheme && (
              <button
                type="button"
                onClick={cycleThemeMode}
                title={
                  themeMode === 'dark'
                    ? 'پوسته تاریک — کلیک برای حالت روشن'
                    : themeMode === 'light'
                      ? 'پوسته روشن — کلیک برای حالت کاغذی'
                      : 'پوسته کاغذی — کلیک برای حالت تاریک'
                }
                aria-label="تغییر سریع پوسته نمایش"
                className={`h-9 w-9 inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                  themeMode === 'paper'
                    ? 'bg-amber-100/80 text-amber-900 border border-amber-300/70'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08]'
                }`}
              >
                {themeMode === 'dark' ? (
                  <Sun className="w-[18px] h-[18px] text-amber-400" />
                ) : themeMode === 'paper' ? (
                  <BookOpen className="w-[17px] h-[17px] text-amber-800" />
                ) : (
                  <Moon className="w-[18px] h-[18px]" />
                )}
              </button>
            )}

            {/* Appearance Studio (Theme Mode + Privacy Blur + Palettes + Glass + Glow) */}
            {topBarPrefs.showAppearance && (
              <AppearanceStudioPopover
                themeMode={themeMode}
                onSelectThemeMode={(mode) => setThemeMode(mode)}
                onSwitchToDark={() => setThemeMode('dark')}
              />
            )}

            {/* Quick Workspace Tools & Top Bar Customization Menu */}
            <div className="relative" data-tour="action-palette">
              <button
                type="button"
                onClick={() => {
                  setShowCloudPopover(false);
                  setShowQuickCreateMenu(false);
                  setShowAccountMenu(false);
                  setShowToolsMenu((p) => !p);
                }}
                title="ابزارهای سریع و شخصی‌سازی دکمه‌های نوار بالا"
                aria-label="ابزارهای سریع و شخصی‌سازی نوار بالا"
                aria-expanded={showToolsMenu}
                className={`relative h-9 w-9 inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
                  showToolsMenu
                    ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-400/40'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/55 dark:hover:bg-white/[0.08]'
                }`}
              >
                <LayoutGrid className="w-[17px] h-[17px]" />
              </button>

              {showToolsMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowToolsMenu(false)}
                    aria-hidden="true"
                  />
                  <div className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 sm:w-[348px] max-h-[82dvh] overflow-y-auto z-[70] rounded-2xl apex-glass-popover p-2.5 text-right space-y-2">
                    {/* 2-Tab Segmented Switch: Quick Tools | Customize Top Bar */}
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/70 dark:border-white/[0.08]">
                      <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-slate-100/90 dark:bg-white/[0.06] flex-1">
                        <button
                          type="button"
                          onClick={() => setToolsPopoverTab('tools')}
                          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                            toolsPopoverTab === 'tools'
                              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                          <span>ابزارهای سریع</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setToolsPopoverTab('customize')}
                          className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                            toolsPopoverTab === 'customize'
                              ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                          }`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                          <span>شخصی‌سازی نوار بالا</span>
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowToolsMenu(false)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer shrink-0"
                        aria-label="بستن منو"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {toolsPopoverTab === 'tools' ? (
                      <div className="space-y-1.5">
                        {/* Always-reachable Search if user hid it from Top Bar */}
                        {!topBarPrefs.showSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setShowCommandPalette(true);
                            }}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Search className="w-4 h-4 text-indigo-500 shrink-0" />
                              <span>جستجوی هوشمند سراسری</span>
                            </span>
                            <kbd className="font-code text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400">
                              Ctrl+K
                            </kbd>
                          </button>
                        )}

                        {/* Action Palette (Alt+P) */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsMenu(false);
                            setShowActionPalette(true);
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Command className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                            <span>پالت دستورات فوری حسابداری</span>
                          </span>
                          <kbd className="font-code text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400">
                            Alt+P
                          </kbd>
                        </button>

                        {/* Calculator */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsMenu(false);
                            setShowCalculator((prev) => !prev);
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Calculator className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                            <span>ماشین‌حساب حسابداری شناور</span>
                          </span>
                          <kbd className="font-code text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400">
                            Alt+C
                          </kbd>
                        </button>

                        {/* Alerts Center Shortcut (always reachable even if Bell hidden) */}
                        {!topBarPrefs.showAlerts && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              setShowAlertsDrawer(true);
                            }}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Bell className="w-4 h-4 text-rose-500 shrink-0" />
                              <span>مرکز اعلان‌های مالی و فعالیت‌ها</span>
                            </span>
                            {chequeAlertSummary.urgentAlerts.length + auditReport.errorCount > 0 && (
                              <span className="font-code text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-600 text-white">
                                {toPersianDigits(
                                  chequeAlertSummary.urgentAlerts.length + auditReport.errorCount
                                )}
                              </span>
                            )}
                          </button>
                        )}

                        {/* Currency switch remains available in the tools menu */}
                        <button
                            type="button"
                            onClick={() => {
                              const nextUnit = profile.currencyUnit === 'IRT' ? 'IRR' : 'IRT';
                              setCurrencyUnit(nextUnit);
                              showToast(
                                nextUnit === 'IRT'
                                  ? 'واحد نمایش به «تومان» تغییر یافت.'
                                  : 'واحد نمایش به «ریال» تغییر یافت.'
                              );
                            }}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Wallet className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                              <span>واحد پول نمایش برنامه</span>
                            </span>
                            <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                              {profile.currencyUnit === 'IRT' ? 'تومان' : 'ریال'}
                            </span>
                        </button>

                        {/* Fallback Theme & Privacy Controls if Appearance & Quick buttons hidden */}
                        {!topBarPrefs.showAppearance && !topBarPrefs.showQuickTheme && (
                          <button
                            type="button"
                            onClick={cycleThemeMode}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              {themeMode === 'dark' ? (
                                <Sun className="w-4 h-4 text-amber-400 shrink-0" />
                              ) : themeMode === 'paper' ? (
                                <BookOpen className="w-4 h-4 text-amber-700 shrink-0" />
                              ) : (
                                <Moon className="w-4 h-4 text-indigo-500 shrink-0" />
                              )}
                              <span>تغییر پوسته نمایش</span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {themeMode === 'dark' ? 'تاریک' : themeMode === 'paper' ? 'کاغذی' : 'روشن'}
                            </span>
                          </button>
                        )}

                        {!topBarPrefs.showAppearance && !topBarPrefs.showQuickPrivacy && (
                          <button
                            type="button"
                            onClick={() => togglePrivacyBlur()}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              {privacyBlur ? (
                                <EyeOff className="w-4 h-4 text-amber-600 shrink-0" />
                              ) : (
                                <Eye className="w-4 h-4 text-slate-500 shrink-0" />
                              )}
                              <span>حالت حریم خصوصی (تارکردن مبالغ)</span>
                            </span>
                            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              {privacyBlur ? 'فعال' : 'خاموش'}
                            </span>
                          </button>
                        )}

                        {!topBarPrefs.showCloudSync && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              navigate('settings', 'cloud-backup', 'tool-backup');
                            }}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Cloud className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              <span>همگام‌سازی ابری و بکاپ</span>
                            </span>
                            <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                              {isSupabaseAuthenticated ? 'متصل' : 'محلی'}
                            </span>
                          </button>
                        )}

                        {/* Full-Width Zen Table Mode */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsMenu(false);
                            toggleZenTableMode();
                          }}
                          className="hidden lg:flex w-full items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            {zenTableMode ? (
                              <Minimize2 className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                            ) : (
                              <Maximize2 className="w-4 h-4 text-slate-500 shrink-0" />
                            )}
                            <span>نمای تمام‌عرض جداول (بدون منوی کناری)</span>
                          </span>
                          <kbd className="font-code text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400">
                            Alt+F
                          </kbd>
                        </button>

                        {/* Table Density Switch */}
                        <div className="px-2.5 py-2 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                            تراکم جداول مالی
                          </span>
                          <TableDensityToggle variant="segmented" />
                        </div>

                        {/* Ledger Health & Instant Local Backup */}
                        <div className="px-2.5 py-2 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] space-y-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                              <ShieldCheck
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  auditReport.errorCount > 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                                }`}
                              />
                              <span>
                                {auditReport.errorCount > 0
                                  ? `${toPersianDigits(auditReport.errorCount)} خطای تراز شناسایی شد`
                                  : 'سلامت و تراز دفاتر مطلوب'}
                              </span>
                            </span>
                            <span className="font-code text-[10px] text-slate-500 dark:text-slate-400">
                              {lastLocalBackupAt ? toPersianDigits(lastLocalBackupAt) : 'بکاپ محلی'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setShowToolsMenu(false);
                              void triggerLocalBackupNow(false);
                            }}
                            className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/80 text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <HardDrive className="w-3.5 h-3.5 shrink-0" />
                            <span>ثبت پشتیبان فوری روی دستگاه</span>
                          </button>
                        </div>

                        {/* Native PWA Notifications Quick Control */}
                        {nativeNotifications.isSupported && (
                          <div className="px-2.5 py-2 rounded-xl bg-slate-50/80 dark:bg-white/[0.03] border border-slate-200/70 dark:border-white/[0.06] flex items-center justify-between gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-medium truncate">
                              {nativeNotifications.permission === 'granted' &&
                              nativeNotifications.prefs.enabled ? (
                                <BellRing className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                              ) : (
                                <BellOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              )}
                              <span className="truncate">اعلان بومی سررسید چک</span>
                            </span>
                            {nativeNotifications.permission === 'default' ? (
                              <button
                                type="button"
                                onClick={() => void nativeNotifications.requestPermission()}
                                className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer whitespace-nowrap"
                              >
                                فعال‌سازی
                              </button>
                            ) : nativeNotifications.permission === 'granted' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  nativeNotifications.updatePrefs({
                                    enabled: !nativeNotifications.prefs.enabled,
                                  })
                                }
                                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-white/15 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-medium cursor-pointer whitespace-nowrap"
                              >
                                {nativeNotifications.prefs.enabled ? 'فعال' : 'متوقف'}
                              </button>
                            ) : (
                              <span className="text-[10px] text-slate-400 whitespace-nowrap">مسدود</span>
                            )}
                          </div>
                        )}

                        {/* System Settings Link */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowToolsMenu(false);
                            navigate('settings', undefined, 'tool-settings');
                          }}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Settings className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                            <span>تنظیمات سیستم و راهنما</span>
                          </span>
                        </button>
                      </div>
                    ) : (
                      /* TAB 2: TOP BAR CUSTOMIZATION */
                      (() => {
                        const activePreset = detectActiveTopBarPreset(topBarPrefs);
                        const activeBtnCount = countVisibleTopBarButtons(topBarPrefs);
                        return (
                          <div className="space-y-2.5 px-0.5">
                            {/* Quick Presets */}
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                  چیدمان آماده · {toPersianDigits(activeBtnCount)} از{' '}
                                  {toPersianDigits(TOPBAR_BUTTON_KEYS.length)} دکمه فعال
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    resetTopBarPrefs();
                                    showToast('چیدمان نوار بالا به حالت پیش‌فرض بازنشانی شد.');
                                  }}
                                  className="inline-flex items-center gap-1 text-[10.5px] font-medium text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>بازنشانی</span>
                                </button>
                              </div>
                              <div className="grid grid-cols-3 gap-1">
                                {(['minimal', 'balanced', 'full'] as TopBarPresetId[]).map((presetId) => {
                                  const isSelected = activePreset === presetId;
                                  return (
                                    <button
                                      key={presetId}
                                      type="button"
                                      onClick={() => {
                                        applyTopBarPreset(presetId);
                                        showToast(`چیدمان نوار بالا روی «${TOPBAR_PRESETS[presetId].label}» تنظیم شد.`);
                                      }}
                                      className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                                        isSelected
                                          ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                          : 'border-slate-200/80 dark:border-white/10 bg-slate-50/70 dark:bg-white/[0.04] hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 text-slate-700 dark:text-slate-200'
                                      }`}
                                    >
                                      {TOPBAR_PRESETS[presetId].label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Glass Translucency Selector for Top Bar & Tabs Strip */}
                            <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-white/[0.08]">
                              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                میزان شیشه‌ای بودن نوار بالا و نوار تب‌ها
                              </div>
                              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-xl bg-slate-100/80 dark:bg-white/[0.05]">
                                {TOPBAR_GLASS_OPTIONS.map((opt) => {
                                  const active = topBarPrefs.glassStyle === opt.id;
                                  return (
                                    <button
                                      key={opt.id}
                                      type="button"
                                      onClick={() => updateTopBarPrefs({ glassStyle: opt.id })}
                                      className={`py-1 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                                        active
                                          ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                      }`}
                                    >
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Individual Top Bar Button Toggles */}
                            <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-white/[0.08]">
                              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                دکمه‌های قابل نمایش در نوار بالا
                              </div>
                              <div className="grid grid-cols-1 gap-0.5">
                                {(
                                  [
                                    { key: 'showSearch', label: 'نوار جستجوی هوشمند (Ctrl+K)' },
                                    { key: 'showQuickCreate', label: 'دکمه ثبت سریع سند و فاکتور (+ جدید)' },
                                    { key: 'showCalculator', label: 'ماشین‌حساب شناور (Alt+C)' },
                                    { key: 'showAlerts', label: 'زنگوله مرکز اعلان‌های مالی' },
                                    { key: 'showCloudSync', label: 'دکمه همگام‌سازی ابری' },
                                    { key: 'showAppearance', label: 'استودیو ظاهر و پالت رنگی' },
                                    { key: 'showQuickTheme', label: 'تغییر تک‌کلیک پوسته (روشن/تاریک/کاغذی)' },
                                    { key: 'showQuickPrivacy', label: 'مخفی‌سازی تک‌کلیک مبالغ (Alt+H)' },
                                    { key: 'showTableDensity', label: 'تغییر سریع تراکم جداول (Alt+D)' },
                                    { key: 'showActionPalette', label: 'پالت دستورات فوری (Alt+P)' },
                                  ] as Array<{ key: (typeof TOPBAR_BUTTON_KEYS)[number]; label: string }>
                                ).map((item) => {
                                  const enabled = topBarPrefs[item.key];
                                  return (
                                    <button
                                      key={item.key}
                                      type="button"
                                      role="switch"
                                      aria-checked={enabled}
                                      onClick={() => updateTopBarPrefs({ [item.key]: !enabled })}
                                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl hover:bg-white/60 dark:hover:bg-white/[0.06] text-[11.5px] transition-colors cursor-pointer"
                                    >
                                      <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                                        {item.label}
                                      </span>
                                      <span
                                        className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                          enabled
                                            ? 'bg-indigo-600 justify-start'
                                            : 'bg-slate-300 dark:bg-slate-700 justify-end'
                                        }`}
                                      >
                                        <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Lower Bars, Height & Sticky Behavior */}
                            <div className="pt-1.5 border-t border-slate-200/70 dark:border-white/[0.08] space-y-0.5">
                              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                نوارهای کمکی و چیدمان هدر
                              </div>
                              {(
                                [
                                  { key: 'showTabsBar', label: 'نمایش نوار تب‌های باز زیر هدر' },
                                  { key: 'showBreadcrumbBar', label: 'نمایش نوار مسیر صفحه (Breadcrumb)' },
                                  { key: 'stickyHeader', label: 'ثابت ماندن نوار بالا هنگام اسکرول' },
                                  { key: 'compactBar', label: 'حالت فشرده نوار بالا (فضای کاری بیشتر)' },
                                ] as Array<{
                                  key: 'showTabsBar' | 'showBreadcrumbBar' | 'stickyHeader' | 'compactBar';
                                  label: string;
                                }>
                              ).map((item) => {
                                const enabled = topBarPrefs[item.key];
                                return (
                                  <button
                                    key={item.key}
                                    type="button"
                                    role="switch"
                                    aria-checked={enabled}
                                    onClick={() => updateTopBarPrefs({ [item.key]: !enabled })}
                                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl hover:bg-white/60 dark:hover:bg-white/[0.06] text-[11.5px] transition-colors cursor-pointer"
                                  >
                                    <span className="text-slate-700 dark:text-slate-200 font-medium truncate">
                                      {item.label}
                                    </span>
                                    <span
                                      className={`w-8 h-4.5 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                        enabled
                                          ? 'bg-teal-600 justify-start'
                                          : 'bg-slate-300 dark:bg-slate-700 justify-end'
                                      }`}
                                    >
                                      <span className="w-3.5 h-3.5 rounded-full bg-white shadow-xs" />
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()
                    )}
                  </div>
                </>
              )}
            </div>

            <span className="h-5 w-px bg-slate-200 dark:bg-white/10 mx-0.5 shrink-0" aria-hidden="true" />

            {/* Hidden Avatar File Input */}
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              aria-label="انتخاب عکس پروفایل"
              onChange={handleAvatarFileChange}
            />

            {/* Clean Unified User Account Dropdown */}
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowCloudPopover(false);
                  setShowQuickCreateMenu(false);
                  setShowToolsMenu(false);
                  setShowAccountMenu((p) => !p);
                }}
                title={`${activeOperator.fullName} — حساب کاربری و تنظیمات`}
                aria-label="منوی حساب کاربری"
                aria-expanded={showAccountMenu}
                className="h-9 pl-1.5 pr-1 inline-flex items-center gap-2 rounded-xl hover:bg-white/55 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <span className="block w-7 h-7 shrink-0">
                  {profile.profilePhotoData && !avatarError ? (
                    <img
                      src={profile.profilePhotoData}
                      alt={`عکس پروفایل ${profile.displayName || activeOperator.fullName}`}
                      onError={() => setAvatarError(true)}
                      className="w-7 h-7 rounded-full object-cover border border-slate-200 dark:border-white/15"
                    />
                  ) : !avatarError ? (
                    <img
                      src={financeDirectorAvatar}
                      alt={activeOperator.fullName}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarError(true)}
                      className="w-7 h-7 rounded-full object-cover border border-slate-200 dark:border-white/15"
                    />
                  ) : (
                    <span className="w-7 h-7 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[11px] font-bold">
                      {(profile.displayName || activeOperator.fullName).slice(0, 1)}
                    </span>
                  )}
                </span>
                <span className="hidden 2xl:inline text-xs font-semibold text-[#0F172A] dark:text-white whitespace-nowrap max-w-[110px] truncate">
                  {activeOperator.fullName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 hidden sm:block" />
              </button>

              {showAccountMenu && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setShowAccountMenu(false)}
                    aria-hidden="true"
                  />
                  <div className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 sm:w-64 z-[70] rounded-2xl apex-glass-popover p-2 text-right space-y-1">
                    {/* User Summary */}
                    <div className="px-2.5 py-2 border-b border-slate-100 dark:border-white/[0.06]">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {activeOperator.fullName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {RBAC_ROLE_LABELS[activeOperator.role].split('(')[0].trim()}
                        {isSupabaseAuthenticated && supabaseWorkspaceId
                          ? ` · ${supabaseWorkspaceId}`
                          : ' · حالت محلی'}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountMenu(false);
                        avatarInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <Camera className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>تغییر عکس پروفایل</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountMenu(false);
                        navigate('settings', 'rbac', 'tool-rbac');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <Users className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>پروفایل و دسترسی‌ها (RBAC)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowAccountMenu(false);
                        navigate('settings', undefined, 'tool-settings');
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <Settings className="w-4 h-4 text-slate-500 shrink-0" />
                      <span>تنظیمات سیستم</span>
                    </button>

                    <div className="pt-1 border-t border-slate-100 dark:border-white/[0.06]">
                      {isSupabaseAuthenticated ? (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAccountMenu(false);
                            void logoutIndependentSupabase();
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/35 transition-colors cursor-pointer"
                        >
                          <LogOut className="w-4 h-4 shrink-0" />
                          <span>خروج از فضای ابری Supabase</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAccountMenu(false);
                            navigate('settings', 'cloud-backup', 'tool-backup');
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/35 transition-colors cursor-pointer"
                        >
                          <LogIn className="w-4 h-4 shrink-0" />
                          <span>اتصال به فضای ابری Supabase</span>
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Browser-style Open Workspace Tabs Strip (customizable visibility) */}
        {topBarPrefs.showTabsBar && (
          <WorkspaceTabsBar
            activeModule={activeModule}
            activeSubKey={activeSubKey}
            moduleIntent={moduleIntent}
            barGlassStyle={topBarPrefs.glassStyle}
            hasBelowBar={topBarPrefs.showBreadcrumbBar}
            onNavigate={navigate}
          />
        )}

        {/* Clickable Smart Breadcrumb & Quick-Jump Bar (customizable visibility) */}
        {topBarPrefs.showBreadcrumbBar && (
          <SmartBreadcrumbBar
            activeModule={activeModule}
            activeSubKey={activeSubKey}
            moduleIntent={moduleIntent}
            history={navHistory}
            barGlassStyle={topBarPrefs.glassStyle}
            onNavigate={navigate}
            onGoBack={handleGoBack}
            canGoBack={navHistory.length > 1}
            zenTableMode={zenTableMode}
            onToggleZenTableMode={toggleZenTableMode}
          />
        )}

        </div>

        {/* Active Module Viewport — instant non-blocking switch (no exit waterfall delay) */}
        <main
          id="main-accounting-viewport"
          data-tour="main-viewport"
          tabIndex={-1}
          className={`flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-3 sm:px-4 lg:px-6 pt-3.5 scroll-pt-4 pb-26 lg:pb-6 ${
            zenTableMode ? 'max-w-none' : 'max-w-[1440px]'
          } w-full mx-auto focus:outline-none`}
        >
          <div key={activeModule} className="apex-module-enter">
            <Suspense fallback={<ModuleSkeletonFallback activeModule={activeModule} />}>
                {activeModule === 'dashboard' && (
                  <DashboardView
                    onNavigate={navigate}
                    onOpenCopilot={() => setShowCopilot(true)}
                    dualCloud={dualCloud}
                    localMesh={localMesh}
                    onOpenQueueMonitor={() => setShowQueueMonitor(true)}
                    onOpenSystemHealth={() => setShowHealthDrawer(true)}
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'invoices' && (
                  <InvoicesView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'vouchers' && (
                  <VouchersView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                    onNavigate={navigate}
                  />
                )}
                {activeModule === 'audit' && (
                  <AuditView
                    onNavigate={navigate}
                    onOpenSystemHealth={() => setShowHealthDrawer(true)}
                    onOpenQueueMonitor={() => setShowQueueMonitor(true)}
                    localMesh={localMesh}
                    dualCloud={dualCloud}
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'accounts' && (
                  <AccountsView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'parties' && (
                  <PartiesView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'inventory' && (
                  <InventoryView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'treasury' && (
                  <TreasuryView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'currencies' && (
                  <CurrenciesView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                    onNavigate={navigate}
                  />
                )}
                {activeModule === 'commercial' && (
                  <ImportAndSubcontractView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'corporate' && (
                  <CorporateView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'finance-ops' && (
                  <FinanceOpsView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'warehouse-crm' && (
                  <WarehouseCrmOpsView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                  />
                )}
                {activeModule === 'reports' && (
                  <ReportsView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                    onNavigate={navigate}
                  />
                )}
                {activeModule === 'studio' && <BrandStudioView />}
                {activeModule === 'settings' && (
                  <SettingsView
                    initialIntent={moduleIntent}
                    clearIntent={() => setModuleIntent(undefined)}
                    dualCloud={dualCloud}
                    localMesh={localMesh}
                    nativeNotifications={nativeNotifications}
                    urgentChequeCount={chequeAlertSummary.urgentAlerts.length}
                    onNavigate={navigate}
                    onOpenQueueMonitor={() => setShowQueueMonitor(true)}
                  />
                )}
            </Suspense>
          </div>
        </main>
      </div>

      {/* Floating Deep-Frosted Glassmorphic Mobile Bottom Tab Dock (< lg only) */}
      <nav
        aria-label="دسترسی سریع موبایل"
        data-bar-glass={topBarPrefs.glassStyle}
        className="lg:hidden fixed bottom-3 sm:bottom-4 mb-[env(safe-area-inset-bottom)] inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[420px] max-w-[460px] mx-auto z-30 rounded-2xl apex-glass-bar px-1.5 py-1.5 no-print"
      >
        <div className="grid grid-cols-5 gap-1">
          {[
            {
              id: 'dashboard' as const,
              label: 'داشبورد',
              icon: LayoutDashboard,
              isActive: activeModule === 'dashboard',
              onClick: () => navigate('dashboard', undefined, 'dashboard'),
            },
            {
              id: 'invoices' as const,
              label: 'مالی',
              icon: Wallet,
              isActive: activeModule === 'invoices' || activeModule === 'vouchers',
              onClick: () => navigate('invoices', 'new-sale', 'inv-sale'),
            },
            {
              id: 'inventory' as const,
              label: 'انبار',
              icon: Package,
              isActive: activeModule === 'inventory',
              onClick: () => navigate('inventory', undefined, 'inv-products'),
            },
            {
              id: 'treasury' as const,
              label: 'چک و خزانه',
              icon: Landmark,
              isActive: activeModule === 'treasury',
              onClick: () => navigate('treasury', 'cheques', 'tr-cheques'),
            },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <motion.button
                key={tab.id}
                type="button"
                whileTap={{ scale: 0.94 }}
                onMouseEnter={() => prefetchModule(tab.id)}
                onFocus={() => prefetchModule(tab.id)}
                onClick={tab.onClick}
                aria-current={tab.isActive ? 'page' : undefined}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-semibold transition-colors cursor-pointer ${
                  tab.isActive
                    ? 'apex-mobile-dock-item--active text-indigo-700 dark:text-white'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05]'
                }`}
              >
                {tab.isActive && (
                  <motion.div
                    layoutId="mobileActiveNav"
                    transition={{ type: 'spring', stiffness: 260, damping: 28, mass: 0.9 }}
                    className="apex-mobile-dock-item__active-glass absolute inset-0 rounded-xl"
                  />
                )}
                <Icon className="w-4 h-4 relative z-10" />
                <span className="relative z-10">{tab.label}</span>
              </motion.button>
            );
          })}
          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            onClick={() => setMobileMenuOpen(true)}
            className="min-h-[44px] flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            <Menu className="w-4 h-4" />
            <span>منوها</span>
          </motion.button>
        </div>
      </nav>

      {/* Global Transaction Feedback Toast with smooth micro-interaction */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast}
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed bottom-24 lg:bottom-5 left-1/2 -translate-x-1/2 z-[95] max-w-[92vw] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900/90 dark:bg-teal-800/90 backdrop-blur-xl border border-white/15 text-white text-xs font-medium shadow-xl no-print"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="leading-relaxed">{toast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Overlays (mounted strictly on demand to keep module switching lean) */}
      {showShortcuts && (
        <ShortcutHelpModal
          open={showShortcuts}
          onClose={() => setShowShortcuts(false)}
          onNavigate={navigate}
        />
      )}
      {showCommandPalette && (
        <SmartGlobalSearchModal
          open={showCommandPalette}
          onClose={() => setShowCommandPalette(false)}
          onNavigate={navigate}
        />
      )}
      {showActionPalette && (
        <AccountingActionPalette
          open={showActionPalette}
          onClose={() => setShowActionPalette(false)}
          onNavigate={navigate}
          darkMode={darkMode}
          themeMode={themeMode}
          onToggleDarkMode={cycleThemeMode}
          onOpenAuditPrint={() => {
            prefetchDrawer('print-preview');
            setShowQuickAuditPrint(true);
          }}
        />
      )}
      <UndoHistoryToast onAfterUndo={(msg) => showToast(msg)} />
      <FloatingTapeCalculator
        open={showCalculator}
        onClose={() => setShowCalculator(false)}
        onNotify={(msg) => showToast(msg)}
      />
      <SmartAlertsActivityDrawer
        open={showAlertsDrawer}
        onClose={() => setShowAlertsDrawer(false)}
        onNavigate={navigate}
      />
      <Suspense fallback={<DrawerSkeletonFallback />}>
        {showQuickAuditPrint && (
          <PrintPreviewModal
            open={showQuickAuditPrint}
            onClose={() => setShowQuickAuditPrint(false)}
            initialMode="audit-pack"
          />
        )}
        {showCopilot && (
          <SmartCopilotDrawer
            open={showCopilot}
            onClose={() => setShowCopilot(false)}
            onNavigate={navigate}
          />
        )}
        {showHealthDrawer && (
          <SystemHealthDrawer
            open={showHealthDrawer}
            onClose={() => setShowHealthDrawer(false)}
            onNavigate={navigate}
            supabaseStatus={supabaseStatus}
            pendingOfflineQueueCount={combinedPendingQueueCount}
            conflictPolicy={conflictPolicy}
            dualCloud={dualCloud}
            localMesh={localMesh}
            onOpenQueueMonitor={() => setShowQueueMonitor(true)}
          />
        )}
        {showQueueMonitor && (
          <OfflineQueueMonitorDrawer
            open={showQueueMonitor}
            onClose={() => setShowQueueMonitor(false)}
            localMesh={localMesh}
            dualCloud={dualCloud}
            onOpenAuditLog={() => navigate('audit', 'p2p_mesh_log', 'audit-center')}
          />
        )}
        {showOfflineGuide && (
          <OfflineSmartGuideDrawer
            open={showOfflineGuide}
            onClose={() => setShowOfflineGuide(false)}
            activeModule={activeModule}
            onNavigate={navigate}
            localMesh={localMesh}
            dualCloud={dualCloud}
            onOpenQueueMonitor={() => setShowQueueMonitor(true)}
          />
        )}
        {showUniversalExcelImport && (
          <UniversalExcelImportModal
            open={showUniversalExcelImport}
            initialEntity={mapActiveModuleToExcelEntity(activeModule)}
            onClose={() => setShowUniversalExcelImport(false)}
          />
        )}
      </Suspense>
      <MeshInitialSetupModal localMesh={localMesh} />
      <SyncConflictResolutionModal
        conflict={pendingConflict || localMesh.pendingMeshConflict}
        isResolving={isResolvingConflict || localMesh.isResolvingMeshConflict}
        onResolve={async (choice, rememberAsDefault) => {
          if (pendingConflict) {
            return resolvePendingConflict(choice, rememberAsDefault);
          }
          const ok = await localMesh.resolvePendingMeshConflict(choice, rememberAsDefault);
          if (ok && rememberAsDefault) {
            setConflictDefaultMode(choice, true);
          }
          return ok;
        }}
        onDismiss={() => {
          if (pendingConflict) {
            dismissPendingConflict();
          } else {
            localMesh.dismissPendingMeshConflict();
          }
        }}
      />
      <OfflineIndicator onOpenHealth={() => setShowHealthDrawer(true)} />
      <PwaUpdateBanner
        onCreatePreUpdateBackup={async () => {
          const [{ computeSnapshotSha256Hex }, { OP_DB_VERSION, savePreUpdateSafetyBackup }] = await Promise.all([
            import('./lib/offlineFirstCore'),
            import('./lib/operationalDb'),
          ]);
          const snap = exportBackupJson();
          const sha256 = await computeSnapshotSha256Hex(snap);
          return savePreUpdateSafetyBackup({
            id: `pre_update_${Date.now()}`,
            reason: 'pwa_update',
            schemaVersion: OP_DB_VERSION,
            sha256,
            snapshotJson: snap,
            createdAt: new Date().toISOString(),
          });
        }}
      />
      <InteractiveOnboardingTour
        open={showOnboardingTour}
        onClose={() => setShowOnboardingTour(false)}
      />
    </div>
    </MotionConfig>
  );
}
