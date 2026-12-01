import { db, saveFlashcardIfAbsent } from "../../db/database";
import { createDictionaryFlashcard } from "../dictionary/meaningProcessing";
import { searchDictionaryExact } from "../dictionary/dictionaryService";
import { withTimeout } from "../../utils/withTimeout";
import { getExistingWordKeys } from "./txt";
import { importFlashcardsFromCsv } from "./csv";
import { importFlashcardsFromJson } from "./json";
import { createImportTask } from "./importTask";

// Route components only subscribe; their unmount does not own the import lifetime.
export const importTask = createImportTask({
  existing: getExistingWordKeys,
  lookup: async (row, language, deckId, unitId) => {
    const signal = AbortSignal.timeout(30_000);
    const entries = await withTimeout(searchDictionaryExact(row.word, language, signal), 30_000, "TIMEOUT");
    signal.throwIfAborted();
    for (const entry of entries) {
      const card = { ...createDictionaryFlashcard(entry), word: row.word, deckId, unitId,
        userExamples: row.example ? [{ text: row.example, translation: row.translation, kind: "sentence" as const, source: "user" as const }] : undefined,
      };
      if (!card.meaning.trim()) continue;
      return db.transaction("rw", db.flashcards, db.decks, db.table("units"), async () => {
        if (!(await db.decks.get(deckId))) throw new Error("INVALID_DECK");
        if (unitId && (await db.table("units").get(unitId))?.deckId !== deckId) throw new Error("INVALID_UNIT");
        return (await saveFlashcardIfAbsent(card)).inserted ? "found" : "existing";
      });
    }
    return "not_found";
  },
  structured: (format, text, deckId, unitId) => format === "json"
    ? importFlashcardsFromJson(text, deckId, unitId)
    : importFlashcardsFromCsv(text, deckId, unitId),
});
