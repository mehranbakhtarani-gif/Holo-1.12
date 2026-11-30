import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Droplets,
  Eye,
  EyeOff,
  Hash,
  Layers,
  Moon,
  Palette,
  Sparkles,
  Square,
  Sun,
  SunMedium,
  Type,
  Zap,
} from 'lucide-react';
import { toPersianDigits } from '../lib/format';

export type AppearancePalette = 'indigo' | 'navy' | 'emerald' | 'oled';
export type AppearanceTextScale = 'sm' | 'md' | 'lg';
export type AppearanceGlassDepth = 'solid' | 'soft' | 'deep';
export type AppearanceCornerStyle = 'rounded' | 'sharp';

export interface AppearancePreferences {
  palette: AppearancePalette;
  textScale: AppearanceTextScale;
  glowIntensity: number; // 0 (disabled) to 100 (prominent)
  backdropBlurPx: number; // 0 to 48 (CSS backdrop-filter blur px)
  glassDepth: AppearanceGlassDepth;
  highContrastNumerals: boolean;
  cornerStyle: AppearanceCornerStyle;
  reducedMotion: boolean;
}

const APPEARANCE_KEY = 'apex_appearance_studio_v1';
const APPEARANCE_EVENT = 'apex:appearance-studio-change';
const PRIVACY_KEY = 'apex_privacy_blur_v1';
const PRIVACY_EVENT = 'apex:privacy-blur-change';

const DEFAULT_APPEARANCE: AppearancePreferences = {
  palette: 'indigo',
  textScale: 'md',
  glowIntensity: 75,
  backdropBlurPx: 24,
  glassDepth: 'soft',
  highContrastNumerals: false,
  cornerStyle: 'rounded',
  reducedMotion: false,
};

export function loadAppearancePreferences(): AppearancePreferences {
  if (typeof window === 'undefined') return DEFAULT_APPEARANCE;
  try {
    const raw = window.localStorage.getItem(APPEARANCE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearancePreferences>;
    const palette: AppearancePalette =
      parsed.palette === 'navy' ||
      parsed.palette === 'emerald' ||
      parsed.palette === 'oled' ||
      parsed.palette === 'indigo'
        ? parsed.palette
        : 'indigo';
    const textScale: AppearanceTextScale =
      parsed.textScale === 'sm' || parsed.textScale === 'md' || parsed.textScale === 'lg'
        ? parsed.textScale
        : 'md';
    const rawGlow =
      typeof parsed.glowIntensity === 'number' && Number.isFinite(parsed.glowIntensity)
        ? Math.max(0, Math.min(100, Math.round(parsed.glowIntensity)))
        : DEFAULT_APPEARANCE.glowIntensity;
    const rawBlur =
      typeof parsed.backdropBlurPx === 'number' && Number.isFinite(parsed.backdropBlurPx)
        ? Math.max(0, Math.min(48, Math.round(parsed.backdropBlurPx)))
        : DEFAULT_APPEARANCE.backdropBlurPx;
    const glassDepth: AppearanceGlassDepth =
      parsed.glassDepth === 'solid' || parsed.glassDepth === 'soft' || parsed.glassDepth === 'deep'
        ? parsed.glassDepth
        : 'soft';
    const cornerStyle: AppearanceCornerStyle =
      parsed.cornerStyle === 'sharp' || parsed.cornerStyle === 'rounded'
        ? parsed.cornerStyle
        : 'rounded';

    return {
      palette,
      textScale,
      glowIntensity: rawGlow,
      backdropBlurPx: rawBlur,
      glassDepth,
      highContrastNumerals: Boolean(parsed.highContrastNumerals),
      cornerStyle,
      reducedMotion: Boolean(parsed.reducedMotion),
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function applyAppearanceToDom(prefs: AppearancePreferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.palette = prefs.palette;
  root.dataset.textScale = prefs.textScale;
  const clamped = Math.max(0, Math.min(100, Math.round(prefs.glowIntensity)));
  root.style.setProperty('--apex-glow-intensity', (clamped / 100).toFixed(2));
  root.dataset.glowDisabled = clamped === 0 ? 'true' : 'false';

  const clampedBlur = Math.max(
    0,
    Math.min(48, Math.round(prefs.backdropBlurPx ?? DEFAULT_APPEARANCE.backdropBlurPx))
  );
  root.style.setProperty('--apex-backdrop-blur', `${clampedBlur}px`);
  root.style.setProperty('--apex-backdrop-blur-strip', `${Math.max(0, Math.round(clampedBlur * 0.88))}px`);
  root.style.setProperty('--apex-backdrop-blur-popover', `${Math.max(0, Math.round(clampedBlur * 0.92))}px`);
  root.style.setProperty('--apex-backdrop-blur-card', `${Math.max(0, Math.round(clampedBlur * 0.65))}px`);
  root.dataset.backdropBlur = String(clampedBlur);
  root.dataset.blurDisabled = clampedBlur === 0 ? 'true' : 'false';

  root.dataset.glassDepth = prefs.glassDepth;
  root.dataset.numeralsFocus = prefs.highContrastNumerals ? 'on' : 'off';
  root.dataset.cornerStyle = prefs.cornerStyle;
  root.dataset.reduceMotion = prefs.reducedMotion ? 'on' : 'off';
}

export function saveAppearancePreferences(prefs: AppearancePreferences): void {
  applyAppearanceToDom(prefs);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT, { detail: prefs }));
}

export function useAppearancePreferences(): [
  AppearancePreferences,
  (patch: Partial<AppearancePreferences>) => void
] {
  const [prefs, setPrefs] = useState<AppearancePreferences>(loadAppearancePreferences);

  useEffect(() => {
    applyAppearanceToDom(prefs);
  }, [prefs]);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const next = (e as CustomEvent<AppearancePreferences>).detail;
      if (next) setPrefs(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === APPEARANCE_KEY) {
        const next = loadAppearancePreferences();
        applyAppearanceToDom(next);
        setPrefs(next);
      }
    };
    window.addEventListener(APPEARANCE_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(APPEARANCE_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const update = useCallback((patch: Partial<AppearancePreferences>) => {
    const next = { ...loadAppearancePreferences(), ...patch };
    setPrefs(next);
    saveAppearancePreferences(next);
  }, []);

  return [prefs, update];
}

// ============================================================================
// PRIVACY BLUR MODE (Alt+H)
// ============================================================================

export function loadPrivacyBlur(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PRIVACY_KEY) === 'on';
  } catch {
    return false;
  }
}

export function applyPrivacyBlurToDom(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.privacyBlur = enabled ? 'on' : 'off';
}

export function usePrivacyBlurMode(): {
  privacyBlur: boolean;
  setPrivacyBlur: (next: boolean) => void;
  togglePrivacyBlur: () => boolean;
} {
  const [privacyBlur, setPrivacyBlurState] = useState<boolean>(loadPrivacyBlur);

  useEffect(() => {
    applyPrivacyBlurToDom(privacyBlur);
  }, [privacyBlur]);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const next = Boolean((e as CustomEvent<boolean>).detail);
      setPrivacyBlurState(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === PRIVACY_KEY) {
        const next = loadPrivacyBlur();
        applyPrivacyBlurToDom(next);
        setPrivacyBlurState(next);
      }
    };
    window.addEventListener(PRIVACY_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PRIVACY_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setPrivacyBlur = useCallback((next: boolean) => {
    setPrivacyBlurState(next);
    applyPrivacyBlurToDom(next);
    try {
      window.localStorage.setItem(PRIVACY_KEY, next ? 'on' : 'off');
    } catch {
      // ignore storage errors
    }
    window.dispatchEvent(new CustomEvent(PRIVACY_EVENT, { detail: next }));
  }, []);

  const togglePrivacyBlur = useCallback(() => {
    const next = !loadPrivacyBlur();
    setPrivacyBlur(next);
    return next;
  }, [setPrivacyBlur]);

  return { privacyBlur, setPrivacyBlur, togglePrivacyBlur };
}

// ============================================================================
// UI POPOVER: APPEARANCE STUDIO
// ============================================================================

const PALETTE_OPTIONS: Array<{
  id: AppearancePalette;
  label: string;
  desc: string;
  swatch: string;
  ring: string;
}> = [
  {
    id: 'indigo',
    label: 'نیلی کلاسیک',
    desc: 'تعادل مدرن و آرام',
    swatch: 'from-indigo-500 to-teal-500',
    ring: 'ring-indigo-500/40',
  },
  {
    id: 'navy',
    label: 'سرمه‌ای بانکی',
    desc: 'وقار رسمی سازمانی',
    swatch: 'from-blue-700 to-slate-800',
    ring: 'ring-blue-600/40',
  },
  {
    id: 'emerald',
    label: 'زمردی مالی',
    desc: 'تمرکز سبز و شفاف',
    swatch: 'from-emerald-600 to-teal-700',
    ring: 'ring-emerald-600/40',
  },
  {
    id: 'oled',
    label: 'کنتراست OLED',
    desc: 'مشکی مطلق در شب',
    swatch: 'from-zinc-950 via-slate-900 to-indigo-600',
    ring: 'ring-slate-500/50',
  },
];

const TEXT_SCALE_OPTIONS: Array<{
  id: AppearanceTextScale;
  label: string;
  sample: string;
}> = [
  { id: 'sm', label: 'فشرده', sample: '۹۰٪' },
  { id: 'md', label: 'استاندارد', sample: '۱۰۰٪' },
  { id: 'lg', label: 'درشت و خوانا', sample: '۱۱۲٪' },
];

const GLASS_DEPTH_OPTIONS: Array<{
  id: AppearanceGlassDepth;
  label: string;
  desc: string;
}> = [
  { id: 'solid', label: 'مات', desc: 'سریع‌ترین' },
  { id: 'soft', label: 'ملایم', desc: 'متعادل' },
  { id: 'deep', label: 'عمیق', desc: 'شیشه‌ای' },
];

const CORNER_STYLE_OPTIONS: Array<{
  id: AppearanceCornerStyle;
  label: string;
  desc: string;
}> = [
  { id: 'rounded', label: 'گرد مدرن', desc: 'نرم و شیشه‌ای' },
  { id: 'sharp', label: 'تیز اداری', desc: 'سبک دسکتاپ' },
];

export const AppearanceStudioPopover: React.FC<{
  onSwitchToDark?: () => void;
  themeMode?: 'dark' | 'light' | 'paper';
  onSelectThemeMode?: (mode: 'dark' | 'light' | 'paper') => void;
}> = ({ onSwitchToDark, themeMode, onSelectThemeMode }) => {
  const [open, setOpen] = useState(false);
  const [prefs, updatePrefs] = useAppearancePreferences();
  const { privacyBlur, togglePrivacyBlur } = usePrivacyBlurMode();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const isCustomized =
    prefs.palette !== 'indigo' ||
    prefs.textScale !== 'md' ||
    prefs.glowIntensity !== 75 ||
    prefs.backdropBlurPx !== DEFAULT_APPEARANCE.backdropBlurPx ||
    prefs.glassDepth !== 'soft' ||
    prefs.highContrastNumerals ||
    prefs.cornerStyle !== 'rounded' ||
    prefs.reducedMotion;

  return (
    <div ref={rootRef} className="relative flex items-center gap-1">
      {/* Only surface Privacy Blur chip in the top bar when actively enabled so user always knows amounts are hidden */}
      {privacyBlur && (
        <button
          type="button"
          onClick={() => togglePrivacyBlur()}
          title="حالت حریم خصوصی فعال است — کلیک یا Alt+H برای نمایش مبالغ"
          aria-label="غیرفعال‌سازی حالت حریم خصوصی مبالغ"
          aria-pressed={true}
          className="h-9 px-2 inline-flex items-center gap-1 rounded-xl text-[11px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <EyeOff className="w-4 h-4 shrink-0" />
          <span className="hidden xl:inline">مخفی</span>
        </button>
      )}

      {/* Single Uniform Appearance Studio Trigger */}
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        title="استودیو ظاهر، پوسته نمایش (روشن/تاریک/کاغذی) و حالت حریم خصوصی (Alt+H)"
        aria-label="استودیو ظاهر و پوسته نمایش"
        aria-expanded={open}
        className={`h-9 w-9 inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
          open || isCustomized
            ? 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border border-indigo-400/40'
            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.08]'
        }`}
      >
        <Palette className="w-[17px] h-[17px] shrink-0" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="تنظیمات ظاهر و خوانایی"
          className="fixed inset-x-3 top-20 sm:absolute sm:inset-x-auto sm:left-0 sm:top-full sm:mt-2 sm:w-[344px] max-h-[82dvh] overflow-y-auto rounded-2xl bg-white/96 dark:bg-slate-900/96 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700/80 shadow-2xl p-4 z-[70] text-right space-y-3.5"
        >
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                استودیو ظاهر و پوسته نمایش
              </span>
            </div>
            <button
              type="button"
              onClick={() => updatePrefs(DEFAULT_APPEARANCE)}
              className="text-[11px] font-medium text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer whitespace-nowrap"
            >
              بازنشانی پیش‌فرض
            </button>
          </div>

          {/* 3-Mode Theme Switch (Light / Dark / Warm Accounting Paper) */}
          {themeMode && onSelectThemeMode && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                حالت پوسته صفحه
              </div>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800">
                {(
                  [
                    { id: 'light', label: 'روشن', Icon: Sun },
                    { id: 'dark', label: 'تاریک', Icon: Moon },
                    { id: 'paper', label: 'کاغذی', Icon: BookOpen },
                  ] as const
                ).map(({ id, label, Icon }) => {
                  const active = themeMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelectThemeMode(id)}
                      className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Privacy Blur Quick Toggle (Alt+H) */}
          <button
            type="button"
            onClick={() => togglePrivacyBlur()}
            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-right transition-colors cursor-pointer ${
              privacyBlur
                ? 'border-amber-400/60 bg-amber-50/80 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <span className="inline-flex items-center gap-2 text-xs font-semibold">
              {privacyBlur ? (
                <EyeOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <Eye className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
              )}
              <span>مخفی‌سازی مبالغ مالی (حریم خصوصی)</span>
            </span>
            <span className="font-code text-[10px] px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 shrink-0">
              Alt+H
            </span>
          </button>

          {/* Palette Picker */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              پالت رنگی تخصصی
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {PALETTE_OPTIONS.map((opt) => {
                const active = prefs.palette === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      updatePrefs({ palette: opt.id });
                      if (opt.id === 'oled' && onSwitchToDark) {
                        onSwitchToDark();
                      }
                    }}
                    className={`p-2 rounded-xl border text-right transition-all cursor-pointer ${
                      active
                        ? `border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/50 ring-2 ${opt.ring}`
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/50 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 mb-1">
                      <span
                        className={`w-6 h-3 rounded-md bg-gradient-to-l ${opt.swatch} shadow-inner`}
                      />
                      {active && (
                        <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11.5px] font-bold text-slate-900 dark:text-slate-100">
                      {opt.label}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Option 1: Glass Blur & Opacity Depth */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <Layers className="w-3.5 h-3.5" />
              <span>شفافیت شیشه‌ای کارت‌ها</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {GLASS_DEPTH_OPTIONS.map((opt) => {
                const active = prefs.glassDepth === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updatePrefs({ glassDepth: opt.id })}
                    className={`py-1.5 px-2 rounded-xl border text-center transition-colors cursor-pointer ${
                      active
                        ? 'border-indigo-500 bg-indigo-600 text-white font-bold shadow-xs'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:border-indigo-300'
                    }`}
                  >
                    <div className="text-[11px]">{opt.label}</div>
                    <div
                      className={`text-[9.5px] mt-0.5 ${
                        active ? 'text-indigo-100' : 'text-slate-400'
                      }`}
                    >
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Glow Intensity Slider */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <SunMedium className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span>شدت نور هوشمند کارت‌ها</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-code font-bold text-indigo-600 dark:text-indigo-400 apex-privacy-unblur">
                  {prefs.glowIntensity === 0
                    ? 'خاموش'
                    : `${toPersianDigits(prefs.glowIntensity)}٪`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs({ glowIntensity: prefs.glowIntensity === 0 ? 75 : 0 })
                  }
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    prefs.glowIntensity === 0
                      ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      : 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100'
                  }`}
                >
                  {prefs.glowIntensity === 0 ? 'روشن' : 'خاموش'}
                </button>
              </div>
            </div>

            <div className="px-0.5" dir="ltr">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={prefs.glowIntensity}
                aria-label="شدت نور هوشمند کارت‌های داشبورد"
                onChange={(e) => updatePrefs({ glowIntensity: Number(e.target.value) })}
                className="w-full h-1.5 rounded-full accent-indigo-600 bg-slate-200 dark:bg-slate-800 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
              <button type="button" onClick={() => updatePrefs({ glowIntensity: 0 })} className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                خاموش
              </button>
              <button type="button" onClick={() => updatePrefs({ glowIntensity: 40 })} className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                ملایم
              </button>
              <button type="button" onClick={() => updatePrefs({ glowIntensity: 75 })} className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                متعادل
              </button>
              <button type="button" onClick={() => updatePrefs({ glowIntensity: 100 })} className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
                برجسته
              </button>
            </div>
          </div>

          {/* Backdrop-Filter Blur Intensity Slider (Persisted in localStorage) */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                <Droplets className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
                <span>شدت تاری پس‌زمینه (Blur)</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-code tabular-nums font-bold text-teal-700 dark:text-teal-400 apex-privacy-unblur">
                  {prefs.glassDepth === 'solid' || prefs.backdropBlurPx === 0
                    ? 'خاموش'
                    : `${toPersianDigits(prefs.backdropBlurPx)} px`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    updatePrefs(
                      prefs.backdropBlurPx === 0 || prefs.glassDepth === 'solid'
                        ? {
                            backdropBlurPx: DEFAULT_APPEARANCE.backdropBlurPx,
                            glassDepth: prefs.glassDepth === 'solid' ? 'soft' : prefs.glassDepth,
                          }
                        : { backdropBlurPx: 0 }
                    )
                  }
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    prefs.backdropBlurPx === 0 || prefs.glassDepth === 'solid'
                      ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      : 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800 text-teal-700 dark:text-teal-300 hover:bg-teal-100'
                  }`}
                >
                  {prefs.backdropBlurPx === 0 || prefs.glassDepth === 'solid' ? 'روشن' : 'خاموش'}
                </button>
              </div>
            </div>

            <div className="px-0.5" dir="ltr">
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={prefs.backdropBlurPx}
                aria-label="شدت تاری پس‌زمینه شیشه‌ای"
                onChange={(e) => {
                  const nextBlur = Number(e.target.value);
                  updatePrefs({
                    backdropBlurPx: nextBlur,
                    ...(nextBlur > 0 && prefs.glassDepth === 'solid' ? { glassDepth: 'soft' } : {}),
                  });
                }}
                className="w-full h-1.5 rounded-full accent-teal-600 bg-slate-200 dark:bg-slate-800 cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 font-code tabular-nums">
              <button
                type="button"
                onClick={() => updatePrefs({ backdropBlurPx: 0 })}
                className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                ۰ شفاف
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePrefs({
                    backdropBlurPx: 12,
                    ...(prefs.glassDepth === 'solid' ? { glassDepth: 'soft' } : {}),
                  })
                }
                className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                ۱۲ ملایم
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePrefs({
                    backdropBlurPx: 24,
                    ...(prefs.glassDepth === 'solid' ? { glassDepth: 'soft' } : {}),
                  })
                }
                className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                ۲۴ استاندارد
              </button>
              <button
                type="button"
                onClick={() =>
                  updatePrefs({
                    backdropBlurPx: 40,
                    ...(prefs.glassDepth === 'solid' ? { glassDepth: 'deep' } : {}),
                  })
                }
                className="hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                ۴۰ عمیق
              </button>
            </div>
            {prefs.glassDepth === 'solid' && (
              <div className="text-[10px] text-amber-700 dark:text-amber-300">
                در حالت مات، تاری غیرفعال است؛ با حرکت اسلایدر به حالت شیشه‌ای برمی‌گردد.
              </div>
            )}
          </div>

          {/* Text Scale & Option 6: Corner Style */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 gap-2.5">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <Type className="w-3.5 h-3.5" />
                <span>مقیاس خوانایی فونت</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {TEXT_SCALE_OPTIONS.map((opt) => {
                  const active = prefs.textScale === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePrefs({ textScale: opt.id })}
                      className={`py-1.5 px-2 rounded-xl border text-center transition-colors cursor-pointer ${
                        active
                          ? 'border-indigo-500 bg-indigo-600 text-white font-bold shadow-xs'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:border-indigo-300'
                      }`}
                    >
                      <div className="text-[11px]">{opt.label}</div>
                      <div
                        className={`text-[9.5px] font-code mt-0.5 apex-privacy-unblur ${
                          active ? 'text-indigo-100' : 'text-slate-400'
                        }`}
                      >
                        {opt.sample}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <Square className="w-3.5 h-3.5" />
                <span>شعاع گوشه‌ها (سبک پنجره‌ها)</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {CORNER_STYLE_OPTIONS.map((opt) => {
                  const active = prefs.cornerStyle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePrefs({ cornerStyle: opt.id })}
                      className={`py-1.5 px-2.5 rounded-xl border text-right transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                        active
                          ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200 font-bold'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:border-indigo-300'
                      }`}
                    >
                      <div>
                        <div className="text-[11px]">{opt.label}</div>
                        <div className="text-[9.5px] opacity-75 font-normal">{opt.desc}</div>
                      </div>
                      {active && <Check className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Toggles: Option 2 (High-Contrast Numerals), Option 7 (Reduce Motion), Privacy Blur */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            {/* Option 2: High-Contrast Numerals */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <Hash className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                    تمرکز تایپوگرافی اعداد
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    پررنگ‌تر و خواناتر کردن ارقام و جداکننده‌های سه‌رقمی
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.highContrastNumerals}
                onClick={() =>
                  updatePrefs({ highContrastNumerals: !prefs.highContrastNumerals })
                }
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  prefs.highContrastNumerals ? 'bg-teal-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    prefs.highContrastNumerals ? '-translate-x-4.5' : '-translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Option 7: Reduce Motion / Instant Mode */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <Zap className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                    حالت سرعت آنی (حذف انیمیشن)
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    نمایش بدون تأخیر فرم‌ها هنگام ثبت پی‌درپی اسناد
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={prefs.reducedMotion}
                onClick={() => updatePrefs({ reducedMotion: !prefs.reducedMotion })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  prefs.reducedMotion ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    prefs.reducedMotion ? '-translate-x-4.5' : '-translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Privacy Blur Switch */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <EyeOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11.5px] font-bold text-slate-900 dark:text-white">
                    حالت حریم خصوصی (Alt+H)
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    تار کردن آنی تمام مبالغ مالی در جلسات
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={privacyBlur}
                onClick={() => togglePrivacyBlur()}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                  privacyBlur ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    privacyBlur ? '-translate-x-4.5' : '-translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
