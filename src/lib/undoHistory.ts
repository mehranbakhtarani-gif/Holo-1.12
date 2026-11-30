export interface UndoHistoryEntry {
  id: string;
  label: string;
  detail?: string;
  timestamp: string;
  undone: boolean;
  undo: () => Promise<void> | void;
}

type Listener = (entries: UndoHistoryEntry[], activeToastId: string | null) => void;

const MAX_ENTRIES = 15;
let entries: UndoHistoryEntry[] = [];
let activeToastId: string | null = null;
let dismissTimer: number | null = null;
const listeners = new Set<Listener>();

function emit() {
  const snapshot = [...entries];
  listeners.forEach((fn) => fn(snapshot, activeToastId));
}

function nowTimeLabel(): string {
  try {
    return new Date().toLocaleTimeString('fa-IR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function pushUndoAction(params: {
  label: string;
  detail?: string;
  undo: () => Promise<void> | void;
  durationMs?: number;
}): string {
  const id = `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const entry: UndoHistoryEntry = {
    id,
    label: params.label,
    detail: params.detail,
    timestamp: nowTimeLabel(),
    undone: false,
    undo: params.undo,
  };
  entries = [entry, ...entries].slice(0, MAX_ENTRIES);
  activeToastId = id;
  if (dismissTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(dismissTimer);
  }
  if (typeof window !== 'undefined') {
    dismissTimer = window.setTimeout(() => {
      if (activeToastId === id) {
        activeToastId = null;
        emit();
      }
    }, params.durationMs ?? 8000);
  }
  emit();
  return id;
}

export async function executeUndoEntry(id: string): Promise<boolean> {
  const target = entries.find((e) => e.id === id);
  if (!target || target.undone) return false;
  await target.undo();
  entries = entries.map((e) => (e.id === id ? { ...e, undone: true } : e));
  if (activeToastId === id) {
    activeToastId = null;
  }
  emit();
  return true;
}

export function dismissUndoToast() {
  activeToastId = null;
  if (dismissTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(dismissTimer);
    dismissTimer = null;
  }
  emit();
}

export function subscribeUndoHistory(listener: Listener): () => void {
  listeners.add(listener);
  listener([...entries], activeToastId);
  return () => {
    listeners.delete(listener);
  };
}
