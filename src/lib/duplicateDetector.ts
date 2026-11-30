import { Invoice, InvoiceType, Voucher, VoucherLine } from '../types/accounting';

export interface DuplicateMatchItem {
  id: string;
  label: string;
  sublabel: string;
  amount: number;
  reason: string;
  severity: 'high' | 'medium';
}

function normalizeDesc(text: string): string {
  return String(text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .toLowerCase();
}

/**
 * Checks if a voucher being composed closely matches an existing voucher
 * (same date + identical total amount, or same date + identical description & primary account).
 */
export function detectDuplicateVouchers(
  candidate: {
    date: string;
    description: string;
    lines: VoucherLine[];
    editingVoucherId?: string | null;
  },
  existingVouchers: Voucher[]
): DuplicateMatchItem[] {
  const totalDebit = candidate.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCredit = candidate.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const amount = Math.max(totalDebit, totalCredit);
  const normDesc = normalizeDesc(candidate.description);

  if (!candidate.date || amount <= 0) return [];

  const candidateAccounts = new Set(
    candidate.lines.map((l) => l.accountCode).filter(Boolean)
  );

  const matches: DuplicateMatchItem[] = [];

  for (const v of existingVouchers) {
    if (candidate.editingVoucherId && v.id === candidate.editingVoucherId) continue;

    const vAmount = Math.max(
      v.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0),
      v.totalDebit || 0
    );
    const sameDate = v.date === candidate.date;
    const exactAmount = vAmount > 0 && Math.abs(vAmount - amount) === 0;
    const sameDesc = normDesc.length >= 6 && normalizeDesc(v.description) === normDesc;

    let sharedAccounts = 0;
    if (candidateAccounts.size > 0) {
      for (const l of v.lines) {
        if (candidateAccounts.has(l.accountCode)) sharedAccounts += 1;
      }
    }

    if (sameDate && exactAmount && (sameDesc || sharedAccounts >= 2)) {
      matches.push({
        id: v.id,
        label: `سند #${v.voucherNumber} (${v.date})`,
        sublabel: v.description || 'بدون شرح',
        amount: vAmount,
        reason: 'تاریخ، مبلغ و سرفصل‌های مشابه با سند موجود',
        severity: 'high',
      });
    } else if (sameDate && exactAmount) {
      matches.push({
        id: v.id,
        label: `سند #${v.voucherNumber} (${v.date})`,
        sublabel: v.description || 'بدون شرح',
        amount: vAmount,
        reason: 'تاریخ و جمع کل دقیقاً برابر با این سند است',
        severity: 'medium',
      });
    } else if (exactAmount && sameDesc) {
      matches.push({
        id: v.id,
        label: `سند #${v.voucherNumber} (${v.date})`,
        sublabel: v.description || 'بدون شرح',
        amount: vAmount,
        reason: 'شرح و مبلغ دقیقاً مشابه سند ثبت‌شده قبلی است',
        severity: 'medium',
      });
    }

    if (matches.length >= 3) break;
  }

  return matches;
}

/**
 * Checks if an invoice being composed closely matches an existing active invoice
 * (same party + same type + same date + same/near grandTotal).
 */
export function detectDuplicateInvoices(
  candidate: {
    partyId: string;
    invoiceType: InvoiceType;
    date: string;
    grandTotal: number;
  },
  existingInvoices: Invoice[]
): DuplicateMatchItem[] {
  if (!candidate.partyId || !candidate.date || candidate.grandTotal <= 0) return [];

  const matches: DuplicateMatchItem[] = [];

  for (const inv of existingInvoices) {
    if (inv.status === 'cancelled') continue;
    if (inv.partyId !== candidate.partyId) continue;
    if (inv.invoiceType !== candidate.invoiceType) continue;

    const sameDate = inv.date === candidate.date;
    const diff = Math.abs(inv.grandTotal - candidate.grandTotal);
    const exactAmount = diff === 0;
    const nearAmount = inv.grandTotal > 0 && diff / inv.grandTotal <= 0.005;

    if (sameDate && exactAmount) {
      matches.push({
        id: inv.id,
        label: `فاکتور ${inv.invoiceNumber} (${inv.date})`,
        sublabel: inv.partyName,
        amount: inv.grandTotal,
        reason: 'فاکتور هم‌نوع با همین طرف‌حساب، تاریخ و مبلغ دقیق قبلاً ثبت شده است',
        severity: 'high',
      });
    } else if (sameDate && nearAmount) {
      matches.push({
        id: inv.id,
        label: `فاکتور ${inv.invoiceNumber} (${inv.date})`,
        sublabel: inv.partyName,
        amount: inv.grandTotal,
        reason: 'فاکتور بسیار مشابه در همین تاریخ برای این طرف‌حساب وجود دارد',
        severity: 'medium',
      });
    }

    if (matches.length >= 3) break;
  }

  return matches;
}
