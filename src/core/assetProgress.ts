export interface AssetProgressSnapshot {
  /** Weighted completion of every asset task started so far, 0..1. */
  fraction: number;
  /** Label of the asset that most recently reported progress. */
  label: string;
  active: number;
  done: number;
  total: number;
}

interface AssetTask {
  key: string;
  label: string;
  weight: number;
  fraction: number;
  done: boolean;
}

const tasks = new Map<string, AssetTask>();
const listeners = new Set<(snapshot: AssetProgressSnapshot) => void>();
let lastLabel = '';

function snapshot(): AssetProgressSnapshot {
  let weighted = 0;
  let totalWeight = 0;
  let active = 0;
  let done = 0;
  for (const t of tasks.values()) {
    weighted += t.fraction * t.weight;
    totalWeight += t.weight;
    if (t.done) done++;
    else active++;
  }
  return {
    fraction: totalWeight > 0 ? Math.min(1, weighted / totalWeight) : 0,
    label: lastLabel,
    active,
    done,
    total: tasks.size,
  };
}

function emit() {
  if (!listeners.size) return;
  const snap = snapshot();
  for (const listener of [...listeners]) listener(snap);
}

/** Register a new asset load. Safe to call again for an already tracked key. */
export function startAsset(key: string, label: string, weight = 1) {
  const existing = tasks.get(key);
  if (existing) {
    existing.fraction = 0;
    existing.done = false;
    existing.weight = weight;
  } else {
    tasks.set(key, { key, label, weight, fraction: 0, done: false });
  }
  lastLabel = label;
  emit();
}

/** Report real byte/parse progress (0..1) for an asset. */
export function updateAsset(key: string, fraction: number) {
  const task = tasks.get(key);
  if (!task || task.done) return;
  const clamped = Math.max(task.fraction, Math.min(0.999, fraction));
  if (clamped === task.fraction) return;
  task.fraction = clamped;
  lastLabel = task.label;
  emit();
}

export function finishAsset(key: string) {
  const task = tasks.get(key);
  if (!task || task.done) return;
  task.fraction = 1;
  task.done = true;
  lastLabel = task.label;
  emit();
}

export function getAssetFraction(key: string): number {
  const task = tasks.get(key);
  if (!task) return 0;
  return task.done ? 1 : task.fraction;
}

export function subscribeAssetProgress(listener: (snapshot: AssetProgressSnapshot) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
