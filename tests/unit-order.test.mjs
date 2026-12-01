import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { db, saveDeckUnit, getDeckUnits, renameDeckUnits } from "../src/db/database.ts";
import { reorderUnitDrafts } from "../src/features/flashcards/unitOrder.ts";
import { createFlashcard } from "../src/features/flashcards/review.ts";

test("unit dragging reorders drafts without mutating saved data or losing typed names", () => {
  const original = [{ id: "1", name: "M1 edited" }, { id: "2", name: "M2" }, { id: "5", name: "M5" }, { id: "3", name: "M3" }];
  const moved = reorderUnitDrafts(original, "3", "5");
  assert.deepEqual(moved.map((unit) => unit.name), ["M1 edited", "M2", "M3", "M5"]);
  assert.deepEqual(original.map((unit) => unit.id), ["1", "2", "5", "3"]);
  assert.deepEqual(reorderUnitDrafts(moved, "1", "5").map((unit) => unit.id), ["2", "3", "5", "1"]);
  assert.equal(reorderUnitDrafts(original, "missing", "1"), original);
  assert.equal(reorderUnitDrafts(original, "1", "1"), original);
});

test("unit names and order save atomically without changing card progress or resource metadata", async () => {
  const deckId = "unit-sort-" + crypto.randomUUID();
  const units = [0, 1, 2].map((order) => ({ id: deckId + order, deckId, name: "M" + (order + 1), order, resources: [{ title: "Resource", url: "https://example.com" }] }));
  const card = { ...createFlashcard({ word: "hyvä", language: "fi", meaning: "good", deckId }), unitId: units[0].id, repetitions: 4, intervalDays: 9, dueAt: 123456 };
  try {
    await db.table("units").bulkPut(units);
    await db.flashcards.put(card);
    const drafts = reorderUnitDrafts(units.map(({ id, name }) => ({ id, name })), units[2].id, units[0].id);
    drafts[0].name = "New name";
    // Cancelling leaves the database alone.
    assert.deepEqual((await getDeckUnits(deckId)).map((unit) => unit.id), units.map((unit) => unit.id));
    await renameDeckUnits(deckId, drafts, true);
    const saved = await getDeckUnits(deckId);
    assert.deepEqual(saved.map((unit) => unit.id), drafts.map((unit) => unit.id));
    assert.deepEqual(saved.map((unit) => unit.order), [0, 1, 2]);
    assert.equal(saved[0].name, "New name");
    assert.deepEqual(saved[0].resources, units[2].resources);
    assert.deepEqual(await db.flashcards.get(card.id), card);
    const snapshot = await getDeckUnits(deckId);
    await assert.rejects(renameDeckUnits(deckId, drafts.slice(0, 2), true), /UNIT_LIST_CHANGED/);
    await assert.rejects(renameDeckUnits(deckId, [{ id: units[0].id, name: "" }], true), /EMPTY_UNIT_NAME/);
    await assert.rejects(renameDeckUnits(deckId, [drafts[0], drafts[0]], true), /DUPLICATE_UNIT/);
    assert.deepEqual(await getDeckUnits(deckId), snapshot);
  } finally {
    await db.table("units").where("deckId").equals(deckId).delete();
    await db.flashcards.delete(card.id);
  }
});
