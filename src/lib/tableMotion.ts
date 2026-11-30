/**
 * Shared Framer Motion physics & row-budget helpers for financial tables,
 * segmented filter controls, and list transitions.
 *
 * Uses compositor-friendly position layout transitions and caps animated row
 * projection at MAX_ANIMATED_TABLE_ROWS to keep filtering silky at 60fps.
 */

export const MAX_ANIMATED_TABLE_ROWS = 80;

export const FILTER_PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 520,
  damping: 38,
  mass: 0.72,
};

export const ROW_LAYOUT_TRANSITION = {
  layout: {
    type: 'spring' as const,
    stiffness: 440,
    damping: 36,
    mass: 0.75,
  },
  opacity: {
    duration: 0.16,
    ease: [0.16, 1, 0.3, 1] as const,
  },
  y: {
    duration: 0.18,
    ease: [0.16, 1, 0.3, 1] as const,
  },
};

export const TABLE_ROW_INITIAL = { opacity: 0, y: 6 };
export const TABLE_ROW_ANIMATE = { opacity: 1, y: 0 };
export const TABLE_ROW_EXIT = { opacity: 0, y: -4 };

export const MAX_STAGGERED_ROW_INDEX = 12;
export const STAGGER_STEP_SECONDS = 0.022;

export const STAGGERED_ROW_VARIANTS = {
  hidden: { opacity: 0, y: 8 },
  visible: (index: number) => {
    const delay = Math.min(Math.max(0, index), MAX_STAGGERED_ROW_INDEX) * STAGGER_STEP_SECONDS;
    return {
      opacity: 1,
      y: 0,
      transition: {
        opacity: {
          duration: 0.18,
          delay,
          ease: [0.16, 1, 0.3, 1] as const,
        },
        y: {
          duration: 0.2,
          delay,
          ease: [0.16, 1, 0.3, 1] as const,
        },
      },
    };
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: {
      duration: 0.12,
      ease: [0.4, 0, 1, 1] as const,
    },
  },
};

export function shouldAnimateTableLayout(visibleRowCount: number): boolean {
  return visibleRowCount > 0 && visibleRowCount <= MAX_ANIMATED_TABLE_ROWS;
}
