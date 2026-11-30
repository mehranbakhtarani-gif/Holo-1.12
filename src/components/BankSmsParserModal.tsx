import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, MessageSquareText, Sparkles, X } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import {
  parseIranianBankSms,
  SAMPLE_BANK_SMS_PRESETS,
} from '../lib/bankSmsParser';
import { formatMoney, toPersianDigits } from '../lib/format';
import { MoneyInput } from './ui/MoneyInput';

interface BankSmsParserModalProps {
  open: boolean;
  onClose: () => void;
}

export const BankSmsParserModal: React.FC<BankSmsParserModalProps> = ({ open, onClose }) => {
  const { accounts, parties, profile, recordQuickTreasury, showToast } = useAccounting();
  const unit = profile.currencyUnit;

  const bankAndCashAccounts = useMemo(
    () =>
      accounts.filter(
        (a) =>
          (a.code.startsWith('101') || a.code.startsWith('102')) &&
          (a.level === 'moein' || a.level === 'tafsili')
      ),
    [accounts]
  );

  const [smsText, setSmsText] = useState('');
  const [direction, setDirection] = useState<'receive' | 'pay'>('receive');
  const [amountIrr, setAmountIrr] = useState(0);
  const [date, setDate] = useState('');
  const [accountCode, setAccountCode] = useState(bankAndCashAccounts[0]?.code || '10201');
  const [partyId, setPartyId] = useState(parties[0]?.id || '');
  const [description, setDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const parsed = useMemo(() => (smsText.trim() ? parseIranianBankSms(smsText) : null), [smsText]);

  const applySmsText = (text: string) => {
    setSmsText(text);
    if (!text.trim()) return;
    const res = parseIranianBankSms(text);
    setDirection(res.direction);
    setAmountIrr(res.amountIrr);
    setDate(res.date);
    setDescription(res.suggestedDescription);

    // Try matching bank account by bank name keyword
    const bankKeyword = res.bankName.replace('بانک ', '').trim();
    const matchedAcct = bankAndCashAccounts.find((a) => a.title.includes(bankKeyword));
    if (matchedAcct) {
      setAccountCode(matchedAcct.code);
    }

    // Try matching party name if counterparty hint exists
    if (res.counterpartyHint) {
      const words = res.counterpartyHint.split(/\s+/).filter((w) => w.length >= 3);
      const matchedParty = parties.find((p) =>
        words.some((w) => p.name.includes(w))
      );
      if (matchedParty) {
        setPartyId(matchedParty.id);
      }
    }
  };

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (amountIrr <= 0) {
      showToast('مبلغ تراکنش بانکی باید بزرگ‌تر از صفر باشد.');
      return;
    }
    if (!accountCode || !partyId) {
      showToast('حساب بانکی و طرف‌حساب را انتخاب کنید.');
      return;
    }
    setIsSaving(true);
    try {
      await recordQuickTreasury({
        direction: direction === 'receive' ? 'receipt' : 'payment',
        accountCode,
        partyId,
        amount: amountIrr,
        date: date || parsed?.date || '',
        description: description.trim() || parsed?.suggestedDescription || 'تراکنش از پیامک بانکی',
      });
      setSmsText('');
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="تبدیل هوشمند پیامک بانکی به سند خزانه‌داری"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <MessageSquareText className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                تبدیل هوشمند پیامک بانکی به سند دریافت / پرداخت
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                متن پیامک واریز یا برداشت بانک (ملت، ملی، سامان، پاسارگاد و...) را جای‌گذاری کنید
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Quick sample presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-slate-500">نمونه آماده:</span>
            {SAMPLE_BANK_SMS_PRESETS.map((sample) => (
              <button
                key={sample.label}
                type="button"
                onClick={() => applySmsText(sample.sms)}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-teal-500 text-[11px] font-medium cursor-pointer"
              >
                {sample.label}
              </button>
            ))}
          </div>

          {/* SMS Paste Area */}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
              متن پیامک بانکی (Copy / Paste)
            </label>
            <textarea
              rows={4}
              value={smsText}
              onChange={(e) => applySmsText(e.target.value)}
              placeholder="متن کامل پیامک واریز یا برداشت بانکی را اینجا جای‌گذاری کنید..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-slate-900 dark:text-white leading-6 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {/* Live Extraction Summary */}
          {parsed && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
                <Sparkles className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                <span>بانک تشخیص‌داده‌شده: <strong>{parsed.bankName}</strong></span>
                <span aria-hidden="true">·</span>
                <span>
                  واحد پیامک: <strong>{parsed.detectedUnit === 'IRT' ? 'تومان (تبدیل به ریال)' : 'ریال'}</strong>
                </span>
                {parsed.trackingCode && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-code">پیگیری: {toPersianDigits(parsed.trackingCode)}</span>
                  </>
                )}
              </div>
              {parsed.remainingBalanceIrr !== undefined && (
                <span className="font-code tabular-nums text-slate-500">
                  مانده پیامک: {formatMoney(parsed.remainingBalanceIrr, unit)}
                </span>
              )}
            </div>
          )}

          {/* Editable Accounting Entry Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">نوع عملیات خزانه</label>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDirection('receive')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border font-semibold cursor-pointer ${
                    direction === 'receive'
                      ? 'bg-emerald-700 text-white border-emerald-700'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  <span>دریافت (واریز)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('pay')}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg border font-semibold cursor-pointer ${
                    direction === 'pay'
                      ? 'bg-rose-700 text-white border-rose-700'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>پرداخت (برداشت)</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">مبلغ تراکنش (ریال)</label>
              <MoneyInput
                value={amountIrr}
                onValueChange={(n) => setAmountIrr(Math.max(0, Math.round(n)))}
                unitLabel="ریال"
                placeholder="مبلغ استخراج‌شده"
                className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">حساب بانک / صندوق</label>
              <select
                value={accountCode}
                onChange={(e) => setAccountCode(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {bankAndCashAccounts.map((a) => (
                  <option key={a.id} value={a.code}>
                    {toPersianDigits(a.code)} — {a.title}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">طرف‌حساب مقابل</label>
              <select
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              >
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({toPersianDigits(p.code)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">تاریخ سند (شمسی)</label>
              <input
                value={date}
                onChange={(e) => setDate(e.target.value)}
                placeholder="1404/11/28"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-code"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">شرح سند حسابداری</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="شرح سند واریز یا برداشت..."
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-medium cursor-pointer"
            >
              انصراف
            </button>
            <button
              type="submit"
              disabled={isSaving || amountIrr <= 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white font-semibold cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSaving ? 'در حال ثبت...' : 'ثبت سند دریافت / پرداخت'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
