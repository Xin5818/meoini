import test from "node:test";
import assert from "node:assert/strict";
import { createExampleBackfillTask } from "../src/features/dictionary/exampleBackfillTask.ts";
const card = (id) => ({ id, word: id, cardType: "dictionary", language: "fi", meaning: "meaning" });

test("route observer unmount does not abort work; remount sees current and completed progress", async () => {
  let release;
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const pending = new Promise((resolve) => { release = resolve; });
  const saved = [];
  const task = createExampleBackfillTask({
    get: async (id) => card(id),
    fetch: async (_, signal) => { entered(); await pending; assert.equal(signal.aborted, false); return [{ text: "example" }]; },
    save: async (id) => { saved.push(id); return true; }, delayMs: 0,
  });
  const unsubscribe = task.subscribe(() => {});
  const running = task.start([card("a"), card("b")]);
  await started;
  unsubscribe();
  assert.equal(task.getSnapshot().busy, true);
  let observations = 0;
  const remount = task.subscribe(() => { observations++; });
  assert.equal(task.getSnapshot().report.current, "a");
  // A second page cannot start a second concurrent batch.
  await task.start([card("c")]);
  release();
  await running;
  assert.deepEqual(saved, ["a", "b"]);
  assert.equal(task.getSnapshot().report.found, 2);
  assert.equal(task.getSnapshot().busy, false);
  assert.ok(observations > 0);
  remount();
});

test("explicit stop leaves pending cards pending instead of reporting failures", async () => {
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const task = createExampleBackfillTask({
    get: async (id) => card(id),
    fetch: async (_, signal) => new Promise((_, reject) => {
      entered();
      signal.addEventListener("abort", () => reject(new Error("EXAMPLES_ABORTED")), { once: true });
    }),
    save: async () => { throw new Error("must not save"); }, delayMs: 0,
  });
  const running = task.start([card("a"), card("b")]);
  await started;
  task.stop();
  await running;
  assert.equal(task.getSnapshot().busy, false);
  assert.equal(task.getSnapshot().report.failed, 0);
  assert.equal(task.getSnapshot().report.found, 0);
  assert.equal(task.getSnapshot().report.total, 2);
});

test("background batch distinguishes empty results from errors and stops on rate limiting", async () => {
  const task = createExampleBackfillTask({
    get: async (id) => card(id),
    fetch: async (word) => { if (word === "empty") return []; throw new Error("EXAMPLES_RATE_LIMIT"); },
    save: async () => true, delayMs: 0,
  });
  await task.start([card("empty"), card("limited"), card("pending")]);
  assert.equal(task.getSnapshot().report.empty, 1);
  assert.equal(task.getSnapshot().report.failed, 1);
  assert.equal(task.getSnapshot().report.total, 3);
  assert.equal(task.getSnapshot().busy, false);
});
