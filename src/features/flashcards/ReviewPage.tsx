import { CompoundBreakdown } from "../../components/CompoundBreakdown";
import type { ReviewAttempt } from "./reviewRating";
import { liveQuery } from "dexie";
import { useCallback, useEffect, useRef, useState } from "react";
import { EditModal } from "./EditModal";
import { highlightExampleWords } from "./exampleHighlight";
import { Link } from "react-router-dom";
import { setFlashcardArchived, deleteFlashcard, getDueFlashcards, getFlashcardsByDeck, saveFlashcardContentEdit, saveReviewRatingChange, db } from "../../db/database";
import { bringTomorrowCardsForward, bringHalfDayCardsForward } from "../../db/database";
import { DeckUnits, matchesUnit } from "./DeckUnits";
import type { DictionaryEntry, Flashcard, ReviewRating } from "../../types/word";
import { applyReview, getFlashcardBack, getFlashcardFront } from "./review";
import { ActiveDeckSelector } from "../../components/ActiveDeckSelector";
import { PronunciationPanel } from "../../components/PronunciationPanel";
import { getVisibleReviewItems } from "./reviewDisplay";
import { applyEarlyPractice, getEarlyReviewCards, getEarlyReviewDiagnostics, getReviewPlanStats, limitEarlyReviewCards, type ReviewPlanStats } from "./reviewPlan";
import { withTimeout } from "../../utils/withTimeout";
import { useI18n } from "../../i18n/I18nProvider";
import { useDecks } from "../decks/DeckContext";

type ReviewMode = "scheduled" | "early";
type EarlyLimit = 10 | 20 | "all";

export function ReviewPage() {
  const { t } = useI18n();
  const { activeDeckId, decks } = useDecks();
  const [pausedEarly, setPausedEarly] = useState<{ deckId: string; cardIds: string[] } | null>(null);
  const [unitSelection, setUnitSelection] = useState({ deckId: activeDeckId, scope: "all" });
  const unitScope = unitSelection.deckId === activeDeckId ? unitSelection.scope : "all";
  const [tomorrowSelection, setTomorrowSelection] = useState<{ deckId: string; scope: string; mode?: "half-day" } | null>(null);
  const bringTomorrowForward = tomorrowSelection?.deckId === activeDeckId && tomorrowSelection.scope === unitScope;
  const pronunciationRef = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState<Flashcard[]>([]);
  const [current, setCurrent] = useState<Flashcard | null>(null);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState("");
  const reviewAttempts = useRef(new Map<string, ReviewAttempt>());
  const ratingSaveInFlight = useRef(false);
  const [history, setHistory] = useState<Flashcard[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const viewingHistory = historyIndex !== null;
  const displayedCard = historyIndex === null ? current : history[historyIndex] ?? null;
  const [revealed, setRevealed] = useState(false);
  // This flag is only for starting a review session. Initial plan loading has
  // its own state (`planLoading`); starting it as true disabled both entry buttons.
  const [loading, setLoading] = useState(false);
  const [showAllMeanings, setShowAllMeanings] = useState(false);
  const [showAllExamples, setShowAllExamples] = useState(false);
  const [showAllCollocations, setShowAllCollocations] = useState(false);
  const [planStats, setPlanStats] = useState<ReviewPlanStats>({ dueToday: 0, completedToday: 0, notDue: 0, newCards: 0, earlyAvailable: 0 });
  const [planLoading, setPlanLoading] = useState(true);
  const [planError, setPlanError] = useState("");
  const [sessionMode, setSessionMode] = useState<ReviewMode | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionMessage, setSessionMessage] = useState("");
  const [savingReview, setSavingReview] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const planRefreshInFlight = useRef(false);

  useEffect(() => {
    if (!current?.id) return;
    const id = current.id;
    const subscription = liveQuery(() => db.flashcards.get(id)).subscribe({
      next: (latest) => {
        if (latest) setCurrent((card) => card?.id === id ? latest : card);
      },
      error: () => setReviewError("读取闪卡失败，请重试。"),
    });
    return () => subscription.unsubscribe();
  }, [current?.id]);

  const refreshPlan = useCallback(async () => {
    if (planRefreshInFlight.current) return;
    planRefreshInFlight.current = true;
    setPlanLoading(true);
    try {
      const cards = await withTimeout(getFlashcardsByDeck(activeDeckId), 10_000, "REVIEW_PLAN_TIMEOUT");
      const scopedCards = cards.filter((card) => matchesUnit(card.unitId, unitScope));
      setPlanStats(getReviewPlanStats(scopedCards));
      setPlanError("");
    } catch (error) {
      setPlanError(error instanceof Error && error.message === "REVIEW_PLAN_TIMEOUT" ? "读取复习计划超时。" : "读取复习计划失败，请重试。");
    } finally {
      setPlanLoading(false);
      planRefreshInFlight.current = false;
    }
  }, [activeDeckId, unitScope]);

  function collapseReviewContent() {
    setShowAllMeanings(false);
    setShowAllExamples(false);
    setShowAllCollocations(false);
  }

  useEffect(() => {
    void refreshPlan();
    const timer = window.setInterval(() => void refreshPlan(), 5_000);
    const onFocus = () => void refreshPlan();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshPlan]);

  async function startScheduledReview() {
    setLoading(true);
    setSessionMessage("");
    try {
      const now = Date.now();
      if (bringTomorrowForward) {
        const bringForward = tomorrowSelection?.mode === "half-day" ? bringHalfDayCardsForward : bringTomorrowCardsForward;
        await bringForward(activeDeckId, (unitId) => matchesUnit(unitId, unitScope), now);
        setTomorrowSelection(null);
        await refreshPlan();
      }
      const due = await withTimeout(getDueFlashcards(now, activeDeckId), 10_000, "REVIEW_LOAD_TIMEOUT");
      const scopedDue = due.filter((card) => matchesUnit(card.unitId, unitScope));
      if (scopedDue.length) beginSession(scopedDue, "scheduled", crypto.randomUUID());
      else setSessionMessage("今天没有待复习的单词。");
    } catch (error) {
      setPlanError(error instanceof Error && error.message === "REVIEW_LOAD_TIMEOUT" ? "加载今日待复习单词超时，请重试。" : "加载今日待复习单词失败，请重试。");
    } finally {
      setLoading(false);
    }
  }

  async function startEarlyReview(limit: EarlyLimit) {
    setLoading(true);
    setSessionMessage("");
    try {
      const deckCards = await withTimeout(getFlashcardsByDeck(activeDeckId), 10_000, "REVIEW_LOAD_TIMEOUT");
      const cards = deckCards.filter((card) => matchesUnit(card.unitId, unitScope));
      setPlanStats(getReviewPlanStats(cards));
      const diagnostics = getEarlyReviewDiagnostics(cards);
      const candidates = getEarlyReviewCards(cards);
      const selected = limitEarlyReviewCards(candidates, limit);
      const nextSessionId = crypto.randomUUID();
      const candidateIds = new Set(candidates.map((card) => card.id));
      const selectedIds = new Set(selected.map((card) => card.id));
      console.info("[Meoini early review selection]", {
        sessionId: nextSessionId,
        totalCards: cards.length,
        candidateCount: candidates.length,
        selectedCount: selected.length,
        limit,
        cards: diagnostics.map((item) => ({
          ...item,
          dueAtLocal: new Date(item.dueAt).toLocaleString(),
          lastReviewedAtLocal: item.lastReviewedAt === undefined ? undefined : new Date(item.lastReviewedAt).toLocaleString(),
          reason: !item.eligible
            ? item.reason
            : selectedIds.has(item.id)
              ? item.reason
              : candidateIds.has(item.id)
              ? `候选但未选中：本轮数量限制为 ${limit}`
                : item.reason,
        })),
      });
      if (!selected.length) {
        setSessionMessage("目前没有可提前练习的单词。");
        return;
      }
      beginSession(selected, "early", nextSessionId);
    } catch (error) {
      setPlanError(error instanceof Error && error.message === "REVIEW_LOAD_TIMEOUT" ? "加载提前复习单词超时，请重试。" : "加载提前复习单词失败，请重试。");
    } finally {
      setLoading(false);
    }
  }

  function beginSession(cards: Flashcard[], mode: ReviewMode, nextSessionId: string) {
    if (mode === "early") setPausedEarly(null);
    reviewAttempts.current.clear();
    setHistory([]);
    setHistoryIndex(null);
    setQueue(cards);
    setCurrent(cards[0] ?? null);
    setSessionMode(mode);
    setSessionId(nextSessionId);
    setSessionMessage("");
    setRevealed(false);
    collapseReviewContent();
  }

  async function resumeEarlyReview() {
    if (pausedEarly?.deckId !== activeDeckId || loading) return;
    setLoading(true);
    try {
      const cards = await withTimeout(getFlashcardsByDeck(activeDeckId), 10_000, "REVIEW_LOAD_TIMEOUT");
      const available = new Map(cards.filter((card) => card.archivedAt === undefined && !(card.lookupStatus === "not_found" && !card.meaning.trim())).map((card) => [card.id, card]));
      const remaining = pausedEarly.cardIds.flatMap((id) => {
        const card = available.get(id);
        return card ? [card] : [];
      });
      setPausedEarly(null);
      if (remaining.length) beginSession(remaining, "early", crypto.randomUUID());
      else setSessionMessage("目前没有可提前练习的单词。");
    } catch {
      setPlanError("加载提前复习单词失败，请重试。");
    } finally {
      setLoading(false);
    }
  }

  function navigateHistory(direction: -1 | 1) {
    if (savingReview) return;
    const index = historyIndex ?? history.length;
    const next = index + direction;
    if (next < 0 || next > history.length) return;
    setHistoryIndex(next === history.length ? null : next);
    setRevealed(next < history.length);
    collapseReviewContent();
  }

  async function returnToPlan() {
    if (sessionMode === "early" && queue.length) {
      setPausedEarly({ deckId: activeDeckId, cardIds: queue.map((card) => card.id) });
    }
    reviewAttempts.current.clear();
    setHistory([]);
    setHistoryIndex(null);
    setSessionMode(null);
    setSessionId(null);
    setQueue([]);
    setCurrent(null);
    setRevealed(false);
    setSessionMessage("");
    await refreshPlan();
  }

  async function deleteCurrentCard() {
    if (!current || savingReview || !window.confirm(t("确定删除这张闪卡？"))) return;
    setSavingReview(true);
    setReviewError("");
    try {
      await deleteFlashcard(current.id);
      const rest = queue.filter((card) => card.id !== current.id);
      setQueue(rest);
      setCurrent(rest[0] ?? null);
      setRevealed(false);
      collapseReviewContent();
      await refreshPlan();
    } catch {
      setReviewError("删除闪卡失败或超时，请重试。");
    } finally {
      setSavingReview(false);
    }
  }

  async function archiveCurrentCard() {
    if (!current || savingReview || !window.confirm(t("归档后将停止复习这张卡片，确定归档？"))) return;
    setSavingReview(true);
    setReviewError("");
    try {
      await setFlashcardArchived(current.id, true);
      const rest = queue.filter((card) => card.id !== current.id);
      setQueue(rest);
      setCurrent(rest[0] ?? null);
      setRevealed(false);
      collapseReviewContent();
      await refreshPlan();
    } catch {
      setReviewError("归档操作失败，请重试。");
    } finally {
      setSavingReview(false);
    }
  }

  async function saveReviewEdit(draft: Flashcard) {
    if (!editingCard || savingEdit) return;
    setSavingEdit(true);
    setEditError("");
    try {
      const updated = await withTimeout(saveFlashcardContentEdit(draft, editingCard), 10_000, "REVIEW_EDIT_TIMEOUT");
      setCurrent((card) => card?.id === updated.id ? updated : card);
      setQueue((cards) => cards.map((card) => card.id === updated.id ? updated : card));
      setHistory((cards) => cards.map((card) => card.id === updated.id ? updated : card));
      setEditingCard(null);
    } catch {
      setEditError("保存闪卡失败，请重试。");
    } finally {
      setSavingEdit(false);
    }
  }

  async function rate(rating: ReviewRating) {
    if (!displayedCard || savingReview || ratingSaveInFlight.current || editingCard) return;
    ratingSaveInFlight.current = true;
    setSavingReview(true);
    setReviewError("");
    try {
      if (viewingHistory) {
        const attempt = reviewAttempts.current.get(displayedCard.id);
        if (!attempt) throw new Error("REVIEW_RATING_CONFLICT");
        const updated = await withTimeout(saveReviewRatingChange(attempt, rating), 10_000, "REVIEW_SAVE_TIMEOUT");
        reviewAttempts.current.set(updated.id, { ...attempt, after: updated });
        setHistory((cards) => cards.map((card) => card.id === updated.id ? updated : card));
      } else {
        if (!current) return;
        const attempt = await withTimeout(db.transaction("rw", db.flashcards, async () => {
          const latest = await db.flashcards.get(current.id);
          if (!latest || latest.archivedAt !== undefined) throw new Error("REVIEW_CARD_UNAVAILABLE");
          const reviewedAt = Date.now();
          const mode = sessionMode === "early" ? "early" as const : "scheduled" as const;
          const reviewed = mode === "early"
            ? { ...applyEarlyPractice(latest, reviewedAt), lastReviewRating: rating }
            : applyReview(latest, rating, reviewedAt);
          await db.flashcards.put(reviewed);
          return { before: latest, after: reviewed, reviewedAt, mode };
        }), 10_000, "REVIEW_SAVE_TIMEOUT");
        reviewAttempts.current.set(attempt.after.id, attempt);
        setHistory((cards) => [...cards, attempt.after]);
        const rest = queue.filter((card) => card.id !== current.id);
        setQueue(rest);
        setCurrent(rest[0] ?? null);
        setRevealed(false);
        collapseReviewContent();
      }
      await refreshPlan();
    } catch (error) {
      setReviewError(error instanceof Error && error.message === "REVIEW_RATING_CONFLICT"
        ? "此卡片的复习进度已改变，不能覆盖较新的评分。"
        : error instanceof Error && error.message === "REVIEW_SAVE_TIMEOUT"
          ? "保存复习结果超时，当前卡片保留，可重试评分。"
          : "保存复习结果失败，当前卡片保留，可重试评分。");
    } finally {
      ratingSaveInFlight.current = false;
      setSavingReview(false);
    }
  }

  // 桌面端键盘快捷键：Space 翻转卡片，1 / 2 / 3 评分（评分需先翻转）。
  useEffect(() => {
    if (!sessionMode || !displayedCard || editingCard) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === " " || event.key === "Spacebar" || event.code === "Space") {
        if (target?.closest("button, a, summary, audio, [role='dialog']")) return;
        event.preventDefault();
        if (event.repeat || savingReview) return;
        if (!revealed) {
          setRevealed(true);
        } else {
          const button = pronunciationRef.current?.querySelector<HTMLButtonElement>("[data-pronunciation-play]");
          if (button && button.dataset.speaking !== "true") button.click();
        }
        return;
      }
      if (!revealed || savingReview || event.repeat) return;
      if (event.key === "1") {
        event.preventDefault();
        void rate("again");
      } else if (event.key === "2") {
        event.preventDefault();
        void rate("hard");
      } else if (event.key === "3") {
        event.preventDefault();
        void rate("good");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // rate 依赖 sessionMode / current / savingReview / queue，均由下列依赖触发重建。
  }, [sessionMode, current, displayedCard, revealed, savingReview, queue, viewingHistory, editingCard]);

  if (planLoading && planStats.dueToday === 0 && planStats.notDue === 0 && planStats.newCards === 0) return <div><p role="status" className="text-text-muted">{t("加载复习计划…")}</p>{planError && <p role="alert" className="mt-2 text-sm text-error">{t(planError)} <button type="button" onClick={() => void refreshPlan()} className="underline">{t("重试")}</button></p>}</div>;

  const dictionaryEntry = displayedCard?.dictionaryEntry;
  const meanings: { text: string; grammaticalForm?: string }[] = displayedCard?.meaningOverride !== undefined
    ? [{ text: displayedCard.meaningOverride }]
    : dictionaryEntry?.meanings.length
    ? dictionaryEntry.meanings
    : displayedCard?.meaning ? displayedCard.meaning.split("；").filter(Boolean).map((text) => ({ text })) : [];
  const dictionarySentences: (NonNullable<DictionaryEntry["examples"]>[number] & { source?: "user" | "Tatoeba" })[] = [...(displayedCard?.userExamples ?? []), ...(dictionaryEntry?.examples?.filter((example) => example.kind === "sentence") ?? []), ...(displayedCard?.corpusExamples ?? [])];
  const sentences = displayedCard?.exampleOverride !== undefined
    ? (displayedCard.exampleOverride ? [{ text: displayedCard.exampleOverride, kind: "sentence" as const, source: "user" as const, formOf: undefined, grammaticalForm: undefined, translation: undefined }] : [])
    : dictionarySentences.length ? dictionarySentences : displayedCard?.example ? [{ text: displayedCard.example, kind: "sentence" as const }] : [];
  const collocations = dictionaryEntry?.examples?.filter((example) => example.kind === "collocation") ?? [];
  const visibleMeanings = getVisibleReviewItems(meanings, 3, showAllMeanings);
  const visibleSentences = getVisibleReviewItems(sentences, 2, showAllExamples);
  const visibleCollocations = getVisibleReviewItems(collocations, 3, showAllCollocations);

  return (
    <div className="space-y-6">
      {editingCard && <EditModal key={editingCard.id} card={editingCard} decks={decks}
        saving={savingEdit} error={editError} allowDeckChange={false} onClose={() => !savingEdit && setEditingCard(null)}
        onSave={(draft) => void saveReviewEdit(draft)} t={t} />}

      {!sessionMode && <>
        <ActiveDeckSelector />
        <DeckUnits key={activeDeckId} deckId={activeDeckId} scope={unitScope} onChange={(scope) => setUnitSelection({ deckId: activeDeckId, scope })} />
      </>}
      <header className={`flex items-center justify-between ${sessionMode ? "sticky top-0 z-20 pointer-events-none gap-3 py-2" : ""}`}>
        {/* <h1 className="text-xl font-bold">{sessionMode ? t("复习中") : t("复习计划")}</h1> */}
        {sessionMode && <button type="button" disabled={savingReview} onClick={() => void returnToPlan()} className="pointer-events-auto inline-flex min-h-11 items-center rounded-lg border border-border bg-surface px-3 text-sm font-medium text-primary-text underline shadow-sm">{t("返回计划")}</button>}

        {sessionMode && displayedCard && <span className="pointer-events-auto inline-flex min-h-11 items-center rounded-lg border border-border bg-surface px-3 text-sm text-text-muted shadow-sm">{t("剩余 {{count}} 张", { count: queue.length })}</span>}
      </header>

      {!sessionMode && <section className="rounded-2xl border border-border bg-surface p-4" aria-label={t("复习计划概览")}>
        {/* <h2 className="text-sm font-semibold text-text">{t("复习统计")}</h2> */}
        {/* <p className="mt-1 text-xs text-text-muted">{activeDeck.icon} {activeDeck.id === "default" && activeDeck.name === "默认闪卡库" ? t("默认闪卡库") : activeDeck.name} · {t("本库复习范围")}</p> */}
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <PlanStat label={t("今日待复习")} value={planStats.dueToday} />
          <PlanStat label={t("今日已完成")} value={planStats.completedToday} />
          <PlanStat label={t("未到期单词")} value={planStats.notDue} />
          <PlanStat label={t("待首次复习")} value={planStats.newCards} />
        </dl>

        {!sessionMode && (
          <div className="mt-4 space-y-3">
            {pausedEarly?.deckId === activeDeckId && (
              <button type="button" disabled={loading} onClick={() => void resumeEarlyReview()} className="w-full rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-text disabled:opacity-50">
                {t("继续提前复习（剩余 {{count}} 张）", { count: pausedEarly.cardIds.length })}
              </button>
            )}
            <button
              type="button"
              disabled={loading || (!bringTomorrowForward && planStats.dueToday === 0)}
              onClick={() => void startScheduledReview()}
              className="w-full rounded-xl bg-primary-text px-4 py-3 text-sm font-semibold text-text-inverse disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? t("正在加载…") : bringTomorrowForward ? t("开始复习") : t("开始复习（{{count}}）", { count: planStats.dueToday })}
            </button>
            <div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <button
                    type="button"
                    aria-pressed={bringTomorrowForward && tomorrowSelection?.mode !== "half-day"}
                    disabled={loading}
                    onClick={() => setTomorrowSelection(bringTomorrowForward && tomorrowSelection?.mode !== "half-day" ? null : { deckId: activeDeckId, scope: unitScope })}
                    className={`rounded-lg border px-3 py-2 text-sm disabled:opacity-50 ${bringTomorrowForward ? "border-primary-text bg-primary text-primary-text" : "border-border bg-surface text-text"}`}
                  >
                    {t("明天到期")}
                  </button>
                  <button type="button" disabled={loading}
                    aria-pressed={bringTomorrowForward && tomorrowSelection?.mode === "half-day"}
                    onClick={() => setTomorrowSelection(bringTomorrowForward && tomorrowSelection?.mode === "half-day" ? null : { deckId: activeDeckId, scope: unitScope, mode: "half-day" })}
                    className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text disabled:opacity-50">
                    {t("提前半天")}
                  </button>
                  {([10, 20, "all"] as const).map((limit) => (
                    <button
                      key={limit}
                      type="button"
                      disabled={loading || planStats.earlyAvailable === 0}
                      onClick={() => void startEarlyReview(limit)}
                      className="rounded-lg border border-border px-3 py-2 text-sm text-text disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {limit === "all" ? t("全部（{{count}}）", { count: planStats.earlyAvailable }) : t("{{count}} 个", { count: limit })}
                    </button>
                  ))}
                </div>
              <p className="mt-2 text-xs text-text-muted">{t("自由练习优先选择未复习的新单词，再选择未到期卡片；不会改变原定复习计划。")}</p>
            </div>
          </div>
        )}
      </section>}

      {planError && <p role="alert" className="text-sm text-error">{t(planError)} <button type="button" onClick={() => void refreshPlan()} className="font-medium underline">{t("重试读取复习计划")}</button></p>}
      {reviewError && <p role="alert" className="text-sm text-error">{t(reviewError)}</p>}
      {sessionMessage && !sessionMode && <p role="status" className="text-sm text-text-muted">{t(sessionMessage)}</p>}
      {!sessionMode && planStats.dueToday === 0 && (
        <div className="rounded-xl bg-surface-hover p-4 text-center">
          <p className="font-medium text-text">{t("今天没有待复习的单词")}</p>
          <Link to="/" className="mt-2 inline-block text-sm text-primary-text underline">{t("去查词添加单词")}</Link>
        </div>
      )}

      {sessionId && sessionMode && !displayedCard && (
        <section key={sessionId} className="rounded-2xl border border-success/40 bg-success/10 p-5 text-center" role="status">
          <h2 className="font-semibold text-success">{sessionMode === "early" ? t("提前练习完成") : t("今日复习完成")}</h2>
          <p className="mt-1 text-sm text-success">{t("复习统计已更新。")}</p>
          {history.length > 0 && <button type="button" aria-label={t("上一张")} title={t("上一张")} disabled={savingReview} onClick={() => navigateHistory(-1)} className="mr-2 mt-3 h-11 w-11 rounded-lg border border-border bg-surface text-xl">←</button>}

          <button type="button" onClick={() => void returnToPlan()} className="mt-3 rounded-lg bg-surface px-4 py-2 text-sm font-semibold text-success">{t("返回复习计划")}</button>
        </section>
      )}
      {sessionMode && !displayedCard && sessionMessage && <p role="status" className="text-sm text-text-muted">{t(sessionMessage)}</p>}

      {sessionMode && displayedCard && (
        <div className="relative flex flex-col [overflow-anchor:none] lg:min-h-[calc(100dvh-15rem)] lg:px-28">
          {history.length > 0 && <nav aria-label={t("复习卡片导航")} className="mb-3 flex justify-between lg:pointer-events-none lg:absolute lg:inset-0 lg:z-10 lg:mb-0">
            <div className="lg:absolute lg:inset-y-0 lg:left-0 lg:w-11 lg:[container-type:size]">
              <HistoryArrow label={t("上一张")} symbol="←" disabled={savingReview || historyIndex === 0} onClick={() => navigateHistory(-1)} />
            </div>
            <div className="lg:absolute lg:inset-y-0 lg:right-0 lg:w-11 lg:[container-type:size]">
              <HistoryArrow label={t("下一张")} symbol="→" disabled={savingReview || !viewingHistory} onClick={() => navigateHistory(1)} />
            </div>
          </nav>}

          <div className="relative mx-auto w-full max-w-[840px] space-y-4 lg:my-auto">
          {!viewingHistory && <div className="flex justify-end gap-2 lg:absolute lg:top-0 lg:left-full lg:ml-3 lg:flex-col lg:z-10">

          <button type="button" disabled={savingReview} onClick={() => void deleteCurrentCard()} aria-label={t("删除此卡片")} title={t("删除此卡片")} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-error hover:bg-error/10 disabled:opacity-50">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5" />
            </svg>
          </button>
          <button type="button" disabled={savingReview} onClick={() => void archiveCurrentCard()} aria-label={t("归档")} title={t("归档")} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-primary-text hover:bg-surface-hover disabled:opacity-50">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="5" rx="1" />
              <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9m-9 4h4" />
            </svg>
          </button>
          </div>}

      <div
        className="min-h-[280px] rounded-2xl border border-border bg-surface p-6 shadow-sm"
        onClick={() => !revealed && setRevealed(true)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat && !savingReview) setRevealed(true);
          }
          // Space is handled once by the session listener, including playback.
          if (e.key === " ") e.preventDefault();
        }}
      >
        <div className="mt-2 flex items-start justify-between gap-3">
          <p className={`min-w-0 flex-1 whitespace-pre-wrap break-words font-semibold leading-relaxed text-text ${displayedCard.cardType === "custom" ? "text-[22px] lg:text-2xl" : "text-3xl lg:text-4xl"}`}>{getFlashcardFront(displayedCard)}</p>
          {revealed && <button type="button" disabled={savingReview} onClick={() => { setEditError(""); setEditingCard(displayedCard); }}
            aria-label={t("编辑闪卡")} title={t("编辑闪卡")} className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-primary-text hover:bg-surface-hover disabled:opacity-50">
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m16 3 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14l-1 7Z" /></svg>
          </button>}
        </div>

        {revealed && displayedCard.language === "fi" && (
          <div className="mt-3" onClick={(event) => event.stopPropagation()}>
            <div className="lg:[&_span.font-mono]:text-lg [&_div.text-xs]:text-[13px]">
            <div ref={pronunciationRef}>
            <PronunciationPanel key={displayedCard.id}
              word={displayedCard.word}
              language={displayedCard.language}
              ipa={displayedCard.dictionaryEntry?.pronunciation}
              ipaSource={displayedCard.dictionaryEntry?.pronunciationSource}
              audioUrl={displayedCard.dictionaryEntry?.pronunciationAudioUrl}
              pronunciations={displayedCard.dictionaryEntry?.pronunciations}
              autoPlayOnMount
            />
            </div>
            </div>
          </div>
        )}

        {!revealed ? (
          <p className="mt-8 text-center text-sm text-text-muted">
            {t(displayedCard.cardType === "custom" ? "点击显示背面" : "点击显示释义")}
          </p>
        ) : (
          <div className="mt-6 space-y-3 border-t border-border pt-4">
            
            {displayedCard.cardType === "custom" ? <section className="space-y-3" onClick={(event) => event.stopPropagation()}>
              <p className="whitespace-pre-wrap text-base leading-relaxed text-text"><ScriptSizedText text={getFlashcardBack(displayedCard)} /></p>
              {displayedCard.notes && <div className="rounded-lg bg-surface-hover p-3"><h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">{t("备注")}</h3><p className="whitespace-pre-wrap text-sm leading-relaxed text-text"><ScriptSizedText text={displayedCard.notes} /></p></div>}
              {displayedCard.audioUrl && <audio controls preload="none" src={displayedCard.audioUrl} className="w-full">{t("浏览器不支持音频播放")}</audio>}
              {displayedCard.imageUrl && <img src={displayedCard.imageUrl} alt={t("闪卡图片")} className="max-h-72 max-w-full rounded-lg object-contain" />}
            </section> : <>
            <CompoundBreakdown key={displayedCard.id} card={displayedCard} />
            {displayedCard.partOfSpeech && <p className="text-xs text-text-muted">{displayedCard.partOfSpeech}</p>}
            {meanings.length ? (
              <section aria-label={t("英文释义")}>
                <h3 className="text-sm font-semibold text-text">{t("英文释义")}</h3>
                <ol className="mt-1 list-decimal space-y-2 pl-5 text-base text-text">
                  {visibleMeanings.map((meaning, index) => (
                    <li key={`review-meaning-${index}`}>
                      <span><ScriptSizedText text={meaning.text} /></span>
                      {meaning.grammaticalForm && <span className="ml-1 text-xs text-text-muted">（{t(meaning.grammaticalForm)}）</span>}
                    </li>
                  ))}
                </ol>
                {meanings.length > 3 && (
                  <ExpandButton
                    expanded={showAllMeanings}
                    expandLabel={t("展开全部释义")}
                    collapseLabel={t("收起释义")}
                    onClick={() => setShowAllMeanings((value) => !value)}
                  />
                )}
              </section>
            ) : (
              <p className="text-sm text-text-muted">
                {t(displayedCard.dictionaryEntry?.forms?.length ? "词形条目（见下方词形信息）" : displayedCard.lookupStatus === "not_found" ? "暂未找到释义" : displayedCard.lookupStatus === "error" ? "查询暂时失败，可稍后在词库重试" : displayedCard.lookupStatus === "querying" ? "释义查询中…" : displayedCard.lookupStatus === "pending" ? "待查询" : "待补充释义")}
              </p>
            )}
            {dictionaryEntry || sentences.length > 0 ? (
              <section className="space-y-3 border-t border-border pt-3">
                {dictionaryEntry?.forms?.length ? (
                  <div>
                    <h3 className="text-sm font-semibold text-text">{t("词形信息")}</h3>
                    <ul className="mt-1 space-y-1 text-sm text-text-muted">
                      {dictionaryEntry.forms.map((form, index) => (
                        <li key={`review-form-${index}`}>
                          {t(form.grammaticalForm)}{form.grammaticalNumber ? ` · ${form.grammaticalNumber === "singular" ? t("单数") : t("复数")}` : ""} · {form.lemma} {t("的词形")}{form.gloss ? `：${form.gloss}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div>
                    <h3 className="text-sm font-semibold text-text">{t("例句")}</h3>
                  {sentences.length ? (
                    <ul className="mt-1 space-y-2">
                      {visibleSentences.map((example, index) => (
                        <li key={`review-sentence-${index}`}>
                          <p className="text-lg font-medium leading-normal text-text lg:text-xl">&ldquo;<HighlightedExample text={example.text} words={[displayedCard.word, example.formOf ?? ""]} />&rdquo;</p>
                          {"source" in example && example.source === "user" && <span className="text-xs text-text-muted">{t("用户提供")}</span>}
                          {example.translation && <p className="mt-1 text-base text-text-muted"><ScriptSizedText text={example.translation} /></p>}
                          {example.formOf && <p className="mt-1 text-xs text-text-muted">{t("词形关系：")} {example.formOf} {t("是")} {displayedCard.word} {t("的")} {t(example.grammaticalForm ?? "词形变化")}</p>}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-1 text-sm text-text-muted">{t("暂无例句")}</p>}
                  {sentences.length > 2 && (
                    <ExpandButton expanded={showAllExamples} expandLabel={t("查看全部例句")} collapseLabel={t("收起例句")} onClick={() => setShowAllExamples((value) => !value)} />
                  )}
                </div>
                {collocations.length > 0 && (
                  <div>
                    <h3 className="text-sm font-semibold text-text">{t("相关搭配")}</h3>
                    <ul className="mt-1 space-y-2">
                      {visibleCollocations.map((example, index) => (
                        <li key={`review-collocation-${index}`}>
                          <p className="text-lg font-medium leading-normal text-text lg:text-xl"><HighlightedExample text={example.text} words={[displayedCard.word, example.formOf ?? ""]} /></p>
                          {example.translation && <p className="mt-1 text-base text-text-muted"><ScriptSizedText text={example.translation} /></p>}
                          {example.formOf && <p className="mt-1 text-xs text-text-muted">{t("词形关系：")} {example.formOf} {t("是")} {displayedCard.word} {t("的")} {t(example.grammaticalForm ?? "词形变化")}</p>}
                        </li>
                      ))}
                    </ul>
                    {collocations.length > 3 && (
                      <ExpandButton expanded={showAllCollocations} expandLabel={t("查看全部搭配")} collapseLabel={t("收起搭配")} onClick={() => setShowAllCollocations((value) => !value)} />
                    )}
                  </div>
                )}
              </section>
            ) : displayedCard.example ? (
              <div className="border-t border-border pt-3">
                <h3 className="text-sm font-semibold text-text">{t("例句")}</h3>
                <p className="mt-1 text-lg font-medium leading-normal text-text lg:text-xl">&ldquo;<HighlightedExample text={displayedCard.example} words={[displayedCard.word]} />&rdquo;</p>
              </div>
            ) : null}
            </>}
          </div>
        )}
      </div>

      {revealed && (
        <div className="lg:absolute lg:inset-y-0 lg:left-full lg:ml-3 lg:mt-0 lg:[container-type:size] lg:w-11 lg:pointer-events-none">
          <div className="grid grid-cols-3 gap-2 lg:sticky lg:pointer-events-auto lg:top-[max(0px,calc(50dvh-74px))] lg:mt-[clamp(0px,calc(50cqh-74px),calc(50dvh-74px))] lg:flex lg:flex-col">
          <RatingButton selected={viewingHistory && displayedCard.lastReviewRating === "again"} rating="again" label={savingReview ? t("保存中…") : t("不会")} disabled={savingReview} onClick={() => void rate("again")} />
          <RatingButton selected={viewingHistory && displayedCard.lastReviewRating === "hard"} rating="hard" label={savingReview ? t("保存中…") : t("有点印象")} disabled={savingReview} onClick={() => void rate("hard")} />
          <RatingButton selected={viewingHistory && displayedCard.lastReviewRating === "good"} rating="good" label={savingReview ? t("保存中…") : t("记得")} disabled={savingReview} onClick={() => void rate("good")} />
        </div>
        </div>
      )}
          </div>
        </div>
      )}
    </div>
  );
}

function HistoryArrow({ label, symbol, disabled, onClick }: { label: string; symbol: string; disabled: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
    className="pointer-events-auto h-11 w-11 rounded-xl border border-border bg-surface text-xl text-primary-text shadow-sm hover:bg-surface-hover disabled:opacity-40 lg:sticky lg:top-[max(0px,calc(50dvh-22px))] lg:mt-[clamp(0px,calc(50cqh-22px),calc(50dvh-22px))]">{symbol}</button>;
}

function HighlightedExample({ text, words }: { text: string; words: string[] }) {
  return <>{highlightExampleWords(text, words).map((part, index) => part.highlighted
    ? <span key={index} className="underline decoration-2 underline-offset-4">{part.text}</span>
    : part.text)}</>;
}

function ScriptSizedText({ text }: { text: string }) {
  return text.split(/(\p{Script=Han}+)/u).map((part, index) =>
    index % 2 === 1
      ? <span key={index} style={{ fontSize: "calc(1em - 2px)" }}>{part}</span>
      : part,
  );
}

function ExpandButton({
  expanded,
  expandLabel,
  collapseLabel,
  onClick,
}: {
  expanded: boolean;
  expandLabel: string;
  collapseLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className="mt-2 min-h-10 rounded-lg px-2 text-sm font-medium text-primary-text underline underline-offset-2"
    >
      {expanded ? collapseLabel : expandLabel}
    </button>
  );
}

function PlanStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-surface-hover px-3 py-3">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-bold tabular-nums text-text">{value}</dd>
    </div>
  );
}

const ratingPaths: Record<ReviewRating, string> = {
  again: "M6 6l12 12M18 6 6 18",
  hard: "M5 12h14",
  good: "m5 12 4 4L19 6",
};

function RatingButton({ rating, label, disabled, onClick, selected = false }: {
  rating: ReviewRating;
  selected?: boolean;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={"inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border text-text shadow-sm hover:bg-surface-hover disabled:opacity-50 " + (selected ? "border-primary-text bg-primary" : "border-border bg-surface")}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={ratingPaths[rating]} />
      </svg>
    </button>
  );
}
