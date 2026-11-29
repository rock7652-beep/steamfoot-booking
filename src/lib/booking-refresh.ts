export function createBookingRefreshGate() {
  return { pending: false, nextAutomaticAt: 0, requested: 0, completed: 0,
    resume: undefined as (() => void) | undefined };
}

/** Automatic polling is throttled; confirmed mutations are retained until read. */
export function createBookingRefresh<T>(options: {
  load: () => Promise<T>;
  apply: (value: T) => void;
  paused: () => boolean;
  onError: () => void;
  onBusy: (busy: boolean) => void;
  gate?: ReturnType<typeof createBookingRefreshGate>;
}) {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const gate = options.gate ?? createBookingRefreshGate();

  async function refresh(manual = false) {
    if (disposed) return;
    if (manual) gate.requested++;
    const urgent = gate.requested > gate.completed;
    if (gate.pending || options.paused()) {
      if (urgent) schedule();
      return;
    }
    if (!urgent && Date.now() < gate.nextAutomaticAt) return;
    const version = gate.requested;
    gate.pending = true;
    gate.nextAutomaticAt = Date.now() + 60_000;
    if (urgent) options.onBusy(true);
    try {
      const value = await options.load();
      // A mutation committed after this read began: discard the older snapshot.
      if (!disposed && !options.paused() && version === gate.requested) {
        options.apply(value);
        gate.completed = version;
      }
    } catch {
      if (!disposed && !options.paused() && version === gate.requested) {
        options.onError();
        // Keep current data and expose retry; do not hammer a failed backend.
        gate.completed = version;
      }
    } finally {
      gate.pending = false;
      if (!disposed && urgent) options.onBusy(false);
      // The current effect owns the retry, including when this effect was disposed.
      if (gate.requested > gate.completed) gate.resume?.();
    }
  }

  function schedule() {
    if (timer) clearTimeout(timer);
    if (disposed) return;
    const urgent = gate.requested > gate.completed;
    if (options.paused() && !urgent) return;
    const delay = gate.pending || options.paused() ? 100 : urgent ? 0 : Math.max(0, gate.nextAutomaticAt - Date.now());
    if (delay > 0) {
      timer = setTimeout(schedule, delay);
      return;
    }
    void refresh();
  }
  gate.resume = schedule;
  return { refresh, schedule, dispose: () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    if (gate.resume === schedule) gate.resume = undefined;
  } };
}
