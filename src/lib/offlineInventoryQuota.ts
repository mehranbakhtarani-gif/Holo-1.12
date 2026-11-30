/**
 * 3-Device Offline Inventory Quota & Multi-Device Oversell Conflict Guard
 *
 * Physical reality: When two or more devices ("مهران", "احسان", "مغازه") work simultaneously
 * offline without connectivity, no single device can observe concurrent sales happening on the
 * others in real time. For example, if initial stock is 10 and "مهران" sells 7 offline while
 * "احسان" sells 6 offline, both individually see sufficient local stock, yet combined demand is 13 (> 10).
 *
 * This module implements BOTH enterprise policies to handle that exact reality deterministically:
 *  1. Independent Offline Device Quota Partitioning (`allocateDeviceInventoryQuotas` +
 *     `checkOfflineQuotaAvailability`): splits online stock into non-overlapping per-device offline
 *     quotas (whose sum never exceeds physical available stock) so offline devices cannot oversell.
 *  2. Post-Offline Aggregate Oversell Conflict Detection (`detectMultiDeviceInventoryOversell`):
 *     when offline devices operate without strict pre-split quotas and later reconcile/sync,
 *     computes combined offline deductions vs. available stock, halts silent invalid negative
 *     finalization, and emits an explicit `INVENTORY_OVERSELL_CONFLICT` requiring accountant resolution
 *     (backorder split, authorized purchase order/negative stock override, or invoice cancellation).
 */

export interface OfflineQuotaDeviceShare {
  deviceId: string;
  deviceLabel: string;
  /** Optional relative share weight (default: 1 = equal split across participating devices). */
  weight?: number;
}

export interface DeviceInventoryQuotaAllocation {
  productId: string;
  productName: string;
  deviceId: string;
  deviceLabel: string;
  allocatedQuotaQty: number;
  totalAvailableStock: number;
}

export interface OfflineQuotaCheckResult {
  allowed: boolean;
  code: 'OK' | 'OFFLINE_DEVICE_QUOTA_EXCEEDED';
  productId: string;
  productName: string;
  deviceId: string;
  deviceLabel: string;
  deviceQuotaQty: number;
  deviceAlreadySoldOfflineQty: number;
  requestedQty: number;
  remainingDeviceQuotaQty: number;
  message: string;
}

export type OversellResolutionOption =
  | 'convert_excess_to_backorder'
  | 'authorize_negative_stock_with_purchase_order'
  | 'cancel_later_offline_invoice';

export interface InventoryOversellConflictItem {
  code: 'INVENTORY_OVERSELL_CONFLICT';
  productId: string;
  productName: string;
  baselineStock: number;
  localSoldQty: number;
  remoteSoldQty: number;
  combinedSoldQty: number;
  resultingCombinedStock: number;
  shortageQty: number;
  localConflictingInvoiceIds: string[];
  remoteConflictingInvoiceIds: string[];
  requiresManualReview: true;
  finalizationBlocked: true;
  resolutionOptions: OversellResolutionOption[];
  message: string;
}

export interface MultiDeviceInventoryOversellReport {
  hasOversellConflict: boolean;
  conflicts: InventoryOversellConflictItem[];
}

function roundQty4(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 10000) / 10000;
}

/**
 * Splits available stock across offline devices so sum(allocatedQuotaQty) <= totalAvailableStock.
 * Uses integer unit allocation (Largest Remainder / Hamilton method) when stock >= device count
 * so discrete items (e.g., 10 units across مهران / احسان / مغازه) partition cleanly without
 * exceeding physical stock, and fractional 2-decimal split otherwise.
 */
export function allocateDeviceInventoryQuotas(params: {
  productId: string;
  productName: string;
  totalAvailableStock: number;
  shares: OfflineQuotaDeviceShare[];
}): DeviceInventoryQuotaAllocation[] {
  const shares = params.shares.filter((s) => s.deviceId && s.deviceLabel);
  if (shares.length === 0) return [];

  const available = Math.max(0, roundQty4(Number(params.totalAvailableStock) || 0));
  const normalizedWeights = shares.map((s) =>
    Number.isFinite(s.weight) && (s.weight ?? 0) > 0 ? Number(s.weight) : 1
  );
  const weightSum = normalizedWeights.reduce((acc, w) => acc + w, 0);

  // If stock is zero or negative, every device gets 0 offline quota unless explicitly authorized.
  if (available <= 0 || weightSum <= 0) {
    return shares.map((s) => ({
      productId: params.productId,
      productName: params.productName,
      deviceId: s.deviceId,
      deviceLabel: s.deviceLabel,
      allocatedQuotaQty: 0,
      totalAvailableStock: available,
    }));
  }

  // Exact integer allocation when stock is an integer count of discrete items
  if (Number.isInteger(available)) {
    const raw = normalizedWeights.map((w) => (available * w) / weightSum);
    const floors = raw.map((x) => Math.floor(x));
    let remainder = available - floors.reduce((a, b) => a + b, 0);
    const ranked = raw
      .map((val, idx) => ({ idx, frac: val - floors[idx] }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < remainder && i < ranked.length; i++) {
      floors[ranked[i].idx] += 1;
    }
    return shares.map((s, idx) => ({
      productId: params.productId,
      productName: params.productName,
      deviceId: s.deviceId,
      deviceLabel: s.deviceLabel,
      allocatedQuotaQty: floors[idx],
      totalAvailableStock: available,
    }));
  }

  // Continuous weight/kg allocation capped strictly so cumulative rounding cannot exceed `available`
  let distributed = 0;
  return shares.map((s, idx) => {
    const isLast = idx === shares.length - 1;
    const rawShare = isLast
      ? Math.max(0, roundQty4(available - distributed))
      : Math.floor(((available * normalizedWeights[idx]) / weightSum) * 100) / 100;
    distributed = roundQty4(distributed + rawShare);
    return {
      productId: params.productId,
      productName: params.productName,
      deviceId: s.deviceId,
      deviceLabel: s.deviceLabel,
      allocatedQuotaQty: rawShare,
      totalAvailableStock: available,
    };
  });
}

/**
 * Checks whether an offline sale on a single device stays within its independent offline quota.
 */
export function checkOfflineQuotaAvailability(params: {
  productId: string;
  productName: string;
  deviceId: string;
  deviceLabel: string;
  deviceQuotaQty: number;
  deviceAlreadySoldOfflineQty: number;
  requestedQty: number;
  allowNegativeStock?: boolean;
}): OfflineQuotaCheckResult {
  const quota = Math.max(0, roundQty4(Number(params.deviceQuotaQty) || 0));
  const sold = Math.max(0, roundQty4(Number(params.deviceAlreadySoldOfflineQty) || 0));
  const req = Math.max(0, roundQty4(Number(params.requestedQty) || 0));
  const remaining = Math.max(0, roundQty4(quota - sold));

  if (params.allowNegativeStock || req <= remaining + 0.0001) {
    return {
      allowed: true,
      code: 'OK',
      productId: params.productId,
      productName: params.productName,
      deviceId: params.deviceId,
      deviceLabel: params.deviceLabel,
      deviceQuotaQty: quota,
      deviceAlreadySoldOfflineQty: sold,
      requestedQty: req,
      remainingDeviceQuotaQty: Math.max(0, roundQty4(remaining - req)),
      message: 'درخواست در چارچوب سهمیه آفلاین مجاز است.',
    };
  }

  return {
    allowed: false,
    code: 'OFFLINE_DEVICE_QUOTA_EXCEEDED',
    productId: params.productId,
    productName: params.productName,
    deviceId: params.deviceId,
    deviceLabel: params.deviceLabel,
    deviceQuotaQty: quota,
    deviceAlreadySoldOfflineQty: sold,
    requestedQty: req,
    remainingDeviceQuotaQty: remaining,
    message: `سهمیه فروش آفلاین دستگاه «${params.deviceLabel}» برای کالای «${params.productName}» کافی نیست (سهمیه باقیمانده: ${remaining}، درخواست فعلی: ${req}). برای جلوگیری از فروش بیش از موجودی کل، تا زمان همگام‌سازی اینترنتی ثبت مجاز نیست.`,
  };
}

function collectOutgoingQuantitiesByProduct(
  invoices: Array<Record<string, unknown>>,
  baselineInvoiceIds: Set<string>
): { qtyByProduct: Map<string, number>; invoiceIdsByProduct: Map<string, string[]> } {
  const qtyByProduct = new Map<string, number>();
  const invoiceIdsByProduct = new Map<string, string[]>();

  for (const inv of invoices) {
    if (!inv || typeof inv !== 'object') continue;
    const invId = String(inv.id || inv.invoiceNumber || '');
    if (invId && baselineInvoiceIds.has(invId)) continue;
    if (inv.status === 'cancelled' || inv.isDeleted) continue;

    const invType = String(inv.invoiceType || '');
    if (invType !== 'sale' && invType !== 'waste') continue;

    const items = Array.isArray(inv.items) ? (inv.items as Array<Record<string, unknown>>) : [];
    for (const item of items) {
      const pid = String(item?.productId || '').trim();
      const qty = roundQty4(Number(item?.quantity ?? item?.qty ?? 0));
      if (!pid || qty <= 0) continue;

      qtyByProduct.set(pid, roundQty4((qtyByProduct.get(pid) || 0) + qty));
      if (invId) {
        const list = invoiceIdsByProduct.get(pid) || [];
        if (!list.includes(invId)) list.push(invId);
        invoiceIdsByProduct.set(pid, list);
      }
    }
  }

  return { qtyByProduct, invoiceIdsByProduct };
}

/**
 * Detects multi-device offline inventory overselling when two or more devices concurrently
 * sold from the same shared stock while offline (e.g. initial stock = 10, device A sold 7,
 * device B sold 6 => combined 13 > 10 => -3 shortage).
 *
 * Works both when an explicit common `baselineProducts` / `baselineInvoices` is provided AND
 * when only divergent `localProducts` / `remoteProducts` + invoices exist (infers pre-offline stock
 * safely without underreporting concurrent stock reductions).
 */
export function detectMultiDeviceInventoryOversell(params: {
  baselineProducts?: Array<Record<string, unknown>>;
  baselineInvoices?: Array<Record<string, unknown>>;
  localProducts: Array<Record<string, unknown>>;
  remoteProducts: Array<Record<string, unknown>>;
  localInvoices: Array<Record<string, unknown>>;
  remoteInvoices: Array<Record<string, unknown>>;
  authorizedNegativeProductIds?: ReadonlySet<string>;
}): MultiDeviceInventoryOversellReport {
  const localInvMap = new Map<string, Record<string, unknown>>();
  const remoteInvMap = new Map<string, Record<string, unknown>>();

  for (const inv of params.localInvoices) {
    const id = String(inv?.id || '');
    if (id && !inv?.isDeleted) localInvMap.set(id, inv);
  }
  for (const inv of params.remoteInvoices) {
    const id = String(inv?.id || '');
    if (id && !inv?.isDeleted) remoteInvMap.set(id, inv);
  }

  const baselineInvoiceIds = new Set<string>();
  if (Array.isArray(params.baselineInvoices)) {
    for (const inv of params.baselineInvoices) {
      const id = String(inv?.id || '');
      if (id) baselineInvoiceIds.add(id);
    }
  } else {
    // Any invoice present in both snapshots with the same total is pre-divergence baseline
    for (const [id, lInv] of localInvMap.entries()) {
      const rInv = remoteInvMap.get(id);
      if (rInv && lInv.status !== 'cancelled' && rInv.status !== 'cancelled') {
        baselineInvoiceIds.add(id);
      }
    }
  }

  const localSales = collectOutgoingQuantitiesByProduct(params.localInvoices, baselineInvoiceIds);
  const remoteSales = collectOutgoingQuantitiesByProduct(params.remoteInvoices, baselineInvoiceIds);

  const baseProdMap = new Map<string, Record<string, unknown>>();
  for (const p of params.baselineProducts || []) {
    const id = String(p?.id || '');
    if (id) baseProdMap.set(id, p);
  }
  const localProdMap = new Map<string, Record<string, unknown>>();
  for (const p of params.localProducts) {
    const id = String(p?.id || '');
    if (id) localProdMap.set(id, p);
  }
  const remoteProdMap = new Map<string, Record<string, unknown>>();
  for (const p of params.remoteProducts) {
    const id = String(p?.id || '');
    if (id) remoteProdMap.set(id, p);
  }

  const allProductIds = new Set<string>([
    ...baseProdMap.keys(),
    ...localProdMap.keys(),
    ...remoteProdMap.keys(),
    ...localSales.qtyByProduct.keys(),
    ...remoteSales.qtyByProduct.keys(),
  ]);

  const conflicts: InventoryOversellConflictItem[] = [];

  for (const pid of allProductIds) {
    if (params.authorizedNegativeProductIds?.has(pid)) continue;

    const baseProd = baseProdMap.get(pid);
    const localProd = localProdMap.get(pid);
    const remoteProd = remoteProdMap.get(pid);

    const productName = String(
      localProd?.name || remoteProd?.name || baseProd?.name || pid
    );

    let localSold = localSales.qtyByProduct.get(pid) || 0;
    let remoteSold = remoteSales.qtyByProduct.get(pid) || 0;

    let baselineStock: number;
    if (baseProd && Number.isFinite(Number(baseProd.stock))) {
      baselineStock = roundQty4(Number(baseProd.stock));
    } else if (localProd && remoteProd) {
      // Infer common pre-offline stock from post-sale stocks + outgoing offline invoices when available,
      // or take the consistent baseline `stock + sold` if both snapshots started from the same base.
      const lStock = roundQty4(Number(localProd.stock ?? 0));
      const rStock = roundQty4(Number(remoteProd.stock ?? 0));
      const inferredFromLocal = roundQty4(lStock + localSold);
      const inferredFromRemote = roundQty4(rStock + remoteSold);
      if (localSold > 0 || remoteSold > 0) {
        baselineStock = Math.min(inferredFromLocal, inferredFromRemote);
      } else {
        // Without invoice details, compare raw stock drops only if both changed relative to max
        baselineStock = Math.max(lStock, rStock);
        if (lStock !== rStock) {
          localSold = roundQty4(Math.max(0, baselineStock - lStock));
          remoteSold = roundQty4(Math.max(0, baselineStock - rStock));
        }
      }
    } else {
      const single = localProd || remoteProd;
      baselineStock = roundQty4(Number(single?.stock ?? 0) + (localProd ? localSold : remoteSold));
    }

    // Only treat as multi-device concurrent oversell when both sides deducted offline stock
    // OR combined deductions exceed baseline stock and push ending stock negative.
    const combinedSold = roundQty4(localSold + remoteSold);
    const resultingCombinedStock = roundQty4(baselineStock - combinedSold);

    if (
      localSold > 0 &&
      remoteSold > 0 &&
      baselineStock >= 0 &&
      resultingCombinedStock < -0.0001
    ) {
      const shortageQty = roundQty4(Math.abs(resultingCombinedStock));
      conflicts.push({
        code: 'INVENTORY_OVERSELL_CONFLICT',
        productId: pid,
        productName,
        baselineStock,
        localSoldQty: localSold,
        remoteSoldQty: remoteSold,
        combinedSoldQty: combinedSold,
        resultingCombinedStock,
        shortageQty,
        localConflictingInvoiceIds: localSales.invoiceIdsByProduct.get(pid) || [],
        remoteConflictingInvoiceIds: remoteSales.invoiceIdsByProduct.get(pid) || [],
        requiresManualReview: true,
        finalizationBlocked: true,
        resolutionOptions: [
          'convert_excess_to_backorder',
          'authorize_negative_stock_with_purchase_order',
          'cancel_later_offline_invoice',
        ],
        message: `تعارض فروش هم‌زمان آفلاین برای کالای «${productName}»: موجودی پایه ${baselineStock} بود اما این دستگاه ${localSold} و دستگاه همتا ${remoteSold} فروخته‌اند (جمع ${combinedSold}، کسری ${shortageQty}). قطعی‌سازی خودکار موجودی منفی مسدود شد.`,
      });
    }
  }

  return {
    hasOversellConflict: conflicts.length > 0,
    conflicts,
  };
}
