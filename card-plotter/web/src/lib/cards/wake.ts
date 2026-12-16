// In-process wake-ups for the bridge's held ("long") poll. Pure: no database, no server-only import, so it is
// unit-tested with the rest of the library. The server runs as one Node process, so a phone tap can wake the
// bridge's open request directly; a short database re-check in the caller covers anything this cannot see.

export interface Subscription {
  /** Resolves true when notified (also if that happened since subscribing), false on timeout or abort. */
  wait(ms: number, signal?: AbortSignal): Promise<boolean>;
  close(): void;
}

export class Wakeups {
  private subs = new Map<string, Set<() => void>>();

  notify(key: string): void {
    for (const fire of [...(this.subs.get(key) ?? [])]) fire();
  }

  /**
   * Subscribe BEFORE reading the state you are waiting on: a notify between the read and wait() is remembered,
   * so the wake-up cannot be lost.
   */
  subscribe(key: string): Subscription {
    let fired = false;
    let wake: (() => void) | null = null;
    const fire = () => {
      fired = true;
      wake?.();
    };
    let set = this.subs.get(key);
    if (!set) this.subs.set(key, (set = new Set()));
    set.add(fire);
    return {
      wait: (ms, signal) =>
        new Promise<boolean>((resolve) => {
          if (fired) {
            fired = false;
            return resolve(true);
          }
          if (ms <= 0 || signal?.aborted) return resolve(false);
          const done = (v: boolean) => {
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            wake = null;
            fired = false;
            resolve(v);
          };
          const onAbort = () => done(false);
          const timer = setTimeout(() => done(false), ms);
          wake = () => done(true);
          signal?.addEventListener("abort", onAbort, { once: true });
        }),
      close: () => {
        set!.delete(fire);
        if (set!.size === 0 && this.subs.get(key) === set) this.subs.delete(key);
      },
    };
  }
}

/** Longest the server holds a poll open; the bridge's own timers shorten it. Under the 30 s "bridge online" window. */
export const MAX_POLL_WAIT_MS = 15_000;

/** The bridge's `wait_ms` as a safe number of milliseconds (0 = answer now). */
export function clampWaitMs(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return 0;
  return Math.min(MAX_POLL_WAIT_MS, Math.floor(v));
}

/** True when the open session holds a command the bridge has not yet seen (seq above both acked and seen). */
export function hasUnseenCommand(commands: { seq: number }[], ackedSeq: number, seenSeq: number): boolean {
  const floor = Math.max(ackedSeq, seenSeq);
  return commands.some((c) => c.seq > floor);
}
