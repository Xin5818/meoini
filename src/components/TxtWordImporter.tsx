import { getDeckUnits, saveDeckUnit, type DeckUnit } from "../db/database";
import { useEffect, useState } from "react";
import { saveFlashcardIfAbsent } from "../db/database";
import { createDictionaryFlashcard } from "../features/dictionary/meaningProcessing";
import { getLanguageLabel, getSupportedDictionaryLanguages, searchDictionaryExact } from "../features/dictionary/dictionaryService";
import { getExistingWordKeys, parseWordListDetailed } from "../features/import-export/txt";
import { loadSettings } from "../features/settings/settingsStore";
import { importFlashcardsFromCsv, parseFlashcardsFromCsv } from "../features/import-export/csv";
import { importFlashcardsFromJson, parseFlashcardsFromJson } from "../features/import-export/json";
import type { Flashcard } from "../types/word";
import { useI18n } from "../i18n/I18nProvider";
import { useDecks } from "../features/decks/DeckContext";
import { DEFAULT_DECK_ID } from "../types/deck";
import { DeckIcon } from "./DeckIcon";

import type { WordImportRow } from "../features/import-export/wordListParser";

const LOOKUP_CONCURRENCY = 2;

type NotImported = {
  id: string;
  word: string;
  example?: string;
  translation?: string;
  deckId: string;
  unitId?: string;
  language: string;
  outcome: "not_found" | "error";
};

interface BatchProgress {
  total: number;
  pending: number;
  querying: number;
  found: number;
  notFound: number;
  failed: number;
}

export function TxtWordImporter({ onImported }: { onImported: () => Promise<void> }) {
  const { t } = useI18n();
  const { decks, activeDeckId, setActiveDeckId } = useDecks();
  const [targetDeckId, setTargetDeckId] = useState(activeDeckId);
  const [units, setUnits] = useState<DeckUnit[]>([]);
  const [unitTarget, setUnitTarget] = useState({ deckId: activeDeckId, unitId: "" });
  const targetUnitId = unitTarget.deckId === targetDeckId ? unitTarget.unitId : "";
  const [unitsLoading, setUnitsLoading] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setUnitsLoading(true);
    setUnits([]);
    void getDeckUnits(targetDeckId).then((saved) => {
      if (!cancelled) setUnits(saved);
    }).catch(() => { if (!cancelled) setError("单元操作失败，请重试。"); })
      .finally(() => { if (!cancelled) setUnitsLoading(false); });
    return () => { cancelled = true; };
  }, [targetDeckId]);

  const [language, setLanguage] = useState(() => loadSettings().learningLanguage);
  const [notImported, setNotImported] = useState<NotImported[]>([]);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [txtPreview, setTxtPreview] = useState<WordImportRow[] | null>(null);
  const [txtWarnings, setTxtWarnings] = useState({ duplicates: 0, invalid: 0 });
  const [csvPreview, setCsvPreview] = useState<Flashcard[] | null>(null);
  const [structuredFormat, setStructuredFormat] = useState<"csv" | "json" | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [batchProgress, setBatchProgress] = useState<BatchProgress | null>(null);

  useEffect(() => setTargetDeckId(activeDeckId), [activeDeckId]);

  async function handleFile(file?: File) {
    setError("");
    setStatus("");
    setTxtPreview(null);
    setCsvPreview(null);
    setStructuredFormat(null);
    setBatchProgress(null);
    setSelectedFile(file ?? null);
    if (!file) return;
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (extension === "csv" || extension === "json") {
      try {
        const text = await file.text();
        const cards = extension === "csv" ? parseFlashcardsFromCsv(text) : parseFlashcardsFromJson(text);
        setCsvPreview(cards);
        setStructuredFormat(extension);
        if (!cards.length) setError("文件中没有可导入的闪卡，请检查文件格式。");
      } catch {
        setError(extension === "csv" ? "读取 CSV 失败，请检查文件格式。" : "读取 JSON 失败，请检查文件格式。");
      }
      return;
    }
    if (extension !== "txt") {
      setError("请选择 .csv、.txt 或 .json 文件。");
      return;
    }
    if (!file.name.toLocaleLowerCase().endsWith(".txt") && file.type !== "text/plain") {
      setError("请选择 TXT 文本文件。");
      return;
    }
    try {
      setBusy(true);
      const parsed = parseWordListDetailed(await file.text());
      if (!parsed.words.length) {
        setError("没有找到有效单词，请检查 TXT 文件内容或编码。");
        return;
      }
      setTxtPreview(parsed.rows);
      setTxtWarnings({ duplicates: parsed.duplicateCount, invalid: parsed.invalidLines.length });
    } catch {
      setError("读取 TXT 文件失败，请尝试使用 UTF-8 编码保存。");
    } finally {
      setBusy(false);
    }
  }

  async function handleImport() {
    if (!csvPreview?.length || busy) return;
    setBusy(true);
    setError("");
    try {
      if (selectedFile && csvPreview) {
        const text = await selectedFile.text();
        const count = structuredFormat === "json" ? await importFlashcardsFromJson(text, targetDeckId, targetUnitId) : await importFlashcardsFromCsv(text, targetDeckId, targetUnitId);
        setStatus(t("成功导入 {{count}} 张闪卡到目标库。", { count }));
        setCsvPreview(null);
        setSelectedFile(null);
        await onImported();
        return;
      }
    } catch {
      setError("保存闪卡失败，请重试。");
    } finally {
      setBusy(false);
    }
  }

  async function lookupAndSave(word: string, language: string, deckId: string, unitId?: string, row?: WordImportRow) {
    const entries = await searchDictionaryExact(word, language);
    for (const entry of entries) {
      const card = { ...createDictionaryFlashcard(entry), word, deckId, unitId,
        userExamples: row?.example ? [{ text: row.example, translation: row.translation, kind: "sentence" as const, source: "user" as const }] : undefined,
      };
      if (!card.meaning.trim()) continue;
      return (await saveFlashcardIfAbsent(card)).inserted ? "found" : "existing";
    }
    return "not_found";
  }

  async function runTxtImport(rows: WordImportRow[], language: string, deckId: string, unitId?: string) {
    const existing = await getExistingWordKeys(language, deckId);
    const candidates = rows.filter(({ word }) => !existing.has(word.normalize("NFC").toLocaleLowerCase()));
    const progress: BatchProgress = { total: candidates.length, pending: candidates.length, querying: 0, found: 0, notFound: 0, failed: 0 };
    let skipped = rows.length - candidates.length;
    let cursor = 0;
    const remaining: NotImported[] = [];
    setBatchProgress({ ...progress });

    async function worker() {
      while (cursor < candidates.length) {
        const index = cursor++;
        const row = candidates[index];
        const word = row.word;
        progress.pending--;
        progress.querying++;
        setBatchProgress({ ...progress });
        let outcome: "found" | "existing" | "not_found" | "error";
        try {
          outcome = await lookupAndSave(word, language, deckId, unitId, row);
        } catch {
          outcome = "error";
        }
        if (outcome === "found") progress.found++;
        else if (outcome === "existing") skipped++;
        else {
          remaining.push({ ...row, id: crypto.randomUUID(), word, deckId, unitId, language, outcome });
          if (outcome === "not_found") progress.notFound++;
          else progress.failed++;
        }
        progress.querying--;
        setBatchProgress({ ...progress });
      }
    }

    await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, candidates.length) }, worker));
    setBatchProgress({ ...progress, total: progress.found + progress.notFound + progress.failed });
    setNotImported((items) => [...items, ...remaining]);
    setStatus(t("本次导入报告：新增 {{imported}} 张，跳过已有 {{existing}} 个；成功 {{found}}，查无释义 {{notFound}}，失败 {{failed}}，仍待查询 {{remaining}}。", {
      imported: progress.found, existing: skipped, found: progress.found, notFound: progress.notFound, failed: progress.failed, remaining: 0,
    }));
    await onImported();
  }

  async function retryItem(item: NotImported) {
    const word = item.word.trim().normalize("NFC");
    if (!word || busy) return;
    setBusy(true);
    setError("");
    try {
      let outcome: "found" | "existing" | "not_found" | "error";
      try {
        outcome = await lookupAndSave(word, item.language, item.deckId, item.unitId, item);
      } catch {
        outcome = "error";
      }
      if (outcome === "found" || outcome === "existing") {
        setNotImported((items) => items.filter(({ id }) => id !== item.id));
        await onImported();
      } else {
        setNotImported((items) => items.map((row) => row.id === item.id ? { ...row, word, outcome } : row));
      }
    } finally {
      setBusy(false);
    }
  }

  async function selectTargetUnit(value: string) {
    if (value !== "__new_unit__") {
      setUnitTarget({ deckId: targetDeckId, unitId: value });
      return;
    }
    const name = window.prompt(t("单元名称"))?.trim();
    if (!name) return;
    const deckId = targetDeckId;
    setUnitsLoading(true);
    setError("");
    try {
      const saved = await getDeckUnits(deckId);
      const unit: DeckUnit = {
        id: crypto.randomUUID(),
        deckId,
        name,
        order: (saved.at(-1)?.order ?? -1) + 1,
      };
      await saveDeckUnit(unit);
      setUnits(await getDeckUnits(deckId));
      setUnitTarget({ deckId, unitId: unit.id });
    } catch {
      setError("单元操作失败，请重试。");
    } finally {
      setUnitsLoading(false);
    }
  }

  function changeTargetDeck(next: string) {
    setTargetDeckId(next);
    setActiveDeckId(next);
  }

  return (
    <section className="rounded-2xl border border-border bg-surface p-4">
      <p className="text-xs text-text-muted">{t("TXT：单词、例句、可选翻译用 Tab 分隔；每行一条。")}</p>
      <label className="mt-3 block text-sm"><span className="text-text-muted">{t("导入目标闪卡库")}</span><span className="flex items-center gap-2"><DeckIcon name={decks.find((deck) => deck.id === targetDeckId)?.icon ?? "library"} /><select value={targetDeckId} disabled={busy || unitsLoading} onChange={(event) => void changeTargetDeck(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2">{decks.map((deck) => <option key={deck.id} value={deck.id}>{deck.id === DEFAULT_DECK_ID && deck.name === "默认闪卡库" ? t("默认闪卡库") : deck.name}</option>)}</select></span></label>
      <label className="mt-3 block text-sm">
        <span className="text-text-muted">{t("导入目标单元")}</span>
        <select value={targetUnitId} disabled={busy || unitsLoading}
          onChange={(event) => void selectTargetUnit(event.target.value)}
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2">
          <option value="">{t("未分配")}</option>
          {units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
          <option value="__new_unit__">＋ {t("添加单元")}</option>
        </select>
      </label>
      <label className="mt-3 block text-sm">
        <span className="text-text-muted">{t("目标语言")}</span>
        <select value={language} disabled={busy} onChange={(event) => setLanguage(event.target.value)} className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2">
          {getSupportedDictionaryLanguages().map((code) => <option key={code} value={code}>{getLanguageLabel(code)} ({code})</option>)}
        </select>
      </label>
      <label className="mt-3 block text-sm">
        <span className="mb-1 block text-text-muted">{t("选择 .csv、.txt 或 .json 文件")}</span>
        <input type="file" accept=".csv,.txt,.json,text/csv,text/plain,application/json" disabled={busy} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void handleFile(file);
        }} className="w-full text-sm" />
      </label>

      {error && <p role="alert" className="mt-3 text-sm text-error">{t(error)}</p>}
      {status && <p role="status" className="mt-3 text-sm text-primary-text">{t(status)}</p>}
      {batchProgress && batchProgress.total > 0 && (
        <BatchProgressView progress={batchProgress} />
      )}
      {notImported.length > 0 && (
        <details className="mt-4 rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">{t("未导入 {{count}} 个", { count: notImported.length })}</summary>
          <ul className="mt-2 space-y-2">
            {notImported.map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <input type="text" value={item.word} disabled={busy} aria-label={t("单词")}
                    onChange={(event) => setNotImported((items) => items.map((row) => row.id === item.id ? { ...row, word: event.target.value } : row))}
                    className="w-full rounded-lg border border-border bg-surface px-2 py-1 text-sm" />
                  <p className="text-xs text-text-muted">{t(item.outcome === "not_found" ? "查无释义" : "查询失败")}</p>
                </div>
                <button type="button" disabled={busy || !item.word.trim()} onClick={() => void retryItem(item)} aria-label={t("重试")} title={t("重试")} className="h-11 w-11 rounded-lg border border-border disabled:opacity-50">↻</button>
                <button type="button" disabled={busy} onClick={() => setNotImported((items) => items.filter(({ id }) => id !== item.id))} aria-label={t("移出导入列表")} title={t("移出导入列表")} className="h-11 w-11 rounded-lg border border-border text-error disabled:opacity-50">×</button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {txtPreview && (
        <div className="mt-4 space-y-3">
          <p className="text-sm font-medium">{t("预览 {{count}} 张闪卡", { count: txtPreview.length })}</p>
          <p className="text-xs text-text-muted">{t("重复 {{duplicates}} · 无效行 {{invalid}}", txtWarnings)}</p>
          <ul className="max-h-64 space-y-3 overflow-y-auto rounded-lg bg-surface-hover p-3">
            {txtPreview.map((row) => <li key={row.word}>
              <p className="font-medium">{row.word}</p>
              {row.example && <p className="whitespace-pre-wrap text-text">{row.example}</p>}
              {row.translation && <p className="whitespace-pre-wrap text-sm text-text-muted">{row.translation}</p>}
            </li>)}
          </ul>
          <button type="button" disabled={busy || unitsLoading} aria-label={t("确认导入")} title={t("确认导入")}
            className="h-11 w-11 rounded-lg bg-primary-text text-text-inverse disabled:opacity-50"
            onClick={() => {
              setBusy(true);
              setError("");
              void runTxtImport(txtPreview, language, targetDeckId, targetUnitId || undefined)
                .then(() => setTxtPreview(null))
                .catch(() => setError("保存闪卡失败，请重试。"))
                .finally(() => setBusy(false));
            }}>✓</button>
        </div>
      )}
      {csvPreview && csvPreview.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium">{t("预览 {{count}} 张闪卡", { count: csvPreview.length })}</p>
          <ul className="mt-2 max-h-40 list-inside list-disc overflow-y-auto rounded-lg bg-surface-hover p-3 text-sm text-text">
            {csvPreview.slice(0, 30).map((card) => <li key={card.id}>{card.word} <span className="text-text-muted">({card.language}) — {card.meaning}</span></li>)}
          </ul>
          {csvPreview.length > 30 && <p className="mt-1 text-xs text-text-muted">{t("另有 {{count}} 张未显示", { count: csvPreview.length - 30 })}</p>}
          <p className="mt-1 text-xs text-text-muted">{t("将导入到：{{deck}}", { deck: (() => { const target = decks.find((deck) => deck.id === targetDeckId); return target?.id === DEFAULT_DECK_ID && target.name === "默认闪卡库" ? t("默认闪卡库") : target?.name ?? t("默认闪卡库"); })() })} · {t(structuredFormat === "json" ? "JSON 卡片保留完整释义与复习进度。" : "CSV 卡片保留完整释义与复习进度。")}</p>
          <button type="button" disabled={busy} onClick={() => void handleImport()} className="mt-3 w-full rounded-xl bg-primary-text py-2.5 text-sm font-semibold text-text-inverse disabled:opacity-50">
            {busy ? t("正在导入…") : t("确认导入 {{count}} 张闪卡", { count: csvPreview.length })}
          </button>
        </div>
      )}
    </section>
  );
}

function BatchProgressView({ progress }: { progress: BatchProgress }) {
  const { t } = useI18n();
  const completed = progress.found + progress.notFound + progress.failed;
  const percent = Math.round((completed / progress.total) * 100);
  return (
    <div className="mt-4 rounded-xl bg-primary p-3" aria-label={t("本次导入查询进度")}>
      <div className="flex justify-between text-xs font-medium text-primary-text"><span>{t("本次导入查询")}</span><span>{percent}%</span></div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface"><div className="h-full bg-primary-text transition-all" style={{ width: `${percent}%` }} /></div>
      <p className="mt-2 text-xs text-primary-text">{t("总数 {{total}} · 待查询 {{pending}} · 查询中 {{querying}} · 成功 {{found}} · 查无释义 {{notFound}} · 失败 {{failed}}", { total: progress.total, pending: progress.pending, querying: progress.querying, found: progress.found, notFound: progress.notFound, failed: progress.failed })}</p>
    </div>
  );
}
