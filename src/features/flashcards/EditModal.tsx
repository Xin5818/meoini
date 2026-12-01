import { useEffect, useRef, useState } from "react";
import type { Flashcard } from "../../types/word";
import type { Deck } from "../../types/deck";
import { DEFAULT_DECK_ID } from "../../types/deck";
import { useEscapeKey } from "../../hooks/useEscapeKey";

export function EditModal({
  card,
  decks,
  onClose,
  onSave,
  t,
  saving = false,
  error,
  allowDeckChange = true,
}: {
  card: Flashcard;
  decks: Deck[];
  onClose: () => void;
  onSave: (c: Flashcard) => void;
  t: (message: string) => string;
  saving?: boolean;
  error?: string;
  allowDeckChange?: boolean;
}) {
  const [form, setForm] = useState({ ...card, meaning: card.meaningOverride ?? card.meaning, example: card.exampleOverride ?? card.userExamples?.[0]?.text ?? card.example ?? card.corpusExamples?.[0]?.text });

  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLElement>("input, textarea, button")?.focus({ preventScroll: true });
    return () => previous?.focus({ preventScroll: true });
  }, []);
  useEscapeKey(onClose, !saving);

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={t("编辑闪卡")} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Escape" && !saving) onClose();
      if (event.key === "Tab") {
        const elements = dialogRef.current?.querySelectorAll<HTMLElement>("input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled)");
        const first = elements?.[0];
        const last = elements?.[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }} onClick={(event) => event.stopPropagation()} className="fixed inset-0 z-50 flex items-end justify-center bg-overlay p-4 sm:items-center">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-5 shadow-xl">
        <h2 className="text-lg font-bold">{t("编辑闪卡")}</h2>
        <fieldset disabled={saving} className="mt-4 space-y-3">
          {form.cardType === "custom" ? <>
            <TextAreaField label={t("正面（必填）")} value={form.front ?? ""} onChange={(front) => setForm({ ...form, front })} />
            <TextAreaField label={t("背面（必填）")} value={form.back ?? ""} onChange={(back) => setForm({ ...form, back })} />
            <TextAreaField label={t("备注（可选）")} value={form.notes ?? ""} onChange={(notes) => setForm({ ...form, notes: notes || undefined })} />
            <Field label={t("音频 URL（可选）")} value={form.audioUrl ?? ""} onChange={(audioUrl) => setForm({ ...form, audioUrl: audioUrl || undefined })} />
            <Field label={t("图片 URL（可选）")} value={form.imageUrl ?? ""} onChange={(imageUrl) => setForm({ ...form, imageUrl: imageUrl || undefined })} />
            {allowDeckChange && <label className="block text-sm">{t("所属闪卡库")}<select value={form.deckId} onChange={(event) => setForm({ ...form, deckId: event.target.value })} className="mt-1 w-full rounded-lg border border-border px-3 py-2">{decks.map((deck) => <option key={deck.id} value={deck.id}>{deck.id === DEFAULT_DECK_ID && deck.name === "默认闪卡库" ? t("默认闪卡库") : deck.name}</option>)}</select></label>}
          </> : <>
          <Field
            label={t("单词")}
            value={form.word}
            onChange={(word) => setForm({ ...form, word })}
          />
          <Field
            label={t("释义")}
            value={form.meaning}
            onChange={(meaning) => setForm({ ...form, meaning })}
          />
          <Field
            label={t("例句")}
            value={form.example ?? ""}
            onChange={(example) => setForm({ ...form, example: example || undefined })}
          />
          <Field
            label={t("标签（用 | 分隔）")}
            value={form.tags.join("|")}
            onChange={(raw) =>
              setForm({
                ...form,
                tags: raw
                  .split("|")
                  .map((t) => t.trim())
                  .filter(Boolean),
              })
            }
          />
          </>}
        </fieldset>
        {error && <p role="alert" className="mt-3 text-sm text-error">{t(error)}</p>}
        <div className="mt-6 flex gap-2">
          <button
            type="button"
            disabled={saving}
            aria-label={t("取消")} title={t("取消")}
            onClick={onClose}
            className="flex-1 rounded-xl border border-border py-2.5 text-sm"
          >
            ×
          </button>
          <button
            type="button"
            disabled={saving || (form.cardType === "custom" ? !form.front?.trim() || !form.back?.trim() : !form.word.trim() || !form.meaning.trim())}
            aria-label={t("保存")} title={t("保存")}
            onClick={() => onSave(form)}
            className="flex-1 rounded-xl bg-primary-text py-2.5 text-sm font-semibold text-text-inverse"
          >
            ✓
          </button>
        </div>
      </div>
    </div>
  );
}

function TextAreaField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="block text-sm"><span className="text-text-muted">{label}</span><textarea rows={4} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-transparent px-3 py-2" /></label>;
}

function Field({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="text-text-muted">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-border px-3 py-2"
      />
    </label>
  );
}
