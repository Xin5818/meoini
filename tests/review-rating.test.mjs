import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { db, saveReviewRatingChange } from "../src/db/database.ts";
import { applyReview, createFlashcard } from "../src/features/flashcards/review.ts";
import { applyEarlyPractice, getReviewPlanStats } from "../src/features/flashcards/reviewPlan.ts";
import { reviseReviewRating } from "../src/features/flashcards/reviewRating.ts";

const reviewedAt = new Date(2026, 11, 1, 10).getTime();

test("changing a previous rating recalculates from the original schedule without a second repetition", () => {
  const before = { ...createFlashcard({ word: "suomi", language: "fi", meaning: "Finnish" }), intervalDays: 3, repetitions: 4 };
  const after = applyReview(before, "good", reviewedAt);
  const attempt = { before, after, reviewedAt, mode: "scheduled" };
  const revised = reviseReviewRating(after, attempt, "hard");
  assert.equal(after.intervalDays, 7);
  assert.equal(revised.intervalDays, 1);
  assert.equal(revised.repetitions, 5);
  assert.equal(revised.dueAt, reviewedAt + 86400000);
  assert.equal(revised.lastReviewedAt, reviewedAt);
  assert.equal(revised.lastReviewRating, "hard");
  const again = reviseReviewRating(revised, { ...attempt, after: revised }, "again");
  assert.equal(again.repetitions, 0);
  assert.equal(again.dueAt, reviewedAt + 4 * 3600000);
  const restored = reviseReviewRating(again, { ...attempt, after: again }, "good");
  assert.equal(restored.repetitions, 5);
  assert.equal(restored.intervalDays, 7);
  assert.equal(getReviewPlanStats([restored], reviewedAt).completedToday, 1);
});

test("revising a free-practice rating preserves SRS fields and does not count a second practice", () => {
  const before = { ...createFlashcard({ word: "hyvä", language: "fi", meaning: "good" }), dueAt: reviewedAt + 10 * 86400000, intervalDays: 10, repetitions: 3, earlyReviewCount: 6 };
  const after = { ...applyEarlyPractice(before, reviewedAt), lastReviewRating: "good" };
  const revised = reviseReviewRating(after, { before, after, reviewedAt, mode: "early" }, "again");
  assert.equal(revised.dueAt, before.dueAt);
  assert.equal(revised.intervalDays, before.intervalDays);
  assert.equal(revised.repetitions, before.repetitions);
  assert.equal(revised.earlyReviewCount, 7);
  assert.equal(revised.lastReviewRating, "again");
  assert.equal(getReviewPlanStats([revised], reviewedAt).completedToday, 1);
});

test("revision preserves new content and rejects a newer review or archived card", () => {
  const before = createFlashcard({ word: "kiitos", language: "fi", meaning: "thanks" });
  const after = applyReview(before, "good", reviewedAt);
  const attempt = { before, after, reviewedAt, mode: "scheduled" };
  const latest = { ...after, meaning: "thank you", notes: "edited", userExamples: [{ text: "Kiitos tästä hyvästä ruoasta.", source: "user", kind: "sentence" }] };
  const revised = reviseReviewRating(latest, attempt, "hard");
  assert.equal(revised.meaning, latest.meaning);
  assert.equal(revised.notes, latest.notes);
  assert.deepEqual(revised.userExamples, latest.userExamples);
  assert.throws(() => reviseReviewRating(applyReview(after, "good", reviewedAt + 1000), attempt, "hard"), /REVIEW_RATING_CONFLICT/);
  assert.throws(() => reviseReviewRating({ ...after, archivedAt: reviewedAt + 10 }, attempt, "hard"), /REVIEW_RATING_CONFLICT/);
});

test("rating revision persists once in Dexie and never recreates a deleted card", async () => {
  const before = createFlashcard({ word: "nukkua", language: "fi", meaning: "to sleep" });
  const after = applyReview(before, "good", reviewedAt);
  const attempt = { before, after, reviewedAt, mode: "scheduled" };
  try {
    await db.flashcards.put({ ...after, exampleOverride: "Haluan nukkua." });
    const updated = await saveReviewRatingChange(attempt, "hard");
    assert.equal(updated.exampleOverride, "Haluan nukkua.");
    const saved = await db.flashcards.get(before.id);
    assert.equal(saved.repetitions, 1);
    assert.equal(saved.lastReviewRating, "hard");
    await assert.rejects(saveReviewRatingChange(attempt, "again"), /REVIEW_RATING_CONFLICT/);
    await db.flashcards.delete(before.id);
    await assert.rejects(saveReviewRatingChange({ ...attempt, after: updated }, "good"), /REVIEW_CARD_UNAVAILABLE/);
    assert.equal(await db.flashcards.get(before.id), undefined);
  } finally { await db.flashcards.delete(before.id); }
});
