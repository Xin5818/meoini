import { useEffect, useState } from "react";
import { liveQuery } from "dexie";
import { db, saveAutomaticCardImage, removeCardImage } from "../db/database";
import type { Flashcard } from "../types/word";
import { fetchCardImage } from "../features/dictionary/cardImages";
import { useI18n } from "../i18n/I18nProvider";

export function CardImage({ card }: { card: Flashcard }) {
  const { t } = useI18n();
  const [latest, setLatest] = useState(card);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const subscription = liveQuery(() => db.flashcards.get(card.id)).subscribe({
      next: (saved) => { if (saved) setLatest(saved); },
      error: () => setError("读取闪卡失败，请重试。"),
    });
    return () => subscription.unsubscribe();
  }, [card.id]);
  useEffect(() => { setFailed(false); setError(""); }, [latest.imageUrl]);

  async function replace() {
    if (busy || !latest.imageUrl || !latest.imageInfo) return;
    setBusy(true);
    setError("");
    try {
      const expectedUrl = latest.imageUrl;
      const image = await fetchCardImage(latest, [...(latest.rejectedImageFiles ?? []), latest.imageInfo.fileTitle]);
      if (!image) { setError("暂无其他合适图片"); return; }
      if (!(await saveAutomaticCardImage(latest.id, latest.word, image, expectedUrl))) setError("图片已改变，请重试");
    } catch { setError("换图失败，请稍后重试"); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (busy || !latest.imageUrl) return;
    setBusy(true);
    setError("");
    try {
      if (!(await removeCardImage(latest.id, latest.imageUrl))) setError("图片已改变，请重试");
    } catch { setError("移除图片失败，请重试"); }
    finally { setBusy(false); }
  }

  if (!latest.imageUrl) return null;
  const info = latest.imageInfo;
  return <section className="space-y-2 border-t border-border pt-3" aria-label={t("闪卡图片")} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
    {!failed && <img key={latest.imageUrl + retry} src={latest.imageUrl} alt={latest.word || t("闪卡图片")} loading="lazy" decoding="async" referrerPolicy="no-referrer"
      width={info?.width} height={info?.height} onError={() => setFailed(true)} className="max-h-64 w-full rounded-lg object-contain" />}
    <div className="flex justify-end gap-1">
      {failed && <button type="button" aria-label={t("重试加载图片")} title={t("重试加载图片")} onClick={() => { setRetry((value) => value + 1); setFailed(false); }} className="h-9 w-9 rounded-lg border border-border">↻</button>}
      {!failed && info && <button type="button" disabled={busy} aria-label={t("更换图片")} title={t("更换图片")} onClick={() => void replace()} className="h-9 w-9 rounded-lg border border-border disabled:opacity-40">↻</button>}
      <button type="button" disabled={busy} aria-label={t("移除图片")} title={t("移除图片")} onClick={() => void remove()} className="h-9 w-9 rounded-lg border border-border disabled:opacity-40">×</button>
      {info && <details className="relative">
        <summary aria-label={t("图片来源")} title={t("图片来源")} className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg border border-border">ⓘ</summary>
        <div className="absolute bottom-full right-0 z-30 mb-2 max-h-48 w-64 max-w-[calc(100vw-3rem)] space-y-1 overflow-y-auto rounded-lg border border-border bg-surface p-3 text-xs shadow-lg">
          <p>{info.author}</p>
          <a href={info.sourceUrl} target="_blank" rel="noreferrer" className="block text-primary-text underline">Wikimedia Commons</a>
          <a href={info.licenseUrl} target="_blank" rel="noreferrer" className="block text-primary-text underline">{info.license}</a>
        </div>
      </details>}
    </div>
    {failed && <p role="alert" className="text-xs text-text-muted">{t("图片加载失败")}</p>}
    {error && <p role="alert" className="text-xs text-error">{t(error)}</p>}
  </section>;
}
