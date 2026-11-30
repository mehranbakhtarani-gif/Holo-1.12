import React, { useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';

interface InlineQuickEditCellProps {
  value: string;
  displayValue?: React.ReactNode;
  placeholder?: string;
  disabled?: boolean;
  disabledTitle?: string;
  dir?: 'rtl' | 'ltr';
  inputClassName?: string;
  validate?: (next: string) => string | null;
  onSave: (nextValue: string) => Promise<void> | void;
}

/**
 * Accessible inline quick-edit table cell:
 * - Double-click the text or click the subtle hover pencil to edit in place.
 * - Enter saves, Escape cancels, no full modal needed.
 */
export const InlineQuickEditCell: React.FC<InlineQuickEditCellProps> = ({
  value,
  displayValue,
  placeholder = 'ثبت یادداشت...',
  disabled = false,
  disabledTitle,
  dir = 'rtl',
  inputClassName = '',
  validate,
  onSave,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(value);
      setError(null);
    }
  }, [value, editing]);

  useEffect(() => {
    if (editing) {
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 10);
    }
  }, [editing]);

  const startEditing = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (disabled) return;
    setDraft(value);
    setError(null);
    setEditing(true);
  };

  const cancel = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setEditing(false);
    setDraft(value);
    setError(null);
  };

  const commit = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    const trimmed = draft.trim();
    if (validate) {
      const err = validate(trimmed);
      if (err) {
        setError(err);
        return;
      }
    }
    if (trimmed === value.trim()) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="inline-flex flex-col gap-0.5 max-w-full"
      >
        <div className="inline-flex items-center gap-1">
          <input
            ref={inputRef}
            dir={dir}
            value={draft}
            disabled={saving}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                void commit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancel();
              }
            }}
            placeholder={placeholder}
            className={`px-2 py-1 text-[11px] rounded-md border bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 ${
              error
                ? 'border-rose-500'
                : 'border-indigo-400 dark:border-indigo-600'
            } ${inputClassName}`}
          />
          <button
            type="button"
            disabled={saving}
            onClick={(e) => void commit(e)}
            title="ذخیره (Enter)"
            className="p-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 cursor-pointer"
          >
            <Check className="w-3 h-3" />
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={cancel}
            title="انصراف (Esc)"
            className="p-1 rounded-md bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 shrink-0 cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
        {error && <span className="text-[10px] text-rose-600 dark:text-rose-400">{error}</span>}
      </div>
    );
  }

  return (
    <span
      onDoubleClick={startEditing}
      title={disabled ? disabledTitle : 'دابل‌کلیک برای ویرایش سریع'}
      className={`group/qe inline-flex items-center gap-1 max-w-full ${
        disabled ? '' : 'cursor-text'
      }`}
    >
      <span className="truncate">{displayValue ?? (value || <span className="text-slate-400 italic">{placeholder}</span>)}</span>
      {!disabled && (
        <button
          type="button"
          onClick={startEditing}
          aria-label="ویرایش سریع"
          className="opacity-0 group-hover/qe:opacity-100 focus:opacity-100 p-0.5 rounded text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-opacity shrink-0 cursor-pointer"
        >
          <Pencil className="w-3 h-3" />
        </button>
      )}
    </span>
  );
};
