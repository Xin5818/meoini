import { db, saveAutomaticCardImage } from "../../db/database";
import { createImageBackfillTask } from "./imageBackfillTask";
import { fetchCardImage } from "./cardImages";

export const imageBackfillTask = createImageBackfillTask({
  get: (id) => db.flashcards.get(id),
  fetch: (card, signal) => fetchCardImage(card, card.rejectedImageFiles, signal),
  save: saveAutomaticCardImage,
});
