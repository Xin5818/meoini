import type { DictionaryEntry } from "../../types/word";
import { FreeDictionaryApiProvider } from "./providers/freeDictionaryApiProvider";
import {
  WiktionaryProvider,
  wiktionaryOpenSearch,
} from "./providers/wiktionaryProvider";

export interface DictionaryProvider {
  search(word: string, language: string, signal?: AbortSignal): Promise<DictionaryEntry[]>;
}

export type DictionaryProviderError =
  | "network"
  | "timeout"
  | "rate_limit"
  | "unsupported_language"
  | "provider";

const freeDictionary = new FreeDictionaryApiProvider();
const wiktionary = new WiktionaryProvider();

const LANGUAGE_META: Record<
  string,
  { label: string; suggestHost: string; chain: DictionaryProvider[] }
> = {
  en: {
    label: "English",
    suggestHost: "en.wiktionary.org",
    chain: [freeDictionary, wiktionary],
  },
  fi: {
    label: "Finnish",
    suggestHost: "en.wiktionary.org",
    chain: [wiktionary],
  },
};

export function getSupportedDictionaryLanguages() {
  return Object.keys(LANGUAGE_META);
}

export function getLanguageLabel(code: string) {
  return LANGUAGE_META[code]?.label ?? code;
}

function assertLanguage(language: string) {
  if (!LANGUAGE_META[language]) {
    throw new Error(`UNSUPPORTED:暂不支持该语言的在线词典：${language}`);
  }
}

/** Exact lookup only — used by search orchestration. */
export async function searchDictionaryExact(
  word: string,
  language: string,
  signal?: AbortSignal,
): Promise<DictionaryEntry[]> {
  assertLanguage(language);
  const { chain } = LANGUAGE_META[language];
  let lastError: unknown;

  for (const provider of chain) {
    try {
      const entries = await provider.search(word, language, signal);
      if (entries.length > 0) return entries;
    } catch (err) {
      lastError = err;
      if (err instanceof Error && ["NETWORK", "TIMEOUT", "RATE_LIMIT", "ABORTED"].includes(err.message)) throw err;
    }
  }

  if (lastError instanceof Error && lastError.message.startsWith("PROVIDER")) {
    throw lastError;
  }
  if (language === "fi") {
    return lookupFinnishLemma(word, signal);
  }
  return [];
}

async function lookupFinnishLemma(word: string, signal?: AbortSignal): Promise<DictionaryEntry[]> {
  const baseUrl = import.meta.env?.VITE_MORPHOLOGY_API_URL?.trim();
  const token = word.normalize("NFC").trim();
  if (!baseUrl || !/^\p{Script=Latin}+(?:-\p{Script=Latin}+)*$/u.test(token) || token.length > 64) return [];

  const timeout = AbortSignal.timeout(4_000);
  let response: Response;
  try {
    response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/finnish/morphology?word=${encodeURIComponent(token)}`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch {
    throw new Error(signal?.aborted ? "ABORTED" : timeout.aborted ? "TIMEOUT" : "NETWORK");
  }
  if (response.status === 429) throw new Error("RATE_LIMIT");
  if (!response.ok) throw new Error(`PROVIDER_${response.status}`);
  const result = await response.json() as { lemma?: string };
  if (typeof result.lemma !== "string" || !result.lemma || result.lemma === token) return [];

  const lemma = result.lemma;
  const entries = await wiktionary.search(lemma, "fi", signal);
  return entries.filter((entry) => entry.meanings.length > 0).map((entry) => ({
    word,
    language: "fi",
    meanings: entry.meanings.map((meaning) => ({ ...meaning, formOf: lemma })),
    forms: [{ word, lemma, grammaticalForm: "Omorfi", sourceUrl: entry.sourceUrl }],
    source: entry.source,
    sourceUrl: entry.sourceUrl,
  }));
}

/** @deprecated Use searchDictionarySmart from dictionarySearch.ts */
export async function searchDictionary(
  word: string,
  language: string,
): Promise<DictionaryEntry[]> {
  return searchDictionaryExact(word, language);
}

export async function suggestDictionaryWords(
  prefix: string,
  language: string,
  limit = 10,
  signal?: AbortSignal,
): Promise<string[]> {
  assertLanguage(language);
  const host = LANGUAGE_META[language].suggestHost;
  return wiktionaryOpenSearch(prefix, host, limit, signal);
}

export async function getBriefGloss(
  word: string,
  language: string,
): Promise<string | undefined> {
  assertLanguage(language);
  return wiktionary.briefGloss(word, language);
}
