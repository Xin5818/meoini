import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { db } from "../src/db/database.ts";
import { createDefaultDeck } from "../src/types/deck.ts";
import { createFlashcard } from "../src/features/flashcards/review.ts";
import { exportFlashcardsToJson, importFlashcardsFromJson } from "../src/features/import-export/json.ts";
import { exportFlashcardsToCsv, importFlashcardsFromCsv } from "../src/features/import-export/csv.ts";

test("JSON and CSV restore unit names and card membership into a different deck without changing progress", async () => {
  const source = { ...createDefaultDeck(), id: "source" };
  const target = { ...createDefaultDeck(), id: "target" };
  const unit = { id: "unit-source", deckId: source.id, name: 'M1, ä', order: 2 };
  const card = { ...createFlashcard({ word: "pöytä", language: "fi", meaning: "table" }), deckId: source.id, unitId: unit.id, dueAt: 12345, repetitions: 4, intervalDays: 9 };
  try {
    await db.decks.bulkPut([source, target]);
    await db.table("units").put(unit);
    await db.flashcards.put(card);
    const json = await exportFlashcardsToJson(source.id);
    const csv = await exportFlashcardsToCsv(source.id);
    assert.equal(JSON.parse(json).units[0].name, unit.name);
    for (const [contents, importer] of [[json, importFlashcardsFromJson], [csv, importFlashcardsFromCsv]]) {
      await importer(contents, target.id);
      let restored = await db.flashcards.where("deckId").equals(target.id).first();
      assert.notEqual(restored.unitId, unit.id);
      assert.equal((await db.table("units").get(restored.unitId)).name, unit.name);
      assert.equal(restored.dueAt, card.dueAt);
      assert.equal(restored.repetitions, card.repetitions);
      assert.equal(restored.intervalDays, card.intervalDays);
      await db.flashcards.where("deckId").equals(target.id).delete();
    }
    assert.equal(await db.table("units").where("deckId").equals(target.id).count(), 1);
    await importFlashcardsFromCsv('word,language,meaning,unitName\nkoira,fi,dog,M2\nkissa,fi,cat,M2', target.id);
    const cards = await db.flashcards.where("deckId").equals(target.id).toArray();
    assert.equal(cards.length, 2);
    assert.equal(cards[0].unitId, cards[1].unitId);
    await importFlashcardsFromJson(JSON.stringify({ units: [{ id: "empty", deckId: source.id, name: "Empty", order: 3 }], flashcards: [] }), target.id);
    assert.equal((await db.table("units").where("deckId").equals(target.id).toArray()).some((unit) => unit.name === "Empty"), true);
    await assert.rejects(importFlashcardsFromJson(json, target.id, unit.id), /INVALID_UNIT/);
  } finally {
    await db.flashcards.clear(); await db.table("units").clear(); await db.decks.clear();
  }
});
