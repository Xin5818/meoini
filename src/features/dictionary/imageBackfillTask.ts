import type { CardImageInfo, Flashcard } from "../../types/word";
import { needsCardImage } from "./cardImages.ts";

type Report = { total: number; saved: number; notFound: number; failed: number; skipped: number; current: string };
type State = { busy: boolean; report: Report | null; issues: { word: string; reason: string }[] };
type Dependencies = {
  get: (id: string) => Promise<Flashcard | undefined>;
  fetch: (card: Flashcard, signal: AbortSignal) => Promise<CardImageInfo | undefined>;
  save: (id: string, word: string, image: CardImageInfo) => Promise<boolean>;
  delayMs?: number;
};

export function createImageBackfillTask(deps: Dependencies) {
  let state: State = { busy: false, report: null, issues: [] };
  let controller: AbortController | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: State) => { state = next; listeners.forEach((listener) => listener()); };
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    stop: () => controller?.abort(),
    async start(cards: Flashcard[]) {
      if (controller) return;
      const candidates = [...new Map(cards.filter(needsCardImage).map((card) => [card.id, card])).values()];
      if (!candidates.length) return;
      const abort = new AbortController();
      controller = abort;
      const report: Report = { total: candidates.length, saved: 0, notFound: 0, failed: 0, skipped: 0, current: "" };
      const issues: State["issues"] = [];
      const update = (busy: boolean) => publish({ busy, report: { ...report }, issues: [...issues] });
      update(true);
      try {
        for (const candidate of candidates) {
          if (abort.signal.aborted) break;
          report.current = candidate.word;
          update(true);
          try {
            const latest = await deps.get(candidate.id);
            if (abort.signal.aborted) break;
            if (!latest || !needsCardImage(latest)) report.skipped++;
            else {
              const image = await deps.fetch(latest, abort.signal);
              if (abort.signal.aborted) break;
              if (!image) {
                report.notFound++;
                issues.push({ word: latest.word, reason: "未找到可靠配图" });
              } else if (await deps.save(latest.id, latest.word, image)) report.saved++;
              else report.skipped++;
            }
          } catch (error) {
            if (abort.signal.aborted) break;
            report.failed++;
            const message = error instanceof Error ? error.message : "";
            issues.push({ word: candidate.word, reason: message === "IMAGE_RATE_LIMIT" ? "图库限流，请稍后重试" : message === "IMAGE_TIMEOUT" ? "图片查询超时" : "图片查询或保存失败" });
            if (message === "IMAGE_RATE_LIMIT") break;
          }
          report.current = "";
          update(true);
          if (!abort.signal.aborted && (deps.delayMs ?? 1_000) > 0) await new Promise<void>((resolve) => {
            const finish = () => { clearTimeout(timer); abort.signal.removeEventListener("abort", finish); resolve(); };
            const timer = setTimeout(finish, deps.delayMs ?? 1_000);
            abort.signal.addEventListener("abort", finish, { once: true });
          });
        }
      } finally { controller = null; report.current = ""; update(false); }
    },
  };
}
