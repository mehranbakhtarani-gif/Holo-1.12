import { useCallback, useEffect, useState } from 'react';

export type TopBarGlassStyle = 'crystal' | 'frosted' | 'classic';

export interface TopBarPreferences {
  showSearch: boolean;
  showQuickCreate: boolean;
  showCalculator: boolean;
  showAlerts: boolean;
  showCloudSync: boolean;
  showAppearance: boolean;
  showQuickTheme: boolean;
  showQuickPrivacy: boolean;
  showTableDensity: boolean;
  showActionPalette: boolean;
  showTabsBar: boolean;
  showBreadcrumbBar: boolean;
  stickyHeader: boolean;
  compactBar: boolean;
  glassStyle: TopBarGlassStyle;
}

export type TopBarPresetId = 'minimal' | 'balanced' | 'full';

export const TOPBAR_BUTTON_KEYS = [
  'showSearch',
  'showQuickCreate',
  'showCalculator',
  'showAlerts',
  'showCloudSync',
  'showAppearance',
  'showQuickTheme',
  'showQuickPrivacy',
  'showTableDensity',
  'showActionPalette',
] as const;

export const TOPBAR_GLASS_OPTIONS: Array<{ id: TopBarGlassStyle; label: string }> = [
  { id: 'crystal', label: 'کریستالی' },
  { id: 'frosted', label: 'مات ملایم' },
  { id: 'classic', label: 'کلاسیک' },
];

const STORAGE_KEY = 'apex_topbar_prefs_v1';
const CHANGE_EVENT = 'apex:topbar-prefs-change';

export const DEFAULT_TOPBAR_PREFERENCES: TopBarPreferences = {
  showSearch: true,
  showQuickCreate: true,
  showCalculator: true,
  showAlerts: true,
  showCloudSync: true,
  showAppearance: true,
  showQuickTheme: false,
  showQuickPrivacy: false,
  showTableDensity: false,
  showActionPalette: false,
  showTabsBar: true,
  showBreadcrumbBar: true,
  stickyHeader: true,
  compactBar: false,
  glassStyle: 'crystal',
};

export const TOPBAR_PRESETS: Record<TopBarPresetId, { label: string; prefs: TopBarPreferences }> = {
  minimal: {
    label: 'مینیمال',
    prefs: {
      showSearch: true,
      showQuickCreate: false,
      showCalculator: false,
      showAlerts: true,
      showCloudSync: false,
      showAppearance: false,
      showQuickTheme: false,
      showQuickPrivacy: false,
      showTableDensity: false,
      showActionPalette: false,
      showTabsBar: true,
      showBreadcrumbBar: false,
      stickyHeader: true,
      compactBar: true,
      glassStyle: 'crystal',
    },
  },
  balanced: {
    label: 'متعادل',
    prefs: { ...DEFAULT_TOPBAR_PREFERENCES },
  },
  full: {
    label: 'حرفه‌ای کامل',
    prefs: {
      showSearch: true,
      showQuickCreate: true,
      showCalculator: true,
      showAlerts: true,
      showCloudSync: true,
      showAppearance: true,
      showQuickTheme: true,
      showQuickPrivacy: true,
      showTableDensity: true,
      showActionPalette: true,
      showTabsBar: true,
      showBreadcrumbBar: true,
      stickyHeader: true,
      compactBar: false,
      glassStyle: 'crystal',
    },
  },
};

export function countVisibleTopBarButtons(prefs: TopBarPreferences): number {
  return TOPBAR_BUTTON_KEYS.reduce((count, key) => count + (prefs[key] ? 1 : 0), 0);
}

export function detectActiveTopBarPreset(prefs: TopBarPreferences): TopBarPresetId | null {
  for (const presetId of ['minimal', 'balanced', 'full'] as TopBarPresetId[]) {
    const presetPrefs = TOPBAR_PRESETS[presetId].prefs;
    const matches = TOPBAR_BUTTON_KEYS.every((key) => prefs[key] === presetPrefs[key]);
    if (matches) return presetId;
  }
  return null;
}

export function loadTopBarPreferences(): TopBarPreferences {
  if (typeof window === 'undefined') return DEFAULT_TOPBAR_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TOPBAR_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<TopBarPreferences>;
    return {
      ...DEFAULT_TOPBAR_PREFERENCES,
      ...parsed,
    };
  } catch {
    return DEFAULT_TOPBAR_PREFERENCES;
  }
}

export function saveTopBarPreferences(next: TopBarPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
  } catch {
    // ignore storage quota errors
  }
}

export function useTopBarPreferences() {
  const [prefs, setPrefs] = useState<TopBarPreferences>(() => loadTopBarPreferences());

  useEffect(() => {
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<TopBarPreferences>).detail;
      if (detail) {
        setPrefs(detail);
      } else {
        setPrefs(loadTopBarPreferences());
      }
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, []);

  const updatePrefs = useCallback((patch: Partial<TopBarPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveTopBarPreferences(next);
      return next;
    });
  }, []);

  const applyPreset = useCallback((presetId: TopBarPresetId) => {
    setPrefs((prev) => {
      const next: TopBarPreferences = {
        ...TOPBAR_PRESETS[presetId].prefs,
        glassStyle: prev.glassStyle,
      };
      saveTopBarPreferences(next);
      return next;
    });
  }, []);

  const resetPrefs = useCallback(() => {
    const next = { ...DEFAULT_TOPBAR_PREFERENCES };
    setPrefs(next);
    saveTopBarPreferences(next);
  }, []);

  return [prefs, updatePrefs, applyPreset, resetPrefs] as const;
}
