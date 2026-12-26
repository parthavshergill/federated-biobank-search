import type { KeyObject } from "node:crypto";
import { openTask, type Clock, type Query, type SignedTask, type SiteAnswer, type SiteManifest, type SiteReply } from "@fbs/contracts";
import type { AuditLog } from "./audit.ts";
import type { HubClient } from "./hub-client.ts";

/** Thrown by an Answerer when the same question may well work in a moment. */
export class TemporaryError extends Error {}

/** Whatever can answer questions for this hospital. In production, a Site over DuckDB. */
export interface Answerer {
  readonly manifest: SiteManifest;
  answer(query: Query): Promise<SiteAnswer>;
}

export interface AgentConfig {
  siteId: string;
  answerer: Answerer;
  hub: HubClient;
  hubPublicKey: KeyObject;
  audit: AuditLog;
  clock: Clock;
}

/**
 * Collects questions from the hub and posts answers back. Every connection
 * starts here, so the hospital needs no inbound firewall rule.
 */
export async function runAgent({ siteId, answerer, hub, hubPublicKey, audit, clock }: AgentConfig, stop: AbortSignal): Promise<void> {
  let introduced = false;
  while (!stop.aborted) {
    try {
      if (!introduced) {
        await hub.introduce(answerer.manifest);
        introduced = true;
        console.log(`${siteId}: connected`);
      }
      const signed = await hub.nextTask();
      if (signed) await handle(signed);
    } catch (error) {
      if (stop.aborted) return;
      console.error(`${siteId}: ${(error as Error).message}; retrying`);
      introduced = false;
      await clock.sleep(2_000, stop);
    }
  }

  async function handle(signed: SignedTask) {
    const task = openTask(signed, siteId, hubPublicKey, clock.now());
    let reply: SiteReply;
    try {
      reply = await answerer.answer(task.request.query);
    } catch (error) {
      // The detail can quote patient values, so it stays in this log.
      console.error(`${siteId}: task ${task.id} failed`, error);
      reply = { status: error instanceof TemporaryError ? "try-again" : "failed" };
    }
    // Written before the reply leaves, so nothing is released unrecorded.
    await audit.append({ at: clock.now().toISOString(), task, reply });
    await hub.reply(task.id, reply);
  }
}
