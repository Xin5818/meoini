import type { CorpusExample, Flashcard } from "../../types/word";
import { needsCorpusExamples } from "./tatoebaExamples.ts";

type Report = { total: number; found: number; empty: number; failed: number; skipped: number; current: string };
type Issue = { word: string; reason: string };
type State = { busy: boolean; report: Report | null; issues: Issue[]; error: string };
type Dependencies = {
  get: (id: string) => Promise<Flashcard | undefined>;
  fetch: (word: string, signal: AbortSignal) => Promise<CorpusExample[]>;
  save: (id: string, examples: CorpusExample[], word: string) => Promise<boolean>;
  delayMs?: number;
};

export function createExampleBackfillTask(deps: Dependencies) {
  let state: State = { busy: false, report: null, issues: [], error: "" };
  let controller: AbortController | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: State) => { state = next; listeners.forEach((listener) => listener()); };
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      // Unsubscribing a page must never cancel the application task.
      return () => { listeners.delete(listener); };
    },
    stop: () => controller?.abort(),
    async start(cards: Flashcard[]) {
      if (controller) return;
      const candidates = [...new Map(cards.filter(needsCorpusExamples).map((card) => [card.id, card])).values()];
      if (!candidates.length) return;
      const abort = new AbortController();
      controller = abort;
      const next: Report = { total: candidates.length, found: 0, empty: 0, failed: 0, skipped: 0, current: "" };
      const issues: Issue[] = [];
      const update = (busy: boolean) => publish({ busy, report: { ...next }, issues: [...issues], error: "" });
      update(true);
      try {
        for (const candidate of candidates) {
          if (abort.signal.aborted) break;
          next.current = candidate.word;
          update(true);
          try {
            const latest = await deps.get(candidate.id);
            if (abort.signal.aborted) break;
            if (!latest || !needsCorpusExamples(latest)) next.skipped++;
            else {
              const examples = await deps.fetch(latest.word, abort.signal);
              if (abort.signal.aborted) break;
              if (!examples.length) {
                next.empty++;
                issues.push({ word: latest.word, reason: "暂无符合条件的例句" });
              } else if (await deps.save(latest.id, examples, latest.word)) next.found++;
              else next.skipped++;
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
            issues.push({ word: candidate.word, reason });
            if (message === "EXAMPLES_RATE_LIMIT") break;
          }
          next.current = "";
          update(true);
          if (!abort.signal.aborted && (deps.delayMs ?? 1_000) > 0) await new Promise<void>((resolve) => {
            const finish = () => { clearTimeout(timer); abort.signal.removeEventListener("abort", finish); resolve(); };
            const timer = setTimeout(finish, deps.delayMs ?? 1_000);
            abort.signal.addEventListener("abort", finish, { once: true });
          });
        }
      } finally {
        next.current = "";
        controller = null;
        update(false);
      }
    },
  };
}
