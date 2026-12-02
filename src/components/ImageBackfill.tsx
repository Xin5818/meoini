import { useEffect, useState, useSyncExternalStore } from "react";
import { liveQuery } from "dexie";
import { db } from "../db/database";
import type { Flashcard } from "../types/word";
import { useI18n } from "../i18n/I18nProvider";
import { useDecks } from "../features/decks/DeckContext";
import { needsCardImage } from "../features/dictionary/cardImages";
import { imageBackfillTask } from "../features/dictionary/imageBackfillStore";

export function ImageBackfill() {
  const { t } = useI18n();
  const { activeDeckId } = useDecks();
  const task = useSyncExternalStore(imageBackfillTask.subscribe, imageBackfillTask.getSnapshot);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    setCards([]);
    setError("");
    const subscription = liveQuery(() => db.flashcards.where("deckId").equals(activeDeckId).toArray()).subscribe({
      next: setCards,
      error: () => setError("读取闪卡失败，请重试。"),
    });
    return () => subscription.unsubscribe();
  }, [activeDeckId]);
  const count = cards.filter(needsCardImage).length;
  const report = task.report;
  const completed = report ? report.saved + report.notFound + report.failed + report.skipped : 0;
  return <section className="space-y-3 rounded-2xl border border-border bg-surface p-4">
    <h2 className="text-sm font-semibold">{t("批量配图")}</h2>
    <p className="text-xs text-text-muted">{t("为当前词库的具体名词匹配在线缩略图，只保存链接；不覆盖已有图片。")}</p>
    <div className="flex items-center gap-2">
      <button type="button" disabled={task.busy || !count} aria-label={t("开始批量配图")} title={t("开始批量配图")} onClick={() => void imageBackfillTask.start(cards)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-border text-primary-text disabled:opacity-40">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8" cy="8" r="1.5" /><path d="m3 17 5-5 4 4 4-6 5 7" /></svg>
      </button>
      {task.busy && <button type="button" aria-label={t("停止查询")} title={t("停止查询")} onClick={() => imageBackfillTask.stop()} className="h-11 w-11 rounded-lg border border-border text-lg">×</button>}
      <span className="text-sm">{task.busy ? report?.current : t("可处理 {{count}} 张", { count })}</span>
    </div>
    {report && <div role="status" className="space-y-2 text-sm">
      <progress value={completed} max={report.total || 1} className="h-2 w-full" />
      <p>{t("配图：成功 {{saved}} · 未匹配 {{notFound}} · 失败 {{failed}} · 跳过 {{skipped}} · 待处理 {{pending}}", { ...report, pending: report.total - completed })}</p>
    </div>}
    {task.issues.length > 0 && <details><summary className="cursor-pointer text-sm">{t("查看未配图单词")}</summary><ul className="mt-2 max-h-48 overflow-y-auto text-sm">{task.issues.map((item, index) => <li key={index}>{item.word} · {t(item.reason)}</li>)}</ul></details>}
    {error && <p role="alert" className="text-sm text-error">{t(error)}</p>}
  </section>;
}
