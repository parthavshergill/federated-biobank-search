/** Passed in rather than read globally, so tests can move time themselves. */
export interface Clock {
  now(): Date;
  /** Resolves after `ms`, or as soon as `wake` fires. */
  sleep(ms: number, wake?: AbortSignal): Promise<void>;
}

export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (ms, wake) => new Promise((resolve) => {
    if (wake?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      wake?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    wake?.addEventListener("abort", done);
  }),
};
