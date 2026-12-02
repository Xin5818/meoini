export interface DictionaryEntry {
  word: string;
  language: string;
  meanings: {
    text: string;
    language: string;
    definitionLanguage?: string;
    partOfSpeech?: string;
    grammaticalForm?: string;
    formOf?: string;
    register?: string;
    usageFrequency?: string;
  }[];
    compoundAnalysis?: {
    components: {
      word: string;
      meaning: string;
      sourceUrl?: string;
    }[];
    inferredMeaning?: string;
    analysisSource?: "Omorfi";
    source: "Wiktionary";
  };
  examples?: {
    text: string;
    translation?: string;
    translationLanguage?: string;
    kind?: "sentence" | "collocation";
    formOf?: string;
    formSourceUrl?: string;
    grammaticalForm?: string;
    register?: string;
    usageFrequency?: string;
  }[];
  pronunciation?: string;
  pronunciationSource?: string;
  pronunciationAudioUrl?: string;
  pronunciations?: Pronunciation[];
  source?: string;
  sourceUrl?: string;
  forms?: WordForm[];
  lookupDiagnostics?: {
    fallbackUsed: boolean;
    matchType: "exact" | "case_variant" | "language_alias";
    matchedLanguageKey?: string;
    matchedLanguageLabel?: string;
    attempts: { query: string; languageKey?: string; languageLabel?: string; status: "found" | "empty" | "failed"; reason?: string }[];
  };
}

export interface WordForm {
  word: string;
  lemma: string;
  partOfSpeech?: string;
  grammaticalForm: string;
  grammaticalNumber?: "singular" | "plural";
  gloss?: string;
  sourceUrl?: string;
}

export interface Pronunciation {
  ipa?: string[];
  audioUrl?: string;
  audioUrls?: string[];
  audioSource?: string;
  audioSourceUrl?: string;
  syllabification?: string;
  source?: string;
  sourceUrl?: string;
}

export interface CorpusExample {
  text: string;
  translation?: string;
  kind: "sentence";
  source: "Tatoeba";
  sentenceId: number;
  sourceUrl: string;
  author: string;
  license: "CC BY 2.0 FR" | "CC0 1.0";
  translationId?: number;
  translationAuthor?: string;
  translationLicense?: "CC BY 2.0 FR" | "CC0 1.0";
}

export interface CardImageInfo {
  url: string;
  fileTitle: string;
  entityId: string;
  term: string;
  sourceUrl: string;
  author: string;
  license: string;
  licenseUrl: string;
  width?: number;
  height?: number;
}

export interface Flashcard {
  imageInfo?: CardImageInfo;
  imageBlocked?: boolean;
  rejectedImageFiles?: string[];
  compoundAnalysis?: DictionaryEntry["compoundAnalysis"];
  meaningOverride?: string;
  exampleOverride?: string;
  corpusExamples?: CorpusExample[];
  userExamples?: { text: string; translation?: string; kind: "sentence"; source: "user" }[];
  unitId?: string;
  archivedAt?: number;
  id: string;
  deckId: string;
  cardType: "dictionary" | "custom";
  front?: string;
  back?: string;
  notes?: string;
  audioUrl?: string;
  imageUrl?: string;
  word: string;
  language: string;
  meaning: string;
  partOfSpeech?: string;
  example?: string;
  dictionaryEntry?: DictionaryEntry;
  lookupStatus?: "pending" | "querying" | "found" | "not_found" | "error";
  lookupStartedAt?: number;
  lookupCompletedAt?: number;
  lookupError?: string;
  lastReviewedAt?: number;
  lastReviewMode?: "scheduled" | "early";
  lastReviewRating?: ReviewRating;
  earlyReviewCount?: number;
  tags: string[];
  createdAt: number;
  dueAt: number;
  intervalDays: number;
  repetitions: number;
}

export type ReviewRating = "again" | "hard" | "good";
