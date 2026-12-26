import { sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { Query } from "./query.ts";

/** What a researcher submits. Sites see who is asking and why. */
export const QueryRequest = z.strictObject({
  query: Query,
  requester: z.string().min(1).max(200),
  purpose: z.string().min(1).max(500),
});
export type QueryRequest = z.infer<typeof QueryRequest>;

/** One question addressed to one site, valid until it expires. */
export const Task = z.strictObject({
  id: z.uuid(),
  siteId: z.string(),
  expiresAt: z.iso.datetime(),
  request: QueryRequest,
});
export type Task = z.infer<typeof Task>;

/** The exact task text plus the hub's Ed25519 signature over it. */
export const SignedTask = z.strictObject({ body: z.string(), signature: z.base64() });
export type SignedTask = z.infer<typeof SignedTask>;

export function signTask(task: Task, hubPrivateKey: KeyObject): SignedTask {
  const body = JSON.stringify(task);
  return { body, signature: sign(null, Buffer.from(body), hubPrivateKey).toString("base64") };
}

/** Throws unless the hub signed this task, for this site, and it is still valid. */
export function openTask(signed: SignedTask, siteId: string, hubPublicKey: KeyObject, now = new Date()): Task {
  if (!verify(null, Buffer.from(signed.body), hubPublicKey, Buffer.from(signed.signature, "base64"))) {
    throw new Error("task signature is not from the hub");
  }
  const task = Task.parse(JSON.parse(signed.body));
  if (task.siteId !== siteId) throw new Error("task is addressed to another site");
  if (new Date(task.expiresAt) <= now) throw new Error("task has expired");
  return task;
}
