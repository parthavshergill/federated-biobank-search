import assert from "node:assert/strict";
import { test } from "node:test";
import { systemClock } from "@fbs/contracts";
import { memoryDoorbell } from "../src/doorbell.ts";

const LONG = 60_000;

test("a ring ends every wait for that site at once, and no other site's", async () => {
  const bell = memoryDoorbell(systemClock);
  let other = false;
  void bell.wait("b", 50).then(() => (other = true));
  const waits = [bell.wait("a", LONG), bell.wait("a", LONG)];
  await bell.ring("a");
  await Promise.all(waits);
  assert.equal(other, false);
});

test("a ring that comes before the wait is not lost, and counts once", async () => {
  const bell = memoryDoorbell(systemClock);
  await bell.ring("a");
  await bell.wait("a", LONG);
  const start = performance.now();
  await bell.wait("a", 30);
  assert.ok(performance.now() - start >= 25);
});
