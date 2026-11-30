import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Calculator,
  Check,
  Copy,
  Delete,
  GripHorizontal,
  ReceiptText,
  Sigma,
  Trash2,
  X,
} from 'lucide-react';
import { toPersianDigits } from '../lib/format';

interface TapeEntry {
  id: string;
  expr: string;
  result: number;
  time: string;
}

const TAPE_STORAGE_KEY = 'apex_calc_tape_v1';

function loadSavedTape(): TapeEntry[] {
  try {
    const raw = window.localStorage.getItem(TAPE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.slice(0, 40);
  } catch {
    // ignore storage errors
  }
  return [];
}

function safeEvaluateArithmetic(raw: string): number | null {
  const cleaned = raw
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/,/g, '')
    .replace(/[^0-9+\-*/().% ]/g, '')
    .replace(/\s+/g, '');
  if (!cleaned) return 0;
  let pos = 0;

  const parseExpression = (): number => {
    let left = parseTerm();
    while (pos < cleaned.length && (cleaned[pos] === '+' || cleaned[pos] === '-')) {
      const op = cleaned[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (
      pos < cleaned.length &&
      (cleaned[pos] === '*' || cleaned[pos] === '/' || cleaned[pos] === '%')
    ) {
      const op = cleaned[pos++];
      const right = parseFactor();
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? NaN : left / right;
      else left = right === 0 ? NaN : left % right;
    }
    return left;
  };

  const parseFactor = (): number => {
    if (cleaned[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (cleaned[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (cleaned[pos] === '(') {
      pos++;
      const val = parseExpression();
      if (cleaned[pos] !== ')') return NaN;
      pos++;
      return val;
    }
    const start = pos;
    let dotCount = 0;
    while (
      pos < cleaned.length &&
      ((cleaned[pos] >= '0' && cleaned[pos] <= '9') || cleaned[pos] === '.')
    ) {
      if (cleaned[pos] === '.') dotCount++;
      pos++;
    }
    if (start === pos || dotCount > 1) return NaN;
    return Number(cleaned.slice(start, pos));
  };

  const val = parseExpression();
  if (pos !== cleaned.length || !Number.isFinite(val)) return null;
  return val;
}

function getInputHintLabel(el: HTMLInputElement | null): string | null {
  if (!el || !document.contains(el) || el.disabled || el.readOnly) return null;
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  const placeholder = el.getAttribute('placeholder');
  if (placeholder) return placeholder.slice(0, 26);
  return 'فیلد عددی فعال';
}

interface FloatingTapeCalculatorProps {
  open: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

/**
 * Draggable Floating Financial Calculator with Accounting Paper Tape
 * and One-Click Value Injection directly into the last focused amount input.
 */
export const FloatingTapeCalculator: React.FC<FloatingTapeCalculatorProps> = ({
  open,
  onClose,
  onNotify,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastTargetInputRef = useRef<HTMLInputElement | null>(null);

  const [expr, setExpr] = useState('');
  const [result, setResult] = useState<string>('0');
  const [tape, setTape] = useState<TapeEntry[]>(loadSavedTape);
  const [showTape, setShowTape] = useState(true);
  const [copied, setCopied] = useState(false);
  const [targetLabel, setTargetLabel] = useState<string | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: 24,
    y: typeof window !== 'undefined' ? Math.max(76, window.innerHeight - 540) : 96,
  }));

  // Track the last focused input outside the calculator so users can inject calculated values directly
  useEffect(() => {
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || containerRef.current?.contains(target)) return;
      if (target instanceof HTMLInputElement) {
        const type = (target.type || 'text').toLowerCase();
        if (['text', 'number', 'tel', 'search'].includes(type) && !target.readOnly && !target.disabled) {
          lastTargetInputRef.current = target;
          setTargetLabel(getInputHintLabel(target));
        }
      }
    };
    document.addEventListener('focusin', onFocusIn, true);
    return () => document.removeEventListener('focusin', onFocusIn, true);
  }, []);

  // Keep tape persisted across reloads
  useEffect(() => {
    try {
      window.localStorage.setItem(TAPE_STORAGE_KEY, JSON.stringify(tape.slice(0, 40)));
    } catch {
      // ignore quota errors
    }
  }, [tape]);

  // Clamp position within viewport when opened
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    setPos((prev) => ({
      x: Math.max(12, Math.min(window.innerWidth - 336, prev.x)),
      y: Math.max(64, Math.min(window.innerHeight - 480, prev.y)),
    }));
    setTargetLabel(getInputHintLabel(lastTargetInputRef.current));
  }, [open]);

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const initX = pos.x;
    const initY = pos.y;
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: PointerEvent) => {
      const maxX = Math.max(12, window.innerWidth - 336);
      const maxY = Math.max(64, window.innerHeight - 160);
      setPos({
        x: Math.max(12, Math.min(maxX, initX + (moveEv.clientX - startX))),
        y: Math.max(64, Math.min(maxY, initY + (moveEv.clientY - startY))),
      });
    };

    const onUp = () => {
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const pushTape = useCallback((expressionText: string, value: number) => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    setTape((prev) => [
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        expr: expressionText,
        result: value,
        time: `${hh}:${mm}`,
      },
      ...prev.slice(0, 39),
    ]);
  }, []);

  const evalExpr = useCallback(
    (input: string) => {
      const val = safeEvaluateArithmetic(input);
      if (val === null) {
        setResult('خطا');
        return;
      }
      const rounded = Math.round(val * 100) / 100;
      setResult(String(rounded));
      if (input.trim()) {
        pushTape(input.trim(), rounded);
      }
    },
    [pushTape]
  );

  const tapeSum = useMemo(() => tape.reduce((acc, item) => acc + item.result, 0), [tape]);

  const handleInjectToActiveInput = () => {
    const num = Number(result);
    if (!Number.isFinite(num)) return;
    const inputEl = lastTargetInputRef.current;
    if (!inputEl || !document.contains(inputEl) || inputEl.disabled || inputEl.readOnly) {
      try {
        void navigator.clipboard?.writeText(String(Math.round(num)));
      } catch {
        // ignore clipboard error
      }
      onNotify?.('فیلد فعالی انتخاب نشده بود؛ نتیجه در حافظه کپی شد. ابتدا روی فیلد مبلغ کلیک کنید.');
      return;
    }

    const stringVal = String(Math.round(num));
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(inputEl, stringVal);
    } else {
      inputEl.value = stringVal;
    }
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    inputEl.focus();
    onNotify?.(`مبلغ ${toPersianDigits(Math.round(num).toLocaleString('en-US'))} در فیلد مبلغ درج شد.`);
  };

  const handleCopyResult = () => {
    const num = Number(result);
    if (!Number.isFinite(num)) return;
    try {
      void navigator.clipboard?.writeText(String(num));
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!open) return null;

  const keys = ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '000', '.', '+'];
  const numericResult = Number(result);
  const formattedDisplay = Number.isFinite(numericResult)
    ? toPersianDigits(numericResult.toLocaleString('en-US'))
    : result;

  return (
    <div
      ref={containerRef}
      dir="rtl"
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      className="fixed z-[75] w-[min(21rem,calc(100vw-1.5rem))] max-h-[82dvh] flex flex-col rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700/80 shadow-[0_22px_50px_-14px_rgba(15,23,42,0.45)] overflow-hidden no-print"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handleDragStart}
        className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-900 dark:bg-slate-950 text-white cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-2 text-xs font-bold min-w-0">
          <GripHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
          <Calculator className="w-3.5 h-3.5 text-teal-400 shrink-0" />
          <span className="truncate">ماشین‌حساب نواردار (Alt+C)</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowTape((prev) => !prev)}
            title="نمایش یا مخفی کردن نوار کاغذی محاسبات"
            className={`p-1 rounded-md text-[10.5px] transition-colors cursor-pointer ${
              showTape ? 'bg-teal-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <ReceiptText className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن ماشین‌حساب"
            className="p-1 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Paper Tape History Section */}
      {showTape && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-amber-50/45 dark:bg-slate-950/75 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-[10.5px] text-slate-500 dark:text-slate-400">
            <span className="font-semibold">
              نوار کاغذی محاسبات ({toPersianDigits(tape.length)})
            </span>
            <div className="flex items-center gap-2">
              {tape.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const sumVal = Math.round(tapeSum * 100) / 100;
                      setResult(String(sumVal));
                      setExpr(String(sumVal));
                    }}
                    title="استفاده از جمع کل نوار کاغذی"
                    className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 hover:underline font-semibold cursor-pointer"
                  >
                    <Sigma className="w-3 h-3" />
                    <span className="font-code tabular-nums">
                      {toPersianDigits(Math.round(tapeSum).toLocaleString('en-US'))}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTape([])}
                    title="پاک کردن نوار کاغذی"
                    className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          </div>

          {tape.length === 0 ? (
            <div className="text-[10.5px] text-slate-400 dark:text-slate-500 py-1.5 text-center">
              نتیجه محاسبات شما به‌صورت خودکار روی این نوار ثبت می‌شود.
            </div>
          ) : (
            <div className="max-h-24 overflow-y-auto space-y-1 pr-0.5">
              {tape.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setExpr(String(item.result));
                    setResult(String(item.result));
                  }}
                  title="کلیک برای بارگذاری مجدد این عدد"
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded-md text-[11px] bg-white/80 dark:bg-slate-900/70 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 border border-slate-200/70 dark:border-slate-800 transition-colors cursor-pointer"
                >
                  <span className="font-code text-[10px] text-slate-500 dark:text-slate-400 truncate" dir="ltr">
                    {item.expr}
                  </span>
                  <span className="font-code tabular-nums font-bold text-slate-900 dark:text-white shrink-0">
                    = {toPersianDigits(item.result.toLocaleString('en-US'))}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Main Calculator Body */}
      <div className="p-3 space-y-2.5 overflow-y-auto">
        <div
          className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-left font-code"
          dir="ltr"
        >
          <input
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                evalExpr(expr);
              }
            }}
            placeholder="0"
            aria-label="عبارت ریاضی"
            className="w-full bg-transparent text-xs text-slate-500 dark:text-slate-400 focus:outline-none text-right"
          />
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white text-right tabular-nums mt-1 truncate">
            {formattedDisplay}
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1.5" dir="ltr">
          {keys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setExpr((prev) => prev + k)}
              className="py-2 rounded-lg text-xs font-code font-semibold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              {k}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setExpr((prev) => prev.slice(0, -1))}
            title="پاک کردن آخرین کاراکتر"
            className="py-2 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 inline-flex items-center justify-center cursor-pointer"
          >
            <Delete className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setExpr('');
              setResult('0');
            }}
            className="py-2 rounded-lg text-xs font-semibold bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/80 cursor-pointer"
          >
            C
          </button>
          <button
            type="button"
            onClick={() => evalExpr(expr)}
            className="col-span-2 py-2 rounded-lg text-xs font-bold bg-teal-700 text-white hover:bg-teal-800 cursor-pointer"
          >
            محاسبه (=)
          </button>
        </div>

        {/* Accounting Tax Helpers */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              const base = Number.isFinite(numericResult) && numericResult !== 0 ? numericResult : safeEvaluateArithmetic(expr) ?? 0;
              const nextVal = Math.round(base * 1.1);
              setResult(String(nextVal));
              setExpr(String(nextVal));
              pushTape(`${base.toLocaleString('en-US')} + 10% VAT`, nextVal);
            }}
            className="py-1.5 px-2 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap"
          >
            +۱۰٪ ارزش افزوده
          </button>
          <button
            type="button"
            onClick={() => {
              const base = Number.isFinite(numericResult) && numericResult !== 0 ? numericResult : safeEvaluateArithmetic(expr) ?? 0;
              const nextVal = Math.round(base / 1.1);
              setResult(String(nextVal));
              setExpr(String(nextVal));
              pushTape(`${base.toLocaleString('en-US')} ÷ 1.1 (خالص)`, nextVal);
            }}
            className="py-1.5 px-2 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer whitespace-nowrap"
          >
            کسر ۱۰٪ (خالص)
          </button>
        </div>

        {/* Direct Inject to Last Focused Amount Field + Copy */}
        <div className="flex items-center gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={handleInjectToActiveInput}
            title={targetLabel ? `تزریق مستقیم به: ${targetLabel}` : 'تزریق مستقیم نتیجه به آخرین فیلد مبلغ فعال'}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11.5px] font-bold transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowDownToLine className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {targetLabel ? `درج در «${targetLabel}»` : 'درج در فیلد مبلغ'}
            </span>
          </button>
          <button
            type="button"
            onClick={handleCopyResult}
            title="کپی عدد نتیجه"
            className="inline-flex items-center justify-center gap-1 py-2 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'کپی شد' : 'کپی'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
