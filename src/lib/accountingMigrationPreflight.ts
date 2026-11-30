/**
 * Read-only preflight for converting a workspace snapshot into normalized
 * Supabase accounting records. This module never writes to either data source.
 */
export const ACCOUNTING_SNAPSHOT_COLLECTIONS = [
  'accounts', 'parties', 'products', 'vouchers', 'invoices', 'cheques',
  'employees', 'assets', 'costCenters', 'currencies', 'exchangeRates',
  'importDossiers', 'salesOrders', 'subcontractJobs', 'rbacOperators', 'auditLogs',
] as const;
export type AccountingSnapshotCollection = typeof ACCOUNTING_SNAPSHOT_COLLECTIONS[number];
export interface NormalizedAccountingRecord {
  record_id: string;
  payload: Record<string, unknown>;
  deleted_at?: string | null;
}
export interface CollectionPreflight {
  sourceCount: number;
  targetCount: number;
  sourceDuplicateIds: string[];
  targetDuplicateIds: string[];
  invalidSourceIndexes: number[];
  missingTargetIds: string[];
  payloadMismatchIds: string[];
  targetOnlyIds: string[];
  softDeletedTargetIds: string[];
  readyToImport: boolean;
}
export interface AccountingMigrationPreflight {
  readOnly: true;
  collectionCount: number;
  sourceTotal: number;
  targetTotal: number;
  invalidCollectionValues: string[];
  collections: Record<AccountingSnapshotCollection, CollectionPreflight>;
  blockers: string[];
  canImport: false;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return '{' + entries.map(([key, nested]) => JSON.stringify(key) + ':' + canonical(nested)).join(',') + '}';
  }
  const serialized = JSON.stringify(value);
  return serialized === undefined ? 'undefined' : serialized;
}
function duplicateIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) duplicates.add(id);
    seen.add(id);
  }
  return [...duplicates].sort();
}
function emptyCollection(): CollectionPreflight {
  return {
    sourceCount: 0, targetCount: 0, sourceDuplicateIds: [], targetDuplicateIds: [],
    invalidSourceIndexes: [], missingTargetIds: [], payloadMismatchIds: [],
    targetOnlyIds: [], softDeletedTargetIds: [], readyToImport: false,
  };
}
/**
 * Compares a JSON snapshot with a normalized-record export.
 * Missing collections are treated as empty; malformed non-array values and
 * records without a stable id are reported, never silently assigned IDs.
 */
export function analyzeAccountingMigrationPreflight(
  snapshot: unknown,
  targetRecords: Partial<Record<AccountingSnapshotCollection, unknown>>,
): AccountingMigrationPreflight {
  const snapshotObject = snapshot && typeof snapshot === 'object' ? snapshot as Record<string, unknown> : {};
  const root = snapshotObject.collections && typeof snapshotObject.collections === 'object'
    ? snapshotObject.collections as Record<string, unknown>
    : snapshotObject;
  const collections = {} as Record<AccountingSnapshotCollection, CollectionPreflight>;
  const invalidCollectionValues: string[] = [];
  const blockers: string[] = [];
  let sourceTotal = 0;
  let targetTotal = 0;
  for (const name of ACCOUNTING_SNAPSHOT_COLLECTIONS) {
    const rawSource = root[name];
    const rawTarget = targetRecords[name];
    const source = rawSource === undefined ? [] : Array.isArray(rawSource) ? rawSource : null;
    const target = rawTarget === undefined ? [] : Array.isArray(rawTarget) ? rawTarget : null;
    const result = emptyCollection();
    if (!source) {
      invalidCollectionValues.push(name);
      blockers.push(name + ': source collection is not an array');
      collections[name] = result;
      continue;
    }
    if (!target) {
      blockers.push(name + ': target collection is not an array');
      collections[name] = result;
      continue;
    }
    const sourceById = new Map<string, Record<string, unknown>>();
    const targetById = new Map<string, NormalizedAccountingRecord>();
    const sourceIds: string[] = [];
    const targetIds: string[] = [];
    source.forEach((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        result.invalidSourceIndexes.push(index);
        return;
      }
      const record = item as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id.trim() : '';
      if (!id || id.length > 160 || !/^[A-Za-z0-9_:.@-]+$/.test(id)) {
        result.invalidSourceIndexes.push(index);
        return;
      }
      sourceIds.push(id);
      sourceById.set(id, record);
    });
    target.forEach((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return;
      const record = item as Partial<NormalizedAccountingRecord>;
      const id = typeof record.record_id === 'string' ? record.record_id : '';
      if (!id) return;
      targetIds.push(id);
      targetById.set(id, record as NormalizedAccountingRecord);
      if (record.deleted_at) result.softDeletedTargetIds.push(id);
    });
    result.sourceCount = source.length;
    result.targetCount = target.length;
    result.sourceDuplicateIds = duplicateIds(sourceIds);
    result.targetDuplicateIds = duplicateIds(targetIds);
    result.missingTargetIds = [...sourceById.keys()].filter(id => !targetById.has(id)).sort();
    result.targetOnlyIds = [...targetById.keys()].filter(id => !sourceById.has(id)).sort();
    for (const [id, sourcePayload] of sourceById) {
      const targetRecord = targetById.get(id);
      if (targetRecord && canonical(sourcePayload) !== canonical(targetRecord.payload)) {
        result.payloadMismatchIds.push(id);
      }
    }
    result.payloadMismatchIds.sort();
    result.softDeletedTargetIds.sort();
    sourceTotal += source.length;
    targetTotal += target.length;
    const hasIssues = result.invalidSourceIndexes.length > 0 ||
      result.sourceDuplicateIds.length > 0 || result.targetDuplicateIds.length > 0 ||
      result.missingTargetIds.length > 0 || result.payloadMismatchIds.length > 0 ||
      result.targetOnlyIds.length > 0 || result.softDeletedTargetIds.length > 0;
    result.readyToImport = !hasIssues;
    if (result.invalidSourceIndexes.length) blockers.push(name + ': invalid source records');
    if (result.sourceDuplicateIds.length) blockers.push(name + ': duplicate source IDs');
    if (result.targetDuplicateIds.length) blockers.push(name + ': duplicate target IDs');
    if (result.missingTargetIds.length) blockers.push(name + ': records missing in target');
    if (result.payloadMismatchIds.length) blockers.push(name + ': payload mismatches');
    if (result.targetOnlyIds.length) blockers.push(name + ': target-only records require review');
    if (result.softDeletedTargetIds.length) blockers.push(name + ': soft-deleted target records require review');
    collections[name] = result;
  }
  return {
    readOnly: true,
    collectionCount: ACCOUNTING_SNAPSHOT_COLLECTIONS.length,
    sourceTotal,
    targetTotal,
    invalidCollectionValues,
    collections,
    blockers,
    canImport: false,
  };
}
