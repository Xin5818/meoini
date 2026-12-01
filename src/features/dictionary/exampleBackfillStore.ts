import { db, saveCorpusExamplesIfMissing } from "../../db/database";
import { fetchTatoebaExamples } from "./tatoebaExamples";
import { createExampleBackfillTask } from "./exampleBackfillTask";

// Module lifetime spans route changes; components only observe the task.
export const exampleBackfillTask = createExampleBackfillTask({
  get: (id) => db.flashcards.get(id),
  fetch: fetchTatoebaExamples,
  save: saveCorpusExamplesIfMissing,
});
