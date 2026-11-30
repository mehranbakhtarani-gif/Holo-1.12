export type MemoryGuardSeverity = 'ok' | 'warning' | 'critical';

export type MemoryGuardReason =
  | 'heap_utilization_high'
  | 'heap_mb_high'
  | 'monotonic_heap_growth'
  | 'dom_node_bloat'
  | 'rendered_rows_high'
  | 'render_thrashing';

export interface MemoryGuardSample {
  timestampMs: number;
  usedHeapMb: number | null;
  heapLimitMb: number | null;
  heapUtilizationPct: number | null;
  domNodeCount: number;
  renderedRowCount: number;
}

export interface MemoryGuardThresholds {
  warnHeapPct: number;
  criticalHeapPct: number;
  warnHeapMb: number;
  criticalHeapMb: number;
  monotonicMinSamples: number;
  monotonicMinGrowthMb: number;
  monotonicCriticalGrowthMb: number;
  warnDomNodes: number;
  criticalDomNodes: number;
  warnRenderedRows: number;
  criticalRenderedRows: number;
  warnRendersPerWindow: number;
  criticalRendersPerWindow: number;
}

export interface MemoryGuardAssessment {
  severity: MemoryGuardSeverity;
  reasons: MemoryGuardReason[];
  headline: string;
  recommendation: string;
  latestSample: MemoryGuardSample | null;
  heapGrowthMb: number;
  rendersInWindow: number;
}

export const DEFAULT_MEMORY_GUARD_THRESHOLDS: MemoryGuardThresholds = {
  warnHeapPct: 75,
  criticalHeapPct: 88,
  warnHeapMb: 380,
  criticalHeapMb: 550,
  monotonicMinSamples: 5,
  monotonicMinGrowthMb: 45,
  monotonicCriticalGrowthMb: 100,
  warnDomNodes: 3500,
  criticalDomNodes: 6500,
  warnRenderedRows: 300,
  criticalRenderedRows: 750,
  warnRendersPerWindow: 45,
  criticalRendersPerWindow: 90,
};

interface ChromePerformanceMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

function escalate(current: MemoryGuardSeverity, next: MemoryGuardSeverity): MemoryGuardSeverity {
  if (current === 'critical' || next === 'critical') return 'critical';
  if (current === 'warning' || next === 'warning') return 'warning';
  return 'ok';
}

export function readBrowserMemorySnapshot(
  containerEl: HTMLElement | null | undefined,
  renderedRowCount: number,
  nowMs = Date.now()
): MemoryGuardSample {
  let usedHeapMb: number | null = null;
  let heapLimitMb: number | null = null;
  let heapUtilizationPct: number | null = null;

  if (typeof performance !== 'undefined') {
    const perfWithMem = performance as Performance & { memory?: ChromePerformanceMemory };
    const mem = perfWithMem.memory;
    if (
      mem &&
      typeof mem.usedJSHeapSize === 'number' &&
      Number.isFinite(mem.usedJSHeapSize) &&
      mem.usedJSHeapSize > 0
    ) {
      usedHeapMb = Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
      if (typeof mem.jsHeapSizeLimit === 'number' && mem.jsHeapSizeLimit > 0) {
        heapLimitMb = Math.round((mem.jsHeapSizeLimit / (1024 * 1024)) * 10) / 10;
        heapUtilizationPct = Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 1000) / 10;
      }
    }
  }

  let domNodeCount = 0;
  if (containerEl && typeof containerEl.getElementsByTagName === 'function') {
    domNodeCount = containerEl.getElementsByTagName('*').length;
  } else if (typeof document !== 'undefined' && typeof document.getElementsByTagName === 'function') {
    domNodeCount = document.getElementsByTagName('*').length;
  }

  return {
    timestampMs: nowMs,
    usedHeapMb,
    heapLimitMb,
    heapUtilizationPct,
    domNodeCount: Math.max(0, Math.floor(domNodeCount)),
    renderedRowCount: Math.max(0, Math.floor(renderedRowCount)),
  };
}

export function detectMonotonicHeapGrowth(
  samples: MemoryGuardSample[],
  minSamples: number
): { isMonotonicLeak: boolean; growthMb: number } {
  const heapSamples = samples.filter(
    (s): s is MemoryGuardSample & { usedHeapMb: number } =>
      typeof s.usedHeapMb === 'number' && Number.isFinite(s.usedHeapMb)
  );
  if (heapSamples.length < minSamples) {
    return { isMonotonicLeak: false, growthMb: 0 };
  }

  const tail = heapSamples.slice(-minSamples);
  let strictIncreases = 0;
  for (let i = 1; i < tail.length; i += 1) {
    const delta = tail[i].usedHeapMb - tail[i - 1].usedHeapMb;
    // Allow minor 0.5 MB GC jitter, reject real drops
    if (delta < -0.5) {
      return { isMonotonicLeak: false, growthMb: 0 };
    }
    if (delta > 0.5) {
      strictIncreases += 1;
    }
  }

  const growthMb = Math.round((tail[tail.length - 1].usedHeapMb - tail[0].usedHeapMb) * 10) / 10;
  return {
    isMonotonicLeak: strictIncreases >= Math.max(2, minSamples - 2) && growthMb > 0,
    growthMb,
  };
}

export function evaluateMemoryGuard(
  samples: MemoryGuardSample[],
  rendersInWindow: number,
  componentLabel: string,
  customThresholds?: Partial<MemoryGuardThresholds>
): MemoryGuardAssessment {
  const t: MemoryGuardThresholds = {
    ...DEFAULT_MEMORY_GUARD_THRESHOLDS,
    ...customThresholds,
  };

  const latest = samples.length > 0 ? samples[samples.length - 1] : null;
  if (!latest) {
    return {
      severity: 'ok',
      reasons: [],
      headline: '',
      recommendation: '',
      latestSample: null,
      heapGrowthMb: 0,
      rendersInWindow,
    };
  }

  let severity: MemoryGuardSeverity = 'ok';
  const reasons: MemoryGuardReason[] = [];

  if (latest.heapUtilizationPct !== null) {
    if (latest.heapUtilizationPct >= t.criticalHeapPct) {
      severity = escalate(severity, 'critical');
      reasons.push('heap_utilization_high');
    } else if (latest.heapUtilizationPct >= t.warnHeapPct) {
      severity = escalate(severity, 'warning');
      reasons.push('heap_utilization_high');
    }
  }

  if (latest.usedHeapMb !== null) {
    if (latest.usedHeapMb >= t.criticalHeapMb) {
      severity = escalate(severity, 'critical');
      reasons.push('heap_mb_high');
    } else if (latest.usedHeapMb >= t.warnHeapMb) {
      severity = escalate(severity, 'warning');
      reasons.push('heap_mb_high');
    }
  }

  const monotonic = detectMonotonicHeapGrowth(samples, t.monotonicMinSamples);
  if (monotonic.isMonotonicLeak && monotonic.growthMb >= t.monotonicMinGrowthMb) {
    severity = escalate(
      severity,
      monotonic.growthMb >= t.monotonicCriticalGrowthMb ? 'critical' : 'warning'
    );
    reasons.push('monotonic_heap_growth');
  }

  if (latest.domNodeCount >= t.criticalDomNodes) {
    severity = escalate(severity, 'critical');
    reasons.push('dom_node_bloat');
  } else if (latest.domNodeCount >= t.warnDomNodes) {
    severity = escalate(severity, 'warning');
    reasons.push('dom_node_bloat');
  }

  if (latest.renderedRowCount >= t.criticalRenderedRows) {
    severity = escalate(severity, 'critical');
    reasons.push('rendered_rows_high');
  } else if (latest.renderedRowCount >= t.warnRenderedRows) {
    severity = escalate(severity, 'warning');
    reasons.push('rendered_rows_high');
  }

  if (rendersInWindow >= t.criticalRendersPerWindow) {
    severity = escalate(severity, 'critical');
    reasons.push('render_thrashing');
  } else if (rendersInWindow >= t.warnRendersPerWindow) {
    severity = escalate(severity, 'warning');
    reasons.push('render_thrashing');
  }

  if (severity === 'ok') {
    return {
      severity: 'ok',
      reasons: [],
      headline: '',
      recommendation: '',
      latestSample: latest,
      heapGrowthMb: monotonic.growthMb,
      rendersInWindow,
    };
  }

  let headline = `هشدار مصرف منابع در بخش «${componentLabel}»`;
  let recommendation =
    'برای جلوگیری از کندی مرورگر، تعداد ردیف‌های نمایشی را محدود کنید یا فیلتر تاریخ/جستجو را اعمال نمایید.';

  if (reasons.includes('monotonic_heap_growth')) {
    headline = `تشخیص روند صعودی مداوم حافظه (احتمال نشت حافظه) در «${componentLabel}»`;
    recommendation =
      'مصرف حافظه طی نمونه‌برداری‌های متوالی بدون آزادسازی در حال افزایش است. روی «بهینه‌سازی نمایش» بزنید یا پس از اطمینان از ذخیره محلی، صفحه را بازآوری کنید.';
  } else if (reasons.includes('heap_utilization_high') || reasons.includes('heap_mb_high')) {
    headline =
      severity === 'critical'
        ? `مصرف بحرانی حافظه مرورگر در «${componentLabel}»`
        : `مصرف بالای حافظه مرورگر در «${componentLabel}»`;
    recommendation =
      'حافظه در دسترس تب مرورگر به آستانه هشدار رسیده است. محدودسازی ردیف‌های جدول یا بازآوری امن صفحه توصیه می‌شود (داده‌های شما در حافظه محلی امن هستند).';
  } else if (reasons.includes('render_thrashing')) {
    headline = `بازترسیم غیرعادی و پرتکرار در «${componentLabel}»`;
    recommendation =
      'تعداد بازترسیم‌های پیاپی این صفحه بیش از حد استاندارد است. بستن پنجره‌های جانبی یا بهینه‌سازی نمایش توصیه می‌شود.';
  } else if (reasons.includes('dom_node_bloat') || reasons.includes('rendered_rows_high')) {
    headline = `تراکم بالای ردیف‌ها و المان‌های جدول در «${componentLabel}»`;
    recommendation =
      'نمایش همزمان تعداد زیادی ردیف در جدول می‌تواند مصرف RAM مرورگر را افزایش دهد. با «بهینه‌سازی نمایش جدول» تعداد ردیف‌های فعال را کاهش دهید.';
  }

  return {
    severity,
    reasons,
    headline,
    recommendation,
    latestSample: latest,
    heapGrowthMb: monotonic.growthMb,
    rendersInWindow,
  };
}
