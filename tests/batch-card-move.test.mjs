import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { db, moveFlashcards } from "../src/db/database.ts";
import { createFlashcard } from "../src/features/flashcards/review.ts";

test("batch move changes only deck/unit, preserves scheduling and updates both deck counts", async () => {
  const suffix = crypto.randomUUID();
  const a = "move-a-" + suffix;
  const b = "move-b-" + suffix;
  const unitId = "move-unit-" + suffix;
  const first = { ...createFlashcard({ word: "hyvä", language: "fi", meaning: "good", deckId: a }), repetitions: 4, intervalDays: 9, dueAt: 123456, archivedAt: 100 };
  const second = { ...createFlashcard({ word: "suomi", language: "fi", meaning: "Finnish", deckId: a }), unitId: "old-unit", notes: "keep me", exampleOverride: "Suomi on maa." };
  try {
    await db.decks.bulkPut([{ id: a, name: "A" }, { id: b, name: "B" }]);
    await db.table("units").put({ id: unitId, deckId: b, name: "M2", order: 0 });
    await db.flashcards.bulkPut([first, second]);
    assert.equal(await moveFlashcards([first.id, second.id, first.id], b, unitId), 2);
    assert.deepEqual(await db.flashcards.get(first.id), { ...first, deckId: b, unitId });
    assert.deepEqual(await db.flashcards.get(second.id), { ...second, deckId: b, unitId });
    assert.equal(await db.flashcards.where("deckId").equals(a).count(), 0);
    assert.equal(await db.flashcards.where("deckId").equals(b).count(), 2);
    await moveFlashcards([first.id], b);
    assert.equal((await db.flashcards.get(first.id)).unitId, undefined);
    assert.equal((await db.flashcards.get(first.id)).repetitions, 4);
  } finally {
    await db.flashcards.bulkDelete([first.id, second.id]);
    await db.table("units").delete(unitId);
    await db.decks.bulkDelete([a, b]);
  }
});

test("invalid destination aborts a batch and deleted card IDs are not recreated", async () => {
  const suffix = crypto.randomUUID();
  const a = "move-source-" + suffix;
  const b = "move-target-" + suffix;
  const wrongUnit = "wrong-unit-" + suffix;
  const card = createFlashcard({ word: "kiitos", language: "fi", meaning: "thanks", deckId: a });
  try {
    await db.decks.bulkPut([{ id: a, name: "A" }, { id: b, name: "B" }]);
    await db.table("units").put({ id: wrongUnit, deckId: a, name: "Wrong deck", order: 0 });
    await db.flashcards.put(card);
    await assert.rejects(moveFlashcards([card.id], b, wrongUnit), /INVALID_UNIT/);
    await assert.rejects(moveFlashcards([card.id], "missing-" + suffix), /INVALID_DECK/);
    assert.deepEqual(await db.flashcards.get(card.id), card);
    assert.equal(await moveFlashcards([], b), 0);
    await db.flashcards.delete(card.id);
    assert.equal(await moveFlashcards([card.id], b), 0);
    assert.equal(await db.flashcards.get(card.id), undefined);
  } finally {
    await db.flashcards.delete(card.id);
    await db.table("units").delete(wrongUnit);
    await db.decks.bulkDelete([a, b]);
  }
});
