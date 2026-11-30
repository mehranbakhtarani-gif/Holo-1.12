import assert from 'node:assert/strict';
import { getIdlePrefetchPolicy } from '../src/lib/modulePreloader';

assert.deepEqual(
  getIdlePrefetchPolicy({ saveData: true, effectiveType: '4g', deviceMemory: 8, hardwareConcurrency: 8 }),
  { enabled: false, batchSize: 0, delayMs: 0 },
  'Save-Data must disable background prefetch without disabling navigation loaders'
);

assert.equal(getIdlePrefetchPolicy({ effectiveType: '2g' }).enabled, false);
assert.equal(getIdlePrefetchPolicy({ effectiveType: 'slow-2g' }).enabled, false);

assert.deepEqual(
  getIdlePrefetchPolicy({ deviceMemory: 2, hardwareConcurrency: 8 }),
  { enabled: true, batchSize: 1, delayMs: 360 },
  'Low-memory devices must warm modules one at a time'
);

assert.deepEqual(
  getIdlePrefetchPolicy({ deviceMemory: 8, hardwareConcurrency: 8 }),
  { enabled: true, batchSize: 3, delayMs: 110 },
  'High-capability devices may use a larger idle batch'
);

assert.deepEqual(
  getIdlePrefetchPolicy({ deviceMemory: 6, hardwareConcurrency: 6 }),
  { enabled: true, batchSize: 2, delayMs: 190 },
  'Unclassified devices must use the balanced default'
);

console.log('PASS: adaptive idle prefetch policy preserves explicit navigation and respects device/network limits');
