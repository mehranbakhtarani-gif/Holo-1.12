import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectMonotonicHeapGrowth,
  evaluateMemoryGuard,
  type MemoryGuardSample,
} from '../src/lib/memoryLeakGuard';

let passed = 0;

function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

function makeSample(overrides: Partial<MemoryGuardSample> = {}): MemoryGuardSample {
  return {
    timestampMs: Date.now(),
    usedHeapMb: 85,
    heapLimitMb: 2048,
    heapUtilizationPct: 4.1,
    domNodeCount: 650,
    renderedRowCount: 60,
    ...overrides,
  };
}

console.log('Running Memory Leak Guard & Resource Pressure Monitor tests...');

test('1. Healthy baseline returns ok with zero reasons and empty headline', () => {
  const samples = [
    makeSample({ usedHeapMb: 80 }),
    makeSample({ usedHeapMb: 84 }),
    makeSample({ usedHeapMb: 79 }),
    makeSample({ usedHeapMb: 82 }),
    makeSample({ usedHeapMb: 81 }),
  ];
  const res = evaluateMemoryGuard(samples, 3, 'جدول فاکتورها');
  assert.equal(res.severity, 'ok');
  assert.deepEqual(res.reasons, []);
  assert.equal(res.headline, '');
});

test('2. Detects monotonic JS heap leak trend across 5 consecutive samples (+60 MB -> warning, +120 MB -> critical)', () => {
  const warnSamples = [100, 115, 130, 145, 160].map((mb, i) =>
    makeSample({ timestampMs: i * 12000, usedHeapMb: mb, heapUtilizationPct: 8 })
  );
  const trend = detectMonotonicHeapGrowth(warnSamples, 5);
  assert.equal(trend.isMonotonicLeak, true);
  assert.equal(trend.growthMb, 60);

  const warnEval = evaluateMemoryGuard(warnSamples, 2, 'جدول اسناد حسابداری');
  assert.equal(warnEval.severity, 'warning');
  assert.equal(warnEval.reasons.includes('monotonic_heap_growth'), true);
  assert.equal(warnEval.headline.includes('نشت حافظه'), true);

  const critSamples = [100, 130, 160, 190, 220].map((mb, i) =>
    makeSample({ timestampMs: i * 12000, usedHeapMb: mb, heapUtilizationPct: 11 })
  );
  const critEval = evaluateMemoryGuard(critSamples, 2, 'جدول اسناد حسابداری');
  assert.equal(critEval.severity, 'critical');
  assert.equal(critEval.reasons.includes('monotonic_heap_growth'), true);
});

test('3. GC drop breaks monotonic leak false-positive', () => {
  const sawtooth = [100, 130, 160, 110, 155].map((mb, i) =>
    makeSample({ timestampMs: i * 12000, usedHeapMb: mb })
  );
  const res = evaluateMemoryGuard(sawtooth, 2, 'جدول فاکتورها');
  assert.equal(res.severity, 'ok');
  assert.equal(res.reasons.includes('monotonic_heap_growth'), false);
});

test('4. Detects high JS heap utilization % and absolute MB thresholds', () => {
  const highUtil = evaluateMemoryGuard(
    [makeSample({ usedHeapMb: 1850, heapLimitMb: 2048, heapUtilizationPct: 90.3 })],
    2,
    'گزارش‌های مالی'
  );
  assert.equal(highUtil.severity, 'critical');
  assert.equal(highUtil.reasons.includes('heap_utilization_high'), true);
  assert.equal(highUtil.reasons.includes('heap_mb_high'), true);
});

test('5. Works cross-browser (when performance.memory is null) via DOM bloat & rendered row density', () => {
  const domWarning = evaluateMemoryGuard(
    [makeSample({ usedHeapMb: null, heapLimitMb: null, heapUtilizationPct: null, domNodeCount: 4100, renderedRowCount: 350 })],
    4,
    'جدول فاکتورها'
  );
  assert.equal(domWarning.severity, 'warning');
  assert.equal(domWarning.reasons.includes('dom_node_bloat'), true);
  assert.equal(domWarning.reasons.includes('rendered_rows_high'), true);

  const domCritical = evaluateMemoryGuard(
    [makeSample({ usedHeapMb: null, heapLimitMb: null, heapUtilizationPct: null, domNodeCount: 7200, renderedRowCount: 820 })],
    4,
    'جدول فاکتورها'
  );
  assert.equal(domCritical.severity, 'critical');
});

test('6. Detects render thrashing (potential infinite useEffect loop)', () => {
  const thrash = evaluateMemoryGuard([makeSample()], 60, 'جدول اسناد حسابداری');
  assert.equal(thrash.severity, 'warning');
  assert.equal(thrash.reasons.includes('render_thrashing'), true);

  const severeThrash = evaluateMemoryGuard([makeSample()], 105, 'جدول اسناد حسابداری');
  assert.equal(severeThrash.severity, 'critical');
});

test('7. Heavy views (InvoicesView, VouchersView, ReportsView) integrate useMemoryLeakGuard and ResourcePressureBanner', () => {
  for (const relPath of [
    'src/components/InvoicesView.tsx',
    'src/components/VouchersView.tsx',
    'src/components/ReportsView.tsx',
  ]) {
    const src = fs.readFileSync(path.resolve(relPath), 'utf8');
    assert.equal(src.includes('useMemoryLeakGuard'), true, `${relPath} must use useMemoryLeakGuard`);
    assert.equal(src.includes('ResourcePressureBanner'), true, `${relPath} must render ResourcePressureBanner`);
  }
});

console.log(`\nAll ${passed} Memory Leak Guard tests passed!`);
