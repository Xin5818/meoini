import type { CorpusExample, Flashcard } from "../../types/word";
import { highlightExampleWords } from "../flashcards/exampleHighlight.ts";

type Sentence = {
  id?: number;
  text?: string;
  lang?: string;
  license?: string;
  owner?: string;
  is_unapproved?: boolean;
  is_direct?: boolean;
  translations?: Sentence[];
};

function reusable(sentence: Sentence, lang: string) {
  return Number.isSafeInteger(sentence.id) && sentence.id! > 0 &&
    typeof sentence.text === "string" && Boolean(sentence.text.trim()) &&
    sentence.lang === lang && sentence.is_unapproved === false &&
    typeof sentence.owner === "string" && Boolean(sentence.owner.trim()) &&
    (sentence.license === "CC BY 2.0 FR" || sentence.license === "CC0 1.0");
}

export function needsCorpusExamples(card: Flashcard) {
  return card.cardType !== "custom" && card.language === "fi" &&
    Boolean(card.meaning.trim()) && card.exampleOverride === undefined && !card.example?.trim() &&
    !card.userExamples?.some((example) => example.text.trim()) &&
    !card.corpusExamples?.some((example) => example.text.trim()) &&
    !card.dictionaryEntry?.examples?.some((example) => example.kind === "sentence" && example.text.trim());
}

export function parseTatoebaExamples(payload: unknown, word: string): CorpusExample[] {
  if (!payload || typeof payload !== "object" || !("data" in payload) || !Array.isArray(payload.data)) {
    throw new Error("EXAMPLES_PARSE");
  }
  const seen = new Set<string>();
  const result: CorpusExample[] = [];
  for (const raw of payload.data) {
    if (!raw || typeof raw !== "object") throw new Error("EXAMPLES_PARSE");
    const sentence = raw as Sentence;
    if (typeof sentence.text !== "string" || typeof sentence.lang !== "string" || !Number.isSafeInteger(sentence.id)) throw new Error("EXAMPLES_PARSE");
    if (!reusable(sentence, "fin")) continue;
    const text = sentence.text!;
    // Search engines may stem Finnish words. Never trust relevance as a form relation.
    if (!highlightExampleWords(text, [word]).some((part) => part.highlighted)) continue;
    if (!/[.!?…][”"’')]*$/u.test(text.trim()) || text.trim().split(/\s+/u).length < 3 || text.length > 400) continue;
    if (!Array.isArray(sentence.translations)) throw new Error("EXAMPLES_PARSE");
    const translation = sentence.translations.find((item) => item && reusable(item, "eng") && item.is_direct === true);
    if (!translation) continue;
    const key = text.normalize("NFC").toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      text, translation: translation.text, kind: "sentence", source: "Tatoeba",
      sentenceId: sentence.id!, sourceUrl: "https://tatoeba.org/en/sentences/show/" + sentence.id,
      author: sentence.owner!, license: sentence.license as CorpusExample["license"],
      translationId: translation.id, translationAuthor: translation.owner,
      translationLicense: translation.license as CorpusExample["license"],
    });
  }
  return result.sort((a, b) => a.text.length - b.text.length).slice(0, 2);
}

export async function fetchTatoebaExamples(word: string, signal?: AbortSignal, request: typeof fetch = fetch) {
  const token = word.normalize("NFC").trim();
  if (!/^[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u.test(token) || token.length > 64) return [];
  const url = new URL("https://api.tatoeba.org/v1/sentences");
  url.search = new URLSearchParams({
    lang: "fin", q: '"' + token + '"', sort: "relevance", limit: "30",
    is_unapproved: "no", is_orphan: "no", word_count: "3-20",
    "trans:lang": "eng", "trans:is_direct": "yes", "trans:is_unapproved": "no", "trans:is_orphan": "no",
  }).toString();
  const timeout = AbortSignal.timeout(12_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const response = await request(url, { signal: combined });
    if (response.status === 429) throw new Error("EXAMPLES_RATE_LIMIT");
    if (!response.ok) throw new Error("EXAMPLES_HTTP_" + response.status);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw new Error("EXAMPLES_PARSE"); }
    return parseTatoebaExamples(payload, token);
  } catch (error) {
    if (signal?.aborted) throw new Error("EXAMPLES_ABORTED");
    if (timeout.aborted) throw new Error("EXAMPLES_TIMEOUT");
    if (error instanceof Error && error.message.startsWith("EXAMPLES_")) throw error;
    throw new Error("EXAMPLES_NETWORK");
  }
}
