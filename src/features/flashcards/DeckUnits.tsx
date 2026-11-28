import { useCallback, useEffect, useState } from "react";
import { assignDeckUnit, deleteDeckUnit, getDeckUnits, moveDeckUnit, saveDeckUnit, type DeckUnit } from "../../db/database";
import { useI18n } from "../../i18n/I18nProvider";

export function matchesUnit(unitId: string | undefined, scope: string) {
  return scope === "all" || (scope === "unassigned" ? !unitId : unitId === scope);
}

export function DeckUnits({ deckId, scope, onChange, selected, onAssigned }: {
  deckId: string;
  scope: string;
  onChange: (value: string) => void;
  selected?: string[];
  onAssigned?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [units, setUnits] = useState<DeckUnit[]>([]);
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
      await saveDeckUnit({ id: unit?.id ?? crypto.randomUUID(), deckId, name, order: unit?.order ?? (units.at(-1)?.order ?? -1) + 1 });
      if (!unit) onChange("all");
    });
  }

  const current = units.find((unit) => unit.id === scope);
  const index = current ? units.indexOf(current) : -1;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={t("单元")} value={scope} onChange={(event) => onChange(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm">
          <option value="all">{t("全部单元")}</option>
          <option value="unassigned">{t("未分配")}</option>
          {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
        </select>
        {onAssigned && <UnitButton label={t("添加单元")} symbol="+" disabled={busy} onClick={() => edit()} />}
        {onAssigned && current && <>
          <UnitButton label={t("编辑单元")} symbol="✎" disabled={busy} onClick={() => edit(current)} />
          <UnitButton label={t("上移单元")} symbol="↑" disabled={busy || index === 0} onClick={() => void run(() => moveDeckUnit(current, -1))} />
          <UnitButton label={t("下移单元")} symbol="↓" disabled={busy || index === units.length - 1} onClick={() => void run(() => moveDeckUnit(current, 1))} />
          <UnitButton label={t("删除单元")} symbol="×" disabled={busy} onClick={() => {
            if (!window.confirm(t("删除单元？其中的卡片会移到未分配。"))) return;
            void run(async () => { await deleteDeckUnit(current); onChange("all"); await onAssigned(); });
          }} />
        </>}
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
      {error && <p role="alert" className="text-sm text-error">{t("单元操作失败，请重试。")}</p>}
    </section>
  );
}

function UnitButton({ label, symbol, disabled, onClick }: {
  label: string; symbol: string; disabled: boolean; onClick: () => void;
}) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className="h-11 w-11 rounded-lg border border-border bg-surface text-lg text-text hover:bg-surface-hover disabled:opacity-50">{symbol}</button>;
}
