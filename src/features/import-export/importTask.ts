import type { WordImportRow } from "./wordListParser";

export type NotImported = WordImportRow & {
  id: string; deckId: string; unitId?: string; language: string;
  outcome: "not_found" | "error";
};
export interface BatchProgress {
  total: number; pending: number; querying: number; found: number; notFound: number; failed: number; existing: number;
}
type Message = { key: string; values: Record<string, number> };
type State = { busy: boolean; progress: BatchProgress | null; notImported: NotImported[]; status: Message | null; error: string; target: { deckId: string; unitId?: string; language: string } | null };
type Outcome = "found" | "existing" | "not_found";
type Dependencies = {
  existing: (language: string, deckId: string) => Promise<Set<string>>;
  lookup: (row: WordImportRow, language: string, deckId: string, unitId?: string) => Promise<Outcome>;
  structured: (format: "csv" | "json", text: string, deckId: string, unitId?: string) => Promise<number>;
};

export function createImportTask(deps: Dependencies) {
  let state: State = { busy: false, progress: null, notImported: [], status: null, error: "", target: null };
  const listeners = new Set<() => void>();
  const patch = (change: Partial<State>) => {
    state = { ...state, ...change };
    listeners.forEach((listener) => listener());
  };
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    editWord(id: string, word: string) {
      if (!state.busy) patch({ notImported: state.notImported.map((item) => item.id === id ? { ...item, word } : item) });
    },
    remove(id: string) {
      if (!state.busy) patch({ notImported: state.notImported.filter((item) => item.id !== id) });
    },
    async startTxt(rows: WordImportRow[], language: string, deckId: string, unitId?: string) {
      if (state.busy) return;
      const snapshot = [...new Map(rows.map((row) => [row.word.normalize("NFC").toLocaleLowerCase(), { ...row }])).values()];
      patch({ busy: true, error: "", status: null, progress: null, target: { language, deckId, unitId } });
      try {
        const existing = await deps.existing(language, deckId);
        const candidates = snapshot.filter(({ word }) => !existing.has(word.normalize("NFC").toLocaleLowerCase()));
        const progress: BatchProgress = { total: snapshot.length, pending: candidates.length, querying: 0, found: 0, notFound: 0, failed: 0, existing: snapshot.length - candidates.length };
        patch({ progress: { ...progress } });
        let cursor = 0;
        async function worker() {
          while (cursor < candidates.length) {
            const row = candidates[cursor++];
            progress.pending--;
            progress.querying++;
            patch({ progress: { ...progress } });
            try {
              const outcome = await deps.lookup(row, language, deckId, unitId);
              if (outcome === "found") progress.found++;
              else if (outcome === "existing") progress.existing++;
              else {
                progress.notFound++;
                patch({ notImported: [...state.notImported, { ...row, id: crypto.randomUUID(), language, deckId, unitId, outcome: "not_found" }] });
              }
            } catch {
              progress.failed++;
              patch({ notImported: [...state.notImported, { ...row, id: crypto.randomUUID(), language, deckId, unitId, outcome: "error" }] });
            } finally {
              progress.querying--;
              patch({ progress: { ...progress } });
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(2, candidates.length) }, worker));
        patch({ status: { key: "本次导入报告：新增 {{imported}} 张，跳过已有 {{existing}} 个；成功 {{found}}，查无释义 {{notFound}}，失败 {{failed}}，仍待查询 {{remaining}}。", values: {
          imported: progress.found, existing: progress.existing, found: progress.found, notFound: progress.notFound, failed: progress.failed, remaining: progress.pending,
        } } });
      } catch {
        patch({ error: "保存闪卡失败，请重试。" });
      } finally { patch({ busy: false }); }
    },
    async retry(id: string) {
      if (state.busy) return;
      const item = state.notImported.find((row) => row.id === id);
      if (!item || !item.word.trim()) return;
      const row = { ...item, word: item.word.trim().normalize("NFC") };
      patch({ busy: true, error: "" });
      try {
        const outcome = await deps.lookup(row, row.language, row.deckId, row.unitId);
        patch({ notImported: outcome === "not_found"
          ? state.notImported.map((item) => item.id === id ? { ...row, outcome } : item)
          : state.notImported.filter((item) => item.id !== id) });
      } catch {
        patch({ notImported: state.notImported.map((item) => item.id === id ? { ...row, outcome: "error" } : item) });
      } finally { patch({ busy: false }); }
    },
    async startStructured(format: "csv" | "json", text: string, deckId: string, unitId?: string) {
      if (state.busy) return;
      patch({ busy: true, error: "", status: null, progress: null, target: { deckId, unitId, language: "" } });
      try {
        const count = await deps.structured(format, text, deckId, unitId);
        patch({ status: { key: "成功导入 {{count}} 张闪卡到目标库。", values: { count } } });
      } catch { patch({ error: "保存闪卡失败，请重试。" }); }
      finally { patch({ busy: false }); }
    },
  };
}
