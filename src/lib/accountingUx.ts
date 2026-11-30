import { useCallback, useEffect, useState } from 'react';
import { Invoice, InvoiceType } from '../types/accounting';
import { diffShamsiDays } from './chequeAlerts';
import { toPersianDigits } from './format';

export type TableDensity = 'comfortable' | 'compact';

export type InvoiceAgingBucket = 'none' | 'current' | '30+' | '60+' | '90+';

export interface InvoiceAgingInfo {
  ageDays: number | null;
  bucket: InvoiceAgingBucket;
  label: string;
  isOverdue: boolean;
}

export interface InvoiceAttentionInfo {
  needsAction: boolean;
  reasons: string[];
  aging: InvoiceAgingInfo;
  missingMoadian: boolean;
}

export interface SavedInvoiceFilterPreset {
  id: string;
  label: string;
  filterType: 'all' | InvoiceType;
  quickFilter: string;
  quickScope: 'all' | 'invoiceNumber' | 'partyName';
  onlyNeedsAction: boolean;
  onlyCreditOpen: boolean;
  onlyFx: boolean;
  builtIn?: boolean;
}

const DENSITY_STORAGE_KEY = 'holoo_table_density_v1';
const VOLUME_ADAPTIVE_STORAGE_KEY = 'holoo_table_volume_adaptive_v1';
const PRESETS_STORAGE_KEY = 'holoo_invoice_filter_presets_v1';

export const DEFAULT_INVOICE_PRESETS: SavedInvoiceFilterPreset[] = [
  {
    id: 'preset-open-credit',
    label: 'نسیه‌های باز',
    filterType: 'all',
    quickFilter: '',
    quickScope: 'all',
    onlyNeedsAction: false,
    onlyCreditOpen: true,
    onlyFx: false,
    builtIn: true,
  },
  {
    id: 'preset-needs-action',
    label: 'نیازمند اقدام',
    filterType: 'all',
    quickFilter: '',
    quickScope: 'all',
    onlyNeedsAction: true,
    onlyCreditOpen: false,
    onlyFx: false,
    builtIn: true,
  },
  {
    id: 'preset-fx-invoices',
    label: 'فاکتورهای ارزی',
    filterType: 'all',
    quickFilter: '',
    quickScope: 'all',
    onlyNeedsAction: false,
    onlyCreditOpen: false,
    onlyFx: true,
    builtIn: true,
  },
];

export function getInvoiceAgeDays(invoiceDate: string, todayShamsi?: string): number | null {
  const diff = diffShamsiDays(invoiceDate, todayShamsi);
  if (diff === null) return null;
  // diffShamsiDays returns (target - today); age is (today - invoiceDate)
  return -diff;
}

export function getInvoiceAgingInfo(inv: Invoice, todayShamsi?: string): InvoiceAgingInfo {
  if (inv.status === 'cancelled' || inv.invoiceType === 'proforma' || inv.creditAmount <= 0) {
    return { ageDays: null, bucket: 'none', label: '', isOverdue: false };
  }
  const ageDays = getInvoiceAgeDays(inv.date, todayShamsi);
  if (ageDays === null || ageDays < 0) {
    return { ageDays: ageDays ?? 0, bucket: 'current', label: 'جاری', isOverdue: false };
  }
  if (ageDays >= 90) {
    return {
      ageDays,
      bucket: '90+',
      label: `۹۰+ روز (${toPersianDigits(ageDays)} روز)`,
      isOverdue: true,
    };
  }
  if (ageDays >= 60) {
    return {
      ageDays,
      bucket: '60+',
      label: `۶۰+ روز (${toPersianDigits(ageDays)} روز)`,
      isOverdue: true,
    };
  }
  if (ageDays >= 30) {
    return {
      ageDays,
      bucket: '30+',
      label: `۳۰+ روز (${toPersianDigits(ageDays)} روز)`,
      isOverdue: true,
    };
  }
  return {
    ageDays,
    bucket: 'current',
    label: ageDays === 0 ? 'امروز' : `${toPersianDigits(ageDays)} روزه`,
    isOverdue: false,
  };
}

export function getInvoiceAttentionInfo(
  inv: Invoice,
  moadianLinks: Record<string, { submissionStatus?: string } | undefined>,
  todayShamsi?: string
): InvoiceAttentionInfo {
  const aging = getInvoiceAgingInfo(inv, todayShamsi);
  if (inv.status === 'cancelled') {
    return { needsAction: false, reasons: [], aging, missingMoadian: false };
  }

  const reasons: string[] = [];
  if (aging.isOverdue) {
    reasons.push(`مطالبه سررسید گذشته (${aging.label})`);
  }

  const moadianMeta = moadianLinks[inv.id];
  const missingMoadian =
    inv.invoiceType === 'sale' &&
    (!moadianMeta || moadianMeta.submissionStatus === 'ready');
  if (missingMoadian) {
    reasons.push('ارسال‌نشده به سامانه مودیان');
  }

  return {
    needsAction: reasons.length > 0,
    reasons,
    aging,
    missingMoadian,
  };
}

export function readTableDensity(): TableDensity {
  if (typeof window === 'undefined') return 'comfortable';
  try {
    const raw = window.localStorage.getItem(DENSITY_STORAGE_KEY);
    return raw === 'compact' ? 'compact' : 'comfortable';
  } catch {
    return 'comfortable';
  }
}

export function readTableVolumeAdaptive(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(VOLUME_ADAPTIVE_STORAGE_KEY);
    return raw === 'off' ? false : true;
  } catch {
    return true;
  }
}

export function applyTableDensityToDocument(
  density: TableDensity = readTableDensity(),
  volumeAdaptive: boolean = readTableVolumeAdaptive()
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.tableDensity = density;
  root.dataset.tableVolumeAdaptive = volumeAdaptive ? 'on' : 'off';
}

export function getTableVolumeMeta(rowCount: number): {
  tier: 'low' | 'medium' | 'high';
  label: string;
} {
  if (rowCount >= 20) {
    return { tier: 'high', label: 'پرحجم (بهینه‌شده)' };
  }
  if (rowCount >= 10) {
    return { tier: 'medium', label: 'حجم متوسط' };
  }
  return { tier: 'low', label: 'حجم عادی' };
}

export function useTableDensity(): [TableDensity, (next: TableDensity) => void] {
  const [density, setDensityState] = useState<TableDensity>(() => {
    const initial = readTableDensity();
    applyTableDensityToDocument(initial, readTableVolumeAdaptive());
    return initial;
  });

  const setDensity = useCallback((next: TableDensity) => {
    setDensityState(next);
    applyTableDensityToDocument(next, readTableVolumeAdaptive());
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(DENSITY_STORAGE_KEY, next);
        window.dispatchEvent(new CustomEvent('holoo:table-density-change', { detail: next }));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, []);

  useEffect(() => {
    applyTableDensityToDocument(density, readTableVolumeAdaptive());
    if (typeof window === 'undefined') return;
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<TableDensity>).detail;
      if (detail === 'compact' || detail === 'comfortable') {
        setDensityState(detail);
        applyTableDensityToDocument(detail, readTableVolumeAdaptive());
      }
    };
    const storageHandler = (ev: StorageEvent) => {
      if (ev.key === DENSITY_STORAGE_KEY) {
        const next = readTableDensity();
        setDensityState(next);
        applyTableDensityToDocument(next, readTableVolumeAdaptive());
      }
    };
    window.addEventListener('holoo:table-density-change', handler);
    window.addEventListener('storage', storageHandler);
    return () => {
      window.removeEventListener('holoo:table-density-change', handler);
      window.removeEventListener('storage', storageHandler);
    };
  }, [density]);

  return [density, setDensity];
}

export function useTableVolumeAdaptive(): [boolean, (next: boolean) => void] {
  const [adaptive, setAdaptiveState] = useState<boolean>(() => readTableVolumeAdaptive());

  const setAdaptive = useCallback((next: boolean) => {
    setAdaptiveState(next);
    applyTableDensityToDocument(readTableDensity(), next);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(VOLUME_ADAPTIVE_STORAGE_KEY, next ? 'on' : 'off');
        window.dispatchEvent(
          new CustomEvent('holoo:table-volume-adaptive-change', { detail: next })
        );
      } catch {
        // Ignore storage errors
      }
    }
  }, []);

  useEffect(() => {
    applyTableDensityToDocument(readTableDensity(), adaptive);
    if (typeof window === 'undefined') return;
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') {
        setAdaptiveState(detail);
        applyTableDensityToDocument(readTableDensity(), detail);
      }
    };
    const storageHandler = (ev: StorageEvent) => {
      if (ev.key === VOLUME_ADAPTIVE_STORAGE_KEY) {
        const next = readTableVolumeAdaptive();
        setAdaptiveState(next);
        applyTableDensityToDocument(readTableDensity(), next);
      }
    };
    window.addEventListener('holoo:table-volume-adaptive-change', handler);
    window.addEventListener('storage', storageHandler);
    return () => {
      window.removeEventListener('holoo:table-volume-adaptive-change', handler);
      window.removeEventListener('storage', storageHandler);
    };
  }, [adaptive]);

  return [adaptive, setAdaptive];
}

export function loadSavedInvoicePresets(): SavedInvoiceFilterPreset[] {
  if (typeof window === 'undefined') return DEFAULT_INVOICE_PRESETS;
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return DEFAULT_INVOICE_PRESETS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_INVOICE_PRESETS;
    const custom = parsed.filter(
      (p): p is SavedInvoiceFilterPreset =>
        Boolean(p && typeof p.id === 'string' && typeof p.label === 'string' && !p.builtIn)
    );
    return [...DEFAULT_INVOICE_PRESETS, ...custom];
  } catch {
    return DEFAULT_INVOICE_PRESETS;
  }
}

export function saveCustomInvoicePresets(allPresets: SavedInvoiceFilterPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    const customOnly = allPresets.filter((p) => !p.builtIn);
    window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(customOnly));
  } catch {
    // Ignore storage errors
  }
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}
