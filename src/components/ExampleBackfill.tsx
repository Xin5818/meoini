import { useEffect, useRef, useState } from "react";
import { db, saveCorpusExamplesIfMissing } from "../db/database";
import type { Flashcard } from "../types/word";
import { fetchTatoebaExamples, needsCorpusExamples } from "../features/dictionary/tatoebaExamples";
import { useI18n } from "../i18n/I18nProvider";

type Report = { total: number; found: number; empty: number; failed: number; skipped: number; current: string };
type Issue = { word: string; reason: string };

export function ExampleBackfill({ cards, onUpdated }: { cards: Flashcard[]; onUpdated: () => Promise<void> }) {
  const { t } = useI18n();
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [error, setError] = useState("");
  const candidates = cards.filter(needsCorpusExamples);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);

  async function run() {
    if (controller.current || !candidates.length) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError("");
    setIssues([]);
    const next: Report = { total: candidates.length, found: 0, empty: 0, failed: 0, skipped: 0, current: "" };
    const failures: Issue[] = [];
    setReport({ ...next });
    try {
      for (const candidate of candidates) {
        if (abort.signal.aborted) break;
        next.current = candidate.word;
        if (mounted.current) setReport({ ...next });
        try {
          const latest = await db.flashcards.get(candidate.id);
          if (!latest || !needsCorpusExamples(latest)) {
            next.skipped++;
          } else {
            const examples = await fetchTatoebaExamples(latest.word, abort.signal);
            if (abort.signal.aborted) break;
            if (!examples.length) {
              next.empty++;
              failures.push({ word: latest.word, reason: "暂无符合条件的例句" });
            } else if (await saveCorpusExamplesIfMissing(latest.id, examples, latest.word)) {
              next.found++;
            } else next.skipped++;
          }
        } catch (failure) {
          if (abort.signal.aborted) break;
          next.failed++;
          const message = failure instanceof Error ? failure.message : "";
          const reason = message === "EXAMPLES_TIMEOUT" ? "例句查询超时" :
            message === "EXAMPLES_RATE_LIMIT" ? "例句服务限流，请稍后重试" :
            message === "EXAMPLES_NETWORK" ? "例句网络请求失败" :
            message === "EXAMPLES_PARSE" ? "例句数据解析失败" :
            message.startsWith("EXAMPLES_HTTP_") ? "例句服务异常" : "保存例句失败";
          failures.push({ word: candidate.word, reason });
          if (message === "EXAMPLES_RATE_LIMIT") break;
        }
        next.current = "";
        if (mounted.current) { setReport({ ...next }); setIssues([...failures]); }
        if (!abort.signal.aborted) await new Promise<void>((resolve) => {
          const finish = () => { clearTimeout(timer); abort.signal.removeEventListener("abort", finish); resolve(); };
          const timer = setTimeout(finish, 1_000);
          abort.signal.addEventListener("abort", finish, { once: true });
        });
      }
    } catch {
      if (mounted.current) setError("读取闪卡失败，请重试。");
    } finally {
      next.current = "";
      controller.current = null;
      if (mounted.current) {
        setReport({ ...next });
        setIssues(failures);
        setBusy(false);
        try { await onUpdated(); } catch { setError("刷新词库失败，请重试。"); }
      }
    }
  }

  const completed = report ? report.found + report.empty + report.failed + report.skipped : 0;
  return (
    <details className="rounded-lg border border-border bg-surface p-3">
      <summary className="cursor-pointer text-sm">{t("补充缺失例句")} · {candidates.length}</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-text-muted">{t("仅补充缺少例句的芬兰语卡片，保存 Tatoeba 原文与直接英文翻译。")}</p>
        <div className="flex items-center gap-2">
          <button type="button" aria-label={t("补充缺失例句")} title={t("补充缺失例句")} disabled={busy || !candidates.length} onClick={() => void run()} className="h-11 w-11 rounded-lg border border-border text-lg text-primary-text disabled:opacity-40">↻</button>
          {busy && <button type="button" aria-label={t("停止查询")} title={t("停止查询")} onClick={() => controller.current?.abort()} className="h-11 w-11 rounded-lg border border-border text-lg">×</button>}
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
