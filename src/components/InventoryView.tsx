import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Barcode,
  Calculator,
  CheckSquare,
  ClipboardCheck,
  Download,
  Edit3,
  FileSpreadsheet,
  Layers,
  LayoutGrid,
  Maximize2,
  Percent,
  Pin,
  Plus,
  Printer,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAccounting } from '../context/AccountingContext';
import { useWorkspaceExtensions } from '../context/WorkspaceExtensionsContext';
import { Product } from '../types/accounting';
import {
  exportToCsv,
  formatMoney,
  formatNumber,
  formatWeight,
  toPersianDigits,
} from '../lib/format';
import { fuzzyFilterAndRank } from '../lib/fuzzySearch';
import { mulQtyByIrr } from '../lib/moneyMath';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useVirtualList } from '../hooks/useVirtualList';
import { useTableDensity } from '../lib/accountingUx';
import {
  BulkParsedProductRow,
  computeInventoryIntelligence,
  generateSmartBarcode,
  generateSmartSku,
  parseBulkProductsCsv,
  ProductApexMeta,
} from '../lib/smartIntelligence';
import { FuzzyTableOption, FuzzyTableSearch } from './FuzzyTableSearch';
import { TableDensityToggle } from './TableDensityToggle';
import { TableColumnCustomizer, TableColumnDef, useTableColumnVisibility } from './TableColumnCustomizer';
import { LiveTableTotalsBar } from './LiveTableTotalsBar';
import { MoneyInput } from './ui/MoneyInput';
import { buildSixMonthSeries, InlineSparkline } from './InlineSparkline';
import { PriceListBuilderModal } from './PriceListBuilderModal';
import { SmartReorderDashboard } from './SmartReorderDashboard';
import { TableFocusWrapper } from './TableFocusWrapper';
import { usePinnedRows } from '../hooks/usePinnedRows';

const INVENTORY_TABLE_COLUMNS: TableColumnDef[] = [
  { id: 'sku', label: 'کد / لات', required: true },
  { id: 'name', label: 'مشخصات نخ و انبار', required: true },
  { id: 'buyPrice', label: 'نرخ خرید (کیلو)' },
  { id: 'sellPrice', label: 'نرخ فروش (کیلو)' },
  { id: 'stock', label: 'موجودی چندواحدی' },
  { id: 'status', label: 'وضعیت / شمارش' },
  { id: 'actions', label: 'عملیات', required: true },
];

const YARN_CATEGORIES = [
  'نخ پلی‌استر DTY',
  'نخ پنبه شانه (Combed)',
  'نخ اسپاندکس / لاکرا',
  'نخ ویسکوز رینگ',
  'نخ فیلامنت FDY',
  'نخ ملانژ و پنبه-پلی‌استر',
  'نخ نایلون و صنعتی',
];

const YARN_WAREHOUSES = [
  'انبار مرکزی نخ شادآباد',
  'انبار گمرکی بندرعباس',
  'انبار پخش یزد',
  'انبار نساجی کاشان',
];

const ORIGIN_COUNTRIES = [
  'چین',
  'هند',
  'کره جنوبی',
  'اندونزی',
  'ترکیه',
  'تایوان',
  'پاکستان',
  'ایران',
];

function computeCartons(stockKg: number, kgPerCarton?: number): number {
  if (!kgPerCarton || kgPerCarton <= 0) return 0;
  return Math.round((stockKg / kgPerCarton) * 100) / 100;
}

function computeBobbins(stockKg: number, kgPerCarton?: number, bobbinsPerCarton?: number): number {
  if (!kgPerCarton || kgPerCarton <= 0 || !bobbinsPerCarton || bobbinsPerCarton <= 0) return 0;
  return Math.round((stockKg / kgPerCarton) * bobbinsPerCarton);
}

export const InventoryView: React.FC<{ initialIntent?: string; clearIntent?: () => void }> = ({
  initialIntent,
  clearIntent,
}) => {
  const {
    products,
    invoices,
    importDossiers,
    subcontractJobs,
    vouchers,
    profile,
    addProduct,
    updateProduct,
    deleteProduct,
    adjustProductStockWithVoucher,
    bulkStocktakingWithVoucher,
    bulkUpdateProductPrices,
    transferProductWarehouse,
    showToast,
  } = useAccounting();
  const unit = profile.currencyUnit;
  const [catalogViewMode, setCatalogViewMode] = useState<'table' | 'cards'>(() => {
    try {
      return localStorage.getItem('apex_inventory_view_v1') === 'cards' ? 'cards' : 'table';
    } catch {
      return 'table';
    }
  });
  const setPersistedCatalogViewMode = (mode: 'table' | 'cards') => {
    setCatalogViewMode(mode);
    try {
      localStorage.setItem('apex_inventory_view_v1', mode);
    } catch {
      // ignore storage quota errors
    }
  };

  const productSparklines = useMemo(() => {
    const grouped = new Map<string, { date: string; amount: number }[]>();
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.invoiceType === 'proforma') continue;
      for (const item of inv.items) {
        const list = grouped.get(item.productId) || [];
        list.push({ date: inv.date, amount: item.quantity });
        grouped.set(item.productId, list);
      }
    }
    const result = new Map<string, number[]>();
    for (const p of products) {
      const entries = grouped.get(p.id) || [];
      result.set(p.id, buildSixMonthSeries(entries, profile.fiscalYear).values);
    }
    return result;
  }, [invoices, products, profile.fiscalYear]);

  const [warehouseFilter, setWarehouseFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id ?? '');
  const [stockEditValue, setStockEditValue] = useState<string>('');
  const [stockInputMode, setStockInputMode] = useState<'kg' | 'carton'>('kg');
  const [stockReason, setStockReason] = useState('');
  const [targetWarehouse, setTargetWarehouse] = useState('');
  const [panelTab, setPanelTab] = useState<'kardex' | 'stocktake' | 'transfer'>('stocktake');
  const stockInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk Stocktaking & Bulk Price Update states (Holoo Sherkati Apex)
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkCounts, setBulkCounts] = useState<Record<string, number>>({});
  const [bulkReason, setBulkReason] = useState('');
  const [showPriceModal, setShowPriceModal] = useState(false);
  const [showPriceListBuilder, setShowPriceListBuilder] = useState(false);
  const [showFullKardexModal, setShowFullKardexModal] = useState(false);
  const [inventoryMode, setInventoryMode] = useState<'catalog' | 'reorder'>('catalog');
  const [priceTarget, setPriceTarget] = useState<'sellPrice' | 'buyPrice'>('sellPrice');
  const [pricePercent, setPricePercent] = useState(0);
  const [tableDensity] = useTableDensity();
  const [visibleKardexCount, setVisibleKardexCount] = useState(60);

  useEffect(() => {
    setVisibleKardexCount(60);
  }, [selectedProductId]);

  // Holoo Apex 9.6 Cloud-Synced Extension Meta (barcode, multi-tier prices, maxStock, binLocation)
  const { productMetaMap: apexMetaMap, upsertProductMetaSynced } = useWorkspaceExtensions();
  const [formTab, setFormTab] = useState<'main' | 'units' | 'pricing' | 'stock'>('main');
  const [barcode, setBarcode] = useState('');
  const [binLocation, setBinLocation] = useState('');
  const [maxStock, setMaxStock] = useState(0);
  const [wholesalePrice, setWholesalePrice] = useState(0);
  const [partnerPrice, setPartnerPrice] = useState(0);
  const [factoryPrice, setFactoryPrice] = useState(0);

  // Holoo 9.6 Bulk Excel/CSV Product Import & Barcode Label Modals
  const [showImportModal, setShowImportModal] = useState(false);
  const [csvInput, setCsvInput] = useState('');
  const [importingBulk, setImportingBulk] = useState(false);
  const [barcodeProduct, setBarcodeProduct] = useState<Product | null>(null);
  const [barcodeCopies, setBarcodeCopies] = useState(4);

  const parsedImportRows: BulkParsedProductRow[] = useMemo(
    () => parseBulkProductsCsv(csvInput),
    [csvInput]
  );

  const inventoryIntel = useMemo(
    () => computeInventoryIntelligence(products, invoices),
    [products, invoices]
  );

  // Product form (Textile Yarn Multi-Unit) — no pre-filled sample values
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [itemUnit, setItemUnit] = useState('');
  const [secondaryUnit, setSecondaryUnit] = useState('کارتن');
  const [kgPerCarton, setKgPerCarton] = useState<number>(0);
  const [bobbinUnit, setBobbinUnit] = useState('بوبین');
  const [bobbinsPerCarton, setBobbinsPerCarton] = useState<number>(0);
  const [yarnCount, setYarnCount] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [originCountry, setOriginCountry] = useState('');
  const [buyPrice, setBuyPrice] = useState(0);
  const [sellPrice, setSellPrice] = useState(0);
  const [stock, setStock] = useState(0);
  const [reorderPoint, setReorderPoint] = useState(0);
  const [vatExempt, setVatExempt] = useState(false);

  const applySmartPricingMargin = (marginPct: number) => {
    const base = Math.max(0, buyPrice);
    if (base <= 0) return;
    const cashSell = Math.round((base * (1 + marginPct / 100)) / 1000) * 1000;
    const wholesale = Math.round((cashSell * 0.96) / 1000) * 1000;
    const partner = Math.round((cashSell * 0.93) / 1000) * 1000;
    const factory = Math.round((cashSell * 0.9) / 1000) * 1000;
    setSellPrice(cashSell);
    setWholesalePrice(wholesale);
    setPartnerPrice(partner);
    setFactoryPrice(factory);
  };

  const openCreate = () => {
    setEditingProduct(null);
    setFormTab('main');
    setSku('');
    setBarcode('');
    setBinLocation('');
    setName('');
    setCategory('');
    setWarehouse('');
    setItemUnit('');
    setSecondaryUnit('کارتن');
    setKgPerCarton(0);
    setBobbinUnit('بوبین');
    setBobbinsPerCarton(0);
    setYarnCount('');
    setLotNumber('');
    setOriginCountry('');
    setBuyPrice(0);
    setSellPrice(0);
    setWholesalePrice(0);
    setPartnerPrice(0);
    setFactoryPrice(0);
    setStock(0);
    setReorderPoint(0);
    setMaxStock(0);
    setVatExempt(false);
    setShowForm(true);
  };

  const openEdit = (p: Product) => {
    const meta = apexMetaMap[p.id] || apexMetaMap[p.sku] || {};
    setEditingProduct(p);
    setFormTab('main');
    setSku(p.sku);
    setBarcode(meta.barcode || generateSmartBarcode(p.sku));
    setBinLocation(meta.binLocation || '');
    setName(p.name);
    setCategory(p.category);
    setWarehouse(p.warehouse);
    setItemUnit(p.unit || 'کیلوگرم');
    setSecondaryUnit(p.secondaryUnit || 'کارتن');
    setKgPerCarton(p.kgPerCarton ?? 30);
    setBobbinUnit(p.bobbinUnit || 'بوبین');
    setBobbinsPerCarton(p.bobbinsPerCarton ?? 6);
    setYarnCount(p.yarnCount || '');
    setLotNumber(p.lotNumber || '');
    setOriginCountry(p.originCountry || '');
    setBuyPrice(p.buyPrice);
    setSellPrice(p.sellPrice);
    setWholesalePrice(meta.wholesalePrice ?? Math.round((p.sellPrice * 0.96) / 1000) * 1000);
    setPartnerPrice(meta.partnerPrice ?? Math.round((p.sellPrice * 0.93) / 1000) * 1000);
    setFactoryPrice(meta.factoryPrice ?? Math.round((p.sellPrice * 0.9) / 1000) * 1000);
    setStock(p.stock);
    setReorderPoint(p.reorderPoint);
    setMaxStock(meta.maxStock ?? Math.max(p.reorderPoint * 8, p.stock * 2));
    setVatExempt(p.vatExempt);
    setShowForm(true);
  };

  const enterBulkMode = () => {
    const initial: Record<string, number> = {};
    products.forEach((p) => {
      initial[p.id] = p.stock;
    });
    setBulkCounts(initial);
    setBulkMode(true);
  };

  useEffect(() => {
    if (!initialIntent) return;
    if (initialIntent === 'new-product') openCreate();
    else if (initialIntent === 'stocktaking') {
      setPanelTab('stocktake');
      enterBulkMode();
    } else if (initialIntent === 'transfer') setPanelTab('transfer');
    else if (initialIntent === 'kardex') setPanelTab('kardex');
    else if (initialIntent === 'bulk-price') setShowPriceModal(true);
    else if (initialIntent === 'bulk-import') setShowImportModal(true);
    else if (initialIntent === 'barcode-print' && products[0]) setBarcodeProduct(products[0]);
    else if (initialIntent === 'reorder-alerts') setInventoryMode('reorder');
    clearIntent?.();
  }, [initialIntent, clearIntent]);

  const warehouses = useMemo(
    () => Array.from(new Set(products.map((p) => p.warehouse))),
    [products]
  );

  // Global Fuzzy Search options for Yarn Inventory
  const productSearchOptions: FuzzyTableOption[] = useMemo(
    () =>
      products.map((p) => {
        const cartons = computeCartons(p.stock, p.kgPerCarton);
        const packHint =
          cartons > 0
            ? ` (${formatWeight(cartons)} ${p.secondaryUnit || 'کارتن'})`
            : '';
        return {
          id: p.id,
          code: p.sku,
          label: p.name,
          sublabel: [
            p.warehouse,
            p.yarnCount ? `نمره ${p.yarnCount}` : p.category,
            p.lotNumber ? `لات ${p.lotNumber}` : '',
            p.originCountry || '',
          ]
            .filter(Boolean)
            .join(' · '),
          meta: `${formatWeight(p.stock)} ${p.unit}${packHint}`,
          metaTone: p.stock <= p.reorderPoint ? 'warning' : 'positive',
          keywords: [
            p.sku,
            p.name,
            p.category,
            p.warehouse,
            p.yarnCount || '',
            p.lotNumber || '',
            p.originCountry || '',
            p.secondaryUnit || '',
            p.bobbinUnit || '',
            String(p.stock),
          ].join(' '),
        };
      }),
    [products]
  );

  const warehouseScopedProducts = useMemo(
    () =>
      products.filter((p) => warehouseFilter === 'all' || p.warehouse === warehouseFilter),
    [products, warehouseFilter]
  );

  const debouncedSearch = useDebouncedValue(search, 90);

  const pinnedProducts = usePinnedRows('inventory');

  const filtered = useMemo(() => {
    const ranked = fuzzyFilterAndRank(warehouseScopedProducts, debouncedSearch, (p) => [
      { text: p.sku, weight: 1.35 },
      { text: p.name, weight: 1.25 },
      { text: p.yarnCount, weight: 1.15 },
      { text: p.lotNumber, weight: 1.15 },
      { text: p.originCountry, weight: 1.0 },
      { text: p.category, weight: 0.95 },
      { text: p.warehouse, weight: 0.9 },
      { text: p.secondaryUnit, weight: 0.8 },
    ]);
    return pinnedProducts.sortWithPinnedFirst(
      ranked.map((r) => r.item),
      (p) => p.id
    );
  }, [warehouseScopedProducts, debouncedSearch, pinnedProducts.sortWithPinnedFirst]);

  const inventoryStats = useMemo(() => {
    let totalValue = 0;
    let totalKg = 0;
    let totalCartons = 0;
    for (const p of products) {
      totalValue += mulQtyByIrr(p.stock, p.buyPrice);
      totalKg += Number.isFinite(p.stock) ? p.stock : 0;
      totalCartons += computeCartons(p.stock, p.kgPerCarton);
    }
    return { totalValue, totalKg, totalCartons };
  }, [products]);

  const productVirtualList = useVirtualList({
    itemCount: filtered.length,
    estimateRowHeight: tableDensity === 'compact' ? 54 : 68,
    overscan: 3,
    lazyBuffer: 12,
    bufferChunkSize: 4,
    minItemsToVirtualize: 20,
    fallbackViewportHeight: 560,
  });

  const selectedProduct = products.find((p) => p.id === selectedProductId) ?? products[0];

  const kardexRows = useMemo(() => {
    if (!selectedProduct) return [];
    const rawMovements: {
      date: string;
      invoiceNumber: string;
      typeLabel: string;
      partyName: string;
      inQty: number;
      outQty: number;
      cartons?: number;
      secondaryUnit?: string;
      unitCostOverride?: number;
      isCostedInbound?: boolean;
    }[] = [];

    // 1. Invoices (Purchases, Sales, Returns, Waste)
    invoices
      .filter((inv) => inv.invoiceType !== 'proforma' && inv.status !== 'cancelled')
      .forEach((inv) => {
        inv.items.forEach((it) => {
          if (it.productId === selectedProduct.id) {
            const isIn = inv.invoiceType === 'purchase' || inv.invoiceType === 'sale_return';
            const netPurchaseUnit =
              it.quantity > 0
                ? Math.round(Math.max(0, it.quantity * it.unitPrice - (it.discount || 0)) / it.quantity)
                : it.unitPrice;
            rawMovements.push({
              date: inv.date,
              invoiceNumber: inv.invoiceNumber,
              typeLabel:
                inv.invoiceType === 'purchase'
                  ? 'ورود (خرید داخلی)'
                  : inv.invoiceType === 'sale'
                    ? 'خروج (فروش)'
                    : inv.invoiceType === 'sale_return'
                      ? 'ورود (برگشت فروش)'
                      : inv.invoiceType === 'waste'
                        ? 'خروج (ضایعات نخ)'
                        : 'خروج (برگشت خرید)',
              partyName: inv.partyName,
              inQty: isIn ? it.quantity : 0,
              outQty: isIn ? 0 : it.quantity,
              cartons: it.cartonCount ?? computeCartons(it.quantity, selectedProduct.kgPerCarton),
              secondaryUnit: it.secondaryUnit || selectedProduct.secondaryUnit || 'کارتن',
              unitCostOverride:
                inv.invoiceType === 'purchase'
                  ? netPurchaseUnit
                  : it.unitCostSnapshot,
              isCostedInbound: inv.invoiceType === 'purchase',
            });
          }
        });
      });

    // 2. Cleared Import Dossiers (Landed Cost Inbound)
    importDossiers
      .filter((d) => d.status === 'cleared')
      .forEach((dos) => {
        dos.items.forEach((it) => {
          if (it.productId === selectedProduct.id && it.weightKg > 0) {
            rawMovements.push({
              date: dos.date,
              invoiceNumber: dos.dossierNumber,
              typeLabel: 'ورود (ترخیص واردات — بهای تمام‌شده)',
              partyName: dos.supplierName,
              inQty: it.weightKg,
              outQty: 0,
              cartons: it.cartonCount || computeCartons(it.weightKg, selectedProduct.kgPerCarton),
              secondaryUnit: selectedProduct.secondaryUnit || 'کارتن',
              unitCostOverride: it.finalUnitCostIrr,
              isCostedInbound: true,
            });
          }
        });
      });

    // 3. Completed Subcontracting Jobs (Raw Yarn Outbound & Finished Yarn Inbound)
    subcontractJobs
      .filter((j) => j.status === 'completed')
      .forEach((job) => {
        if (job.rawProductId === selectedProduct.id && job.sentWeightKg > 0) {
          rawMovements.push({
            date: job.completionDate || job.date,
            invoiceNumber: job.jobNumber,
            typeLabel: 'خروج (ارسال پیمانکاری رنگرزی/تکمیل)',
            partyName: job.contractorName,
            inQty: 0,
            outQty: job.sentWeightKg,
            cartons: computeCartons(job.sentWeightKg, selectedProduct.kgPerCarton),
            secondaryUnit: selectedProduct.secondaryUnit || 'کارتن',
            unitCostOverride: job.rawUnitCostIrr,
          });
        }
        if (job.finishedProductId === selectedProduct.id && (job.returnedWeightKg || 0) > 0) {
          const finishedQty = job.returnedWeightKg;
          const finishedUnitCost =
            job.finishedUnitCostIrr > 0 ? job.finishedUnitCostIrr : selectedProduct.buyPrice;
          rawMovements.push({
            date: job.completionDate || job.date,
            invoiceNumber: job.jobNumber,
            typeLabel: 'ورود (تحویل کالای تکمیل‌شده پیمانکاری)',
            partyName: job.contractorName,
            inQty: finishedQty,
            outQty: 0,
            cartons: computeCartons(finishedQty, selectedProduct.kgPerCarton),
            secondaryUnit: selectedProduct.secondaryUnit || 'کارتن',
            unitCostOverride: finishedUnitCost,
            isCostedInbound: true,
          });
        }
      });

    // 4. Stocktaking Adjustment Vouchers referencing this product (direct ID or stk_* / stk_bulk_* vouchers)
    vouchers
      .filter((v) => {
        if (v.referenceId === selectedProduct.id) return true;
        if (v.referenceId && (v.referenceId.startsWith('stk_') || v.referenceId.startsWith('stk'))) {
          if (
            v.description.includes(selectedProduct.name) ||
            v.description.includes(selectedProduct.sku)
          ) {
            return true;
          }
          return v.lines.some(
            (l) =>
              l.accountCode === '10501' &&
              (l.description.includes(selectedProduct.name) ||
                l.description.includes(selectedProduct.sku))
          );
        }
        return false;
      })
      .forEach((v) => {
        const matchingLines = v.lines.filter(
          (l) =>
            l.accountCode === '10501' &&
            (v.referenceId === selectedProduct.id ||
              l.description.includes(selectedProduct.name) ||
              l.description.includes(selectedProduct.sku) ||
              v.lines.filter((x) => x.accountCode === '10501').length === 1)
        );
        matchingLines.forEach((invLine) => {
          if (selectedProduct.buyPrice <= 0) return;
          const amt = invLine.debit > 0 ? invLine.debit : invLine.credit;
          const estQty = Number((amt / selectedProduct.buyPrice).toFixed(2));
          if (estQty <= 0) return;
          const isSurplus = invLine.debit > 0;
          rawMovements.push({
            date: v.date,
            invoiceNumber: `سند #${v.voucherNumber}`,
            typeLabel: isSurplus ? 'ورود (اضافی انبارگردانی)' : 'خروج (کسری انبارگردانی)',
            partyName: selectedProduct.warehouse,
            inQty: isSurplus ? estQty : 0,
            outQty: isSurplus ? 0 : estQty,
            cartons: computeCartons(estQty, selectedProduct.kgPerCarton),
            secondaryUnit: selectedProduct.secondaryUnit || 'کارتن',
            unitCostOverride: selectedProduct.buyPrice,
            isCostedInbound: isSurplus,
          });
        });
      });

    rawMovements.sort((a, b) => a.date.localeCompare(b.date));

    // Reconstruct opening quantity so ending running quantity reconciles with current stock
    const netDelta = rawMovements.reduce((s, m) => s + m.inQty - m.outQty, 0);
    const openingQty = Math.max(0, Number((selectedProduct.stock - netDelta).toFixed(2)));
    let runningQty = openingQty;
    let avgUnitCost = selectedProduct.buyPrice;
    let runningValue = Math.round(runningQty * avgUnitCost);

    const ledger: {
      date: string;
      invoiceNumber: string;
      typeLabel: string;
      partyName: string;
      inQty: number;
      inRate: number;
      inTotal: number;
      outQty: number;
      outRate: number;
      outTotal: number;
      balQty: number;
      avgRate: number;
      balValue: number;
      cartons?: number;
      secondaryUnit?: string;
    }[] = [];

    if (openingQty > 0) {
      ledger.push({
        date: 'اول دوره',
        invoiceNumber: 'OPEN',
        typeLabel: 'موجودی اول دوره انبار',
        partyName: selectedProduct.warehouse,
        inQty: openingQty,
        inRate: avgUnitCost,
        inTotal: runningValue,
        outQty: 0,
        outRate: 0,
        outTotal: 0,
        balQty: runningQty,
        avgRate: avgUnitCost,
        balValue: runningValue,
        cartons: computeCartons(openingQty, selectedProduct.kgPerCarton),
        secondaryUnit: selectedProduct.secondaryUnit || 'کارتن',
      });
    }

    for (const m of rawMovements) {
      let inRate = 0;
      let inTotal = 0;
      let outRate = 0;
      let outTotal = 0;

      if (m.inQty > 0) {
        inRate =
          m.isCostedInbound && m.unitCostOverride !== undefined
            ? m.unitCostOverride
            : avgUnitCost;
        inTotal = Math.round(m.inQty * inRate);
        runningQty = Number((runningQty + m.inQty).toFixed(2));
        runningValue += inTotal;
        avgUnitCost = runningQty > 0 ? Math.round(runningValue / runningQty) : avgUnitCost;
      } else if (m.outQty > 0) {
        outRate = m.unitCostOverride ?? avgUnitCost;
        outTotal =
          m.outQty >= runningQty - 0.0001
            ? runningValue
            : Math.min(runningValue, Math.round(m.outQty * outRate));
        runningQty = Math.max(0, Number((runningQty - m.outQty).toFixed(2)));
        runningValue = runningQty <= 0 ? 0 : Math.max(0, runningValue - outTotal);
        if (runningQty > 0) {
          avgUnitCost = Math.round(runningValue / runningQty);
        }
      }

      ledger.push({
        date: m.date,
        invoiceNumber: m.invoiceNumber,
        typeLabel: m.typeLabel,
        partyName: m.partyName,
        inQty: m.inQty,
        inRate,
        inTotal,
        outQty: m.outQty,
        outRate,
        outTotal,
        balQty: runningQty,
        avgRate: avgUnitCost,
        balValue: runningValue,
        cartons: m.cartons,
        secondaryUnit: m.secondaryUnit,
      });
    }

    return ledger;
  }, [selectedProduct, invoices, importDossiers, subcontractJobs, vouchers]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('نام نخ یا کالا را وارد کنید.');
      return;
    }

    const payload = {
      name: name.trim(),
      category: category.trim() || YARN_CATEGORIES[0],
      warehouse: warehouse.trim() || YARN_WAREHOUSES[0],
      unit: itemUnit.trim() || 'کیلوگرم',
      secondaryUnit: secondaryUnit.trim() || undefined,
      kgPerCarton: kgPerCarton > 0 ? kgPerCarton : undefined,
      bobbinUnit: bobbinUnit.trim() || undefined,
      bobbinsPerCarton: bobbinsPerCarton > 0 ? bobbinsPerCarton : undefined,
      yarnCount: yarnCount.trim() || undefined,
      lotNumber: lotNumber.trim() || undefined,
      originCountry: originCountry.trim() || undefined,
      buyPrice,
      sellPrice,
      stock: Math.round(Math.max(0, stock) * 100) / 100,
      reorderPoint: Math.max(0, reorderPoint),
      vatExempt,
    };

    const extraMeta: ProductApexMeta = {
      barcode: barcode.trim() || generateSmartBarcode(sku.trim() || name.trim()),
      binLocation: binLocation.trim() || undefined,
      maxStock: Math.max(reorderPoint, maxStock),
      wholesalePrice: Math.max(0, Math.round(wholesalePrice)),
      partnerPrice: Math.max(0, Math.round(partnerPrice)),
      factoryPrice: Math.max(0, Math.round(factoryPrice)),
    };

    if (editingProduct) {
      await updateProduct(editingProduct.id, payload);
      upsertProductMetaSynced(editingProduct.id, extraMeta);
      upsertProductMetaSynced(editingProduct.sku, extraMeta);
      setEditingProduct(null);
      setShowForm(false);
      return;
    }

    if (!sku.trim()) {
      showToast('کد کالا / SKU نخ را وارد کنید.');
      return;
    }
    const upperSku = sku.trim().toUpperCase();
    await addProduct({
      sku: upperSku,
      ...payload,
    });
    upsertProductMetaSynced(upperSku, extraMeta);
    setShowForm(false);
  };

  const handleBulkImportProducts = async () => {
    if (parsedImportRows.length === 0 || importingBulk) return;
    setImportingBulk(true);
    try {
      let imported = 0;
      for (const row of parsedImportRows) {
        await addProduct({
          sku: row.sku,
          name: row.name,
          category: row.category,
          warehouse: row.warehouse,
          unit: 'کیلوگرم',
          secondaryUnit: 'کارتن',
          kgPerCarton: row.kgPerCarton,
          bobbinUnit: 'بوبین',
          bobbinsPerCarton: 6,
          yarnCount: row.yarnCount,
          buyPrice: row.buyPrice,
          sellPrice: row.sellPrice,
          stock: row.stock,
          reorderPoint: row.reorderPoint,
          vatExempt: false,
        });
        if (row.barcode) {
          upsertProductMetaSynced(row.sku, { barcode: row.barcode });
        }
        imported++;
      }
      showToast(`${toPersianDigits(imported)} قلم کالا با موفقیت از فایل اکسل/CSV وارد انبار شد.`);
      setCsvInput('');
      setShowImportModal(false);
    } finally {
      setImportingBulk(false);
    }
  };

  // Stocktake calculation supporting direct kg OR carton entry
  const countedQtyKg = useMemo(() => {
    if (!selectedProduct) return 0;
    if (stockEditValue === '') return selectedProduct.stock;
    const raw = Math.max(0, Number(stockEditValue) || 0);
    if (stockInputMode === 'carton' && selectedProduct.kgPerCarton && selectedProduct.kgPerCarton > 0) {
      return Math.round(raw * selectedProduct.kgPerCarton * 100) / 100;
    }
    return Math.round(raw * 100) / 100;
  }, [selectedProduct, stockEditValue, stockInputMode]);

  const diffQty = selectedProduct
    ? Math.round((countedQtyKg - selectedProduct.stock) * 100) / 100
    : 0;
  const diffValue = selectedProduct ? Math.round(Math.abs(diffQty) * selectedProduct.buyPrice) : 0;

  // Bulk stocktaking summary
  const bulkSummary = useMemo(() => {
    let changedItems = 0;
    let shortageValue = 0;
    let surplusValue = 0;
    const payload: { productId: string; countedStock: number }[] = [];
    for (const p of products) {
      const counted = bulkCounts[p.id] ?? p.stock;
      const diff = Math.round((counted - p.stock) * 100) / 100;
      if (Math.abs(diff) >= 0.01) {
        changedItems += 1;
        payload.push({ productId: p.id, countedStock: counted });
        if (diff < 0) shortageValue += Math.round(Math.abs(diff) * p.buyPrice);
        else surplusValue += Math.round(diff * p.buyPrice);
      }
    }
    return { changedItems, shortageValue, surplusValue, payload };
  }, [products, bulkCounts]);

  const handleCommitBulkStocktaking = async () => {
    await bulkStocktakingWithVoucher(bulkSummary.payload, bulkReason);
    setBulkMode(false);
  };

  const invCols = useTableColumnVisibility('inventory_main', INVENTORY_TABLE_COLUMNS, true);

  const filteredTotals = useMemo(() => {
    let totalKg = 0;
    let totalValue = 0;
    let totalCartons = 0;
    let belowMin = 0;
    for (const p of filtered) {
      totalKg += p.stock;
      totalValue += mulQtyByIrr(p.stock, p.buyPrice);
      totalCartons += computeCartons(p.stock, p.kgPerCarton);
      if (p.stock < p.reorderPoint) belowMin += 1;
    }
    return { totalKg, totalValue, totalCartons, belowMin };
  }, [filtered]);

  const formCartonPreview = computeCartons(stock, kgPerCarton);
  const formBobbinPreview = computeBobbins(stock, kgPerCarton, bobbinsPerCarton);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            انبارداری چندواحدی نخ نساجی، کاردکس و انبارگردانی (F6)
          </h1>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-2">
            <span>{toPersianDigits(products.length)} نوع نخ</span>
            <span>·</span>
            <span>
              کل موجودی وزنی:{' '}
              <strong className="font-code tabular-nums text-slate-800 dark:text-slate-200">
                {formatWeight(inventoryStats.totalKg)} کیلوگرم
              </strong>
            </span>
            <span>·</span>
            <span>
              معادل:{' '}
              <strong className="font-code tabular-nums text-teal-800 dark:text-teal-400">
                {formatWeight(inventoryStats.totalCartons)} کارتن/عدل
              </strong>
            </span>
            <span>·</span>
            <span>
              ارزش کل موجودی (بهای تمام‌شده):{' '}
              <strong className="font-code tabular-nums text-slate-800 dark:text-slate-200">
                {formatMoney(inventoryStats.totalValue, unit)}
              </strong>
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TableDensityToggle variant="segmented" rowCount={products.length} />
          <TableColumnCustomizer
            columns={INVENTORY_TABLE_COLUMNS}
            isVisible={invCols.isVisible}
            onToggleColumn={invCols.toggleColumn}
            stickyPrimary={invCols.stickyPrimary}
            onToggleStickyPrimary={invCols.toggleStickyPrimary}
            onReset={invCols.resetColumns}
            hiddenCount={invCols.hiddenCount}
          />
          <button
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <span>ورود گروهی اکسل</span>
          </button>
          <button
            onClick={() => (bulkMode ? setBulkMode(false) : enterBulkMode())}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border whitespace-nowrap ${
              bulkMode
                ? 'bg-amber-600 text-white border-amber-600'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <CheckSquare className="w-4 h-4" />
            <span>{bulkMode ? 'خروج از انبارگردانی' : 'انبارگردانی گروهی'}</span>
          </button>
          <button
            onClick={() => setShowPriceListBuilder(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/60 whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>لیست قیمت رسمی</span>
          </button>
          <button
            onClick={() => setShowPriceModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <Percent className="w-4 h-4" />
            <span>تغییر گروهی نرخ</span>
          </button>
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>معرفی کالای جدید</span>
          </button>
        </div>
      </div>

      {/* Inventory Workspace Mode Switcher: Catalog vs Smart Reorder Alert Dashboard */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setInventoryMode('catalog')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              inventoryMode === 'catalog'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>لیست کالاها و کاردکس ({toPersianDigits(products.length)})</span>
          </button>
          <button
            type="button"
            onClick={() => setInventoryMode('reorder')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              inventoryMode === 'reorder'
                ? 'bg-white dark:bg-slate-800 text-rose-700 dark:text-rose-400 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>
              هشدار هوشمند موجودی ({toPersianDigits(products.filter((p) => p.stock <= p.reorderPoint).length)})
            </span>
          </button>
        </div>
        <div className="text-xs text-slate-500">
          {inventoryMode === 'reorder'
            ? 'پیشنهاد خودکار خرید مجدد کالاها بر اساس نقطه سفارش و سرعت مصرف'
            : 'مدیریت موجودی چندواحدی، انبارگردانی، کاردکس و انتقال بین انبارها'}
        </div>
      </div>

      {inventoryMode === 'reorder' ? (
        <SmartReorderDashboard
          onOpenProductKardex={(p) => {
            setSelectedProductId(p.id);
            setPanelTab('kardex');
            setInventoryMode('catalog');
          }}
        />
      ) : (
        <>
      {/* Global Fuzzy Search Bar for Textile Yarn Inventory */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-end gap-3">
          <div className="flex-1">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              جستجوی هوشمند فازی نخ (کد SKU، نوع نخ، نمره/دنیر، شماره لات رنگرزی، کشور مبدأ یا انبار)
            </label>
            <FuzzyTableSearch
              options={productSearchOptions}
              query={search}
              onQueryChange={setSearch}
              totalCount={warehouseScopedProducts.length}
              matchedCount={filtered.length}
              entityLabel="نخ"
              onSelect={(opt) => {
                const found = products.find((p) => p.id === opt.id);
                if (found) {
                  setSelectedProductId(found.id);
                  setStockInputMode('kg');
                  setStockEditValue(String(found.stock));
                  setPanelTab('stocktake');
                  setTimeout(() => stockInputRef.current?.focus(), 60);
                }
              }}
              placeholder="مثلاً DTY، لات CN-2026، اسپاندکس، هند یا کد نخ را تایپ کنید..."
              emptyText="نخ یا کالایی منطبق با جستجوی شما یافت نشد."
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <button
              onClick={() => setWarehouseFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                warehouseFilter === 'all'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              همه انبارها
            </button>
            {warehouses.map((w) => (
              <button
                key={w}
                onClick={() => setWarehouseFilter(w)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                  warehouseFilter === w
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {w}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bulk Stocktaking Banner */}
      {bulkMode && (
        <div className="bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
          <div className="space-y-1">
            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span>حالت انبارگردانی و اصلاح گروهی وزن (کیلوگرم) فعال است</span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              وزن شمارش‌شده باسکول (کیلوگرم — حتی با اعشار مثل ۲۴۸.۵) را مستقیم در جدول وارد کنید. سند تجمیعی کسری/اضافی به‌صورت ریالی دقیق صادر می‌شود.
            </p>
            <div className="flex flex-wrap gap-3 pt-1 font-code">
              <span>اقلام تغییریافته: <strong>{toPersianDigits(bulkSummary.changedItems)}</strong></span>
              <span className="text-rose-700 dark:text-rose-400">
                جمع کسری: <strong>{formatMoney(bulkSummary.shortageValue, unit)}</strong>
              </span>
              <span className="text-emerald-700 dark:text-emerald-400">
                جمع اضافی: <strong>{formatMoney(bulkSummary.surplusValue, unit)}</strong>
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={bulkReason}
              onChange={(e) => setBulkReason(e.target.value)}
              placeholder="شرح سند انبارگردانی..."
              className="w-56 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <button
              onClick={handleCommitBulkStocktaking}
              disabled={bulkSummary.changedItems === 0}
              className="px-4 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
            >
              ثبت انبارگردانی و صدور سند تعدیل
            </button>
          </div>
        </div>
      )}

      {/* Authentic Holoo Apex 9.6 Product Entry Form (4-Tab Classic Layout) */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border-2 border-teal-700/25 dark:border-teal-800/70 rounded-xl overflow-hidden shadow-sm"
        >
          {/* Holoo 9.6 Form Title Bar */}
          <div className="px-5 py-3 bg-slate-800 dark:bg-slate-950 text-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Layers className="w-4 h-4 text-teal-400" />
              <span className="font-bold text-sm">
                {editingProduct
                  ? `ویرایش کارت کالا — ${editingProduct.sku}`
                  : 'فرم معرفی کالا و انبار — هلو اپکس ۹.۶'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setEditingProduct(null);
              }}
              className="p-1 text-slate-300 hover:bg-slate-700 rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Holoo 9.6 Product Card Section Tabs */}
          <div className="px-5 pt-3 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1 text-xs">
            {(
              [
                { id: 'main', label: '۱. مشخصات اصلی، گروه و بارکد' },
                { id: 'units', label: '۲. واحدهای چندگانه (کیلو/کارتن/بوبین)' },
                { id: 'pricing', label: '۳. قیمت‌گذاری ۴ سطحی و حاشیه سود' },
                { id: 'stock', label: '۴. کنترل موجودی و مالیات' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFormTab(t.id)}
                className={`px-3.5 py-2 rounded-t-lg font-semibold border border-b-0 transition-colors ${
                  formTab === t.id
                    ? 'bg-white dark:bg-slate-900 text-teal-800 dark:text-teal-300 border-slate-200 dark:border-slate-800'
                    : 'bg-transparent border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="p-5 space-y-4 text-xs">
            {formTab === 'main' && (
              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-500">کد کالا / SKU</label>
                    {!editingProduct && (
                      <button
                        type="button"
                        onClick={() => setSku(generateSmartSku(category, products))}
                        className="text-[10.5px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                      >
                        تولید کد
                      </button>
                    )}
                  </div>
                  <input
                    value={sku}
                    disabled={!!editingProduct}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="YRN-DTY-300"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-500">بارکد کالا (EAN-13 / اسکنر)</label>
                    <button
                      type="button"
                      onClick={() => setBarcode(generateSmartBarcode(sku || 'YRN'))}
                      className="text-[10.5px] font-semibold text-teal-700 dark:text-teal-400 hover:underline"
                    >
                      تولید بارکد
                    </button>
                  </div>
                  <input
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    dir="ltr"
                    placeholder="6260000000001"
                    className="w-full px-3 py-2 font-code text-left rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-slate-500 mb-1">نام کامل کالا / نخ نساجی *</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="نام کامل نخ یا کالا را وارد کنید"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <div className="mt-1 text-[10px] text-slate-400">عنوان دقیق جهت نمایش در فاکتور و انبار</div>
                </div>

                <div>
                  <label className="block text-slate-500 mb-1">گروه اصلی کالا</label>
                  <input
                    list="yarn-categories-list"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="انتخاب یا تایپ گروه کالا"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <datalist id="yarn-categories-list">
                    {YARN_CATEGORIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">انبار پیش‌فرض</label>
                  <input
                    list="yarn-warehouses-list"
                    value={warehouse}
                    onChange={(e) => setWarehouse(e.target.value)}
                    placeholder="انتخاب یا ورود نام انبار"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <datalist id="yarn-warehouses-list">
                    {YARN_WAREHOUSES.map((w) => (
                      <option key={w} value={w} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">محل قفسه / ردیف انبار (Bin)</label>
                  <input
                    value={binLocation}
                    onChange={(e) => setBinLocation(e.target.value)}
                    placeholder="ورود شماره ردیف یا قفسه انبار"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">کشور مبدأ واردات</label>
                  <input
                    list="yarn-origins-list"
                    value={originCountry}
                    onChange={(e) => setOriginCountry(e.target.value)}
                    placeholder="انتخاب یا ورود کشور تولیدکننده"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                  <datalist id="yarn-origins-list">
                    {ORIGIN_COUNTRIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">نمره / دنیر نخ (Count/Denier)</label>
                  <input
                    value={yarnCount}
                    onChange={(e) => setYarnCount(e.target.value)}
                    placeholder="ورود نمره یا دنیر نخ"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">شماره لات رنگرزی / پارت</label>
                  <input
                    value={lotNumber}
                    onChange={(e) => setLotNumber(e.target.value)}
                    placeholder="ورود کد لات یا پارت تولید"
                    className="w-full px-3 py-2 font-code rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
            )}

            {formTab === 'units' && (
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  تنظیمات چندواحدی هلو ۹.۶ (تبدیل خودکار کارتن/عدل ↔ کیلوگرم باسکول ↔ بوبین/دوک)
                </div>
                <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-1">واحد مبنای انبار (وزن)</label>
                    <input
                      value={itemUnit}
                      onChange={(e) => setItemUnit(e.target.value)}
                      placeholder="کیلوگرم / متر / عدد"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    <div className="mt-1 text-[10px] text-slate-400">واحد پایه ثبت موجودی</div>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">واحد بسته‌بندی (دوم)</label>
                    <select
                      value={secondaryUnit}
                      onChange={(e) => setSecondaryUnit(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="کارتن">کارتن</option>
                      <option value="عدل">عدل (کیسه)</option>
                      <option value="پالت">پالت</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">وزن هر {secondaryUnit} (کیلوگرم)</label>
                    <MoneyInput
                      allowDecimal
                      value={kgPerCarton}
                      onValueChange={(n) => setKgPerCarton(n)}
                      placeholder={`وزن خالص هر ${secondaryUnit}`}
                      unitLabel={itemUnit || 'کیلوگرم'}
                      hint="مبنای تبدیل خودکار بسته به وزن"
                      className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">واحد شمارش (سوم)</label>
                    <select
                      value={bobbinUnit}
                      onChange={(e) => setBobbinUnit(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="بوبین">بوبین</option>
                      <option value="دوک">دوک</option>
                      <option value="کون">کون</option>
                      <option value="مخروط">مخروط</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">تعداد {bobbinUnit} در هر {secondaryUnit}</label>
                    <MoneyInput
                      value={bobbinsPerCarton}
                      onValueChange={(n) => setBobbinsPerCarton(Math.max(0, Math.round(n)))}
                      placeholder={`تعداد ${bobbinUnit} در بسته`}
                      unitLabel={bobbinUnit}
                      hint="جهت شمارش دوک / بوبین در فاکتور"
                      className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>
                {formCartonPreview > 0 && (
                  <div className="pt-2 text-teal-800 dark:text-teal-300 font-code">
                    پیش‌نمایش موجودی فعلی: {formatWeight(stock)} {itemUnit || 'کیلوگرم'} = {formatWeight(formCartonPreview)} {secondaryUnit}
                    {formBobbinPreview > 0 ? ` = ${formatNumber(formBobbinPreview)} ${bobbinUnit}` : ''}
                  </div>
                )}
              </div>
            )}

            {formTab === 'pricing' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-teal-50/60 dark:bg-teal-950/30 border border-teal-200/80 dark:border-teal-900">
                  <div className="flex items-center gap-1.5 font-semibold text-teal-900 dark:text-teal-200">
                    <Calculator className="w-4 h-4 text-teal-600" />
                    <span>ماشین‌حساب هوشمند قیمت‌گذاری ۴ سطحی هلو ۹.۶:</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[12, 18, 22, 28].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => applySmartPricingMargin(pct)}
                        className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 font-semibold hover:bg-teal-100 dark:hover:bg-teal-950"
                      >
                        حاشیه سود +{toPersianDigits(pct)}٪
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-slate-500 mb-1">بهای خرید هر {itemUnit || 'کیلوگرم'}</label>
                    <MoneyInput
                      value={buyPrice}
                      onValueChange={(n) => setBuyPrice(n)}
                      placeholder="ورود قیمت خرید واحد"
                      unitLabel="ریال"
                      hint="مبنای محاسبه سود و موجودی"
                      className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-teal-700 dark:text-teal-400 font-semibold mb-1">
                      نرخ ۱ — فروش نقدی / پایه
                    </label>
                    <MoneyInput
                      value={sellPrice}
                      onValueChange={(n) => setSellPrice(n)}
                      placeholder="ورود قیمت فروش پایه"
                      unitLabel="ریال"
                      className="py-2 rounded-lg border border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-950"
                    />
                    <div className="text-[10.5px] text-emerald-700 dark:text-emerald-400 mt-0.5 font-code">
                      سود: {sellPrice > 0 ? toPersianDigits((((sellPrice - buyPrice) / sellPrice) * 100).toFixed(1)) : '۰'}٪
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">نرخ ۲ — عمده‌فروشی</label>
                    <MoneyInput
                      value={wholesalePrice}
                      onValueChange={(n) => setWholesalePrice(n)}
                      placeholder="قیمت فروش عمده"
                      unitLabel="ریال"
                      hint="برای خریداران عمده"
                      className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">نرخ ۳ — همکار</label>
                    <MoneyInput
                      value={partnerPrice}
                      onValueChange={(n) => setPartnerPrice(n)}
                      placeholder="قیمت فروش همکار"
                      unitLabel="ریال"
                      hint="ویژه همکاران صنفی"
                      className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-500 mb-1">نرخ ۴ — کارخانه / تیراژ</label>
                    <MoneyInput
                      value={factoryPrice}
                      onValueChange={(n) => setFactoryPrice(n)}
                      placeholder="قیمت فروش کارخانه‌ای"
                      unitLabel="ریال"
                      hint="سفارش‌های تناژ بالا"
                      className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                    />
                  </div>
                </div>
              </div>
            )}

            {formTab === 'stock' && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-slate-500 mb-1">موجودی فعلی</label>
                  <MoneyInput
                    allowDecimal
                    value={stock}
                    onValueChange={(n) => setStock(n)}
                    placeholder="ورود مقدار موجودی فعلی"
                    unitLabel={itemUnit || 'کیلوگرم'}
                    hint="موجودی اولیه یا فعلی انبار به واحد مبنا"
                    className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">نقطه سفارش / حداقل موجودی</label>
                  <MoneyInput
                    allowDecimal
                    value={reorderPoint}
                    onValueChange={(n) => setReorderPoint(n)}
                    placeholder="حداقل موجودی هشدار"
                    unitLabel={itemUnit || 'کیلوگرم'}
                    hint="کمتر از این مقدار هشدار سفارش می‌دهد"
                    className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">حداکثر ظرفیت موجودی</label>
                  <MoneyInput
                    allowDecimal
                    value={maxStock}
                    onValueChange={(n) => setMaxStock(n)}
                    placeholder="سقف ظرفیت نگهداری"
                    unitLabel={itemUnit || 'کیلوگرم'}
                    hint="سقف مجاز انبار برای این کالا"
                    className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={vatExempt}
                      onChange={(e) => setVatExempt(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    معاف از مالیات ارزش افزوده (۱۰٪)
                  </label>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="text-[11px] text-slate-500 font-code">
                بارکد: {barcode || '—'} · فروش پایه: {formatMoney(sellPrice, unit)}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingProduct(null);
                  }}
                  className="px-4 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  {editingProduct ? 'ذخیره تغییرات کالا' : 'ثبت کالا در انبار (هلو ۹.۶)'}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <TableFocusWrapper
          tableKey="inventory"
          title="لیست کالاها و موجودی انبار"
          subtitle={`${toPersianDigits(filtered.length)} قلم کالا`}
          disableResize={catalogViewMode === 'cards'}
          className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
          toolbarExtra={
            <div className="flex items-center gap-1.5">
              {pinnedProducts.pinnedCount > 0 && (
                <button
                  type="button"
                  onClick={pinnedProducts.clearPinned}
                  title="برداشتن سنجاق همه کالاها"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 whitespace-nowrap cursor-pointer"
                >
                  <Pin className="w-3 h-3 fill-amber-500" />
                  <span>{toPersianDigits(pinnedProducts.pinnedCount)}</span>
                  <X className="w-3 h-3 opacity-70" />
                </button>
              )}
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setPersistedCatalogViewMode('table')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    catalogViewMode === 'table'
                      ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5 shrink-0" />
                  <span>جدول</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPersistedCatalogViewMode('cards')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    catalogViewMode === 'cards'
                      ? 'bg-white dark:bg-slate-800 text-teal-800 dark:text-teal-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                  <span>کارتی</span>
                </button>
              </div>
            </div>
          }
        >
          {catalogViewMode === 'cards' ? (
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-3.5 max-h-[600px] overflow-y-auto">
              {filtered.map((p) => {
                const isBelowMin = p.stock < p.reorderPoint;
                const low = p.stock <= p.reorderPoint;
                const cartons = computeCartons(p.stock, p.kgPerCarton);
                const bobbins = computeBobbins(p.stock, p.kgPerCarton, p.bobbinsPerCarton);
                const intel = inventoryIntel.get(p.id);
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      setSelectedProductId(p.id);
                      setStockInputMode('kg');
                      setStockEditValue(String(p.stock));
                    }}
                    className={`flex flex-col justify-between gap-3 p-4 rounded-xl border cursor-pointer transition-colors ${
                      selectedProduct?.id === p.id
                        ? 'border-teal-500 dark:border-teal-600 bg-teal-50/50 dark:bg-teal-950/30'
                        : isBelowMin
                          ? 'border-rose-300 dark:border-rose-900/70 bg-rose-50/40 dark:bg-rose-950/20 hover:border-rose-400'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-code">
                            {isBelowMin && (
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                            )}
                            <span className="font-semibold text-teal-800 dark:text-teal-400">{p.sku}</span>
                            {p.lotNumber && (
                              <>
                                <span className="text-slate-300 dark:text-slate-700">·</span>
                                <span className="text-slate-500">لات {p.lotNumber}</span>
                              </>
                            )}
                          </div>
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate mt-0.5">
                            {p.name}
                          </h3>
                        </div>
                        <InlineSparkline
                          values={productSparklines.get(p.id) || []}
                          unitSuffix={p.unit}
                          width={56}
                          height={20}
                        />
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>{p.warehouse}</span>
                        {p.yarnCount && (
                          <>
                            <span>·</span>
                            <span className="font-code">نمره {p.yarnCount}</span>
                          </>
                        )}
                        {p.originCountry && (
                          <>
                            <span>·</span>
                            <span>مبدأ: {p.originCountry}</span>
                          </>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
                        <div>
                          <div className="text-[10.5px] text-slate-500">نرخ خرید / فروش</div>
                          <div className="text-xs font-code tabular-nums text-slate-600 dark:text-slate-400 mt-0.5">
                            {formatMoney(p.buyPrice, unit, false)}
                          </div>
                          <div className="text-xs font-code tabular-nums font-bold text-slate-900 dark:text-white">
                            {formatMoney(p.sellPrice, unit, false)}
                          </div>
                        </div>
                        <div className="text-left">
                          <div className="text-[10.5px] text-slate-500">موجودی چندواحدی</div>
                          <div
                            className={`text-sm font-code tabular-nums font-bold mt-0.5 ${
                              isBelowMin
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {formatWeight(p.stock)} {p.unit}
                          </div>
                          {cartons > 0 && (
                            <div className="text-[10.5px] text-slate-500 font-code">
                              {formatWeight(cartons)} {p.secondaryUnit || 'کارتن'}
                              {bobbins > 0 ? ` · ${formatNumber(bobbins)} ${p.bobbinUnit || 'بوبین'}` : ''}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className="pt-2.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span
                        className={
                          low || intel?.status === 'critical'
                            ? 'text-rose-700 dark:text-rose-400 font-semibold'
                            : intel?.status === 'reorder'
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-emerald-700 dark:text-emerald-400 font-medium'
                        }
                      >
                        {low
                          ? 'نیاز به سفارش فوری'
                          : intel
                            ? `حاشیه سود ${toPersianDigits(intel.grossMarginPct)}٪`
                            : 'موجودی عادی'}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setBarcodeProduct(p)}
                          title="چاپ لیبل بارکد کالا"
                          className="p-1 rounded text-slate-500 hover:text-indigo-700 dark:hover:text-indigo-400 cursor-pointer"
                        >
                          <Barcode className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          title="ویرایش مشخصات، واحدها و قیمت نخ"
                          className="p-1 rounded text-slate-500 hover:text-teal-700 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProduct(p.id)}
                          title="حذف کالا"
                          className="p-1 rounded text-slate-500 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
              {filtered.length === 0 && (
                <div className="col-span-full py-10 text-center text-xs text-slate-500">
                  نخ یا کالایی مطابق جستجوی شما یافت نشد.
                </div>
              )}
            </div>
          ) : (
          <div
            ref={productVirtualList.containerRef}
            className="overflow-auto max-h-[600px]"
          >
            <table className="w-full text-right text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950">
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className={`py-3 px-4 ${invCols.stickyPrimary ? 'apex-sticky-col' : ''}`}>کد / لات</th>
                  <th className="py-3 px-4">مشخصات نخ و انبار</th>
                  {invCols.isVisible('buyPrice') && <th className="py-3 px-4 text-left">نرخ خرید (کیلو)</th>}
                  {invCols.isVisible('sellPrice') && <th className="py-3 px-4 text-left">نرخ فروش (کیلو)</th>}
                  {invCols.isVisible('stock') && <th className="py-3 px-4 text-left">موجودی چندواحدی</th>}
                  {invCols.isVisible('status') && (
                    bulkMode ? (
                      <th className="py-3 px-4 text-left">شمارش باسکول (کیلو)</th>
                    ) : (
                      <th className="py-3 px-4">وضعیت</th>
                    )
                  )}
                  <th className="py-3 px-3">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {productVirtualList.topPadding > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={invCols.visibleCount} style={{ height: productVirtualList.topPadding, padding: 0, border: 0 }} />
                  </tr>
                )}
                {filtered
                  .slice(productVirtualList.visibleStart, productVirtualList.visibleEnd)
                  .map((p, sliceIdx) => {
                  const absIdx = productVirtualList.visibleStart + sliceIdx;
                  if (productVirtualList.isRowDeferred(absIdx)) {
                    return (
                      <tr
                        key={p.id}
                        aria-hidden="true"
                        style={{ height: productVirtualList.rowHeight }}
                        className="bg-slate-50/35 dark:bg-slate-900/35"
                      >
                        <td colSpan={invCols.visibleCount} className="px-4 py-2">
                          <div className="flex items-center justify-between gap-4">
                            <div className="h-3 w-20 rounded bg-slate-200/70 dark:bg-slate-800" />
                            <div className="h-3 flex-1 max-w-xs rounded bg-slate-200/60 dark:bg-slate-800/75" />
                            <div className="h-3 w-24 rounded bg-slate-200/60 dark:bg-slate-800/70" />
                            <div className="h-3 w-20 rounded bg-slate-200/70 dark:bg-slate-800" />
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  const isBelowMin = p.stock < p.reorderPoint;
                  const low = p.stock <= p.reorderPoint;
                  const counted = bulkCounts[p.id] ?? p.stock;
                  const rowDiff = Math.round((counted - p.stock) * 100) / 100;
                  const cartons = computeCartons(p.stock, p.kgPerCarton);
                  const bobbins = computeBobbins(p.stock, p.kgPerCarton, p.bobbinsPerCarton);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => {
                        setSelectedProductId(p.id);
                        setStockInputMode('kg');
                        setStockEditValue(String(p.stock));
                      }}
                      className={`cursor-pointer transition-colors ${
                        selectedProduct?.id === p.id
                          ? 'bg-teal-50/70 dark:bg-teal-950/30'
                          : isBelowMin
                            ? 'bg-rose-50/55 dark:bg-rose-950/20 hover:bg-rose-50/90 dark:hover:bg-rose-950/35'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td
                        className={`py-3 px-4 font-code ${
                          invCols.stickyPrimary ? 'apex-sticky-col' : ''
                        } ${isBelowMin ? 'border-r-2 border-r-rose-400/80' : ''}`}
                      >
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              pinnedProducts.togglePin(p.id);
                            }}
                            title={
                              pinnedProducts.isPinned(p.id)
                                ? 'برداشتن سنجاق از بالای لیست'
                                : 'سنجاق کردن کالا در بالای لیست'
                            }
                            className={`p-0.5 rounded transition-colors cursor-pointer shrink-0 ${
                              pinnedProducts.isPinned(p.id)
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-300 dark:text-slate-700 hover:text-amber-600'
                            }`}
                          >
                            <Pin
                              className={`w-3 h-3 ${
                                pinnedProducts.isPinned(p.id) ? 'fill-amber-500' : ''
                              }`}
                            />
                          </button>
                          {isBelowMin && (
                            <span
                              title={`هشدار کسری موجودی: کمتر از حداقل تعریف‌شده (${formatWeight(p.reorderPoint)} ${p.unit})`}
                              className="inline-flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0"
                            >
                              <AlertTriangle className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span className="font-semibold text-teal-800 dark:text-teal-400">{p.sku}</span>
                        </div>
                        {p.lotNumber && (
                          <div className="text-[10.5px] text-slate-500 mt-0.5">لات {p.lotNumber}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white min-w-0">
                            <span className="truncate">{p.name}</span>
                            {isBelowMin && (
                              <span
                                title={`موجودی کمتر از حداقل مجاز (${formatWeight(p.reorderPoint)} ${p.unit})`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100/90 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/70 shrink-0"
                              >
                                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                <span>کمتر از حداقل</span>
                              </span>
                            )}
                          </div>
                          <InlineSparkline
                            values={productSparklines.get(p.id) || []}
                            unitSuffix={p.unit}
                            width={54}
                            height={18}
                          />
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-1.5">
                          <span>{p.warehouse}</span>
                          {p.yarnCount && (
                            <>
                              <span>·</span>
                              <span className="font-code">نمره {p.yarnCount}</span>
                            </>
                          )}
                          {p.originCountry && (
                            <>
                              <span>·</span>
                              <span>مبدأ: {p.originCountry}</span>
                            </>
                          )}
                        </div>
                      </td>
                      {invCols.isVisible('buyPrice') && (
                        <td className="py-3 px-4 text-left font-code tabular-nums text-slate-600 dark:text-slate-300">
                          {formatMoney(p.buyPrice, unit, false)}
                        </td>
                      )}
                      {invCols.isVisible('sellPrice') && (
                        <td className="py-3 px-4 text-left font-code tabular-nums font-medium text-slate-900 dark:text-white">
                          {formatMoney(p.sellPrice, unit, false)}
                        </td>
                      )}
                      {invCols.isVisible('stock') && (
                        <td className="py-3 px-4 text-left font-code tabular-nums">
                          <div
                            className={`inline-flex items-center justify-end gap-1 font-bold ${
                              isBelowMin
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {isBelowMin && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                            <span>
                              {formatWeight(p.stock)} {p.unit}
                            </span>
                          </div>
                          {isBelowMin && (
                            <div className="text-[10px] text-rose-600/90 dark:text-rose-400/90 mt-0.5">
                              حداقل مجاز: {formatWeight(p.reorderPoint)} {p.unit}
                            </div>
                          )}
                          {cartons > 0 && (
                            <div className="text-[10.5px] text-slate-500 mt-0.5">
                              {formatWeight(cartons)} {p.secondaryUnit || 'کارتن'}
                              {bobbins > 0
                                ? ` · ${formatNumber(bobbins)} ${p.bobbinUnit || 'بوبین'}`
                                : ''}
                            </div>
                          )}
                        </td>
                      )}
                      {invCols.isVisible('status') && (bulkMode ? (
                        <td
                          className="py-2.5 px-4 text-left"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-end gap-2">
                            <MoneyInput
                              allowDecimal
                              value={counted}
                              onValueChange={(n) =>
                                setBulkCounts((prev) => ({
                                  ...prev,
                                  [p.id]: Math.max(0, n),
                                }))
                              }
                              placeholder="شمارش"
                              unitLabel={p.unit || 'کیلوگرم'}
                              wrapperClassName="w-32"
                              className="py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                            {Math.abs(rowDiff) >= 0.01 && (
                              <span
                                className={`font-code text-[11px] font-bold ${
                                  rowDiff < 0
                                    ? 'text-rose-700 dark:text-rose-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {rowDiff > 0 ? `+${formatWeight(rowDiff)}` : `-${formatWeight(Math.abs(rowDiff))}`}
                              </span>
                            )}
                          </div>
                        </td>
                      ) : (
                        <td className="py-3 px-4 whitespace-nowrap">
                          {(() => {
                            const intel = inventoryIntel.get(p.id);
                            return (
                              <div className="space-y-0.5">
                                <div
                                  className={
                                    low || intel?.status === 'critical'
                                      ? 'text-rose-700 dark:text-rose-400 font-semibold'
                                      : intel?.status === 'reorder'
                                        ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                        : 'text-emerald-700 dark:text-emerald-400 font-medium'
                                  }
                                >
                                  {low
                                    ? 'نیاز به سفارش فوری'
                                    : intel?.daysUntilStockout !== null &&
                                        intel?.daysUntilStockout !== undefined &&
                                        intel.daysUntilStockout <= 20
                                      ? `اتمام تا ${toPersianDigits(intel.daysUntilStockout)} روز`
                                      : 'عادی'}
                                </div>
                                {intel && (
                                  <div className="text-[10.5px] font-code text-slate-500">
                                    سود {toPersianDigits(intel.grossMarginPct)}٪
                                    {intel.suggestedReorderKg > 0
                                      ? ` · پیشنهاد +${formatWeight(intel.suggestedReorderKg)} کیلو`
                                      : ''}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                      ))}
                      <td
                        className="py-3 px-3 whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setBarcodeProduct(p)}
                            title="چاپ لیبل بارکد کالا"
                            className="p-1 rounded text-slate-500 hover:text-indigo-700 dark:hover:text-indigo-400"
                          >
                            <Barcode className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => openEdit(p)}
                            title="ویرایش مشخصات، واحدها و قیمت نخ"
                            className="p-1 rounded text-slate-500 hover:text-teal-700"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => deleteProduct(p.id)}
                            title="حذف کالا"
                            className="p-1 rounded text-slate-500 hover:text-rose-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {productVirtualList.bottomPadding > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={invCols.visibleCount} style={{ height: productVirtualList.bottomPadding, padding: 0, border: 0 }} />
                  </tr>
                )}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={invCols.visibleCount} className="py-8 text-center text-slate-500">
                      نخ یا کالایی مطابق جستجوی شما یافت نشد.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          )}
          {catalogViewMode === 'table' && productVirtualList.isVirtualized && (
            <div className="px-4 py-1.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between text-[11px] text-slate-500 font-code tabular-nums">
              <span>
                نمایش ردیف {toPersianDigits(productVirtualList.viewportStart + 1)} تا{' '}
                {toPersianDigits(Math.min(filtered.length, productVirtualList.viewportEnd))}
                {productVirtualList.bufferRowCount > 0 &&
                  ` · ${toPersianDigits(productVirtualList.bufferRowCount)} ردیف بافر پیش‌بارگذاری‌شده`}
              </span>
              <span>از {toPersianDigits(filtered.length)} قلم کالا</span>
            </div>
          )}
          <LiveTableTotalsBar
            filteredCount={filtered.length}
            totalCount={products.length}
            entityLabel="قلم کالا"
            metrics={[
              { label: 'جمع وزن فیلترشده', value: `${formatWeight(filteredTotals.totalKg)} کیلو` },
              { label: 'معادل کارتن', value: `${formatWeight(filteredTotals.totalCartons)} کارتن` },
              { label: 'ارزش کل بهای تمام‌شده', value: formatMoney(filteredTotals.totalValue, unit), tone: 'accent' },
              ...(filteredTotals.belowMin > 0
                ? [{ label: 'زیر نقطه سفارش', value: `${toPersianDigits(filteredTotals.belowMin)} قلم`, tone: 'negative' as const }]
                : []),
            ]}
          />
        </TableFocusWrapper>

        {/* Side Operations Panel: Multi-Unit Stocktaking, Warehouse Transfer & Kardex */}
        <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          {selectedProduct ? (
            <>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  {selectedProduct.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedProduct.sku} · {selectedProduct.warehouse}
                  {selectedProduct.lotNumber ? ` · لات ${selectedProduct.lotNumber}` : ''}
                </p>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-[11px]">
                  <div>
                    <div className="text-slate-500">وزن کل</div>
                    <div className="font-code font-bold text-slate-900 dark:text-white mt-0.5">
                      {formatWeight(selectedProduct.stock)} {selectedProduct.unit}
                    </div>
                  </div>
                  <div className="border-r border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500">{selectedProduct.secondaryUnit || 'کارتن'}</div>
                    <div className="font-code font-bold text-teal-700 dark:text-teal-400 mt-0.5">
                      {selectedProduct.kgPerCarton
                        ? formatWeight(computeCartons(selectedProduct.stock, selectedProduct.kgPerCarton))
                        : '—'}
                    </div>
                  </div>
                  <div className="border-r border-slate-200 dark:border-slate-800">
                    <div className="text-slate-500">{selectedProduct.bobbinUnit || 'بوبین'}</div>
                    <div className="font-code font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                      {selectedProduct.kgPerCarton && selectedProduct.bobbinsPerCarton
                        ? formatNumber(
                            computeBobbins(
                              selectedProduct.stock,
                              selectedProduct.kgPerCarton,
                              selectedProduct.bobbinsPerCarton
                            )
                          )
                        : '—'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg text-[11px]">
                {(
                  [
                    { id: 'stocktake', label: 'اصلاح موجودی / باسکول' },
                    { id: 'transfer', label: 'انتقال انبار' },
                    { id: 'kardex', label: 'کاردکس نخ' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setPanelTab(t.id)}
                    className={`flex-1 py-1.5 rounded font-medium ${
                      panelTab === t.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {panelTab === 'stocktake' && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                  <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <ClipboardCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                      <span>ثبت شمارش + سند تعدیل دوبل</span>
                    </span>
                    {selectedProduct.kgPerCarton && selectedProduct.kgPerCarton > 0 && (
                      <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded p-0.5 text-[10.5px]">
                        <button
                          type="button"
                          onClick={() => {
                            setStockInputMode('kg');
                            setStockEditValue(String(countedQtyKg));
                          }}
                          className={`px-2 py-0.5 rounded ${
                            stockInputMode === 'kg'
                              ? 'bg-teal-700 text-white font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          کیلوگرم
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStockInputMode('carton');
                            setStockEditValue(
                              String(computeCartons(countedQtyKg, selectedProduct.kgPerCarton))
                            );
                          }}
                          className={`px-2 py-0.5 rounded ${
                            stockInputMode === 'carton'
                              ? 'bg-teal-700 text-white font-semibold'
                              : 'text-slate-500'
                          }`}
                        >
                          {selectedProduct.secondaryUnit || 'کارتن'}
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      {stockInputMode === 'carton'
                        ? `تعداد ${selectedProduct.secondaryUnit || 'کارتن'} شمارش‌شده (هر واحد ${formatWeight(
                            selectedProduct.kgPerCarton ?? 0
                          )} کیلو)`
                        : `وزن شمارش‌شده باسکول (${selectedProduct.unit})`}
                    </label>
                    <MoneyInput
                      inputRef={stockInputRef}
                      allowDecimal
                      value={
                        stockEditValue !== ''
                          ? stockEditValue
                          : stockInputMode === 'carton'
                            ? computeCartons(selectedProduct.stock, selectedProduct.kgPerCarton)
                            : selectedProduct.stock
                      }
                      onValueChange={(_n, raw) => setStockEditValue(raw)}
                      placeholder={
                        stockInputMode === 'carton'
                          ? `ورود تعداد ${selectedProduct.secondaryUnit || 'کارتن'}`
                          : `ورود وزن شمارش‌شده (${selectedProduct.unit})`
                      }
                      unitLabel={
                        stockInputMode === 'carton'
                          ? selectedProduct.secondaryUnit || 'کارتن'
                          : selectedProduct.unit || 'کیلوگرم'
                      }
                      hint="موجودی واقعی شمارش‌شده را وارد کنید"
                      className="py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                    {stockInputMode === 'carton' && (
                      <div className="text-[11px] text-teal-700 dark:text-teal-400 mt-1 font-code">
                        معادل وزنی محاسبه‌شده: {formatWeight(countedQtyKg)} کیلوگرم
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">شرح سند تعدیل</label>
                    <input
                      value={stockReason}
                      onChange={(e) => setStockReason(e.target.value)}
                      placeholder="علت کسری یا اضافی انبارگردانی را بنویسید"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  {Math.abs(diffQty) >= 0.01 && (
                    <div className="text-[11px] p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      {diffQty < 0 ? (
                        <span className="text-rose-700 dark:text-rose-400">
                          کسری {formatWeight(Math.abs(diffQty))} {selectedProduct.unit} · سند
                          بدهکار «۸۰۴۰۱ کسری انبار» به مبلغ{' '}
                          <strong className="font-code">{formatMoney(diffValue, unit)}</strong>
                        </span>
                      ) : (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          اضافی {formatWeight(diffQty)} {selectedProduct.unit} · سند بستانکار
                          «۶۰۳۰۱ اضافی انبار» به مبلغ{' '}
                          <strong className="font-code">{formatMoney(diffValue, unit)}</strong>
                        </span>
                      )}
                    </div>
                  )}
                  <button
                    onClick={() =>
                      adjustProductStockWithVoucher(selectedProduct.id, countedQtyKg, stockReason)
                    }
                    className="w-full py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                  >
                    ثبت شمارش و صدور سند تعدیل انبار
                  </button>
                </div>
              )}

              {panelTab === 'transfer' && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
                  <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>حواله انتقال نخ بین انبارها</span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    انبار فعلی: <strong>{selectedProduct.warehouse}</strong>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">انبار مقصد</label>
                    <input
                      list="yarn-warehouses-list"
                      value={targetWarehouse}
                      onChange={(e) => setTargetWarehouse(e.target.value)}
                      placeholder="نام انبار مقصد..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <button
                    onClick={() => transferProductWarehouse(selectedProduct.id, targetWarehouse)}
                    className="w-full py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                  >
                    ثبت حواله انتقال به انبار مقصد
                  </button>
                </div>
              )}

              {panelTab === 'kardex' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                      کاردکس ریالی و تعدادی (میانگین موزون هلو)
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFullKardexModal(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-teal-700 hover:bg-teal-800 text-white"
                    >
                      <Maximize2 className="w-3 h-3" />
                      <span>جدول ۴بخشی هلو</span>
                    </button>
                  </div>
                  {kardexRows.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      هنوز گردش فاکتوری برای این نخ ثبت نشده است.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                      {kardexRows.slice(0, visibleKardexCount).map((kr, idx) => (
                        <div
                          key={idx}
                          className="py-2.5 text-xs flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {kr.typeLabel} · {kr.invoiceNumber}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              <span className="font-code">{toPersianDigits(kr.date)}</span> · {kr.partyName}
                            </div>
                            <div className="text-[10.5px] font-code text-slate-500 mt-0.5">
                              مانده: {formatWeight(kr.balQty)} کیلو · نرخ میانگین: {formatMoney(kr.avgRate, unit, false)}
                            </div>
                          </div>
                          <div className="font-code tabular-nums text-left shrink-0">
                            {kr.inQty > 0 ? (
                              <div className="font-bold text-emerald-700 dark:text-emerald-400">
                                +{formatWeight(kr.inQty)} کیلو
                              </div>
                            ) : (
                              <div className="font-bold text-rose-700 dark:text-rose-400">
                                -{formatWeight(kr.outQty)} کیلو
                              </div>
                            )}
                            <div className="text-[10px] text-slate-500">
                              مانده ریالی: {formatMoney(kr.balValue, unit, false)}
                            </div>
                          </div>
                        </div>
                      ))}
                      {kardexRows.length > visibleKardexCount && (
                        <div className="pt-2.5 flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-500">
                            {toPersianDigits(visibleKardexCount)} از {toPersianDigits(kardexRows.length)} ردیف کاردکس
                          </span>
                          <button
                            type="button"
                            onClick={() => setVisibleKardexCount((c) => c + 60)}
                            className="px-2.5 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                          >
                            بارگذاری بیشتر
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
        </>
      )}

      {/* Bulk Price Update Modal */}
      {showPriceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await bulkUpdateProductPrices(
                filtered.map((p) => p.id),
                priceTarget,
                pricePercent
              );
              setShowPriceModal(false);
            }}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                تغییر گروهی نرخ کیلوگرم نخ‌ها ({toPersianDigits(filtered.length)} قلم)
              </h3>
              <button type="button" onClick={() => setShowPriceModal(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-slate-500 mb-1">نوع قیمت هدف</label>
                <select
                  value={priceTarget}
                  onChange={(e) => setPriceTarget(e.target.value as 'sellPrice' | 'buyPrice')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="sellPrice">قیمت فروش هر کیلوگرم</option>
                  <option value="buyPrice">بهای خرید هر کیلوگرم</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">
                  درصد تغییر (مثبت برای افزایش، منفی برای کاهش)
                </label>
                <MoneyInput
                  allowDecimal
                  allowNegative
                  value={pricePercent}
                  onValueChange={(n) => setPricePercent(n)}
                  placeholder="ورود درصد تغییر قیمت"
                  unitLabel="٪"
                  hint="عدد مثبت برای افزایش و عدد منفی برای کاهش قیمت"
                  className="py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPriceModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                انصراف
              </button>
              <button
                type="submit"
                className="px-5 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
              >
                اعمال تغییر نرخ گروهی
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Authentic Holoo 4-Section Weighted-Average Kardex Modal */}
      {showFullKardexModal && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 overflow-y-auto">
          <div className="w-full max-w-6xl max-h-[92dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl text-xs print-container">
            <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  کاردکس ۴بخشی تعدادی و ریالی کالا (میانگین موزون هلو) — {selectedProduct.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  کد {selectedProduct.sku} · انبار: {selectedProduct.warehouse} · واحد: {selectedProduct.unit}
                  {selectedProduct.lotNumber ? ` · لات ${selectedProduct.lotNumber}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => {
                    exportToCsv(
                      `holoo-kardex-${selectedProduct.sku}.csv`,
                      [
                        'تاریخ',
                        'شماره سند/فاکتور',
                        'شرح',
                        'وارده مقدار',
                        'وارده نرخ',
                        'وارده مبلغ',
                        'صادره مقدار',
                        'صادره نرخ میانگین',
                        'صادره مبلغ',
                        'مانده مقدار',
                        'نرخ میانگین موزون',
                        'مانده ریالی',
                      ],
                      kardexRows.map((r) => [
                        r.date,
                        r.invoiceNumber,
                        `${r.typeLabel} - ${r.partyName}`,
                        r.inQty,
                        r.inRate,
                        r.inTotal,
                        r.outQty,
                        r.outRate,
                        r.outTotal,
                        r.balQty,
                        r.avgRate,
                        r.balValue,
                      ])
                    );
                    showToast('فایل اکسل کاردکس کالا دریافت شد.');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>خروجی اکسل</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>چاپ کاردکس</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFullKardexModal(false)}
                  className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-[70dvh]">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    <th colSpan={3} className="py-2 px-3 border-l border-slate-200 dark:border-slate-800 text-center">
                      مشخصات سند / فاکتور
                    </th>
                    <th colSpan={3} className="py-2 px-3 border-l border-slate-200 dark:border-slate-800 text-center text-emerald-700 dark:text-emerald-400">
                      وارده (ورودی انبار)
                    </th>
                    <th colSpan={3} className="py-2 px-3 border-l border-slate-200 dark:border-slate-800 text-center text-rose-700 dark:text-rose-400">
                      صادره (خروجی انبار)
                    </th>
                    <th colSpan={3} className="py-2 px-3 text-center text-teal-700 dark:text-teal-400">
                      مانده (میانگین موزون)
                    </th>
                  </tr>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-[10.5px] text-slate-500">
                    <th className="py-2 px-2.5">تاریخ</th>
                    <th className="py-2 px-2.5">شماره</th>
                    <th className="py-2 px-2.5 border-l border-slate-200 dark:border-slate-800">شرح و طرف‌حساب</th>
                    <th className="py-2 px-2 text-left">وزن</th>
                    <th className="py-2 px-2 text-left">نرخ</th>
                    <th className="py-2 px-2 text-left border-l border-slate-200 dark:border-slate-800">مبلغ</th>
                    <th className="py-2 px-2 text-left">وزن</th>
                    <th className="py-2 px-2 text-left">نرخ میانگین</th>
                    <th className="py-2 px-2 text-left border-l border-slate-200 dark:border-slate-800">بها</th>
                    <th className="py-2 px-2 text-left">مانده وزن</th>
                    <th className="py-2 px-2 text-left">میانگین موزون</th>
                    <th className="py-2 px-2.5 text-left">مانده ریالی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-code tabular-nums">
                  {kardexRows.map((r, idx) => (
                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-2.5">{toPersianDigits(r.date)}</td>
                      <td className="py-2 px-2.5 font-semibold">{r.invoiceNumber}</td>
                      <td className="py-2 px-2.5 font-sans border-l border-slate-200 dark:border-slate-800">
                        <div className="font-medium text-slate-900 dark:text-white">{r.typeLabel}</div>
                        <div className="text-[10.5px] text-slate-500">{r.partyName}</div>
                      </td>
                      <td className="py-2 px-2 text-left text-emerald-700 dark:text-emerald-400">
                        {r.inQty > 0 ? formatWeight(r.inQty) : '—'}
                      </td>
                      <td className="py-2 px-2 text-left text-slate-600 dark:text-slate-300">
                        {r.inRate > 0 ? formatMoney(r.inRate, unit, false) : '—'}
                      </td>
                      <td className="py-2 px-2 text-left border-l border-slate-200 dark:border-slate-800">
                        {r.inTotal > 0 ? formatMoney(r.inTotal, unit, false) : '—'}
                      </td>
                      <td className="py-2 px-2 text-left text-rose-700 dark:text-rose-400">
                        {r.outQty > 0 ? formatWeight(r.outQty) : '—'}
                      </td>
                      <td className="py-2 px-2 text-left text-slate-600 dark:text-slate-300">
                        {r.outRate > 0 ? formatMoney(r.outRate, unit, false) : '—'}
                      </td>
                      <td className="py-2 px-2 text-left border-l border-slate-200 dark:border-slate-800">
                        {r.outTotal > 0 ? formatMoney(r.outTotal, unit, false) : '—'}
                      </td>
                      <td className="py-2 px-2 text-left font-bold text-slate-900 dark:text-white">
                        {formatWeight(r.balQty)}
                      </td>
                      <td className="py-2 px-2 text-left text-teal-700 dark:text-teal-400">
                        {formatMoney(r.avgRate, unit, false)}
                      </td>
                      <td className="py-2 px-2.5 text-left font-bold text-slate-900 dark:text-white">
                        {formatMoney(r.balValue, unit, false)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Holoo Apex 9.6 Bulk Excel / CSV Product Import Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl max-h-[90dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  ورود گروهی کالا از فایل اکسل / CSV (هلو اپکس ۹.۶)
                </h3>
              </div>
              <button type="button" onClick={() => setShowImportModal(false)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>
                ستون‌ها: کد کالا، نام کالا، گروه، انبار، نمره، وزن کارتن، قیمت خرید (ریال)، قیمت فروش (ریال)، موجودی، نقطه سفارش
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCsvInput(
                      'SKU,نام کالا,گروه,انبار,نمره,وزن کارتن,خرید,فروش,موجودی,نقطه سفارش\nYRN-DTY-501,نخ پلی‌استر DTY 150/48 سوپربرایت AA,نخ پلی‌استر DTY,انبار مرکزی نخ شادآباد,150/48,30,1920000,2280000,4500,900\nYRN-CTN-502,نخ پنبه شانه هندی Ne 30/1 کامپکت,نخ پنبه شانه (Combed),انبار پخش یزد,Ne 30/1,45,3100000,3650000,2700,600'
                    )
                  }
                  className="text-teal-700 dark:text-teal-400 font-semibold hover:underline"
                >
                  درج نمونه آماده
                </button>
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium">
                  <Upload className="w-3.5 h-3.5" />
                  <span>انتخاب فایل CSV</span>
                  <input
                    type="file"
                    accept=".csv,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === 'string') setCsvInput(reader.result);
                      };
                      reader.readAsText(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            <textarea
              rows={5}
              value={csvInput}
              onChange={(e) => setCsvInput(e.target.value)}
              placeholder="ردیف‌های اکسل را مستقیم اینجا Paste کنید یا فایل CSV را انتخاب نمایید..."
              className="w-full p-3 font-code text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />

            {parsedImportRows.length > 0 && (
              <div className="max-h-48 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-right text-[11px] border-collapse">
                  <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-1.5 px-2.5">کد کالا</th>
                      <th className="py-1.5 px-2.5">نام کالا</th>
                      <th className="py-1.5 px-2.5">انبار</th>
                      <th className="py-1.5 px-2.5 text-left">فروش</th>
                      <th className="py-1.5 px-2.5 text-left">موجودی</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {parsedImportRows.map((r, i) => (
                      <tr key={i}>
                        <td className="py-1.5 px-2.5 font-code font-semibold text-teal-700 dark:text-teal-400">
                          {r.sku}
                        </td>
                        <td className="py-1.5 px-2.5">{r.name}</td>
                        <td className="py-1.5 px-2.5 text-slate-500">{r.warehouse}</td>
                        <td className="py-1.5 px-2.5 text-left font-code tabular-nums">
                          {formatMoney(r.sellPrice, unit, false)}
                        </td>
                        <td className="py-1.5 px-2.5 text-left font-code tabular-nums">
                          {formatWeight(r.stock)} کیلو
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 font-code">
                {toPersianDigits(parsedImportRows.length)} ردیف معتبر آماده ورود
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  disabled={parsedImportRows.length === 0 || importingBulk}
                  onClick={() => void handleBulkImportProducts()}
                  className="inline-flex items-center gap-1.5 px-5 py-2 font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{importingBulk ? 'در حال ثبت...' : `ثبت گروهی (${toPersianDigits(parsedImportRows.length)} کالا)`}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Holoo Apex 9.6 Printable Barcode Label Modal */}
      {barcodeProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 text-xs shadow-2xl print-container">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3 no-print">
              <div className="flex items-center gap-2">
                <Barcode className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  طراحی و چاپ لیبل بارکد کارتن/بوبین — هلو اپکس ۹.۶
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-slate-500">تعداد لیبل:</label>
                <MoneyInput
                  value={barcodeCopies}
                  onValueChange={(n) => setBarcodeCopies(Math.max(1, Math.min(24, Math.round(n) || 1)))}
                  placeholder="تعداد"
                  unitLabel="عدد"
                  wrapperClassName="w-24"
                  className="py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>چاپ لیبل</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBarcodeProduct(null)}
                  className="p-1 text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {(() => {
              const codeStr =
                apexMetaMap[barcodeProduct.id]?.barcode ||
                apexMetaMap[barcodeProduct.sku]?.barcode ||
                generateSmartBarcode(barcodeProduct.sku);
              return (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[65dvh] overflow-y-auto p-1">
                  {Array.from({ length: barcodeCopies }).map((_, i) => (
                    <div
                      key={i}
                      className="p-3.5 rounded-lg border-2 border-dashed border-slate-300 bg-white text-slate-900 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[10.5px] font-bold border-b border-slate-200 pb-1">
                        <span className="truncate">{profile.companyName}</span>
                        <span className="font-code">{barcodeProduct.sku}</span>
                      </div>
                      <div className="font-bold text-xs leading-5 line-clamp-2">
                        {barcodeProduct.name}
                      </div>
                      <div className="flex items-center justify-between text-[10.5px] text-slate-600">
                        <span>
                          {barcodeProduct.yarnCount ? `نمره: ${barcodeProduct.yarnCount}` : barcodeProduct.category}
                          {barcodeProduct.lotNumber ? ` · لات: ${barcodeProduct.lotNumber}` : ''}
                        </span>
                        <span className="font-code font-bold text-slate-900">
                          {formatMoney(barcodeProduct.sellPrice, unit)}
                        </span>
                      </div>
                      {/* Crisp SVG Barcode Bars */}
                      <div className="pt-1 flex flex-col items-center">
                        <svg viewBox="0 0 220 42" className="w-full h-10" aria-label={`بارکد ${codeStr}`}>
                          {codeStr.split('').map((ch, idx) => {
                            const v = (ch.charCodeAt(0) + idx * 7) % 5;
                            const x = 8 + idx * 15.5;
                            return (
                              <g key={idx} fill="#0f172a">
                                <rect x={x} y={2} width={v % 2 === 0 ? 3 : 1.8} height={36} />
                                <rect x={x + 5} y={2} width={v > 2 ? 2.5 : 1.4} height={36} />
                                <rect x={x + 10} y={2} width={v === 1 ? 3.2 : 1.6} height={36} />
                              </g>
                            );
                          })}
                        </svg>
                        <div className="font-code text-[11px] tracking-[0.25em] font-bold text-slate-800" dir="ltr">
                          {codeStr}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}
      {showPriceListBuilder && (
        <PriceListBuilderModal
          open={showPriceListBuilder}
          onClose={() => setShowPriceListBuilder(false)}
        />
      )}
    </div>
  );
};
