import type { Flashcard, ReviewRating } from "../../types/word";
import { applyReview } from "./review.ts";
import { applyEarlyPractice } from "./reviewPlan.ts";

export interface ReviewAttempt {
  before: Flashcard;
  after: Flashcard;
  reviewedAt: number;
  mode: "scheduled" | "early";
}

const progressFields = ["dueAt", "intervalDays", "repetitions", "lastReviewedAt", "lastReviewMode", "earlyReviewCount", "lastReviewRating"] as const;

/** Replace one session rating, never apply a second review on top of it. */
export function reviseReviewRating(latest: Flashcard, attempt: ReviewAttempt, rating: ReviewRating): Flashcard {
  if (latest.id !== attempt.after.id || latest.archivedAt !== undefined ||
      progressFields.some((field) => latest[field] !== attempt.after[field])) {
    throw new Error("REVIEW_RATING_CONFLICT");
  }
  const recalculated = attempt.mode === "early"
    ? applyEarlyPractice(attempt.before, attempt.reviewedAt)
    : applyReview(attempt.before, rating, attempt.reviewedAt);
  const updated = { ...latest };
  for (const field of progressFields) Object.assign(updated, { [field]: recalculated[field] });
  updated.lastReviewRating = rating;
  return updated;
}
