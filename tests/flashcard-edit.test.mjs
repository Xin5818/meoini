import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { db, saveFlashcardContentEdit, getFlashcardsByDeck } from "../src/db/database.ts";
import { createDictionaryFlashcard, applyDictionaryEntryToFlashcard } from "../src/features/dictionary/meaningProcessing.ts";
import { createCustomFlashcard, getFlashcardBack } from "../src/features/flashcards/review.ts";
import { parseFlashcardsFromJson } from "../src/features/import-export/json.ts";

test("review content edit preserves latest scheduling and background examples; overrides survive reload and export", async () => {
  const entry = { word: "nukkua", language: "fi", meanings: [{ text: "to sleep", language: "en" }], examples: [{ text: "Haluan nukkua.", kind: "sentence" }] };
  const original = createDictionaryFlashcard(entry);
  const addedExamples = [{ text: "Yritä nukkua nyt.", kind: "sentence", source: "user" }];
  try {
    await db.flashcards.put({ ...original, dueAt: 1234567, intervalDays: 9, repetitions: 4, userExamples: addedExamples });
    const updated = await saveFlashcardContentEdit({ ...original, meaning: "睡觉", example: "Minä haluan nukkua." }, original);
    assert.equal(updated.dueAt, 1234567);
    assert.equal(updated.intervalDays, 9);
    assert.equal(updated.repetitions, 4);
    assert.deepEqual(updated.userExamples, addedExamples);
    assert.deepEqual(updated.dictionaryEntry, entry);
    assert.equal(getFlashcardBack(updated), "睡觉");
    const reloaded = (await getFlashcardsByDeck(original.deckId)).find((card) => card.id === original.id);
    assert.equal(reloaded.meaning, "睡觉");
    assert.equal(reloaded.example, "Minä haluan nukkua.");
    const refreshed = applyDictionaryEntryToFlashcard(reloaded, entry);
    assert.equal(refreshed.meaning, "睡觉");
    assert.equal(refreshed.example, "Minä haluan nukkua.");
    const exported = parseFlashcardsFromJson(JSON.stringify([refreshed]))[0];
    assert.equal(exported.meaningOverride, "睡觉");
    assert.equal(exported.exampleOverride, "Minä haluan nukkua.");
    await db.flashcards.delete(original.id);
    await assert.rejects(saveFlashcardContentEdit(updated, original), /CARD_NOT_FOUND/);
    assert.equal(await db.flashcards.get(original.id), undefined);
  } finally { await db.flashcards.delete(original.id); }
});

test("custom card editing changes multiline front/back/notes without resetting review", async () => {
  const original = createCustomFlashcard({ front: "Question", back: "Answer", deckId: "default" });
  try {
    await db.flashcards.put({ ...original, repetitions: 7, dueAt: 9999 });
    const updated = await saveFlashcardContentEdit({ ...original, front: "First line\nSecond line", back: "New answer", notes: "Note" }, original);
    assert.equal(updated.front, "First line\nSecond line");
    assert.equal(getFlashcardBack(updated), "New answer");
    assert.equal(updated.notes, "Note");
    assert.equal(updated.repetitions, 7);
    assert.equal(updated.dueAt, 9999);
  } finally { await db.flashcards.delete(original.id); }
});
