import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Flashcard } from "../types/word";
import { needsCorpusExamples } from "../features/dictionary/tatoebaExamples";
import { exampleBackfillTask } from "../features/dictionary/exampleBackfillStore";
import { useI18n } from "../i18n/I18nProvider";

export function ExampleBackfill({ cards, onUpdated }: { cards: Flashcard[]; onUpdated: () => Promise<void> }) {
  const { t } = useI18n();
  const { busy, report, issues, error } = useSyncExternalStore(exampleBackfillTask.subscribe, exampleBackfillTask.getSnapshot);
  const wasBusy = useRef(busy);
  const candidates = cards.filter(needsCorpusExamples);

  useEffect(() => {
    if (wasBusy.current && !busy) void onUpdated();
    wasBusy.current = busy;
  }, [busy, onUpdated]);

  const completed = report ? report.found + report.empty + report.failed + report.skipped : 0;
  return (
    <details className="rounded-lg border border-border bg-surface p-3">
      <summary className="cursor-pointer text-sm">{t("补充缺失例句")} · {candidates.length}</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-text-muted">{t("仅补充缺少例句的芬兰语卡片，保存 Tatoeba 原文与直接英文翻译。")}</p>
        <div className="flex items-center gap-2">
          <button type="button" aria-label={t("补充缺失例句")} title={t("补充缺失例句")} disabled={busy || !candidates.length} onClick={() => void exampleBackfillTask.start(cards)} className="h-11 w-11 rounded-lg border border-border text-lg text-primary-text disabled:opacity-40">↻</button>
          {busy && <button type="button" aria-label={t("停止查询")} title={t("停止查询")} onClick={() => exampleBackfillTask.stop()} className="h-11 w-11 rounded-lg border border-border text-lg">×</button>}
          {busy && <span role="status" className="text-sm">{report?.current}</span>}
        </div>
        {report && <div role="status" className="space-y-2 text-sm">
          <progress value={completed} max={report.total || 1} className="h-2 w-full" />
          <p>{t("例句补充：成功 {{found}} · 无结果 {{empty}} · 失败 {{failed}} · 跳过 {{skipped}} · 待处理 {{pending}}", { ...report, pending: report.total - completed })}</p>
        </div>}
        {issues.length > 0 && <details><summary className="cursor-pointer text-sm">{t("查看未补充的单词")}</summary><ul className="mt-2 max-h-48 overflow-y-auto text-sm">{issues.map((item, index) => <li key={index}>{item.word} · {t(item.reason)}</li>)}</ul></details>}
        {error && <p role="alert" className="text-sm text-error">{t(error)}</p>}
      </div>
    </details>
  );
}
