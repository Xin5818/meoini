import { useEffect, useState } from "react";
import { getDeckUnits, moveFlashcards, type DeckUnit } from "../db/database";
import { DEFAULT_DECK_ID, type Deck } from "../types/deck";
import { DeckIcon } from "./DeckIcon";
import { useI18n } from "../i18n/I18nProvider";

export function BatchCardMove({ ids, decks, defaultDeckId, onMoved, onCancel }: {
  ids: string[];
  decks: Deck[];
  defaultDeckId: string;
  onMoved: () => Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [deckId, setDeckId] = useState(defaultDeckId);
  const [unitId, setUnitId] = useState("");
  const [units, setUnits] = useState<DeckUnit[]>([]);
  const [loadingUnits, setLoadingUnits] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const targetDeck = decks.find((deck) => deck.id === deckId);

  useEffect(() => {
    let cancelled = false;
    setLoadingUnits(true);
    setUnits([]);
    setError("");
    void getDeckUnits(deckId).then((saved) => {
      if (!cancelled) setUnits(saved);
    }).catch(() => {
      if (!cancelled) setError("单元操作失败，请重试。");
    }).finally(() => {
      if (!cancelled) setLoadingUnits(false);
    });
    return () => { cancelled = true; };
  }, [deckId]);

  async function move() {
    if (saving || loadingUnits || !targetDeck || !ids.length) return;
    setSaving(true);
    setError("");
    try {
      await moveFlashcards(ids, deckId, unitId || undefined);
      await onMoved();
    } catch {
      setError("移动闪卡失败，请重试。");
    } finally { setSaving(false); }
  }

  return <section aria-label={t("移动所选卡片")} className="space-y-2 rounded-xl border border-border bg-primary p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="shrink-0 text-sm">{t("已选 {{count}} 张", { count: ids.length })}</span>
      <DeckIcon name={targetDeck?.icon ?? "library"} className="h-5 w-5 shrink-0" />
      <select aria-label={t("目标闪卡库")} value={deckId} disabled={saving}
        onChange={(event) => { setDeckId(event.target.value); setUnitId(""); }}
        className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
        {decks.map((deck) => <option key={deck.id} value={deck.id}>{deck.id === DEFAULT_DECK_ID && deck.name === "默认闪卡库" ? t("默认闪卡库") : deck.name}</option>)}
      </select>
      <select aria-label={t("目标单元")} value={unitId} disabled={saving || loadingUnits}
        onChange={(event) => setUnitId(event.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
        <option value="">{t("未分配")}</option>
        {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
      </select>
      <button type="button" aria-label={t("移动所选卡片")} title={t("移动所选卡片")} disabled={saving || loadingUnits || !targetDeck}
        onClick={() => void move()} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary-text text-text-inverse disabled:opacity-40">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h16m-6-6 6 6-6 6" /></svg>
      </button>
      <button type="button" aria-label={t("取消选择")} title={t("取消选择")} disabled={saving} onClick={onCancel} className="h-11 w-11 shrink-0 rounded-lg border border-border bg-surface text-lg disabled:opacity-40">×</button>
    </div>
    {error && <p role="alert" className="text-sm text-error">{t(error)}</p>}
  </section>;
}
