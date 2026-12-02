import { db, saveFlashcard, type DeckUnit } from "../../db/database.ts";
import type { Flashcard } from "../../types/word";
import { DEFAULT_DECK_ID } from "../../types/deck.ts";

// Unit IDs are local to a collection; map them rather than reusing foreign IDs.
export async function saveImportedCards(cards: Flashcard[], units: DeckUnit[], targetDeckId?: string, targetUnitId?: string): Promise<number> {
  return db.transaction("rw", db.flashcards, db.decks, db.table("units"), async () => {
    const mappings = new Map<string, string>();
    const validUnits = units.filter((unit) => unit && typeof unit.id === "string" && typeof unit.name === "string" && unit.name.trim());
    if (targetUnitId === undefined) {
      for (const definition of [...validUnits].sort((a, b) => a.order - b.order)) {
        const deckId = targetDeckId ?? definition.deckId;
        if (!(await db.decks.get(deckId))) throw new Error("INVALID_DECK");
        const key = `${deckId}:${definition.deckId}:${definition.id}`;
        if (mappings.has(key)) continue;
        const existing = await db.table<DeckUnit>("units").where("deckId").equals(deckId).toArray();
        const local = existing.find((unit) => unit.name.normalize("NFC").trim() === definition.name.normalize("NFC").trim());
        const id = local?.id ?? crypto.randomUUID();
        if (!local) await db.table("units").put({ ...definition, id, deckId, name: definition.name.trim(), order: Number.isFinite(definition.order) ? definition.order : existing.length });
        mappings.set(key, id);
      }
    }
    for (const source of cards) {
      const deckId = targetDeckId ?? source.deckId ?? DEFAULT_DECK_ID;
      if (!(await db.decks.get(deckId))) throw new Error("INVALID_DECK");
      let unitId = targetUnitId || undefined;
      if (unitId) {
        if ((await db.table("units").get(unitId))?.deckId !== deckId) throw new Error("INVALID_UNIT");
      } else if (targetUnitId === undefined && source.unitId) {
        const key = `${deckId}:${source.deckId}:${source.unitId}`;
        unitId = mappings.get(key);
        if (!unitId) {
          const definition = validUnits.find((unit) => unit.id === source.unitId && unit.deckId === source.deckId);
          const existing = await db.table<DeckUnit>("units").where("deckId").equals(deckId).toArray();
          const local = definition
            ? existing.find((unit) => unit.name.normalize("NFC").trim() === definition.name.normalize("NFC").trim())
            : existing.find((unit) => unit.id === source.unitId);
          unitId = local?.id;
          if (!unitId && definition) {
            unitId = crypto.randomUUID();
            await db.table("units").put({ ...definition, id: unitId, deckId, name: definition.name.trim(), order: Number.isFinite(definition.order) ? definition.order : existing.length });
          }
          if (unitId) mappings.set(key, unitId);
        }
      }
      const card = { ...source, deckId, unitId };
      const existing = await db.flashcards.get(card.id);
      await saveFlashcard(existing && existing.deckId !== deckId ? { ...card, id: crypto.randomUUID() } : card);
    }
    return cards.length;
  });
}
