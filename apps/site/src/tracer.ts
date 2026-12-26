import type { TraceStep } from "@fbs/contracts";

/** Runs a piece of work, noting what it was and how long it took if this site traces. */
export type Step = <T>(name: string, kind: TraceStep["kind"], text: string, work: () => T | Promise<T>) => Promise<T>;

export const untraced: Step = async (_name, _kind, _text, work) => work();

/** Starts counting now. `timer` returns milliseconds. */
export function tracer(timer: () => number): { step: Step; steps: TraceStep[] } {
  const began = timer();
  const steps: TraceStep[] = [];
  const round = (ms: number) => Math.round(ms * 100) / 100;
  return {
    steps,
    async step(name, kind, text, work) {
      const start = timer();
      const result = await work();
      steps.push({ name, kind, text, start: round(start - began), ms: round(timer() - start) });
      return result;
    },
  };
}
