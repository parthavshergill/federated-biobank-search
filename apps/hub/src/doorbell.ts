import type { Clock } from "@fbs/contracts";

/**
 * Tells a waiting site that its mailbox has something new, so the hub doesn't
 * have to keep reading the store. It is only a hint: the store holds the task,
 * and a missed ring costs a few seconds.
 */
export interface Doorbell {
  ring(siteId: string): Promise<void>;
  /** Resolves on a ring, or after `ms`. A ring that nobody was waiting for ends the next wait at once. */
  wait(siteId: string, ms: number): Promise<void>;
}

/**
 * Works within one process. With several hubs, a site connected to another one
 * finds its task at the next recheck.
 */
export function memoryDoorbell(clock: Clock): Doorbell {
  const waiting = new Map<string, Set<AbortController>>();
  const missed = new Set<string>();
  return {
    async ring(siteId) {
      const waiters = waiting.get(siteId);
      if (!waiters?.size) missed.add(siteId);
      waiters?.forEach((w) => w.abort());
    },
    async wait(siteId, ms) {
      if (missed.delete(siteId)) return;
      const waiter = new AbortController();
      const waiters = waiting.get(siteId) ?? new Set();
      waiting.set(siteId, waiters.add(waiter));
      await clock.sleep(ms, waiter.signal);
      waiters.delete(waiter);
    },
  };
}
