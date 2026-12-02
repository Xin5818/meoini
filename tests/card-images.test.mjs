import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { needsCardImage, imageSearchTerm, chooseImageEntity, fetchCardImage } from "../src/features/dictionary/cardImages.ts";
import { createImageBackfillTask } from "../src/features/dictionary/imageBackfillTask.ts";
import { db, saveAutomaticCardImage, removeCardImage } from "../src/db/database.ts";
import { createFlashcard } from "../src/features/flashcards/review.ts";
import { parseFlashcardsFromJson } from "../src/features/import-export/json.ts";

const card = { ...createFlashcard({ word: "pöytä", language: "fi", meaning: "table" }), partOfSpeech: "Noun" };
const entity = { id: "Q14748", label: "table", description: "piece of furniture with a flat top", match: { language: "fi", text: "pöytä" } };
const image = { url: "https://upload.wikimedia.org/example.jpg", fileTitle: "File:Table.jpg", entityId: "Q14748", term: "pöytä", sourceUrl: "https://commons.wikimedia.org/wiki/File:Table.jpg", author: "Author", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/" };

test("image eligibility preserves manual images, removal choices and skips non-nouns", () => {
  assert.equal(needsCardImage(card), true);
  assert.equal(needsCardImage({ ...card, imageUrl: "https://example.com/manual.jpg" }), false);
  assert.equal(needsCardImage({ ...card, imageBlocked: true }), false);
  assert.equal(needsCardImage({ ...card, partOfSpeech: "Adverb" }), false);
  assert.equal(needsCardImage({ ...card, partOfSpeech: "Proper noun" }), false);
  assert.equal(needsCardImage({ ...card, cardType: "custom" }), false);
  assert.equal(imageSearchTerm({ ...card, word: "pöydällä", dictionaryEntry: { meanings: [], forms: [{ lemma: "pöytä" }] } }), "pöytä");
});

test("entity matching requires exact Finnish name, English gloss, physical description and no ambiguity", () => {
  assert.equal(chooseImageEntity([entity], card)?.id, "Q14748");
  assert.equal(chooseImageEntity([{ ...entity, match: { language: "fi", text: "pöytätennis" } }], card), undefined);
  assert.equal(chooseImageEntity([{ ...entity, description: "mathematical concept" }], card), undefined);
  assert.equal(chooseImageEntity([{ ...entity, label: "chair" }], card), undefined);
  assert.equal(chooseImageEntity([entity, { ...entity, id: "Q123" }], card), undefined);
});

test("image lookup follows Wikidata P18 and accepts only a usable thumbnail and license", async () => {
  const calls = [];
  const request = async (url) => {
    calls.push(url);
    const action = url.searchParams.get("action");
    if (action === "wbsearchentities") return Response.json({ search: [entity] });
    if (action === "wbgetentities") return Response.json({ entities: { Q14748: { claims: { P18: [{ mainsnak: { datavalue: { value: "Table.jpg" } } }] } } } });
    return Response.json({ query: { pages: { 1: { title: "File:Table.jpg", imageinfo: [{ thumburl: image.url, mime: "image/jpeg", thumbwidth: 640, thumbheight: 400, extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, LicenseUrl: { value: image.licenseUrl }, Artist: { value: "<b>Author</b>" } } }] } } } });
  };
  const result = await fetchCardImage(card, [], undefined, request);
  assert.equal(result.url, image.url);
  assert.equal(result.author, "Author");
  assert.equal(result.width, 640);
  assert.equal(calls[0].searchParams.get("search"), "pöytä");
  assert.equal(calls[2].searchParams.get("iiurlwidth"), "640");
  await assert.rejects(fetchCardImage(card, [], undefined, async () => new Response("", { status: 429 })), /IMAGE_RATE_LIMIT/);
});

test("image saves are atomic and preserve progress; removed images stay blocked and JSON retains links", async () => {
  const original = { ...card, dueAt: 12345, intervalDays: 9, repetitions: 4 };
  try {
    await db.flashcards.put(original);
    assert.equal(await saveAutomaticCardImage(card.id, card.word, image), true);
    assert.equal(await saveAutomaticCardImage(card.id, card.word, image), false);
    const stored = await db.flashcards.get(card.id);
    assert.equal(stored.dueAt, original.dueAt);
    assert.equal(stored.repetitions, original.repetitions);
    assert.deepEqual(parseFlashcardsFromJson(JSON.stringify([stored]))[0].imageInfo, image);
    assert.equal(await removeCardImage(card.id, image.url), true);
    assert.equal(needsCardImage(await db.flashcards.get(card.id)), false);
    assert.equal(await saveAutomaticCardImage(card.id, card.word, image), false);
    await db.flashcards.delete(card.id);
    assert.equal(await saveAutomaticCardImage(card.id, card.word, image), false);
    assert.equal(await db.flashcards.get(card.id), undefined);
  } finally { await db.flashcards.delete(card.id); }
});

test("image batch continues after page unsubscribe, prevents a duplicate task and retains progress", async () => {
  let entered;
  let release;
  const started = new Promise((resolve) => { entered = resolve; });
  const blocked = new Promise((resolve) => { release = resolve; });
  let saves = 0;
  const task = createImageBackfillTask({
    get: async () => card,
    fetch: async (_, signal) => { entered(); await blocked; assert.equal(signal.aborted, false); return image; },
    save: async () => { saves++; return true; }, delayMs: 0,
  });
  const unsubscribe = task.subscribe(() => {});
  const running = task.start([card]);
  await started;
  unsubscribe();
  await task.start([card]);
  assert.equal(task.getSnapshot().busy, true);
  release();
  await running;
  assert.equal(saves, 1);
  assert.equal(task.getSnapshot().report.saved, 1);
  assert.equal(task.getSnapshot().busy, false);
});

test("replacing an image rejects stale edits and preserves the review schedule", async () => {
  const original = { ...card, dueAt: 12345, intervalDays: 9, repetitions: 4, imageUrl: image.url, imageInfo: image };
  const replacement = { ...image, url: "https://upload.wikimedia.org/other.jpg", fileTitle: "File:Other.jpg" };
  try {
    await db.flashcards.put(original);
    assert.equal(await saveAutomaticCardImage(card.id, card.word, replacement, "stale-url"), false);
    assert.equal(await saveAutomaticCardImage(card.id, card.word, replacement, image.url), true);
    const stored = await db.flashcards.get(card.id);
    assert.equal(stored.imageUrl, replacement.url);
    assert.deepEqual(stored.rejectedImageFiles, [image.fileTitle]);
    for (const field of ["dueAt", "intervalDays", "repetitions"]) assert.equal(stored[field], original[field]);
  } finally { await db.flashcards.delete(card.id); }
});

test("stopping a batch cancels the request without saving or marking it failed", async () => {
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  let saves = 0;
  const task = createImageBackfillTask({
    get: async () => card,
    fetch: async (_, signal) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
      entered();
    }),
    save: async () => { saves++; return true; }, delayMs: 0,
  });
  const running = task.start([card]);
  await started;
  task.stop();
  await running;
  assert.equal(saves, 0);
  assert.equal(task.getSnapshot().busy, false);
  assert.equal(task.getSnapshot().report.failed, 0);
  assert.equal(task.getSnapshot().report.saved, 0);
  assert.equal(task.getSnapshot().report.total, 1);
});
