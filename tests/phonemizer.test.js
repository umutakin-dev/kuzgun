// Tests for engine/phonemizer.mjs (000098): ensures kokoro-js's punctuation
// splitting and consonant-'S possessive normalization do not make espeak-ng
// mispronounce English initialisms like (IDF), (AWS), (FAQ), IDF's, MIT's.
const test = require("node:test");
const assert = require("node:assert/strict");

test("engine/phonemizer wrapper preserves English initialisms and word acronyms (000098)", async (t) => {
  const { phonemize } = await import("../engine/phonemizer.mjs");

  await t.test("spells lone initialisms isolated by kokoro-js punctuation splitting", async () => {
    for (const lang of ["en-us", "en"]) {
      const idf = (await phonemize("IDF", lang))[0];
      assert.match(idf, /aɪ.*iː.*ɛf/, `${lang} IDF should spell I-D-F, got: ${idf}`);

      const aws = (await phonemize("AWS", lang))[0];
      assert.match(aws, /eɪ.*d.*ʌbəlj.*ɛs/, `${lang} AWS should spell A-W-S, got: ${aws}`);

      const faq = (await phonemize("FAQ", lang))[0];
      assert.match(faq, /ɛf.*eɪ.*kj/, `${lang} FAQ should spell F-A-Q, got: ${faq}`);

      const ngo = (await phonemize("NGO", lang))[0];
      assert.match(ngo, /ɛn.*dʒ.*iː/, `${lang} NGO should spell N-G-O, got: ${ngo}`);

      const idfs = (await phonemize("IDF'S", lang))[0];
      assert.match(idfs, /aɪ.*iː.*ɛfs/, `${lang} IDF'S should spell I-D-F's, got: ${idfs}`);
    }
  });

  await t.test("keeps pronounceable word acronyms as words", async () => {
    const nato = (await phonemize("NATO", "en-us"))[0];
    assert.equal(nato, "nˈeɪɾoʊ");
    const nasa = (await phonemize("NASA", "en-us"))[0];
    assert.equal(nasa, "nˈæsɐ");
    const who = (await phonemize("WHO", "en-us"))[0];
    assert.equal(who, "hˈuː");
  });

  await t.test("restores 2-3 letter uppercase possessives mid-sentence without breaking 4-letter ones", async () => {
    const idfSent = (await phonemize("drafted into the IDF'S Golani Brigade", "en-us"))[0];
    assert.match(idfSent, /ˌaɪdˌiːˈɛfs/, `expected spelled IDF's, got: ${idfSent}`);

    const mitSent = (await phonemize("inside MIT'S lab", "en-us"))[0];
    assert.match(mitSent, /ˌɛmˌaɪtˈiːz/, `expected spelled MIT's, got: ${mitSent}`);

    const ukSent = (await phonemize("under UK'S law", "en-us"))[0];
    assert.match(ukSent, /jˌuːkˈeɪz/, `expected spelled UK's, got: ${ukSent}`);

    const cernSent = (await phonemize("CERN'S collider", "en-us"))[0];
    assert.match(cernSent, /sˈɜːnz/, `expected CERN's to stay a word, got: ${cernSent}`);
  });
});
