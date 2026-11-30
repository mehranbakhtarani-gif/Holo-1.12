import { useEffect, useState } from 'react';
import type { Transition, Variants } from 'framer-motion';

export type SmartFpsTier = 60 | 120;

let cachedFpsTier: SmartFpsTier | null = null;
let probeStarted = false;
const listeners = new Set<(tier: SmartFpsTier) => void>();

/**
 * Lightweight, non-blocking refresh-rate detector.
 * Samples ~16 animation frames once per session to distinguish high-refresh
 * (90Hz / 120Hz / ProMotion / 144Hz) displays from standard 60Hz panels.
 */
export function startSmartFpsProbe(): void {
  if (typeof window === 'undefined' || probeStarted || cachedFpsTier !== null) return;
  probeStarted = true;

  let frames = 0;
  let startTs = 0;
  let rafId = 0;

  const step = (ts: number) => {
    if (startTs === 0) {
      startTs = ts;
    } else {
      frames += 1;
    }

    if (frames >= 16) {
      const elapsed = ts - startTs;
      const measuredFps = elapsed > 0 ? (frames * 1000) / elapsed : 60;
      const tier: SmartFpsTier = measuredFps >= 85 ? 120 : 60;
      cachedFpsTier = tier;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.fpsTier = String(tier);
      }
      listeners.forEach((cb) => cb(tier));
      return;
    }

    rafId = window.requestAnimationFrame(step);
  };

  rafId = window.requestAnimationFrame(step);

  // Safety timeout if tab is backgrounded during probe
  window.setTimeout(() => {
    if (cachedFpsTier === null) {
      window.cancelAnimationFrame(rafId);
      cachedFpsTier = 60;
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.fpsTier = '60';
      }
    }
  }, 1500);
}

/**
 * Returns the smart display FPS tier (120 for ProMotion/high-refresh, 60 otherwise).
 */
export function useSmartFpsTier(): SmartFpsTier {
  const [tier, setTier] = useState<SmartFpsTier>(() => cachedFpsTier ?? 120);

  useEffect(() => {
    if (cachedFpsTier !== null) {
      setTier(cachedFpsTier);
      return;
    }
    const onDetected = (next: SmartFpsTier) => setTier(next);
    listeners.add(onDetected);
    startSmartFpsProbe();
    return () => {
      listeners.delete(onDetected);
    };
  }, []);

  return tier;
}

/**
 * Returns GPU-composited spring transition tuned for 120fps smoothness
 * (higher stiffness & slightly lighter mass so 120Hz motion feels razor-crisp).
 */
export function getSmartSpring(fpsTier: SmartFpsTier, reducedMotion = false): Transition {
  if (reducedMotion) {
    return { duration: 0.01 };
  }
  if (fpsTier === 120) {
    return {
      type: 'spring',
      stiffness: 520,
      damping: 38,
      mass: 0.64,
      restDelta: 0.001,
      restSpeed: 0.01,
    };
  }
  return {
    type: 'spring',
    stiffness: 420,
    damping: 34,
    mass: 0.8,
  };
}

/**
 * Framer Motion staggered container & card item variants for the Glassmorphic Bento Grid.
 * Only animates GPU-composited properties (opacity + transform translateY) to sustain 120fps.
 */
export function buildBentoEntranceVariants(
  fpsTier: SmartFpsTier,
  reducedMotion = false
): {
  container: Variants;
  item: Variants;
} {
  if (reducedMotion) {
    return {
      container: {
        hidden: { opacity: 1 },
        visible: { opacity: 1 },
      },
      item: {
        hidden: { opacity: 1, y: 0 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.01 } },
      },
    };
  }

  const spring = getSmartSpring(fpsTier, false);

  return {
    container: {
      hidden: { opacity: 0.99 },
      visible: {
        opacity: 1,
        transition: {
          staggerChildren: fpsTier === 120 ? 0.042 : 0.052,
          delayChildren: 0.015,
        },
      },
    },
    item: {
      hidden: {
        opacity: 0,
        y: 14,
        scale: 0.992,
      },
      visible: {
        opacity: 1,
        y: 0,
        scale: 1,
        transition: spring,
      },
    },
  };
}
