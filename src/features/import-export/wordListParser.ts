export interface WordImportRow {
  word: string;
  example?: string;
  translation?: string;
}

export interface ParsedWordList {
  words: string[];
  rows: WordImportRow[];
  duplicateCount: number;
  invalidLines: string[];
}

export function parseWordListDetailed(text: string): ParsedWordList {
  const words: string[] = [];
  const rows: WordImportRow[] = [];
  const seen = new Set<string>();
  const invalidLines: string[] = [];
  let duplicateCount = 0;

  for (const rawLine of text.replace(/\r\n?/g, "\n").split("\n")) {
    const columns = rawLine.split("\t");
    if (columns.length > 3) { invalidLines.push(rawLine); continue; }
    const example = columns[1]?.trim() || undefined;
    const translation = columns[2]?.trim() || undefined;
    if (translation && !example) { invalidLines.push(rawLine); continue; }
    const line = (columns[0] ?? "").trim();
    if (!line || /^\|?[\s:|-]+\|?$/.test(line)) continue;
    const withoutOuterPipes = line.replace(/^\|+|\|+$/g, "");
    const cell = withoutOuterPipes.split("|")[0] ?? "";
    const cleaned = cell.replace(/^\s*(?:[-*+]\s+|\d+[.)]\s*)/, "").trim();
    if (!cleaned) continue;
    if (/^(word|words|单词|词汇)$/i.test(cleaned)) continue;

    const parts = (columns.length > 1 ? [cleaned] : cleaned.split(/[,;，；]/)).map((part) =>
      part.trim().replace(/^(["'“”‘’])(.*)\1$/, "$2").normalize("NFC"),
    );
    let foundValid = false;
    for (const word of parts) {
      if (!word) continue;
      if (!/^[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*$/u.test(word)) continue;
      foundValid = true;
      const key = word.toLocaleLowerCase();
      if (seen.has(key)) duplicateCount++;
      else {
        seen.add(key);
        words.push(word);
        rows.push({ word, example, translation });
      }
    }
    if (!foundValid) invalidLines.push(rawLine);
  }
  return { words, rows, duplicateCount, invalidLines };
}

export function parseWordList(text: string): string[] {
  return parseWordListDetailed(text).words;
}
