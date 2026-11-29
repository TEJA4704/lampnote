// A tiny event bus so the parts of the app can talk without knowing each other.

type Handler = (...args: any[]) => void;

const handlers = new Map<string, Set<Handler>>();

export function on(event: string, fn: Handler): () => void {
  let set = handlers.get(event);
  if (!set) handlers.set(event, (set = new Set()));
  set.add(fn);
  return () => set!.delete(fn);
}

export function emit(event: string, ...args: any[]): void {
  const set = handlers.get(event);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(...args);
    } catch (err) {
      console.error(`[bus] handler for "${event}" failed`, err);
    }
  }
}

export function debounce<T extends (...args: any[]) => void>(fn: T, ms: number): T & { flush(): void; cancel(): void } {
  let timer: number | undefined;
  let lastArgs: any[] | null = null;
  const run = () => {
    timer = undefined;
    if (lastArgs) {
      const a = lastArgs;
      lastArgs = null;
      fn(...a);
    }
  };
  const wrapped: any = (...args: any[]) => {
    lastArgs = args;
    if (timer !== undefined) clearTimeout(timer);
    timer = window.setTimeout(run, ms);
  };
  wrapped.flush = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      run();
    }
  };
  wrapped.cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    lastArgs = null;
  };
  return wrapped;
}
