import { useCallback, useMemo, useState } from 'react';

const STORAGE_PREFIX = 'apex_pinned_rows_v1_';

function readPinnedIds(tableKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${tableKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writePinnedIds(tableKey: string, ids: string[]) {
  try {
    if (ids.length === 0) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${tableKey}`);
    } else {
      window.localStorage.setItem(`${STORAGE_PREFIX}${tableKey}`, JSON.stringify(ids));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function usePinnedRows(tableKey: string) {
  const [pinnedList, setPinnedList] = useState<string[]>(() => readPinnedIds(tableKey));

  const pinnedSet = useMemo(() => new Set(pinnedList), [pinnedList]);

  const isPinned = useCallback((id: string) => pinnedSet.has(id), [pinnedSet]);

  const togglePin = useCallback(
    (id: string) => {
      setPinnedList((prev) => {
        const exists = prev.includes(id);
        const next = exists ? prev.filter((item) => item !== id) : [id, ...prev].slice(0, 20);
        writePinnedIds(tableKey, next);
        return next;
      });
    },
    [tableKey]
  );

  const clearPinned = useCallback(() => {
    setPinnedList([]);
    writePinnedIds(tableKey, []);
  }, [tableKey]);

  const sortWithPinnedFirst = useCallback(
    <T,>(items: T[], getId: (item: T) => string): T[] => {
      if (pinnedList.length === 0) return items;
      const order = new Map<string, number>();
      pinnedList.forEach((id, idx) => order.set(id, idx));
      const pinned: T[] = [];
      const rest: T[] = [];
      for (const item of items) {
        if (order.has(getId(item))) {
          pinned.push(item);
        } else {
          rest.push(item);
        }
      }
      if (pinned.length === 0) return items;
      pinned.sort((a, b) => (order.get(getId(a)) ?? 0) - (order.get(getId(b)) ?? 0));
      return [...pinned, ...rest];
    },
    [pinnedList]
  );

  return {
    pinnedIds: pinnedSet,
    pinnedCount: pinnedList.length,
    isPinned,
    togglePin,
    clearPinned,
    sortWithPinnedFirst,
  };
}
