import type { Clock } from "@fbs/contracts";

/** Every search costs money, and the page has no login. */
export interface Limiter {
  take(visitor: string): Promise<"ok" | "slow-down" | "day-full">;
}

export const LIMITS = { perVisitorPerMinute: 5, perDay: 100 };

/**
 * `days` holds today's count and must outlive restarts. Visitors are kept only
 * in memory and only for a minute, so no addresses are stored.
 */
export function limiter(clock: Clock, days: { get(day: string): number | undefined; put(day: string, count: number): void }, limits = LIMITS): Limiter {
  let minute = 0;
  let visitors = new Map<string, number>();
  return {
    async take(visitor) {
      const now = clock.now();
      const thisMinute = Math.floor(now.getTime() / 60_000);
      if (thisMinute !== minute) [minute, visitors] = [thisMinute, new Map()];
      const recent = visitors.get(visitor) ?? 0;
      if (recent >= limits.perVisitorPerMinute) return "slow-down";
      const day = now.toISOString().slice(0, 10);
      const today = days.get(day) ?? 0;
      if (today >= limits.perDay) return "day-full";
      visitors.set(visitor, recent + 1);
      days.put(day, today + 1);
      return "ok";
    },
  };
}

/** For one process. The day's count is lost on restart. */
export function memoryLimiter(clock: Clock, limits = LIMITS): Limiter {
  const days = new Map<string, number>();
  return limiter(clock, { get: (day) => days.get(day), put: (day, count) => void days.set(day, count) }, limits);
}
