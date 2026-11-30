import React, { useMemo, useState } from 'react';
import { CheckSquare, Copy, FileSpreadsheet, Printer, Square, X } from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { formatMoney, formatWeight, getTodayShamsi, toPersianDigits } from '../lib/format';
import { Product } from '../types/accounting';

interface PriceListBuilderModalProps {
  open: boolean;
  onClose: () => void;
}

const ROUNDING_OPTIONS = [
  { label: 'بدون رُند کردن', step: 1 },
  { label: 'رُند به ۱,۰۰۰ ریال', step: 1000 },
  { label: 'رُند به ۱۰,۰۰۰ ریال', step: 10000 },
  { label: 'رُند به ۵۰,۰۰۰ ریال', step: 50000 },
];

const TIER_PRESETS = [
  { label: 'قیمت مصرف‌کننده (۰٪)', pct: 0 },
  { label: 'عمده‌فروش (-۳٪)', pct: -3 },
  { label: 'همکار و کارخانه (-۵٪)', pct: -5 },
  { label: 'نقدی VIP (-۷٪)', pct: -7 },
  { label: 'اعتباری / چکی (+۴٪)', pct: 4 },
];

export const PriceListBuilderModal: React.FC<PriceListBuilderModalProps> = ({ open, onClose }) => {
  const { products, profile, showToast } = useAccounting();
  const unit = profile.currencyUnit;
  const today = getTodayShamsi();

  const [listTitle, setListTitle] = useState('لیست قیمت رسمی فروش کالا');
  const [audienceLabel, setAudienceLabel] = useState('ویژه مشتریان عمده و همکاران');
  const [adjustmentPct, setAdjustmentPct] = useState<number>(0);
  const [roundingStep, setRoundingStep] = useState<number>(1000);
  const [onlyInStock, setOnlyInStock] = useState(true);
  const [includeVat, setIncludeVat] = useState(false);
  const [showStockCol, setShowStockCol] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(products.filter((p) => p.stock > 0).map((p) => p.id))
  );

  const categories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))),
    [products]
  );

  const candidateProducts = useMemo(() => {
    return products.filter((p) => {
      if (onlyInStock && p.stock <= 0) return false;
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      return true;
    });
  }, [products, onlyInStock, categoryFilter]);

  const computeFinalPrice = (p: Product): number => {
    const adjusted = p.sellPrice * (1 + adjustmentPct / 100);
    const withVat = includeVat && !p.vatExempt ? adjusted * 1.1 : adjusted;
    if (roundingStep <= 1) return Math.round(withVat);
    return Math.round(withVat / roundingStep) * roundingStep;
  };

  const selectedProducts = useMemo(
    () => candidateProducts.filter((p) => selectedIds.has(p.id)),
    [candidateProducts, selectedIds]
  );

  if (!open) return null;

  const toggleProduct = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllCandidates = () => {
    setSelectedIds(new Set(candidateProducts.map((p) => p.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleCopyForMessenger = async () => {
    if (selectedProducts.length === 0) {
      showToast('ابتدا حداقل یک کالا را برای لیست قیمت انتخاب کنید.');
      return;
    }
    const lines: string[] = [
      `${profile.companyName || 'فروشگاه'}`,
      `${listTitle} (${audienceLabel})`,
      `تاریخ اعتبار: ${toPersianDigits(today)}${includeVat ? ' · شامل ارزش افزوده' : ' · بدون ارزش افزوده'}`,
      '--------------------------------',
    ];
    selectedProducts.forEach((p, i) => {
      const finalPrice = computeFinalPrice(p);
      const stockInfo = showStockCol ? ` | موجودی: ${formatWeight(p.stock)} ${p.unit}` : '';
      lines.push(
        `${toPersianDigits(i + 1)}. ${p.name}${p.yarnCount ? ` (${p.yarnCount})` : ''} — ${formatMoney(
          finalPrice,
          unit
        )} / ${p.unit}${stockInfo}`
      );
    });
    lines.push('--------------------------------');
    lines.push('جهت ثبت سفارش و استعلام موجودی لحظه‌ای پاسخ دهید.');

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('متن فرمت‌شده لیست قیمت کپی شد؛ آماده ارسال در واتساپ و تلگرام است.');
    } catch {
      showToast('مرورگر اجازه کپی خودکار نداد.');
    }
  };

  const handlePrintPriceList = () => {
    if (selectedProducts.length === 0) {
      showToast('حداقل یک کالا را انتخاب کنید.');
      return;
    }
    const rowsHtml = selectedProducts
      .map((p, idx) => {
        const finalPrice = computeFinalPrice(p);
        return `
          <tr>
            <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${toPersianDigits(idx + 1)}</td>
            <td style="border:1px solid #cbd5e1;padding:6px;font-family:monospace;">${p.sku}</td>
            <td style="border:1px solid #cbd5e1;padding:6px;font-weight:600;">${p.name}${
              p.yarnCount ? ` <span style="color:#64748b;font-size:11px;">(${p.yarnCount})</span>` : ''
            }</td>
            <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${p.unit}</td>
            ${
              showStockCol
                ? `<td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${formatWeight(p.stock)}</td>`
                : ''
            }
            <td style="border:1px solid #cbd5e1;padding:6px;text-align:left;font-weight:700;">${formatMoney(
              finalPrice,
              unit
            )}</td>
          </tr>`;
      })
      .join('');

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.left = '-9999px';
    iframe.style.width = '0';
    iframe.style.height = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }
    doc.open();
    doc.write(`
      <!doctype html>
      <html lang="fa" dir="rtl">
      <head>
        <meta charset="utf-8" />
        <title>${listTitle}</title>
        <style>
          body { font-family: Vazirmatn, Tahoma, sans-serif; color: #0f172a; margin: 16mm 12mm; direction: rtl; }
          h1 { margin: 0 0 4px 0; font-size: 18px; }
          .meta { font-size: 12px; color: #475569; margin-bottom: 14px; }
          table { width: 100%; border-collapse: collapse; font-size: 12px; }
          th { background: #f1f5f9; border: 1px solid #cbd5e1; padding: 7px 6px; text-align: right; }
          .footer { margin-top: 18px; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
          @page { size: A4 portrait; margin: 10mm; }
        </style>
      </head>
      <body>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:14px;">
          <div>
            <h1>${profile.companyName || 'لیست قیمت رسمی'}</h1>
            <div style="font-size:13px;font-weight:600;color:#0f766e;">${listTitle} — ${audienceLabel}</div>
          </div>
          <div style="text-align:left;font-size:11px;color:#475569;">
            <div>تاریخ صدور: ${toPersianDigits(today)}</div>
            <div>مبنای قیمت: ${includeVat ? 'با احتساب مالیات ارزش افزوده' : 'بدون مالیات ارزش افزوده'}</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th style="width:36px;text-align:center;">ردیف</th>
              <th style="width:90px;">کد کالا</th>
              <th>شرح کالا / مشخصات</th>
              <th style="width:72px;text-align:center;">واحد</th>
              ${showStockCol ? '<th style="width:82px;text-align:center;">موجودی</th>' : ''}
              <th style="width:130px;text-align:left;">قیمت واحد</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="footer">
          <span>تعداد اقلام: ${toPersianDigits(selectedProducts.length)} قلم کالا</span>
          <span>اعتبار قیمت‌ها منوط به تایید موجودی در زمان ثبت سفارش است.</span>
        </div>
      </body>
      </html>
    `);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (document.body.contains(iframe)) document.body.removeChild(iframe);
      }, 1500);
    }, 200);
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="ساخت لیست قیمت رسمی قابل ارسال"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                سازنده لیست قیمت رسمی و ارسال در پیام‌رسان
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                انتخاب کالاها، اعمال درصد تخفیف یا حاشیه سود گروه مشتری، چاپ PDF یا کپی متن آماده ارسال
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyForMessenger}
              disabled={selectedProducts.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>کپی متن واتساپ / تلگرام</span>
            </button>
            <button
              type="button"
              onClick={handlePrintPriceList}
              disabled={selectedProducts.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>چاپ / ذخیره PDF ({toPersianDigits(selectedProducts.length)})</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          {/* Controls Column */}
          <div className="lg:col-span-4 space-y-4">
            <div className="space-y-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="font-bold text-slate-900 dark:text-white">مشخصات سربرگ لیست قیمت</div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">عنوان لیست قیمت</label>
                <input
                  value={listTitle}
                  onChange={(e) => setListTitle(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">گروه مخاطب / توضیح</label>
                <input
                  value={audienceLabel}
                  onChange={(e) => setAudienceLabel(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>

            <div className="space-y-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 dark:text-white">درصد تخفیف یا افزایش قیمت</span>
                <span className="font-code font-bold text-teal-700 dark:text-teal-400">
                  {adjustmentPct > 0 ? `+${toPersianDigits(adjustmentPct)}٪` : `${toPersianDigits(adjustmentPct)}٪`}
                </span>
              </div>
              <input
                type="range"
                min={-25}
                max={30}
                step={0.5}
                value={adjustmentPct}
                onChange={(e) => setAdjustmentPct(Number(e.target.value))}
                className="w-full accent-teal-600"
              />
              <div className="flex flex-wrap gap-1">
                {TIER_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setAdjustmentPct(preset.pct)}
                    className={`px-2 py-1 rounded-md border text-[10.5px] font-medium cursor-pointer ${
                      adjustmentPct === preset.pct
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="pt-2">
                <label className="block text-[11px] text-slate-500 mb-1">رُند کردن قیمت نهایی</label>
                <select
                  value={roundingStep}
                  onChange={(e) => setRoundingStep(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {ROUNDING_OPTIONS.map((r) => (
                    <option key={r.step} value={r.step}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="font-bold text-slate-900 dark:text-white">فیلتر و نمایش ستون‌ها</div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <option value="all">همه دسته‌بندی‌ها</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={onlyInStock}
                  onChange={(e) => setOnlyInStock(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>فقط کالاهای دارای موجودی انبار</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeVat}
                  onChange={(e) => setIncludeVat(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>اعمال ۱۰٪ مالیات ارزش افزوده روی قیمت‌ها</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showStockCol}
                  onChange={(e) => setShowStockCol(e.target.checked)}
                  className="rounded border-slate-300 text-teal-600"
                />
                <span>نمایش ستون موجودی در لیست قیمت</span>
              </label>
            </div>
          </div>

          {/* Product Selector & Live Price Table */}
          <div className="lg:col-span-8 flex flex-col border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
              <span className="font-bold text-slate-800 dark:text-slate-200">
                انتخاب کالاها ({toPersianDigits(selectedProducts.length)} از {toPersianDigits(candidateProducts.length)} قلم)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={selectAllCandidates}
                  className="text-[11px] font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  انتخاب همه
                </button>
                <span aria-hidden="true" className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={clearSelection}
                  className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 hover:underline cursor-pointer"
                >
                  لغو انتخاب
                </button>
              </div>
            </div>

            <div className="overflow-y-auto max-h-[430px]">
              <table className="w-full text-right border-collapse">
                <thead className="sticky top-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                  <tr>
                    <th className="py-2 px-3 w-9"></th>
                    <th className="py-2 px-3">کد و نام کالا</th>
                    {showStockCol && <th className="py-2 px-3 text-center">موجودی</th>}
                    <th className="py-2 px-3 text-left">قیمت پایه</th>
                    <th className="py-2 px-3 text-left">قیمت لیست نهایی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {candidateProducts.map((p) => {
                    const checked = selectedIds.has(p.id);
                    const finalPrice = computeFinalPrice(p);
                    return (
                      <tr
                        key={p.id}
                        onClick={() => toggleProduct(p.id)}
                        className={`cursor-pointer transition-colors ${
                          checked
                            ? 'bg-teal-50/45 dark:bg-teal-950/25'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="py-2 px-3">
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-400" />
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">{p.name}</div>
                          <div className="text-[10.5px] text-slate-500 font-code">
                            {p.sku} · {p.category}
                          </div>
                        </td>
                        {showStockCol && (
                          <td className="py-2 px-3 text-center font-code tabular-nums text-slate-600 dark:text-slate-300">
                            {formatWeight(p.stock)} {p.unit}
                          </td>
                        )}
                        <td className="py-2 px-3 text-left font-code tabular-nums text-slate-500">
                          {formatMoney(p.sellPrice, unit, false)}
                        </td>
                        <td className="py-2 px-3 text-left font-code tabular-nums font-bold text-teal-700 dark:text-teal-400">
                          {formatMoney(finalPrice, unit)}
                        </td>
                      </tr>
                    );
                  })}
                  {candidateProducts.length === 0 && (
                    <tr>
                      <td colSpan={showStockCol ? 5 : 4} className="py-10 text-center text-slate-500">
                        کالایی با این فیلتر برای درج در لیست قیمت یافت نشد.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
