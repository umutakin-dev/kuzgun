// Wraps `phonemizer` for kokoro-js so English acronyms survive punctuation
// splitting and possessive normalization (000098).
//
// Two kokoro-js behaviors break English acronyms in espeak-ng:
// 1. kokoro-js splits on punctuation such as `(` `)` `"` `,` and passes each
//    segment to phonemize() separately. When a segment is a lone all-caps
//    initialism like `(IDF)` or `(AWS)`, espeak-ng sees no lowercase words in
//    the call and reads it as a shouting word ("aydf", "oz", "fack", "eyed")
//    instead of spelling it. Prefixing lowercase `"with "` restores in-sentence
//    context: espeak-ng spells initialisms (IDF, AWS, FAQ, IPO, IDE, NGO) while
//    still saying word acronyms (NATO, NASA, UNESCO, FIFA, OSHA, WHO) as words.
// 2. kokoro-js rewrites consonant-ending possessives like `IDF's`, `MIT's`,
//    `IBM's`, `UK's`, `US's`, `UN's`, `AWS's` to `'S`, which also makes
//    espeak-ng pronounce them as words ("aydfs", "mitts", "ibums", "ucks").
//    Restoring 2-3 letter `([A-Z]{2,3})'S` back to `'s` fixes those while
//    keeping 4+ letter forms like `CERN'S`, `OPEC'S`, `HTML'S` intact.
import { phonemize as rawPhonemize } from "phonemizer";

const ENGLISH = /^en\b/i;
const SHORT_UPPER_POSSESSIVE = /(?<![A-Za-z])([A-Z]{2,3})'S\b/g;
const LONE_ACRONYM = /^[A-Z]{2,5}(?:['’]?[sS])?$/;
const CONTEXT_PREFIX = /^wɪð\s+/;

export async function phonemize(text, language = "en-us") {
  if (!ENGLISH.test(language)) return rawPhonemize(text, language);

  const normalized = text.replace(SHORT_UPPER_POSSESSIVE, "$1's");
  const trimmed = normalized.trim();
  if (!LONE_ACRONYM.test(trimmed)) return rawPhonemize(normalized, language);

  const out = await rawPhonemize(`with ${trimmed}`, language);
  if (out.length && CONTEXT_PREFIX.test(out[0])) {
    const stripped = out[0].replace(CONTEXT_PREFIX, "");
    return [stripped, ...out.slice(1)];
  }
  return rawPhonemize(normalized, language);
}
