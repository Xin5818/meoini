import { useEffect, useState } from "react";
import { db } from "../db/database";
import type { Flashcard } from "../types/word";
import { fetchCompoundAnalysis, type CompoundAnalysis } from "../features/dictionary/compoundAnalysis";
import { WiktionaryProvider } from "../features/dictionary/providers/wiktionaryProvider";
import { useI18n } from "../i18n/I18nProvider";

const provider = new WiktionaryProvider();
const cache = new Map<string, Promise<CompoundAnalysis | undefined>>();

function analyze(word: string) {
  const baseUrl = import.meta.env?.VITE_MORPHOLOGY_API_URL?.trim() ?? "";
  if (!baseUrl) return Promise.resolve(undefined);
  const key = word.normalize("NFC");
  let pending = cache.get(key);
  if (!pending) {
    pending = fetchCompoundAnalysis(key, baseUrl, (part, signal) => provider.search(part, "fi", signal));
    cache.set(key, pending);
    if (cache.size > 128) cache.delete(cache.keys().next().value!);
    void pending.catch(() => cache.delete(key));
  }
  return pending;
}

export function CompoundBreakdown({ card }: { card: Flashcard }) {
  const { t } = useI18n();
  const saved = card.compoundAnalysis ?? card.dictionaryEntry?.compoundAnalysis;
  const [result, setResult] = useState<{ word: string; analysis: CompoundAnalysis } | null>(null);
  useEffect(() => {
    if (saved || card.language !== "fi" || card.cardType === "custom") return;
    let active = true;
    void analyze(card.word).then(async (analysis) => {
      if (!analysis) return;
      await db.transaction("rw", db.flashcards, async () => {
        const latest = await db.flashcards.get(card.id);
        if (!latest || latest.word !== card.word || latest.compoundAnalysis) return;
        await db.flashcards.update(card.id, { compoundAnalysis: analysis });
      });
      if (active) setResult({ word: card.word, analysis });
    }).catch(() => {
      // Optional analysis must not block definitions, playback or review.
    });
    return () => { active = false; };
  }, [card.id, card.word, card.language, card.cardType, saved]);

  const analysis = saved ?? (result?.word === card.word ? result.analysis : undefined);
  if (!analysis || analysis.components.length < 2) return null;
  return <section className="space-y-2 border-b border-border pb-3" aria-label={t("复合词拆解")}>
    <h3 className="text-sm font-semibold text-text">{t("复合词拆解")}</h3>
    <p className="break-words text-lg text-text">{analysis.components.map((part) => part.word).join(" + ")}</p>
    <ul className="space-y-1 text-base text-text">
      {analysis.components.map((part, index) => <li key={index}><span className="font-medium">{part.word}</span> — {part.meaning || t("暂无释义")}</li>)}
    </ul>
  </section>;
}
