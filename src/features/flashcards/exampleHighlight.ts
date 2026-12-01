export function highlightExampleWords(text: string, words: string[]) {
  const keys = new Set(words.filter(Boolean).map((word) => word.normalize("NFC").toLocaleLowerCase()));
  return text.split(/([\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*)/u)
    .filter(Boolean)
    .map((part) => ({ text: part, highlighted: keys.has(part.normalize("NFC").toLocaleLowerCase()) }));
}
