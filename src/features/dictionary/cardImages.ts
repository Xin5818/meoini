import type { Flashcard, CardImageInfo } from "../../types/word";

type SearchItem = { id: string; label?: string; description?: string; match?: { language?: string; text?: string } };
const normalize = (text: string) => text.normalize("NFC").toLocaleLowerCase().trim();
const physical = /\b(book|furniture|fruit|vegetable|plant|tree|flower|animal|mammal|bird|fish|insect|vehicle|bus stop|station|building|tool|device|machine|appliance|instrument|clothing|garment|shoe|container|food|dish|beverage|drink|body of water|landform|organ|body part|material|mineral)\b/i;
const abstract = /\b(concept|mathematical|theory|activity|process|sport|fictional|mytholog|heraldic|constellation|software|programming|language|symbol|company|brand|organization)\b/i;

export function imageSearchTerm(card: Flashcard): string | undefined {
  if (card.cardType === "custom" || card.language !== "fi") return;
  const pos = card.partOfSpeech ?? card.dictionaryEntry?.meanings.map((meaning) => meaning.partOfSpeech ?? "").join(",") ?? "";
  if (!/\bnoun\b/i.test(pos) || /proper noun/i.test(pos)) return;
  const lemmas = [...new Set((card.dictionaryEntry?.forms ?? []).map((form) => form.lemma).filter(Boolean))];
  if (lemmas.length > 1) return;
  const word = lemmas[0] ?? card.word;
  return /^[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*$/u.test(word) && word.length <= 64 ? word.normalize("NFC") : undefined;
}

export function needsCardImage(card: Flashcard) {
  return !card.imageBlocked && !card.imageUrl && card.archivedAt === undefined && Boolean(imageSearchTerm(card));
}

export function chooseImageEntity(items: SearchItem[], card: Flashcard): SearchItem | undefined {
  const term = imageSearchTerm(card);
  if (!term) return;
  const gloss = normalize(card.meaningOverride ?? card.dictionaryEntry?.meanings[0]?.text ?? card.meaning);
  const matches = items.filter((item) => {
    const label = normalize(item.label ?? "");
    return /^Q\d+$/.test(item.id) && item.match?.language === "fi" &&
      normalize(item.match.text ?? "") === normalize(term) &&
      label.length >= 2 && (" " + gloss.replace(/[^\p{L}\p{N}]+/gu, " ") + " ").includes(" " + label.replace(/[^\p{L}\p{N}]+/gu, " ") + " ") &&
      physical.test((item.label ?? "") + " " + (item.description ?? "")) && !abstract.test(item.description ?? "");
  });
  return matches.length === 1 ? matches[0] : undefined;
}

async function api(host: string, params: Record<string, string>, signal: AbortSignal, request: typeof fetch) {
  const url = new URL(host + "/w/api.php");
  url.search = new URLSearchParams({ format: "json", origin: "*", ...params }).toString();
  let response: Response;
  try { response = await request(url, { signal }); }
  catch { if (signal.aborted) throw new Error("IMAGE_ABORTED"); throw new Error("IMAGE_NETWORK"); }
  if (response.status === 429) throw new Error("IMAGE_RATE_LIMIT");
  if (!response.ok) throw new Error("IMAGE_HTTP_" + response.status);
  const data = await response.json() as any;
  if (!data || typeof data !== "object" || data.error) throw new Error("IMAGE_PARSE");
  return data;
}

const textOnly = (text: unknown) => typeof text === "string" ? text.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').trim() : "";
function imageFromPage(page: any, entityId: string, term: string, excluded: string[]): CardImageInfo | undefined {
  if (typeof page?.title !== "string" || excluded.includes(page.title) || /\b(map|logo|icon|flag|diagram)\b/i.test(page.title)) return;
  const info = page.imageinfo?.[0];
  const meta = info?.extmetadata;
  const license = textOnly(meta?.LicenseShortName?.value);
  if (!info || !meta || !/^(CC BY(?:-SA)? [\d.]+|CC0(?: [\d.]+)?|Public domain|PD)$/i.test(license)) return;
  const author = textOnly(meta.Artist?.value);
  const licenseUrl = textOnly(meta.LicenseUrl?.value);
  if (/^CC BY/i.test(license) && (!author || !/^https:\/\/creativecommons.org\//.test(licenseUrl))) return;
  if (typeof info.thumburl !== "string" || !/^https:\/\/upload.wikimedia.org\//.test(info.thumburl) || !/^image\/(jpeg|png|webp)$/.test(info.mime ?? "")) return;
  return {
    url: info.thumburl, fileTitle: page.title, entityId, term, author, license,
    licenseUrl: licenseUrl || "https://creativecommons.org/publicdomain/mark/1.0/",
    sourceUrl: "https://commons.wikimedia.org/wiki/" + encodeURIComponent(page.title),
    width: info.thumbwidth, height: info.thumbheight,
  };
}

export async function fetchCardImage(card: Flashcard, excluded: string[] = [], signal?: AbortSignal, request: typeof fetch = fetch): Promise<CardImageInfo | undefined> {
  const term = imageSearchTerm(card);
  if (!term) return;
  const timeout = AbortSignal.timeout(25_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const results = await api("https://www.wikidata.org", { action: "wbsearchentities", search: term, language: "fi", uselang: "en", limit: "5", type: "item" }, combined, request);
    if (!Array.isArray(results.search)) throw new Error("IMAGE_PARSE");
    const entity = chooseImageEntity(results.search, card);
    if (!entity) return;
    const data = await api("https://www.wikidata.org", { action: "wbgetentities", ids: entity.id, props: "claims" }, combined, request);
    const claims = data.entities?.[entity.id]?.claims;
    if (!claims || typeof claims !== "object") throw new Error("IMAGE_PARSE");
    const values = (property: string): string[] => (claims[property] ?? []).filter((claim: any) => claim.rank !== "deprecated" && typeof claim.mainsnak?.datavalue?.value === "string").map((claim: any) => claim.mainsnak.datavalue.value);
    const files = values("P18").slice(0, 5).map((file) => "File:" + file).filter((file) => !excluded.includes(file));
    const common = { action: "query", prop: "imageinfo", iiprop: "url|extmetadata|mime", iiurlwidth: "640" };
    if (files.length) {
      const images = await api("https://commons.wikimedia.org", { ...common, titles: files.join("|") }, combined, request);
      for (const page of Object.values(images.query?.pages ?? {})) {
        const image = imageFromPage(page, entity.id, term, excluded);
        if (image) return image;
      }
    }
    const category = values("P373")[0];
    if (category) {
      const images = await api("https://commons.wikimedia.org", { ...common, generator: "categorymembers", gcmtitle: "Category:" + category, gcmtype: "file", gcmlimit: "12" }, combined, request);
      for (const page of Object.values(images.query?.pages ?? {})) {
        const image = imageFromPage(page, entity.id, term, excluded);
        if (image) return image;
      }
    }
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) throw new Error("IMAGE_TIMEOUT");
    throw error;
  }
}
