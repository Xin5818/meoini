import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseTatoebaExamples, fetchTatoebaExamples, needsCorpusExamples } from "../src/features/dictionary/tatoebaExamples.ts";
import { createDictionaryFlashcard, applyDictionaryEntryToFlashcard } from "../src/features/dictionary/meaningProcessing.ts";

const fixture = JSON.parse(await readFile(new URL("./fixtures/tatoeba-nukkua.json", import.meta.url), "utf8"));

test("real Tatoeba nukkua payload keeps exact Finnish sentences and direct translations with attribution", () => {
  const examples = parseTatoebaExamples(fixture, "nukkua");
  assert.equal(examples.length, 2);
  assert.ok(examples.every((example) => example.text.includes("nukkua")));
  assert.ok(examples.every((example) => example.translation && example.author && example.translationAuthor));
  assert.ok(examples.every((example) => example.source === "Tatoeba" && example.license === "CC BY 2.0 FR" && example.sourceUrl.endsWith(String(example.sentenceId))));
  assert.equal(parseTatoebaExamples(fixture, "unrelated").length, 0);
});

test("Tatoeba rejects indirect translations, unapproved and unlicensed sentences and deduplicates", () => {
  const sentence = structuredClone(fixture.data.find((item) => item.text.includes("nukkua")));
  const parse = (item) => parseTatoebaExamples({ data: [item] }, "nukkua");
  assert.equal(parse({ ...sentence, lang: "eng" }).length, 0);
  assert.equal(parse({ ...sentence, license: "PROBLEM" }).length, 0);
  assert.equal(parse({ ...sentence, is_unapproved: true }).length, 0);
  assert.equal(parse({ ...sentence, owner: null }).length, 0);
  assert.equal(parse({ ...sentence, translations: sentence.translations.map((item) => ({ ...item, is_direct: false })) }).length, 0);
  assert.equal(parse({ ...sentence, translations: sentence.translations.map((item) => ({ ...item, license: "PROBLEM" })) }).length, 0);
  assert.equal(parse({ ...sentence, text: "laittaa nukkua" }).length, 0);
  assert.equal(parseTatoebaExamples({ data: [sentence, sentence] }, "nukkua").length, 1);
  assert.throws(() => parseTatoebaExamples({ results: [] }, "nukkua"), /EXAMPLES_PARSE/);
});

test("Tatoeba fetch encodes Finnish text and keeps rate limit, HTTP, parse, network and cancel distinct", async () => {
  await fetchTatoebaExamples("hyvä", undefined, async (url) => {
    assert.equal(url.searchParams.get("q"), '"hyvä"');
    assert.equal(url.searchParams.get("sort"), "relevance");
    assert.equal(url.searchParams.get("trans:is_direct"), "yes");
    return new Response(JSON.stringify({ data: [] }));
  });
  await assert.rejects(fetchTatoebaExamples("nukkua", undefined, async () => new Response("", { status: 429 })), /EXAMPLES_RATE_LIMIT/);
  await assert.rejects(fetchTatoebaExamples("nukkua", undefined, async () => new Response("", { status: 503 })), /EXAMPLES_HTTP_503/);
  await assert.rejects(fetchTatoebaExamples("nukkua", undefined, async () => new Response("html")), /EXAMPLES_PARSE/);
  await assert.rejects(fetchTatoebaExamples("nukkua", undefined, async () => { throw new TypeError("fetch failed"); }), /EXAMPLES_NETWORK/);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(fetchTatoebaExamples("nukkua", abort.signal, async (_, { signal }) => { signal.throwIfAborted(); }), /EXAMPLES_ABORTED/);
});

test("only dictionary Finnish cards missing all sentence sources are eligible", () => {
  const card = createDictionaryFlashcard({ word: "nukkua", language: "fi", meanings: [{ text: "to sleep", language: "en" }] });
  assert.equal(needsCorpusExamples(card), true);
  assert.equal(needsCorpusExamples({ ...card, userExamples: [{ text: "Haluan nukkua." }] }), false);
  assert.equal(needsCorpusExamples({ ...card, example: "Haluan nukkua." }), false);
  assert.equal(needsCorpusExamples({ ...card, cardType: "custom" }), false);
  assert.equal(needsCorpusExamples({ ...card, language: "en" }), false);
  assert.equal(needsCorpusExamples({ ...card, dictionaryEntry: { ...card.dictionaryEntry, examples: [{ text: "laittaa nukkumaan", kind: "collocation" }] } }), true);
});

test("saving corpus examples preserves scheduling, guards concurrent edits/deletions and survives JSON export", async () => {
  await import("fake-indexeddb/auto");
  const { db, saveCorpusExamplesIfMissing } = await import("../src/db/database.ts");
  const { parseFlashcardsFromJson } = await import("../src/features/import-export/json.ts");
  const card = createDictionaryFlashcard({ word: "nukkua", language: "fi", meanings: [{ text: "to sleep", language: "en" }] });
  card.dueAt = 123456;
  card.intervalDays = 17;
  card.repetitions = 8;
  const examples = parseTatoebaExamples(fixture, "nukkua");
  try {
    await db.flashcards.put(card);
    assert.equal(await saveCorpusExamplesIfMissing(card.id, examples, "wrong word"), false);
    assert.equal(await saveCorpusExamplesIfMissing(card.id, examples, card.word), true);
    const saved = await db.flashcards.get(card.id);
    assert.equal(saved.dueAt, card.dueAt);
    assert.equal(saved.intervalDays, card.intervalDays);
    assert.equal(saved.repetitions, card.repetitions);
    assert.equal(saved.meaning, card.meaning);
    assert.deepEqual(saved.corpusExamples, examples);
    assert.equal(needsCorpusExamples(saved), false);
    assert.equal(await saveCorpusExamplesIfMissing(card.id, examples, card.word), false);
    assert.deepEqual(parseFlashcardsFromJson(JSON.stringify([saved]))[0].corpusExamples, examples);
    const refreshed = applyDictionaryEntryToFlashcard(saved, card.dictionaryEntry);
    assert.deepEqual(refreshed.corpusExamples, examples);
    await db.flashcards.update(card.id, { corpusExamples: undefined, userExamples: [{ text: "My own example.", kind: "sentence", source: "user" }] });
    assert.equal(await saveCorpusExamplesIfMissing(card.id, examples, card.word), false);
    await db.flashcards.delete(card.id);
    assert.equal(await saveCorpusExamplesIfMissing(card.id, examples, card.word), false);
    assert.equal(await db.flashcards.get(card.id), undefined);
  } finally { await db.flashcards.delete(card.id); }
});
