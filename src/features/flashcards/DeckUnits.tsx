import { useCallback, useEffect, useState } from "react";
import { assignDeckUnit, renameDeckUnits, deleteDeckUnit, getDeckUnits, moveDeckUnit, saveDeckUnit, type DeckUnit } from "../../db/database";
import { useI18n } from "../../i18n/I18nProvider";

export function matchesUnit(unitId: string | undefined, scope: string) {
  return scope === "all" || (scope === "unassigned" ? !unitId : unitId === scope);
}

export function DeckUnits({ deckId, scope, onChange, selected, onAssigned, counts, tree = false }:  {
  deckId: string;
  scope: string;
  onChange: (value: string) => void;
  counts?: Record<string, number>;
  tree?: boolean;
  selected?: string[];
  onAssigned?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [units, setUnits] = useState<DeckUnit[]>([]);
  const [nameDrafts, setNameDrafts] = useState<{ id: string; name: string }[] | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState("unassigned");
  const load = useCallback(async () => {
    setUnits(await getDeckUnits(deckId));
  }, [deckId]);

  useEffect(() => { void load().catch(() => setError(true)); }, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(false);
    try {
      await action();
      await load();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  function edit(unit?: DeckUnit) {
    const name = window.prompt(t("单元名称"), unit?.name ?? "")?.trim();
    if (!name) return;
    void run(async () => {
      await saveDeckUnit({ ...unit, id: unit?.id ?? crypto.randomUUID(), deckId, name, order: unit?.order ?? (units.at(-1)?.order ?? -1) + 1 });
      if (!unit) onChange("all");
    });
  }

  const current = units.find((unit) => unit.id === scope);
  const index = current ? units.indexOf(current) : -1;
  return (
    <section className="space-y-2">
      <div className="space-y-2">
        {tree ? (
          <ul className="space-y-1">
            {[{ id: "all", name: t("全部单元") }, { id: "unassigned", name: t("未分配") }, ...units].map((unit) => (
              <li key={unit.id}>
                <button type="button" aria-pressed={scope === unit.id} onClick={() => onChange(unit.id)}
                  className={"flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm " + (scope === unit.id ? "bg-primary text-primary-text" : "hover:bg-surface-hover")}>
                  <span className="min-w-0 flex-1 break-words">{unit.name}</span>
                  {counts && <span className="shrink-0 text-xs text-text-muted">{counts[unit.id] ?? 0}</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : (
        <select aria-label={t("单元")} value={scope} onChange={(event) => onChange(event.target.value)} className="w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
          <option value="all">{t("全部单元")}{counts ? " · " + (counts.all ?? 0) : ""}</option>
          <option value="unassigned">{t("未分配")}{counts ? " · " + (counts.unassigned ?? 0) : ""}</option>
          {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}{counts ? " · " + (counts[unit.id] ?? 0) : ""}</option>)}
        </select>
        )}
        <div className="flex flex-wrap items-center gap-2">
        {onAssigned && <UnitButton label={t("添加单元")} symbol="+" disabled={busy} onClick={() => edit()} />}
        {onAssigned && units.length > 0 && <UnitButton label={t("批量修改单元名称")} symbol="✎" disabled={busy} onClick={() => setNameDrafts(units.map(({ id, name }) => ({ id, name })))} />}
        {onAssigned && current && <>
          <UnitButton label={t("上移单元")} symbol="↑" disabled={busy || index === 0} onClick={() => void run(() => moveDeckUnit(current, -1))} />
          <UnitButton label={t("下移单元")} symbol="↓" disabled={busy || index === units.length - 1} onClick={() => void run(() => moveDeckUnit(current, 1))} />
          <UnitButton label={t("删除单元")} symbol="×" disabled={busy} onClick={() => {
            if (!window.confirm(t("删除单元？其中的卡片会移到未分配。"))) return;
            void run(async () => { await deleteDeckUnit(current); onChange("all"); await onAssigned(); });
          }} />
        </>}
        </div>
      </div>
      {onAssigned && !!selected?.length && (
        <div className="flex items-center gap-2">
          <select aria-label={t("移动到单元")} value={destination} onChange={(event) => setDestination(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
            <option value="unassigned">{t("未分配")}</option>
            {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
          </select>
          <UnitButton label={t("移动到单元")} symbol="→" disabled={busy} onClick={() => void run(async () => {
            await assignDeckUnit(deckId, selected, destination === "unassigned" ? undefined : destination);
            await onAssigned();
          })} />
        </div>
      )}
      {current && (
        <details className="rounded-lg border border-border bg-surface p-3">
          <summary className="cursor-pointer text-sm">{t("学习资源")}</summary>
          <ul className="mt-2 space-y-2">
            {(current.resources ?? []).map((resource, index) => <li key={index} className="flex items-center gap-2">
              <a href={resource.url} target="_blank" rel="noopener noreferrer" className="flex-1 break-words text-primary-text underline">{resource.title} ↗</a>
              {onAssigned && <UnitButton label={t("删除")} symbol="×" disabled={busy} onClick={() => {
                if (window.confirm(t("删除此资源链接？"))) void run(() => saveDeckUnit({ ...current, resources: current.resources?.filter((_, i) => i !== index) }));
              }} />}
            </li>)}
          </ul>
          {onAssigned && <UnitButton label={t("添加资源")} symbol="+" disabled={busy} onClick={() => {
            const title = window.prompt(t("资源名称"))?.trim();
            if (!title) return;
            const input = window.prompt(t("资源链接"), "https://")?.trim();
            if (!input) return;
            try {
              const url = new URL(input);
              if (!["http:", "https:"].includes(url.protocol)) throw new Error("INVALID_URL");
              void run(() => saveDeckUnit({ ...current, resources: [...(current.resources ?? []), { title, url: url.href }] }));
            } catch { setError(true); }
          }} />}
        </details>
      )}
      {nameDrafts && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4" onClick={() => !busy && setNameDrafts(null)}>
          <section role="dialog" aria-modal="true" aria-labelledby="unit-names-title" className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-2xl border border-border bg-surface p-5 shadow-xl" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape" && !busy) setNameDrafts(null);
          }}>
            <h2 id="unit-names-title" className="mb-4 font-semibold text-text">{t("批量修改单元名称")}</h2>
            <form className="flex min-h-0 flex-col gap-4" onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await renameDeckUnits(deckId, nameDrafts);
                setNameDrafts(null);
              });
            }}>
              <div className="min-h-0 space-y-3 overflow-y-auto">
                {nameDrafts.map((unit, index) => <label key={unit.id} className="flex items-center gap-3">
                  <span className="w-6 shrink-0 text-sm text-text-muted">{index + 1}</span>
                  <input autoFocus={index === 0} required disabled={busy} aria-label={t("单元名称") + " " + (index + 1)} value={unit.name} onChange={(event) => setNameDrafts((drafts) => drafts?.map((draft) => draft.id === unit.id ? { ...draft, name: event.target.value } : draft) ?? null)} className="w-full min-w-0 rounded-lg border border-border bg-surface px-3 py-2 text-text" />
                </label>)}
              </div>
              {error && <p role="alert" className="text-sm text-error">{t("单元操作失败，请重试。")}</p>}
              <div className="flex justify-end gap-2">
                <UnitButton label={t("取消")} symbol="×" disabled={busy} onClick={() => setNameDrafts(null)} />
                <button type="submit" aria-label={t("保存")} title={t("保存")} disabled={busy || nameDrafts.some((unit) => !unit.name.trim())} className="h-11 w-11 rounded-lg bg-primary-text text-lg text-white disabled:opacity-50">✓</button>
              </div>
            </form>
          </section>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-error">{t("单元操作失败，请重试。")}</p>}
    </section>
  );
}

function UnitButton({ label, symbol, disabled, onClick }: {
  label: string; symbol: string; disabled: boolean; onClick: () => void;
}) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="h-11 w-11 rounded-lg border border-border bg-surface text-lg text-text hover:bg-surface-hover disabled:opacity-50">{symbol}</button>;
}
