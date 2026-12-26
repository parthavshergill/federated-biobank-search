import { appendFile } from "node:fs/promises";
import type { KeyObject } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { openTask, SignedTask, type SiteAnswer } from "@fbs/contracts";
import type { Site } from "./site.ts";

export interface AgentConfig {
  siteId: string;
  hubUrl: string;
  token: string;
  hubPublicKey: KeyObject;
  auditPath: string;
}

/**
 * Collects questions from the hub and posts answers back. Every connection
 * starts here, so the hospital needs no inbound firewall rule.
 */
export async function runAgent(site: Site, config: AgentConfig, stop: AbortSignal): Promise<void> {
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(new URL(path, config.hubUrl), {
      method,
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.any([stop, AbortSignal.timeout(60_000)]),
    });
    if (!res.ok) throw new Error(`hub answered ${res.status} to ${method} ${path}`);
    return res;
  };

  let introduced = false;
  while (!stop.aborted) {
    try {
      if (!introduced) {
        await call("PUT", "/site/manifest", site.manifest);
        introduced = true;
        console.log(`${config.siteId}: connected to ${config.hubUrl}`);
      }
      const res = await call("GET", "/site/tasks/next");
      if (res.status === 204) continue;
      await handle(SignedTask.parse(await res.json()));
    } catch (error) {
      if (stop.aborted) return;
      console.error(`${config.siteId}: ${(error as Error).message}; retrying`);
      introduced = false;
      await sleep(2_000, undefined, { signal: stop }).catch(() => {});
    }
  }

  async function handle(signed: SignedTask) {
    const task = openTask(signed, config.siteId, config.hubPublicKey);
    let answer: SiteAnswer;
    try {
      answer = await site.answer(task.request.query);
    } catch (error) {
      // The detail can quote patient values, so it stays in this log.
      console.error(`${config.siteId}: task ${task.id} failed`, error);
      answer = { status: "failed" };
    }
    // Written before the answer leaves, so nothing is released unrecorded.
    await appendFile(config.auditPath, `${JSON.stringify({ at: new Date().toISOString(), task, answer })}\n`);
    await call("POST", `/site/tasks/${task.id}/answer`, answer);
  }
}
