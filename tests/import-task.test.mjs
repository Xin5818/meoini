import test from "node:test";
import assert from "node:assert/strict";
import { createImportTask } from "../src/features/import-export/importTask.ts";

test("TXT import continues without a page observer, keeps its target and prevents concurrent batches", async () => {
  let entered;
  let release;
  const started = new Promise((resolve) => { entered = resolve; });
  const blocked = new Promise((resolve) => { release = resolve; });
  const saved = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const task = createImportTask({
    existing: async () => new Set(),
    lookup: async (row, language, deckId, unitId) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      entered();
      await blocked;
      saved.push({ ...row, language, deckId, unitId });
      inFlight--;
      return "found";
    },
    structured: async () => { throw new Error("must not start"); },
  });
  const rows = [{ word: "hyvä", example: "Tämä on hyvä.", translation: "This is good." }, { word: "suomi" }, { word: "kiitos" }];
  const unsubscribe = task.subscribe(() => {});
  const running = task.startTxt(rows, "fi", "deck-a", "unit-a");
  await started;
  unsubscribe();
  rows[0].example = "Changed UI draft";
  await task.startTxt([{ word: "wrong" }], "en", "deck-b", "unit-b");
  await task.startStructured("json", "[]", "deck-b");
  assert.equal(task.getSnapshot().busy, true);
  assert.equal(task.getSnapshot().progress.total, 3);
  assert.equal(task.getSnapshot().target.deckId, "deck-a");
  let remountEvents = 0;
  const remount = task.subscribe(() => { remountEvents++; });
  release();
  await running;
  assert.equal(maxInFlight, 2);
  assert.equal(saved.length, 3);
  assert.ok(saved.every((row) => row.deckId === "deck-a" && row.unitId === "unit-a" && row.language === "fi"));
  assert.equal(saved.find((row) => row.word === "hyvä").example, "Tämä on hyvä.");
  assert.equal(task.getSnapshot().progress.found, 3);
  assert.equal(task.getSnapshot().progress.querying, 0);
  assert.equal(task.getSnapshot().busy, false);
  assert.ok(remountEvents > 0);
  remount();
});

test("import errors terminate individually and existing words remain accurately counted", async () => {
  const task = createImportTask({
    existing: async () => new Set(["old"]),
    lookup: async ({ word }) => {
      if (word === "bad") throw new Error("TIMEOUT");
      return word === "empty" ? "not_found" : word === "duplicate" ? "existing" : "found";
    },
    structured: async () => 0,
  });
  await task.startTxt(["old", "good", "bad", "empty", "duplicate"].map((word) => ({ word })), "fi", "a");
  const { progress, notImported } = task.getSnapshot();
  assert.equal(progress.total, 5);
  assert.equal(progress.found, 1);
  assert.equal(progress.failed, 1);
  assert.equal(progress.notFound, 1);
  assert.equal(progress.existing, 2);
  assert.equal(progress.pending, 0);
  assert.equal(progress.querying, 0);
  assert.equal(notImported.length, 2);
  assert.equal(task.getSnapshot().busy, false);
});

test("not-imported rows remain editable and retryable after the page remounts", async () => {
  const calls = [];
  const task = createImportTask({
    existing: async () => new Set(),
    lookup: async (row, language, deckId, unitId) => {
      calls.push({ ...row, language, deckId, unitId });
      return row.word === "hyvä" ? "found" : "not_found";
    },
    structured: async () => 0,
  });
  const unsubscribe = task.subscribe(() => {});
  await task.startTxt([{ word: "typo", example: "Tämä on hyvä.", translation: "This is good." }], "fi", "deck", "unit");
  unsubscribe();
  const id = task.getSnapshot().notImported[0].id;
  task.editWord(id, "hyvä");
  await task.retry(id);
  assert.equal(task.getSnapshot().notImported.length, 0);
  assert.equal(calls[1].example, "Tämä on hyvä.");
  assert.equal(calls[1].unitId, "unit");
  await task.startTxt([{ word: "other" }], "fi", "deck", "unit");
  task.remove(task.getSnapshot().notImported[0].id);
  assert.equal(task.getSnapshot().notImported.length, 0);
});

test("structured import retains its task and report without a mounted importer", async () => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  const task = createImportTask({
    existing: async () => new Set(),
    lookup: async () => "found",
    structured: async (format, text, deckId, unitId) => {
      await pending;
      assert.deepEqual([format, text, deckId, unitId], ["json", "saved file", "a", "m2"]);
      return 4;
    },
  });
  const unsubscribe = task.subscribe(() => {});
  const running = task.startStructured("json", "saved file", "a", "m2");
  unsubscribe();
  assert.equal(task.getSnapshot().busy, true);
  release();
  await running;
  assert.equal(task.getSnapshot().busy, false);
  assert.equal(task.getSnapshot().status.values.count, 4);
});
