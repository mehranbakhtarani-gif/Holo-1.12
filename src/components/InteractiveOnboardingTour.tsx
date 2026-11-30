import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, Sparkles, X } from 'lucide-react';
import { toPersianDigits } from '../lib/format';

interface TourStep {
  id: string;
  selector: string;
  title: string;
  description: string;
  shortcut?: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'sidebar-nav',
    selector: '[data-tour="sidebar-nav"]',
    title: 'منوی هوشمند و میانبرهای ستاره‌دار',
    description:
      'تمام بخش‌های مالی در ۶ گروه منظم دسته‌بندی شده‌اند. می‌توانید روی آیکون ستاره کنار هر زیربخش کلیک کنید تا در بالای منو پین شود و همیشه در یک کلیک در دسترس باشد.',
    shortcut: 'Alt+B برای باریک کردن نوار کناری',
  },
  {
    id: 'global-search',
    selector: '[data-tour="global-search"]',
    title: 'جستجوی یکپارچه در کل سیستم',
    description:
      'از این کادر می‌توانید بدون جابه‌جایی بین صفحات، نام مشتری، شماره فاکتور، کد حساب معین یا هر منویی را پیدا کنید و مستقیم به آن بروید.',
    shortcut: 'Ctrl+K',
  },
  {
    id: 'breadcrumb-bar',
    selector: '[data-tour="breadcrumb-bar"]',
    title: 'نوار مسیر کلیک‌پذیر و بازدیدهای اخیر',
    description:
      'موقعیت دقیق شما را نمایش می‌دهد. با کلیک روی نام گروه می‌توانید بین زیربخش‌های همان دسته جابه‌جا شوید یا از منوی «بازدیدهای اخیر» سریع به صفحات قبلی برگردید.',
  },
  {
    id: 'action-palette',
    selector: '[data-tour="action-palette"]',
    title: 'دستورات فوری، تراکم جدول و پوسته',
    description:
      'از دکمه‌های این بخش برای اجرای سریع عملیات حسابداری، تغییر تراکم جداول (فشرده/راحت) و جابه‌جایی بین پوسته روشن، تاریک و کاغذ حسابداری استفاده کنید.',
    shortcut: 'Alt+P · Alt+D',
  },
  {
    id: 'main-viewport',
    selector: '[data-tour="main-viewport"]',
    title: 'امکانات حرفه‌ای جداول مالی',
    description:
      'در بالای جداول می‌توانید حالت «تمرکز تمام‌صفحه»، تغییر عرض ستون‌ها با کشیدن ماوس، خطوط اکسل، نمای کارتی، پین کردن ردیف‌های مهم و پیش‌نمایش شناور روی فاکتورها و اسناد را فعال کنید.',
    shortcut: 'Esc برای خروج از تمرکز جدول',
  },
];

const TOUR_STORAGE_KEY = 'apex_onboarding_tour_done_v1';

interface InteractiveOnboardingTourProps {
  open: boolean;
  onClose: () => void;
}

export const InteractiveOnboardingTour: React.FC<InteractiveOnboardingTourProps> = ({
  open,
  onClose,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  const step = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const updateRect = () => {
      const target = document.querySelector(step.selector) as HTMLElement | null;
      if (!target) {
        setRect(null);
        return;
      }
      const r = target.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setRect(null);
        return;
      }
      setRect(r);
    };

    updateRect();
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);
    return () => {
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
    };
  }, [open, step.selector]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        finishTour();
      } else if (e.key === 'ArrowLeft') {
        setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
      } else if (e.key === 'ArrowRight') {
        setStepIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const finishTour = () => {
    try {
      window.localStorage.setItem(TOUR_STORAGE_KEY, 'true');
    } catch {
      // ignore
    }
    onClose();
  };

  if (!open) return null;

  // Compute safe card position relative to target rect
  const cardWidth = 352;
  const cardHeight = 220;
  let cardStyle: React.CSSProperties;

  if (rect && window.innerWidth >= 768) {
    const pad = 14;
    let top = rect.bottom + pad;
    let left = rect.left + rect.width / 2 - cardWidth / 2;

    if (top + cardHeight > window.innerHeight - pad) {
      top = Math.max(pad, rect.top - cardHeight - pad);
    }
    if (rect.height > window.innerHeight * 0.55) {
      // Tall element like sidebar or main area — anchor cleanly near top-center
      top = Math.max(88, Math.min(window.innerHeight - cardHeight - pad, rect.top + 36));
      left =
        rect.left > window.innerWidth / 2
          ? Math.max(pad, rect.left - cardWidth - pad)
          : Math.min(window.innerWidth - cardWidth - pad, rect.right + pad);
    }

    left = Math.max(pad, Math.min(window.innerWidth - cardWidth - pad, left));
    top = Math.max(pad, Math.min(window.innerHeight - cardHeight - pad, top));
    cardStyle = { top, left, width: cardWidth };
  } else {
    cardStyle = {
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%)',
      width: 'min(92vw, 360px)',
    };
  }

  const isLast = stepIndex === TOUR_STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-[90] no-print" role="dialog" aria-modal="true" aria-label="تور راهنمای تعاملی">
      {/* Subtle backdrop */}
      <div className="fixed inset-0 bg-slate-950/55" onClick={finishTour} />

      {/* Highlight frame around target */}
      {rect && (
        <div
          aria-hidden="true"
          style={{
            top: Math.max(4, rect.top - 4),
            left: Math.max(4, rect.left - 4),
            width: Math.min(window.innerWidth - 8, rect.width + 8),
            height: Math.min(window.innerHeight - 8, rect.height + 8),
          }}
          className="fixed z-[91] rounded-2xl border-2 border-indigo-400 dark:border-teal-400 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)] pointer-events-none transition-all duration-200"
        />
      )}

      {/* Floating Guide Card */}
      <div
        dir="rtl"
        style={cardStyle}
        className="fixed z-[92] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-4 space-y-3 text-right"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Compass className="w-4 h-4" />
            </span>
            <div>
              <div className="text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-400">
                قدم {toPersianDigits(stepIndex + 1)} از {toPersianDigits(TOUR_STEPS.length)}
              </div>
              <h3 className="text-xs font-bold text-slate-900 dark:text-white">{step.title}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={finishTour}
            aria-label="بستن راهنمای تعاملی"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {step.description}
        </p>

        {step.shortcut && (
          <div className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
            <Sparkles className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            <span className="font-code">{step.shortcut}</span>
          </div>
        )}

        {/* Step dots + Controls */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStepIndex(idx)}
                aria-label={`قدم ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === stepIndex
                    ? 'w-5 bg-indigo-600 dark:bg-teal-400'
                    : 'w-1.5 bg-slate-300 dark:bg-slate-700'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                <span>قبلی</span>
              </button>
            )}
            {isLast ? (
              <button
                type="button"
                onClick={finishTour}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white cursor-pointer"
              >
                <span>پایان راهنما</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1))}
                className="inline-flex items-center gap-0.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                <span>بعدی</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
