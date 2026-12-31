interface QueueItem {
  priority: number;
  run: () => Promise<unknown> | unknown;
  resolve: () => void;
}

const queue: QueueItem[] = [];
let scheduled = false;
let running = false;

const idle: (cb: () => void, opts?: { timeout?: number }) => number =
  typeof window !== 'undefined' && 'requestIdleCallback' in window
    ? (cb, opts) => window.requestIdleCallback(cb, opts)
    : (cb) => window.setTimeout(cb, 30);

function pump() {
  scheduled = false;
  if (running || !queue.length) return;
  queue.sort((a, b) => a.priority - b.priority);
  const item = queue.shift()!;
  running = true;
  Promise.resolve()
    .then(() => item.run())
    .catch(() => {})
    .finally(() => {
      running = false;
      item.resolve();
      if (queue.length) schedule();
    });
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  idle(() => pump(), { timeout: 1200 });
}

/**
 * Queue background work (GLB parses, HTTP prefetches) so it yields to the UI
 * and the render loop. Lower priority numbers run first.
 */
export function scheduleIdle<T>(task: () => Promise<T> | T, priority = 1): Promise<T> {
  let promise: Promise<T>;
  return new Promise<T>((resolve, reject) => {
    queue.push({
      priority,
      run: () => {
        promise = Promise.resolve().then(task);
        promise.then(resolve, reject);
        return promise;
      },
      resolve: () => {},
    });
    schedule();
  });
}

/** Wait until the browser is idle (used to defer heavy starts without queueing a task). */
export function whenIdle(): Promise<void> {
  return new Promise((resolve) => idle(() => resolve(), { timeout: 1200 }));
}
