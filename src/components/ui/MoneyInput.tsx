import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatGroupedNumberInput,
  normalizeDigitsToAscii,
  parseGroupedNumberInput,
  toPersianDigits,
} from '../../lib/format';
import { evaluateMoneyFormula, hasFormulaOperator } from '../../lib/formulaEval';

export interface MoneyInputProps {
  /** Controlled numeric or string value. When 0 or '', displays empty so placeholder is visible. */
  value: number | string;
  /** Emits the clean numeric value and clean ungrouped canonical string ('' when cleared). */
  onValueChange: (numericValue: number, rawCleanString: string) => void;
  /** Faded Persian activity placeholder (disappears immediately when focused). */
  placeholder?: string;
  /** Inline unit badge displayed alongside the number (e.g. "ریال", "کیلوگرم", "کارتن", "%"). */
  unitLabel?: string;
  /** Optional concise field guidance shown neatly below the input. */
  hint?: string;
  /** Allow decimals (e.g. weights in kg or percentages). Defaults to false (integer IRR). */
  allowDecimal?: boolean;
  /** Allow negative numbers. Defaults to false. */
  allowNegative?: boolean;
  /** Keep "0" visible instead of empty placeholder. Defaults to false. */
  showZero?: boolean;
  /** Enable inline arithmetic calculator expressions like 1250000*1.1 or 450+320. Defaults to true. */
  allowFormula?: boolean;
  /** Outer wrapper className */
  wrapperClassName?: string;
  /** Input element className */
  className?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  id?: string;
  name?: string;
  'aria-label'?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

/**
 * Reusable 3-digit thousand-separated numeric/IRR input for Holoo Sherkati Apex.
 * - Keeps empty state clean so faded Persian placeholders appear and vanish on focus.
 * - Accepts Persian (۰-۹), Arabic (٠-٩), and ASCII (0-9) digits seamlessly.
 * - Supports inline calculator formulas (e.g. 1250000*1.1, 450+320, 5000000+10%) with live preview and Enter/Blur commit.
 */
export const MoneyInput: React.FC<MoneyInputProps> = ({
  value,
  onValueChange,
  placeholder,
  unitLabel,
  hint,
  allowDecimal = false,
  allowNegative = false,
  showZero = false,
  allowFormula = true,
  wrapperClassName = '',
  className = '',
  disabled = false,
  readOnly = false,
  required = false,
  autoFocus = false,
  id,
  name,
  'aria-label': ariaLabel,
  onKeyDown,
  onBlur,
  onFocus,
  inputRef: externalRef,
}) => {
  const internalRef = useRef<HTMLInputElement | null>(null);
  const inputRef = externalRef ?? internalRef;
  const [draftText, setDraftText] = useState<string>(() =>
    formatGroupedNumberInput(value, allowDecimal, showZero)
  );
  const isFocusedRef = useRef(false);

  const isFormulaMode = allowFormula && hasFormulaOperator(draftText);

  const liveFormulaResult = useMemo(() => {
    if (!isFormulaMode) return null;
    const evaluated = evaluateMoneyFormula(draftText);
    if (evaluated === null) return null;
    const bounded = allowNegative ? evaluated : Math.max(0, evaluated);
    return allowDecimal ? Math.round(bounded * 1000) / 1000 : Math.round(bounded);
  }, [isFormulaMode, draftText, allowDecimal, allowNegative]);

  // Sync external value changes when not mid-typing a trailing decimal dot or formula expression
  useEffect(() => {
    const formattedExternal = formatGroupedNumberInput(value, allowDecimal, showZero);
    if (!isFocusedRef.current) {
      setDraftText(formattedExternal);
      return;
    }
    if (allowFormula && hasFormulaOperator(draftText)) {
      return;
    }
    const currentParsed = parseGroupedNumberInput(draftText, allowDecimal);
    const externalParsed =
      typeof value === 'number'
        ? value
        : parseGroupedNumberInput(String(value ?? ''), allowDecimal);
    if (Math.abs(currentParsed - externalParsed) > 1e-9 || (value === '' && draftText !== '')) {
      setDraftText(formattedExternal);
    }
  }, [value, allowDecimal, showZero, allowFormula]);

  const commitFormulaIfReady = (): boolean => {
    if (!isFormulaMode || liveFormulaResult === null) return false;
    const formatted = formatGroupedNumberInput(liveFormulaResult, allowDecimal, showZero);
    setDraftText(formatted);
    onValueChange(liveFormulaResult, liveFormulaResult === 0 && !showZero ? '' : String(liveFormulaResult));
    return true;
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;

    // Formula mode: keep clean arithmetic characters intact and emit live evaluated value if valid
    if (allowFormula && hasFormulaOperator(raw)) {
      const cleanedFormula = normalizeDigitsToAscii(raw)
        .replace(/[,٬،]/g, '')
        .replace(/[^0-9+\-*/×÷().%\s]/g, '');
      setDraftText(cleanedFormula);
      const evaluated = evaluateMoneyFormula(cleanedFormula);
      if (evaluated !== null) {
        const bounded = allowNegative ? evaluated : Math.max(0, evaluated);
        const finalNum = allowDecimal ? Math.round(bounded * 1000) / 1000 : Math.round(bounded);
        onValueChange(finalNum, String(finalNum));
      }
      return;
    }

    const normalized = normalizeDigitsToAscii(raw).replace(/[,٬،\s]/g, '');

    if (!normalized) {
      setDraftText('');
      onValueChange(0, '');
      return;
    }

    const isNeg = allowNegative && normalized.startsWith('-');
    const unsigned = normalized.startsWith('-') ? normalized.slice(1) : normalized;
    const cleaned = allowDecimal
      ? unsigned.replace(/[^0-9.]/g, '')
      : unsigned.replace(/[^0-9]/g, '');

    if (!cleaned) {
      setDraftText(isNeg ? '-' : '');
      onValueChange(0, '');
      return;
    }

    let intPart = cleaned;
    let decPart: string | null = null;
    if (allowDecimal) {
      const dotIdx = cleaned.indexOf('.');
      if (dotIdx >= 0) {
        intPart = cleaned.slice(0, dotIdx);
        decPart = cleaned.slice(dotIdx + 1).replace(/\./g, '');
      }
    }

    const cleanInt = intPart.replace(/^0+(?=\d)/, '');
    const groupedInt = (cleanInt || (decPart !== null ? '0' : '0')).replace(
      /\B(?=(\d{3})+(?!\d))/g,
      ','
    );
    const formatted =
      decPart !== null ? `${isNeg ? '-' : ''}${groupedInt}.${decPart}` : `${isNeg ? '-' : ''}${groupedInt}`;
    const canonical =
      decPart !== null ? `${isNeg ? '-' : ''}${cleanInt || '0'}.${decPart}` : `${isNeg ? '-' : ''}${cleanInt || '0'}`;

    const numeric = parseGroupedNumberInput(canonical, allowDecimal);
    setDraftText(formatted);
    onValueChange(numeric, canonical);
  };

  const handleKeyDownInternal = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isFormulaMode && (e.key === 'Enter' || e.key === '=')) {
      if (commitFormulaIfReady()) {
        if (e.key === '=') {
          e.preventDefault();
          return;
        }
        // Let Enter also continue to parent navigation after evaluating
      }
    }
    onKeyDown?.(e);
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = true;
    onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    isFocusedRef.current = false;
    if (!commitFormulaIfReady()) {
      setDraftText(formatGroupedNumberInput(value, allowDecimal, showZero));
    }
    onBlur?.(e);
  };

  const hasUnit = Boolean(unitLabel);

  return (
    <div className={`w-full ${wrapperClassName}`}>
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          id={id}
          name={name}
          type="text"
          inputMode={allowDecimal || allowFormula ? 'text' : 'numeric'}
          autoComplete="off"
          dir="ltr"
          value={draftText}
          onChange={handleChange}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onKeyDown={handleKeyDownInternal}
          placeholder={placeholder}
          disabled={disabled}
          readOnly={readOnly}
          required={required}
          autoFocus={autoFocus}
          aria-label={ariaLabel}
          className={`w-full font-code tabular-nums text-right ${
            hasUnit ? 'pl-14 pr-2.5' : 'px-2.5'
          } ${className}`}
        />
        {hasUnit && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-sans font-medium text-slate-400 dark:text-slate-500 select-none whitespace-nowrap"
          >
            {unitLabel}
          </span>
        )}
        {isFormulaMode && liveFormulaResult !== null && (
          <div
            dir="ltr"
            className="pointer-events-none absolute -top-6 left-0 z-30 px-2 py-0.5 rounded-md bg-slate-900 dark:bg-indigo-600 text-white text-[10.5px] font-code tabular-nums font-bold shadow-md whitespace-nowrap"
          >
            = {toPersianDigits(formatGroupedNumberInput(liveFormulaResult, allowDecimal, true))}
          </div>
        )}
      </div>
      {hint && (
        <div className="mt-1 text-[10px] text-slate-400 dark:text-slate-500 leading-4">
          {hint}
        </div>
      )}
    </div>
  );
};
