import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface UseVirtualListOptions {
  /** Total number of items in the dataset */
  itemCount: number;
  /** Estimated height of each row in pixels (updates dynamically with density) */
  estimateRowHeight: number;
  /** Minimum immediate overscan rows around viewport */
  overscan?: number;
  /** Maximum buffer rows lazily pre-loaded beyond the visible viewport during idle */
  lazyBuffer?: number;
  /** Number of buffer rows hydrated per idle chunk */
  bufferChunkSize?: number;
  /** Delay after scroll slows/stops before lazily hydrating extended buffer rows (ms) */
  idleDelayMs?: number;
  /** Velocity threshold (px/ms) above which non-viewport buffer rows defer full rendering */
  fastScrollThresholdPxPerMs?: number;
  /** Threshold below which virtualization stays bypassed for tiny lists */
  minItemsToVirtualize?: number;
  /** Optional explicit viewport height fallback before ResizeObserver measures */
  fallbackViewportHeight?: number;
}

export type VirtualScrollDirection = 'down' | 'up' | 'idle';

export interface VirtualListRange {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Start index including lazily loaded leading/trailing buffer rows */
  visibleStart: number;
  /** Exclusive end index including lazily loaded leading/trailing buffer rows */
  visibleEnd: number;
  /** Exact visible viewport start index (excluding buffer rows) */
  viewportStart: number;
  /** Exact visible viewport exclusive end index (excluding buffer rows) */
  viewportEnd: number;
  /** Number of buffer rows currently mounted beyond the visible viewport */
  bufferRowCount: number;
  /** Normalized row height used for spacer and deferred placeholder geometry */
  rowHeight: number;
  topPadding: number;
  bottomPadding: number;
  totalHeight: number;
  isVirtualized: boolean;
  isScrolling: boolean;
  isFastScrolling: boolean;
  scrollDirection: VirtualScrollDirection;
  /** Returns true when absolute index lies in the overscan/lazy buffer zone outside viewport */
  isBufferRow: (absoluteIndex: number) => boolean;
  /** Returns true when a buffer row should render a lightweight placeholder while fast-scrolling */
  isRowDeferred: (absoluteIndex: number) => boolean;
  scrollToIndex: (index: number, behavior?: ScrollBehavior) => void;
}

type IdleCallbackHandle = number;

function scheduleIdleTask(cb: () => void, timeoutMs = 120): { cancel: () => void } {
  const g = globalThis as unknown as {
    requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => IdleCallbackHandle;
    cancelIdleCallback?: (handle: IdleCallbackHandle) => void;
  };
  if (typeof g.requestIdleCallback === 'function') {
    const id = g.requestIdleCallback(cb, { timeout: timeoutMs });
    return {
      cancel: () => {
        g.cancelIdleCallback?.(id);
      },
    };
  }
  const timer = globalThis.setTimeout(cb, 24);
  return { cancel: () => globalThis.clearTimeout(timer) };
}

/**
 * Lightweight, RTL-safe virtual scrolling hook with direction-aware Lazy Loading of buffer rows.
 * - Core viewport rows always render immediately at 60fps.
 * - Fast-scrolling shrinks active overscan and marks out-of-viewport buffer rows as deferred
 *   so lightweight fixed-height shells keep main-thread frame times under budget.
 * - Once scrolling slows or settles, extended buffer rows beyond the viewport hydrate
 *   progressively in idle chunks biased toward the user's scroll direction.
 */
export function useVirtualList({
  itemCount,
  estimateRowHeight,
  overscan = 3,
  lazyBuffer = 12,
  bufferChunkSize = 4,
  idleDelayMs = 85,
  fastScrollThresholdPxPerMs = 1.65,
  minItemsToVirtualize = 25,
  fallbackViewportHeight = 540,
}: UseVirtualListOptions): VirtualListRange {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(fallbackViewportHeight);
  const [isScrolling, setIsScrolling] = useState(false);
  const [isFastScrolling, setIsFastScrolling] = useState(false);
  const [scrollDirection, setScrollDirection] = useState<VirtualScrollDirection>('idle');
  const [lazyBufferLevel, setLazyBufferLevel] = useState<number>(Math.max(overscan, lazyBuffer));

  const rafIdRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollTimeRef = useRef(0);
  const scrollSettleTimerRef = useRef<number | null>(null);

  const safeRowHeight = Math.max(28, estimateRowHeight);
  const safeOverscan = Math.max(1, overscan);
  const safeMaxBuffer = Math.max(safeOverscan, lazyBuffer);
  const safeChunk = Math.max(1, bufferChunkSize);
  const isVirtualized = itemCount >= minItemsToVirtualize;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateHeight = () => {
      const measured = el.clientHeight;
      if (measured > 0) {
        setViewportHeight((prev) => (Math.abs(prev - measured) > 2 ? measured : prev));
      }
    };

    updateHeight();

    const onScroll = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(() => {
        rafIdRef.current = null;
        const node = containerRef.current;
        if (!node) return;

        const now = performance.now();
        const nextTop = node.scrollTop;
        const delta = nextTop - lastScrollTopRef.current;
        const dt = Math.max(1, now - lastScrollTimeRef.current);
        const velocity = Math.abs(delta) / dt;

        lastScrollTopRef.current = nextTop;
        lastScrollTimeRef.current = now;

        setScrollTop(nextTop);
        setIsScrolling(true);

        if (Math.abs(delta) > 1) {
          setScrollDirection(delta > 0 ? 'down' : 'up');
        }

        const fast = velocity >= fastScrollThresholdPxPerMs;
        setIsFastScrolling(fast);
        // While scrolling, collapse extended lazy buffer back to immediate overscan
        setLazyBufferLevel(fast ? Math.min(2, safeOverscan) : safeOverscan);

        if (scrollSettleTimerRef.current !== null) {
          window.clearTimeout(scrollSettleTimerRef.current);
        }
        scrollSettleTimerRef.current = window.setTimeout(() => {
          scrollSettleTimerRef.current = null;
          setIsScrolling(false);
          setIsFastScrolling(false);
        }, idleDelayMs);
      });
    };

    el.addEventListener('scroll', onScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateHeight);
      ro.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', onScroll);
      if (ro) ro.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
        scrollSettleTimerRef.current = null;
      }
    };
  }, [isVirtualized, fastScrollThresholdPxPerMs, safeOverscan, idleDelayMs]);

  // Progressive idle lazy-loading of buffer rows beyond the visible viewport
  useEffect(() => {
    if (!isVirtualized || isScrolling || lazyBufferLevel >= safeMaxBuffer) return;

    const task = scheduleIdleTask(() => {
      setLazyBufferLevel((prev) => Math.min(safeMaxBuffer, prev + safeChunk));
    }, 120);

    return () => task.cancel();
  }, [isVirtualized, isScrolling, lazyBufferLevel, safeMaxBuffer, safeChunk]);

  // Clamp scroll offset if filtering shrinks the list dramatically
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, itemCount * safeRowHeight - viewportHeight);
    if (el.scrollTop > maxScroll + safeRowHeight) {
      el.scrollTop = 0;
      lastScrollTopRef.current = 0;
      setScrollTop(0);
    }
  }, [itemCount, safeRowHeight, viewportHeight]);

  const range = useMemo(() => {
    const totalHeight = itemCount * safeRowHeight;
    if (!isVirtualized || itemCount === 0) {
      return {
        visibleStart: 0,
        visibleEnd: itemCount,
        viewportStart: 0,
        viewportEnd: itemCount,
        bufferRowCount: 0,
        topPadding: 0,
        bottomPadding: 0,
        totalHeight,
      };
    }

    const viewportStart = Math.max(0, Math.floor(scrollTop / safeRowHeight));
    const visibleCount = Math.ceil(viewportHeight / safeRowHeight);
    const viewportEnd = Math.min(itemCount, viewportStart + visibleCount);

    // Direction-aware buffer split: bias lazy buffer rows ahead of scroll direction
    let beforeBuffer = lazyBufferLevel;
    let afterBuffer = lazyBufferLevel;
    if (scrollDirection === 'down') {
      afterBuffer = lazyBufferLevel;
      beforeBuffer = Math.max(safeOverscan, Math.ceil(lazyBufferLevel * 0.45));
    } else if (scrollDirection === 'up') {
      beforeBuffer = lazyBufferLevel;
      afterBuffer = Math.max(safeOverscan, Math.ceil(lazyBufferLevel * 0.45));
    }

    const visibleStart = Math.max(0, viewportStart - beforeBuffer);
    const visibleEnd = Math.min(itemCount, viewportEnd + afterBuffer);
    const bufferRowCount = Math.max(
      0,
      viewportStart - visibleStart + (visibleEnd - viewportEnd)
    );

    const topPadding = visibleStart * safeRowHeight;
    const bottomPadding = Math.max(0, (itemCount - visibleEnd) * safeRowHeight);

    return {
      visibleStart,
      visibleEnd,
      viewportStart,
      viewportEnd,
      bufferRowCount,
      topPadding,
      bottomPadding,
      totalHeight,
    };
  }, [
    isVirtualized,
    itemCount,
    safeRowHeight,
    scrollTop,
    viewportHeight,
    lazyBufferLevel,
    scrollDirection,
    safeOverscan,
  ]);

  const isBufferRow = useCallback(
    (absoluteIndex: number) =>
      isVirtualized && (absoluteIndex < range.viewportStart || absoluteIndex >= range.viewportEnd),
    [isVirtualized, range.viewportStart, range.viewportEnd]
  );

  const isRowDeferred = useCallback(
    (absoluteIndex: number) =>
      isVirtualized &&
      isFastScrolling &&
      (absoluteIndex < range.viewportStart || absoluteIndex >= range.viewportEnd),
    [isVirtualized, isFastScrolling, range.viewportStart, range.viewportEnd]
  );

  const scrollToIndex = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      const el = containerRef.current;
      if (!el || index < 0 || index >= itemCount) return;
      const targetTop = Math.max(0, index * safeRowHeight - Math.floor(viewportHeight / 3));
      el.scrollTo({ top: targetTop, behavior });
    },
    [itemCount, safeRowHeight, viewportHeight]
  );

  return {
    containerRef,
    ...range,
    rowHeight: safeRowHeight,
    isVirtualized,
    isScrolling,
    isFastScrolling,
    scrollDirection,
    isBufferRow,
    isRowDeferred,
    scrollToIndex,
  };
}
