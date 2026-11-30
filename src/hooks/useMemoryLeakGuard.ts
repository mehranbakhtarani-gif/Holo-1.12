import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  evaluateMemoryGuard,
  readBrowserMemorySnapshot,
  type MemoryGuardAssessment,
  type MemoryGuardSample,
  type MemoryGuardSeverity,
  type MemoryGuardThresholds,
} from '../lib/memoryLeakGuard';

const MAX_SAMPLES = 8;
const RENDER_WINDOW_MS = 5_000;
const MAX_RENDER_TIMESTAMPS = 120;

export interface UseMemoryLeakGuardOptions {
  /** Human-readable Persian label for the monitored component (e.g. "جدول فاکتورها") */
  componentLabel: string;
  /** Number of rows currently mounted in the heavy table */
  renderedRowCount: number;
  /** Optional ref to scope DOM node counting to this view */
  containerRef?: RefObject<HTMLElement | null>;
  /** Sampling interval in ms (default: 12000ms) */
  sampleIntervalMs?: number;
  /** Disable monitoring when view is inactive */
  enabled?: boolean;
  /** Optional threshold overrides */
  thresholds?: Partial<MemoryGuardThresholds>;
}

export interface UseMemoryLeakGuardResult {
  assessment: MemoryGuardAssessment;
  isAlertVisible: boolean;
  dismissAlert: () => void;
  resetMonitor: () => void;
}

const INITIAL_ASSESSMENT: MemoryGuardAssessment = {
  severity: 'ok',
  reasons: [],
  headline: '',
  recommendation: '',
  latestSample: null,
  heapGrowthMb: 0,
  rendersInWindow: 0,
};

/**
 * Monitors JS heap pressure, monotonic heap growth (memory leak trend), DOM node bloat,
 * active table row density, and render thrashing in heavy accounting views.
 * Stays completely silent until thresholds are exceeded, and cleans up all timers/buffers on unmount.
 */
export function useMemoryLeakGuard({
  componentLabel,
  renderedRowCount,
  containerRef,
  sampleIntervalMs = 12_000,
  enabled = true,
  thresholds,
}: UseMemoryLeakGuardOptions): UseMemoryLeakGuardResult {
  const samplesRef = useRef<MemoryGuardSample[]>([]);
  const renderTimestampsRef = useRef<number[]>([]);
  const rowCountRef = useRef<number>(renderedRowCount);
  const thresholdsRef = useRef<Partial<MemoryGuardThresholds> | undefined>(thresholds);
  const dismissedSeverityRef = useRef<MemoryGuardSeverity | null>(null);

  const [assessment, setAssessment] = useState<MemoryGuardAssessment>(INITIAL_ASSESSMENT);
  const [dismissedSeverity, setDismissedSeverity] = useState<MemoryGuardSeverity | null>(null);

  rowCountRef.current = renderedRowCount;
  thresholdsRef.current = thresholds;

  // Record render timestamp in a bounded ref (never triggers extra renders itself)
  const nowRender = Date.now();
  const cutoff = nowRender - RENDER_WINDOW_MS;
  const timestamps = renderTimestampsRef.current;
  while (timestamps.length > 0 && timestamps[0] < cutoff) {
    timestamps.shift();
  }
  timestamps.push(nowRender);
  if (timestamps.length > MAX_RENDER_TIMESTAMPS) {
    timestamps.splice(0, timestamps.length - MAX_RENDER_TIMESTAMPS);
  }

  const runSample = useCallback(() => {
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }
    const now = Date.now();
    const recentRenders = renderTimestampsRef.current.filter((ts) => ts >= now - RENDER_WINDOW_MS);
    renderTimestampsRef.current = recentRenders;

    const sample = readBrowserMemorySnapshot(containerRef?.current, rowCountRef.current, now);
    const nextSamples = [...samplesRef.current, sample];
    if (nextSamples.length > MAX_SAMPLES) {
      nextSamples.splice(0, nextSamples.length - MAX_SAMPLES);
    }
    samplesRef.current = nextSamples;

    const nextAssessment = evaluateMemoryGuard(
      nextSamples,
      recentRenders.length,
      componentLabel,
      thresholdsRef.current
    );

    // If severity returned to ok, reset dismissal memory so future spikes alert again
    if (nextAssessment.severity === 'ok' && dismissedSeverityRef.current !== null) {
      dismissedSeverityRef.current = null;
      setDismissedSeverity(null);
    }

    setAssessment((prev) => {
      if (
        prev.severity === nextAssessment.severity &&
        prev.headline === nextAssessment.headline &&
        prev.reasons.join('|') === nextAssessment.reasons.join('|') &&
        prev.latestSample?.domNodeCount === nextAssessment.latestSample?.domNodeCount &&
        prev.latestSample?.usedHeapMb === nextAssessment.latestSample?.usedHeapMb &&
        prev.latestSample?.renderedRowCount === nextAssessment.latestSample?.renderedRowCount
      ) {
        return prev;
      }
      return nextAssessment;
    });
  }, [componentLabel, containerRef]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return;
    }

    // Defer initial sample slightly so first paint completes cleanly
    const bootTimer = window.setTimeout(() => {
      runSample();
    }, 1_500);

    const intervalId = window.setInterval(() => {
      runSample();
    }, Math.max(4_000, sampleIntervalMs));

    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(intervalId);
      samplesRef.current = [];
      renderTimestampsRef.current = [];
    };
  }, [enabled, sampleIntervalMs, runSample]);

  // Re-evaluate promptly when visible table row count crosses high-load thresholds
  useEffect(() => {
    if (!enabled) return;
    const warnRows = thresholdsRef.current?.warnRenderedRows ?? 300;
    if (renderedRowCount >= warnRows || assessment.severity !== 'ok') {
      runSample();
    }
  }, [enabled, renderedRowCount, assessment.severity, runSample]);

  const dismissAlert = useCallback(() => {
    dismissedSeverityRef.current = assessment.severity;
    setDismissedSeverity(assessment.severity);
  }, [assessment.severity]);

  const resetMonitor = useCallback(() => {
    samplesRef.current = [];
    renderTimestampsRef.current = [];
    dismissedSeverityRef.current = null;
    setDismissedSeverity(null);
    setAssessment(INITIAL_ASSESSMENT);
  }, []);

  const isAlertVisible =
    assessment.severity !== 'ok' &&
    !(
      dismissedSeverity === assessment.severity ||
      (dismissedSeverity === 'critical' && assessment.severity === 'warning')
    );

  return {
    assessment,
    isAlertVisible,
    dismissAlert,
    resetMonitor,
  };
}
