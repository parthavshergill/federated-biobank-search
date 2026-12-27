import type { KeyObject } from "node:crypto";
import { openTask, TaskRefused, type Clock, type Query, type SignedTask, type SiteAnswer, type SiteManifest, type SiteReply, type Task } from "@fbs/contracts";
import type { AuditLog } from "./audit.ts";
import type { HubClient } from "./hub-client.ts";
import { tracer, untraced, type Step } from "./tracer.ts";

/** Thrown by an Answerer when the same question may well work in a moment. */
export class TemporaryError extends Error {}

/** Whatever can answer questions for this hospital. In production, a Site over DuckDB. */
export interface Answerer {
  readonly manifest: SiteManifest;
  /** With `step`, the work is done one traced step at a time. The answer is the same. */
  answer(query: Query, step?: Step): Promise<SiteAnswer>;
}

export interface AgentConfig {
  siteId: string;
  answerer: Answerer;
  hub: HubClient;
  hubPublicKey: KeyObject;
  audit: AuditLog;
  clock: Clock;
  /** A millisecond timer. Given only where all data is synthetic, and turns traces on. */
  traceTimer?: (() => number) | undefined;
}

/**
 * Collects questions from the hub and posts answers back. Every connection
 * starts here, so the hospital needs no inbound firewall rule.
 */
export async function runAgent({ siteId, answerer, hub, hubPublicKey, audit, clock, traceTimer }: AgentConfig, stop: AbortSignal): Promise<void> {
  let introduced: string | undefined;
  while (!stop.aborted) {
    try {
      // Again after a data refresh, which changes the date in the manifest.
      const manifest = JSON.stringify(answerer.manifest);
      if (introduced !== manifest) {
        await hub.introduce(answerer.manifest);
        introduced = manifest;
        console.log(`${siteId}: connected`);
      }
      const signed = await hub.nextTask();
      if (signed) await handle(signed);
    } catch (error) {
      if (stop.aborted) return;
      console.error(`${siteId}: ${(error as Error).message}; retrying`);
      introduced = undefined;
      await clock.sleep(2_000, stop);
    }
  }

  async function handle(signed: SignedTask) {
    const trace = traceTimer && tracer(traceTimer);
    const step = trace?.step ?? untraced;
    let task: Task;
    try {
      task = await step("verify", "code", "openTask(signed, siteId, hubPublicKey, now)", () => openTask(signed, siteId, hubPublicKey, clock.now()));
    } catch (error) {
      if (error instanceof TaskRefused) await audit.append({ at: clock.now().toISOString(), refused: error.reason, signed });
      throw error;
    }
    let reply: SiteReply;
    try {
      reply = await answerer.answer(task.request.query, trace?.step);
    } catch (error) {
      // The detail can quote patient values, so it stays in this log.
      console.error(`${siteId}: task ${task.id} failed`, error);
      reply = { status: error instanceof TemporaryError ? "try-again" : "failed" };
    }
    // Written before the reply leaves, so nothing is released unrecorded.
    const entry = { at: clock.now().toISOString(), task, reply };
    await step("audit", "code", "audit.append({ at, task, reply })", () => audit.append(entry));
    await hub.reply(task.id, reply);

    if (!trace || reply.status === "failed" || reply.status === "try-again") return;
    await audit.append({ at: clock.now().toISOString(), taskId: task.id, trace: { steps: trace.steps }, auditCopySent: true });
    // The answer is already in, so a lost trace is not worth reconnecting for.
    await hub.sendTrace(task.id, { steps: trace.steps, audit: entry }).catch((error: Error) => console.error(`${siteId}: trace not sent: ${error.message}`));
  }
}
