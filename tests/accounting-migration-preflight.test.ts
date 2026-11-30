import assert from 'node:assert/strict';
import {
  ACCOUNTING_SNAPSHOT_COLLECTIONS,
  analyzeAccountingMigrationPreflight,
} from '../src/lib/accountingMigrationPreflight';

const emptySnapshot = Object.fromEntries(ACCOUNTING_SNAPSHOT_COLLECTIONS.map(name => [name, []]));
const emptyTarget = Object.fromEntries(ACCOUNTING_SNAPSHOT_COLLECTIONS.map(name => [name, []]));
const clean = analyzeAccountingMigrationPreflight(emptySnapshot, emptyTarget);
assert.equal(clean.readOnly, true);
assert.equal(clean.canImport, false);
assert.equal(clean.collectionCount, 16);
assert.deepEqual(clean.blockers, []);

const snapshot = {
  ...emptySnapshot,
  accounts: [
    { id: 'a-1', title: 'Cash', code: '1001', nested: { b: 2, a: 1 } },
    { id: 'a-2', title: 'Bank' },
  ],
};
const target = {
  ...emptyTarget,
  accounts: [
    { record_id: 'a-1', payload: { nested: { a: 1, b: 2 }, code: '1001', title: 'Cash', id: 'a-1' }, deleted_at: null },
  ],
};
const report = analyzeAccountingMigrationPreflight(snapshot, target);
assert.deepEqual(report.collections.accounts.missingTargetIds, ['a-2']);
assert.deepEqual(report.collections.accounts.payloadMismatchIds, []);
assert.equal(report.collections.accounts.sourceCount, 2);
assert.equal(report.collections.accounts.targetCount, 1);
assert.equal(report.canImport, false);

const duplicateAndMalformed = analyzeAccountingMigrationPreflight({
  ...emptySnapshot,
  invoices: [{ id: 'same' }, { id: 'same' }, null, { id: 'bad id' }],
}, {
  ...emptyTarget,
  invoices: [
    { record_id: 'same', payload: { id: 'same', changed: true } },
    { record_id: 'same', payload: { id: 'same', changed: true } },
    { record_id: 'extra', payload: { id: 'extra' } },
  ],
});
assert.deepEqual(duplicateAndMalformed.collections.invoices.sourceDuplicateIds, ['same']);
assert.deepEqual(duplicateAndMalformed.collections.invoices.targetDuplicateIds, ['same']);
assert.deepEqual(duplicateAndMalformed.collections.invoices.invalidSourceIndexes, [2, 3]);
assert.deepEqual(duplicateAndMalformed.collections.invoices.payloadMismatchIds, ['same']);
assert.deepEqual(duplicateAndMalformed.collections.invoices.targetOnlyIds, ['extra']);

const deletedTarget = analyzeAccountingMigrationPreflight(emptySnapshot, {
  ...emptyTarget,
  vouchers: [{ record_id: 'old', payload: { id: 'old' }, deleted_at: '2026-11-01T00:00:00Z' }],
});
assert.deepEqual(deletedTarget.collections.vouchers.softDeletedTargetIds, ['old']);
assert.deepEqual(deletedTarget.collections.vouchers.targetOnlyIds, ['old']);

const invalidCollection = analyzeAccountingMigrationPreflight(
  { ...emptySnapshot, products: { id: 'not-an-array' } },
  emptyTarget,
);
assert.deepEqual(invalidCollection.invalidCollectionValues, ['products']);
assert.ok(invalidCollection.blockers.some(item => item.includes('products')));

console.log('Accounting migration preflight tests passed.');
