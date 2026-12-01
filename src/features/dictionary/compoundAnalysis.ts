import type { DictionaryEntry } from "../../types/word";
export type CompoundAnalysis = NonNullable<DictionaryEntry["compoundAnalysis"]>;

export function parseCompoundComponents(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") throw new Error("COMPOUND_PARSE");
  if (!("components" in payload)) return [];
  const components = payload.components;
  if (!Array.isArray(components) || components.length < 2 || components.length > 4 ||
      components.some((word) => typeof word !== "string" || !/^[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*$/u.test(word))) {
    throw new Error("COMPOUND_PARSE");
  }
  return components as string[];
}

export async function fetchCompoundAnalysis(
  word: string, baseUrl: string,
  lookup: (word: string, signal: AbortSignal) => Promise<DictionaryEntry[]>,
  request: typeof fetch = fetch,
): Promise<CompoundAnalysis | undefined> {
  const token = word.normalize("NFC").trim();
  if (!baseUrl || !/^[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*$/u.test(token) || token.length > 64) return;
  const signal = AbortSignal.timeout(15_000);
  const url = new URL(baseUrl.replace(/\/$/, "") + "/api/finnish/morphology");
  url.searchParams.set("word", token);
  const response = await request(url, { signal });
  if (!response.ok) throw new Error("COMPOUND_HTTP_" + response.status);
  const parts = parseCompoundComponents(await response.json());
  if (!parts.length) return;
  const components: CompoundAnalysis["components"] = [];
  for (const part of parts) {
    const entries = await lookup(part, signal);
    const entry = entries.find((entry) => entry.language === "fi" &&
      entry.word.normalize("NFC").toLocaleLowerCase() === part.normalize("NFC").toLocaleLowerCase());
    const meanings = entry?.meanings.filter((meaning) => !meaning.formOf && meaning.text.trim()) ?? [];
    components.push({ word: part, meaning: meanings.slice(0, 2).map((meaning) => meaning.text).join("; "), sourceUrl: entry?.sourceUrl });
  }
  return { components, source: "Wiktionary", analysisSource: "Omorfi" };
}
