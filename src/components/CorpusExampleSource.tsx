import type { CorpusExample } from "../types/word";

const licenseUrl = (license: string) => license === "CC0 1.0"
  ? "https://creativecommons.org/publicdomain/zero/1.0/"
  : "https://creativecommons.org/licenses/by/2.0/fr/";

export function CorpusExampleSource({ example }: { example: CorpusExample }) {
  return <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-text-muted" onClick={(event) => event.stopPropagation()}>
    <a className="underline" href={"https://tatoeba.org/en/sentences/show/" + example.sentenceId} target="_blank" rel="noreferrer">Tatoeba · {example.author}</a>
    <a className="underline" href={licenseUrl(example.license)} target="_blank" rel="noreferrer">{example.license}</a>
    {example.translationId && example.translationAuthor && <>
      <a className="underline" href={"https://tatoeba.org/en/sentences/show/" + example.translationId} target="_blank" rel="noreferrer">EN · {example.translationAuthor}</a>
      {example.translationLicense && <a className="underline" href={licenseUrl(example.translationLicense)} target="_blank" rel="noreferrer">{example.translationLicense}</a>}
    </>}
  </p>;
}
