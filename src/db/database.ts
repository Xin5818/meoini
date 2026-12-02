import { reviseReviewRating, type ReviewAttempt } from "../features/flashcards/reviewRating.ts";
import { needsCardImage } from "../features/dictionary/cardImages.ts";
import type { CardImageInfo, ReviewRating } from "../types/word";
import Dexie, { type Table } from "dexie";
import { needsCorpusExamples } from "../features/dictionary/tatoebaExamples.ts";
import type { CorpusExample, Flashcard } from "../types/word";
import type { Deck } from "../types/deck";
import { createDefaultDeck, DEFAULT_DECK_ID } from "../types/deck.ts";
import { repairStoredDictionaryMeaning } from "../features/dictionary/meaningProcessing.ts";

export interface DeckUnit {
  resources?: { title: string; url: string }[];
  id: string;
  deckId: string;
  name: string;
  order: number;
}

export class MeoiniDatabase extends Dexie {
  flashcards!: Table<Flashcard, string>;
  decks!: Table<Deck, string>;

  constructor(name = "meoini") {
    super(name);

    this.version(1).stores({
      flashcards: "id, word, language, dueAt, createdAt",
    });

    this.version(2).stores({
      flashcards: "id, word, language, deckId, dueAt, createdAt",
      decks: "id, name, language, createdAt, updatedAt",
    }).upgrade(async (transaction) => {
      const decks = transaction.table("decks");
      const flashcards = transaction.table("flashcards");
      const now = Date.now();
      await decks.put(createDefaultDeck(now));
      await flashcards.toCollection().modify((card: Flashcard) => {
        if (!card.deckId) card.deckId = DEFAULT_DECK_ID;
      });
    });

    this.version(3).stores({
      flashcards: "id, word, language, deckId, dueAt, createdAt",
      decks: "id, name, language, createdAt, updatedAt",
    }).upgrade(async (transaction) => {
      await transaction.table("flashcards").toCollection().modify((card: Flashcard) => {
        if (!card.cardType) card.cardType = "dictionary";
      });
      await transaction.table("decks").toCollection().modify((deck: Deck) => {
        if (!(["library", "cards", "book", "brain", "languages", "bookmark", "star", "lightbulb"] as string[]).includes(deck.icon)) deck.icon = "library";
      });
    });
    this.version(4).stores({
      units: "id, deckId",
    });

  }
}

export const db = new MeoiniDatabase();

export async function saveFlashcard(card: Flashcard) {
  await db.flashcards.put(card);
}

export async function getFlashcards() {
  return repairDictionaryCards(await db.flashcards.orderBy("createdAt").reverse().toArray());
}

export async function getFlashcardsByDeck(deckId: string) {
  const cards = await db.flashcards.where("deckId").equals(deckId).toArray();
  cards.sort((a, b) => b.createdAt - a.createdAt);
  return repairDictionaryCards(cards);
}

export async function getDecks(): Promise<Deck[]> {
  const decks = await db.decks.orderBy("createdAt").toArray();
  if (decks.length) return decks;
  const fallback = createDefaultDeck();
  await db.transaction("rw", db.decks, db.flashcards, async () => {
    if (!(await db.decks.count())) await db.decks.put(fallback);
    await db.flashcards.toCollection().modify((card) => {
      if (!card.deckId) card.deckId = DEFAULT_DECK_ID;
    });
  });
  return db.decks.orderBy("createdAt").toArray();
}

export async function saveDeck(deck: Deck) {
  await db.decks.put({ ...deck, updatedAt: Date.now() });
}

export async function deleteDeck(deckId: string, mode: "delete-cards" | "move-to-default") {
  if (deckId === DEFAULT_DECK_ID) throw new Error("DEFAULT_DECK_CANNOT_BE_DELETED");
  await db.transaction("rw", db.decks, db.flashcards, async () => {
    if (mode === "delete-cards") await db.flashcards.where("deckId").equals(deckId).delete();
    else await db.flashcards.where("deckId").equals(deckId).modify({ deckId: DEFAULT_DECK_ID, unitId: undefined });
    await db.decks.delete(deckId);
  });
}

export async function moveFlashcards(ids: string[], deckId: string, unitId?: string) {
  const units = db.table<DeckUnit, string>("units");
  return db.transaction("rw", db.flashcards, db.decks, units, async () => {
    if (!(await db.decks.get(deckId))) throw new Error("INVALID_DECK");
    if (unitId && (await units.get(unitId))?.deckId !== deckId) throw new Error("INVALID_UNIT");
    const uniqueIds = [...new Set(ids)];
    if (!uniqueIds.length) return 0;
    return db.flashcards.where("id").anyOf(uniqueIds).modify({ deckId, unitId });
  });
}

export async function moveFlashcardToDeck(cardId: string, deckId: string) {
  await db.flashcards.update(cardId, { deckId, unitId: undefined });
}

export async function recoverExpiredDictionaryLookups(
  now = Date.now(),
  staleAfterMs = 2 * 60 * 1000,
  deckId?: string,
): Promise<number> {
  const cards = deckId ? db.flashcards.where("deckId").equals(deckId) : db.flashcards.toCollection();
  const stale = await cards
    .filter((card) => card.lookupStatus === "querying" && (!card.lookupStartedAt || now - card.lookupStartedAt >= staleAfterMs))
    .toArray();
  if (!stale.length) return 0;
  await db.flashcards.bulkPut(stale.map((card) => ({
    ...card,
    lookupStatus: "pending" as const,
    lookupStartedAt: undefined,
    lookupError: "上次查询中断，已恢复为待重试。",
  })));
  return stale.length;
}

export async function getFlashcardById(id: string) {
  return db.flashcards.get(id);
}

export async function getFlashcardByWord(word: string, language: string, deckId?: string) {
  const key = normalizeCardWord(word);
  return db.flashcards
    .where("language")
    .equals(language)
    .filter((card) => normalizeCardWord(card.word) === key && (!deckId || card.deckId === deckId))
    .first();
}

export async function saveFlashcardIfAbsent(card: Flashcard): Promise<{ card: Flashcard; inserted: boolean }> {
  return db.transaction("rw", db.flashcards, async () => {
    const existing = await getFlashcardByWord(card.word, card.language, card.deckId);
    if (existing) return { card: existing, inserted: false };
    await db.flashcards.add(card);
    return { card, inserted: true };
  });
}

export async function setFlashcardArchived(id: string, archived: boolean) {
  await db.flashcards.update(id, { archivedAt: archived ? Date.now() : undefined });
}

export async function deleteFlashcard(id: string) {
  await db.flashcards.delete(id);
}

export async function countDueFlashcards(now = Date.now(), deckId?: string) {
  const due = db.flashcards.where("dueAt").belowOrEqual(now).filter((card) => card.archivedAt === undefined && !(card.lookupStatus === "not_found" && !card.meaning.trim()));
  return deckId ? due.filter((card) => card.deckId === deckId).count() : due.count();
}

export async function getDueFlashcards(now = Date.now(), deckId?: string) {
  const cards = await db.flashcards
    .where("dueAt")
    .belowOrEqual(now)
    .filter((card) => card.archivedAt === undefined && !(card.lookupStatus === "not_found" && !card.meaning.trim()))
    .filter((card) => !deckId || card.deckId === deckId)
    .sortBy("dueAt");
  return repairDictionaryCards(cards);
}

async function repairDictionaryCards(cards: Flashcard[]): Promise<Flashcard[]> {
  const repaired = cards.map(repairStoredDictionaryMeaning);
  const changed = repaired.filter((card, index) => card !== cards[index]);
  if (changed.length) await db.flashcards.bulkPut(changed);
  return repaired;
}

function normalizeCardWord(word: string): string {
  return word.normalize("NFC").toLocaleLowerCase();
}

export async function getDeckUnits(deckId: string): Promise<DeckUnit[]> {
  return (await db.table<DeckUnit, string>("units").where("deckId").equals(deckId).toArray())
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export async function saveDeckUnit(unit: DeckUnit) {
  await db.table<DeckUnit, string>("units").put(unit);
}

export async function renameDeckUnits(deckId: string, names: { id: string; name: string }[], reorder = false) {
  const table = db.table<DeckUnit, string>("units");
  if (names.some((unit) => !unit.name.trim())) throw new Error("EMPTY_UNIT_NAME");
  if (new Set(names.map((unit) => unit.id)).size !== names.length) throw new Error("DUPLICATE_UNIT");
  await db.transaction("rw", table, async () => {
    if (reorder) {
      const current = await table.where("deckId").equals(deckId).toArray();
      const ids = new Set(current.map((unit) => unit.id));
      if (current.length !== names.length || names.some((unit) => !ids.has(unit.id))) throw new Error("UNIT_LIST_CHANGED");
    }
    for (const [order, unit] of names.entries()) {
      const existing = await table.get(unit.id);
      if (!existing || existing.deckId !== deckId) throw new Error("INVALID_UNIT");
      await table.update(unit.id, { name: unit.name.trim(), ...(reorder ? { order } : {}) });
    }
  });
}

export async function deleteDeckUnit(unit: DeckUnit) {
  const units = db.table<DeckUnit, string>("units");
  await db.transaction("rw", units, db.flashcards, async () => {
    await db.flashcards.where("deckId").equals(unit.deckId)
      .filter((card) => card.unitId === unit.id).modify({ unitId: undefined });
    await units.delete(unit.id);
  });
}

export async function assignDeckUnit(deckId: string, ids: string[], unitId?: string) {
  const units = db.table<DeckUnit, string>("units");
  await db.transaction("rw", units, db.flashcards, async () => {
    if (unitId && (await units.get(unitId))?.deckId !== deckId) throw new Error("INVALID_UNIT");
    await db.flashcards.where("id").anyOf(ids).filter((card) => card.deckId === deckId).modify({ unitId });
  });
}

export async function moveDeckUnit(unit: DeckUnit, direction: number) {
  const table = db.table<DeckUnit, string>("units");
  await db.transaction("rw", table, async () => {
    const sorted = await getDeckUnits(unit.deckId);
    const index = sorted.findIndex((item) => item.id === unit.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= sorted.length) return;
    [sorted[index], sorted[target]] = [sorted[target], sorted[index]];
    await table.bulkPut(sorted.map((item, order) => ({ ...item, order })));
  });
}

export async function bringTomorrowCardsForward(
  deckId: string,
  includesUnit: (unitId: string | undefined) => boolean,
  now = Date.now(),
): Promise<number> {
  const tomorrow = new Date(now);
  tomorrow.setHours(0, 0, 0, 0);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const followingDay = new Date(tomorrow);
  followingDay.setDate(followingDay.getDate() + 1);
  return db.flashcards.where("dueAt").between(tomorrow.getTime(), followingDay.getTime(), true, false)
    .filter((card) => card.deckId === deckId && card.archivedAt === undefined && !(card.lookupStatus === "not_found" && !card.meaning.trim()) && includesUnit(card.unitId))
    .modify({ dueAt: now });
}

export async function bringHalfDayCardsForward(
  deckId: string,
  includesUnit: (unitId: string | undefined) => boolean,
  now = Date.now(),
): Promise<number> {
  return db.flashcards.where("dueAt").between(now, now + 12 * 60 * 60 * 1000, false, true)
    .filter((card) => card.deckId === deckId && card.archivedAt === undefined
      && !(card.lookupStatus === "not_found" && !card.meaning.trim()) && includesUnit(card.unitId))
    .modify({ dueAt: now });
}


// Re-read inside a transaction so a concurrent edit or deletion is never overwritten.
export async function saveCorpusExamplesIfMissing(id: string, examples: CorpusExample[], expectedWord: string) {
  if (!examples.length) return false;
  return db.transaction("rw", db.flashcards, async () => {
    const card = await db.flashcards.get(id);
    if (!card || card.word !== expectedWord || !needsCorpusExamples(card)) return false;
    await db.flashcards.update(id, { corpusExamples: examples });
    return true;
  });
}


export async function saveFlashcardContentEdit(draft: Flashcard, original: Flashcard) {
  return db.transaction("rw", db.flashcards, db.decks, async () => {
    const latest = await db.flashcards.get(original.id);
    if (!latest) throw new Error("CARD_NOT_FOUND");
    const updated = { ...latest };
    const fields = ["word", "front", "back", "notes", "audioUrl", "imageUrl", "tags"] as const;
    for (const field of fields) {
      if (JSON.stringify(draft[field]) !== JSON.stringify(original[field])) {
        Object.assign(updated, { [field]: draft[field] });
      }
    }
    if (draft.imageUrl !== original.imageUrl) {
      updated.imageInfo = undefined;
      updated.imageBlocked = !draft.imageUrl;
    }
    if (draft.deckId !== original.deckId) {
      if (!(await db.decks.get(draft.deckId))) throw new Error("INVALID_DECK");
      updated.deckId = draft.deckId;
      updated.unitId = undefined;
    }
    if (draft.cardType !== "custom") {
      if (draft.meaning !== (original.meaningOverride ?? original.meaning)) {
        updated.meaning = draft.meaning;
        updated.meaningOverride = draft.meaning;
      }
      if ((draft.example ?? "") !== (original.exampleOverride ?? original.userExamples?.[0]?.text ?? original.example ?? original.corpusExamples?.[0]?.text ?? "")) {
        updated.example = draft.example;
        updated.exampleOverride = draft.example ?? "";
      }
    }
    await db.flashcards.put(updated);
    return updated;
  });
}


export async function saveReviewRatingChange(attempt: ReviewAttempt, rating: ReviewRating) {
  return db.transaction("rw", db.flashcards, async () => {
    const latest = await db.flashcards.get(attempt.after.id);
    if (!latest) throw new Error("REVIEW_CARD_UNAVAILABLE");
    const updated = reviseReviewRating(latest, attempt, rating);
    await db.flashcards.put(updated);
    return updated;
  });
}


export async function saveAutomaticCardImage(id: string, word: string, image: CardImageInfo, replaceUrl?: string) {
  return db.transaction("rw", db.flashcards, async () => {
    const card = await db.flashcards.get(id);
    if (!card || card.word !== word) return false;
    if (replaceUrl !== undefined ? card.imageUrl !== replaceUrl || !card.imageInfo : !needsCardImage(card)) return false;
    const rejectedImageFiles = replaceUrl && card.imageInfo
      ? [...new Set([...(card.rejectedImageFiles ?? []), card.imageInfo.fileTitle])]
      : card.rejectedImageFiles;
    await db.flashcards.update(id, { imageUrl: image.url, imageInfo: image, imageBlocked: false, rejectedImageFiles });
    return true;
  });
}

export async function removeCardImage(id: string, expectedUrl: string) {
  return db.transaction("rw", db.flashcards, async () => {
    const card = await db.flashcards.get(id);
    if (!card || card.imageUrl !== expectedUrl) return false;
    await db.flashcards.update(id, { imageUrl: undefined, imageInfo: undefined, imageBlocked: true });
    return true;
  });
}
