import test from "node:test";
import assert from "node:assert/strict";
import { fetchCompoundAnalysis, parseCompoundComponents } from "../src/features/dictionary/compoundAnalysis.ts";

test("compound parser accepts only bounded explicit component lists", () => {
  assert.deepEqual(parseCompoundComponents({ components: ["kirjoitus", "pöytä"] }), ["kirjoitus", "pöytä"]);
  assert.deepEqual(parseCompoundComponents({ lemma: "hyvä" }), []);
  assert.throws(() => parseCompoundComponents({ components: ["pöytä"] }), /COMPOUND_PARSE/);
  assert.throws(() => parseCompoundComponents({ components: ["kirjoitus", "<html>"] }), /COMPOUND_PARSE/);
});

test("compound definitions come from exact Finnish entries, not generated word translations", async () => {
  const calls = [];
  const result = await fetchCompoundAnalysis("kirjoituspöytä", "https://example.test", async (word) => {
    calls.push(word);
    return [
      { word, language: "en", meanings: [{ text: "wrong language", language: "en" }] },
      { word, language: "fi", meanings: [{ text: word === "kirjoitus" ? "writing" : "table", language: "en" }], sourceUrl: "https://en.wiktionary.org/wiki/" + word },
    ];
  }, async (url) => {
    assert.equal(url.searchParams.get("word"), "kirjoituspöytä");
    return new Response(JSON.stringify({ components: ["kirjoitus", "pöytä"] }));
  });
  assert.deepEqual(calls, ["kirjoitus", "pöytä"]);
  assert.deepEqual(result.components.map((part) => part.meaning), ["writing", "table"]);
  assert.equal(result.inferredMeaning, undefined);
  assert.equal(result.analysisSource, "Omorfi");
});

test("missing compound definitions remain empty and HTTP failure is not an invented analysis", async () => {
  const result = await fetchCompoundAnalysis("kirjoituspöytä", "https://example.test", async () => [], async () => new Response(JSON.stringify({ components: ["kirjoitus", "pöytä"] })));
  assert.equal(result.components[0].meaning, "");
  await assert.rejects(fetchCompoundAnalysis("test", "https://example.test", async () => [], async () => new Response("", { status: 503 })), /COMPOUND_HTTP_503/);
  assert.equal(await fetchCompoundAnalysis("test", "", async () => { throw new Error("should not query"); }), undefined);
});
