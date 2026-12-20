// Covers engine/speechkit.mjs — turning the browser engine's per-sentence
// Kokoro output into the server's response shape (000046).
//
// The contract that matters: content.js highlights by start/end times and by
// start_char/end_char into the request text, and it cannot tell which engine
// produced them. A span that is off by one highlights the wrong letters; a
// timestamp past the audio's end leaves the last word unlit.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () =>
  import(pathToFileURL(path.join(__dirname, "..", "engine", "speechkit.mjs")).href);

const RATE = 24000;
const seconds = (s) => new Float32Array(Math.round(s * RATE)).fill(0.1);

test("estimateWordTimestamps", async (t) => {
  const kit = await load();

  await t.test("spans every word's characters exactly", () => {
    const sentence = "The quick fox.";
    const words = kit.estimateWordTimestamps(sentence, null, 0, 1, 10);
    assert.deepEqual(
      words.map((w) => [w.word, w.start_char, w.end_char]),
      [
        ["The", 10, 13],
        ["quick", 14, 19],
        ["fox.", 20, 24],
      ]
    );
  });

  await t.test("fills the sentence's duration exactly, with no gaps", () => {
    const words = kit.estimateWordTimestamps("one two three", null, 2, 3, 0);
    assert.equal(words[0].start, 2);
    assert.ok(Math.abs(words.at(-1).end - 5) < 1e-9, words.at(-1).end);
    for (let i = 1; i < words.length; i++) assert.equal(words[i].start, words[i - 1].end);
  });

  await t.test("weights by phonemes when the groups line up with the words", () => {
    // "a" is one sound and "strengths" many; by characters they would be 1:9
    // either way, so use a pair where phonemes disagree with spelling.
    const words = kit.estimateWordTimestamps("though it", "ðˈoʊ ɪt", 0, 1, 0);
    // "though" is 6 letters but 3 sounds; "it" is 2 and 2. Phonemes: 3:2.
    const share = (w) => w.end - w.start;
    assert.ok(Math.abs(share(words[0]) / share(words[1]) - 3 / 2) < 1e-9);
  });

  await t.test("falls back to characters when the groups do not line up", () => {
    // Kokoro expands 1990 into two groups: 2 words vs 3 groups.
    const words = kit.estimateWordTimestamps("In 1990", "ɪn nˈaɪntiːn nˈaɪndi", 0, 1, 0);
    const share = (w) => w.end - w.start;
    assert.ok(Math.abs(share(words[0]) / share(words[1]) - 2 / 4) < 1e-9);
  });

  await t.test("stress marks and punctuation carry no weight", () => {
    assert.equal(kit.phonemeWeight("ˈaɪ,"), 2);
    assert.equal(kit.phonemeWeight("iː"), 2); // the length mark is a real sound
  });

  await t.test("an unlocated sentence gives words with no character span", () => {
    const words = kit.estimateWordTimestamps("hello there", null, 0, 1, null);
    assert.ok(words.every((w) => w.start_char === null && w.end_char === null));
  });

  await t.test("an empty sentence gives nothing", () => {
    assert.deepEqual(kit.estimateWordTimestamps("   ", null, 0, 1, 0), []);
  });
});

test("locateSentences", async (t) => {
  const kit = await load();

  await t.test("finds each sentence in order", () => {
    const text = "First one. Second one. Third.";
    assert.deepEqual(kit.locateSentences(text, ["First one.", "Second one.", "Third."]), [0, 11, 23]);
  });

  await t.test("maps a repeated sentence to the occurrence being read", () => {
    const text = "Yes. No. Yes.";
    assert.deepEqual(kit.locateSentences(text, ["Yes.", "No.", "Yes."]), [0, 5, 9]);
  });

  await t.test("tolerates the splitter trimming and collapsing whitespace", () => {
    const text = "One  sentence here. Two.";
    const located = kit.locateSentences(text, ["One  sentence here.", "Two."]);
    assert.deepEqual(located, [0, 20]);
  });

  await t.test("a sentence that is not in the text is null, and the rest still map", () => {
    const text = "Alpha. Beta.";
    assert.deepEqual(kit.locateSentences(text, ["Alpha.", "Gamma.", "Beta."]), [0, null, 7]);
  });
});

test("encodeWav", async (t) => {
  const kit = await load();

  await t.test("writes a 16-bit mono PCM header for the sample rate", () => {
    const bytes = kit.encodeWav(new Float32Array(10), RATE);
    const view = new DataView(bytes.buffer);
    const ascii = (at) => String.fromCharCode(...bytes.slice(at, at + 4));
    assert.equal(ascii(0), "RIFF");
    assert.equal(ascii(8), "WAVE");
    assert.equal(view.getUint16(22, true), 1); // mono
    assert.equal(view.getUint32(24, true), RATE);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(view.getUint32(40, true), 20); // 10 samples × 2 bytes
    assert.equal(bytes.length, 44 + 20);
  });

  await t.test("clips rather than wrapping samples outside [-1, 1]", () => {
    const bytes = kit.encodeWav(new Float32Array([2, -2]), RATE);
    const view = new DataView(bytes.buffer);
    assert.equal(view.getInt16(44, true), 0x7fff);
    assert.equal(view.getInt16(46, true), -0x8000);
  });
});

test("assembleResponse", async (t) => {
  const kit = await load();
  const text = "Hello there. How are you?";
  const response = kit.assembleResponse(
    text,
    [
      { text: "Hello there.", phonemes: null, samples: seconds(1) },
      { text: "How are you?", phonemes: null, samples: seconds(2) },
    ],
    RATE
  );

  await t.test("has the server's response shape", () => {
    assert.equal(typeof response.audio_base64, "string");
    assert.equal(response.sample_rate, RATE);
    for (const ts of response.timestamps) {
      assert.deepEqual(Object.keys(ts).sort(), ["end", "end_char", "start", "start_char", "word"]);
    }
  });

  await t.test("the second sentence starts where the first one's audio ends", () => {
    const how = response.timestamps.find((w) => w.word === "How");
    assert.ok(Math.abs(how.start - 1) < 1e-9, how.start);
    assert.ok(Math.abs(response.timestamps.at(-1).end - 3) < 1e-9);
  });

  await t.test("every span points at its own word in the request text", () => {
    for (const ts of response.timestamps) {
      assert.equal(text.slice(ts.start_char, ts.end_char), ts.word);
    }
  });

  await t.test("the audio is both sentences back to back", () => {
    const bytes = Buffer.from(response.audio_base64, "base64");
    assert.equal(bytes.length, 44 + 3 * RATE * 2);
  });
});

test("exact ONNX duration alignment (Kokoro-82M-v1.0-ONNX-timestamped)", async (t) => {
  const kit = await load();

  // Helper: build synthetic vocab + inputIds + durations from a token string
  // with explicit per-token frame durations (1 frame = 25ms at 40 fps).
  const makeDurationInput = (ipaString, frameForChar = () => 2, bosFrames = 3) => {
    const charToId = new Map();
    const idToChar = new Map();
    let nextId = 1;
    const inputIds = [0];
    const durations = [bosFrames];
    for (const ch of ipaString) {
      if (!charToId.has(ch)) {
        charToId.set(ch, nextId);
        idToChar.set(nextId, ch);
        nextId++;
      }
      inputIds.push(charToId.get(ch));
      durations.push(frameForChar(ch));
    }
    inputIds.push(0);
    durations.push(3);
    return { inputIds, durations: Float32Array.from(durations), idToChar };
  };

  await t.test("preserves exact comma pauses and anchors words across clauses", () => {
    const sentence = "In this vision paper, we explore.";
    const ipa = "ɪn ðɪs vˈɪʒən pˈeɪpɚ, wiː ɛksplˈoːɹ.";
    // Give comma 16 frames (400ms) so the pause is unmistakably visible.
    const { inputIds, durations, idToChar } = makeDurationInput(ipa, (ch) =>
      ch === "," ? 16 : ch === " " ? 2 : 3
    );
    const words = kit.alignWordTimestamps(sentence, inputIds, durations, idToChar, 0, 0);
    assert.equal(words.length, 6);
    assert.deepEqual(
      words.map((w) => sentence.slice(w.start_char, w.end_char)),
      ["In", "this", "vision", "paper,", "we", "explore."]
    );
    const paper = words[3];
    const we = words[4];
    // Comma (16 frames = 0.40s) + first half of following space (2/80 = 0.025s) = 0.425s,
    // matching KPipeline.join_timestamps.
    const pause = we.start - paper.end;
    assert.ok(Math.abs(pause - 0.425) < 1e-3, `expected 0.425s comma pause, got ${pause}`);
  });

  await t.test("handles simultaneous eSpeak merge ('in which') and split ('GenAI') without shifting words", () => {
    const sentence =
      "In this vision paper, we explore this question through a thought experiment, " +
      "in which an imagined company builds the same feature first with a Scrum team " +
      "that uses GenAI as an assistant and then with a software factory.";
    // Actual eSpeak-NG phoneme output for this sentence: "in which" merges into
    // "ɪnwˌɪtʃ" (-1) while "GenAI" splits into "dʒˈɛn ˌeɪˈaɪ" (+1), keeping total
    // group count equal to word count (38 == 38).
    const ipa =
      "ɪn ðɪs vˈɪʒən pˈeɪpɚ, wiː ɛksplˈoːɹ ðɪs kwˈɛstʃən θɹuː ɐ θˈɔːt ɛkspˈɛɹɪmənt, " +
      "ɪnwˌɪtʃ ɐn ɪmˈædʒɪnd kˈʌmpəni bˈɪldz ðə sˈeɪm fˈiːtʃɚ fˈɜːst wɪð ɐ skɹˈʌm tˈiːm " +
      "ðæt jˈuːzᵻz dʒˈɛn ˌeɪˈaɪ æz ɐn ɐsˈɪstənt ænd ðˈɛn wɪð ɐ sˈɔftwɛɹ fˈæktɚɹi.";

    // Every char = 2 frames (50ms), comma = 12 frames (300ms).
    const { inputIds, durations, idToChar } = makeDurationInput(ipa, (ch) =>
      ch === "," ? 12 : 2
    );
    const groups = kit.extractTimedGroups(inputIds, durations, idToChar, 0).filter((g) => g.kind === "group");
    const words = kit.alignWordTimestamps(sentence, inputIds, durations, idToChar, 0, 0);
    assert.equal(words.length, 38);

    const byWord = (w, occurrence = 0) => {
      let seen = 0;
      return words.find((x) => x.word === w && seen++ === occurrence);
    };
    const groupByIpa = (g) => groups.find((x) => x.text === g);

    // "in" + "which" share the exact span of merged group "ɪnwˌɪtʃ".
    const merged = groupByIpa("ɪnwˌɪtʃ");
    assert.equal(byWord("in").start, Number(merged.start.toFixed(4)));
    assert.equal(byWord("which").end, Number(merged.end.toFixed(4)));
    assert.equal(byWord("in").end, byWord("which").start);

    // Words between the merge and split stay locked 1:1 on their own exact groups!
    const imagined = byWord("imagined");
    const imaginedG = groupByIpa("ɪmˈædʒɪnd");
    assert.equal(imagined.start, Number(imaginedG.start.toFixed(4)));
    assert.equal(imagined.end, Number(imaginedG.end.toFixed(4)));

    const scrum = byWord("Scrum");
    const scrumG = groupByIpa("skɹˈʌm");
    assert.equal(scrum.start, Number(scrumG.start.toFixed(4)));
    assert.equal(scrum.end, Number(scrumG.end.toFixed(4)));

    // "GenAI" spans both "dʒˈɛn" and "ˌeɪˈaɪ".
    const genai = byWord("GenAI");
    assert.equal(genai.start, Number(groupByIpa("dʒˈɛn").start.toFixed(4)));
    assert.equal(genai.end, Number(groupByIpa("ˌeɪˈaɪ").end.toFixed(4)));

    // Words after "GenAI" remain locked 1:1.
    const assistant = byWord("assistant");
    const assistantG = groupByIpa("ɐsˈɪstənt");
    assert.equal(assistant.start, Number(assistantG.start.toFixed(4)));
    assert.equal(assistant.end, Number(assistantG.end.toFixed(4)));
  });

  await t.test("aligns multi-group numbers and hyphenated compounds", () => {
    const sentence = "In 1990 human-first won.";
    const ipa = "ɪn nˈaɪntiːn nˈaɪndi hjˈuːmən fˈɜːst wˈʌn.";
    const { inputIds, durations, idToChar } = makeDurationInput(ipa, () => 2);
    const groups = kit.extractTimedGroups(inputIds, durations, idToChar, 0).filter((g) => g.kind === "group");
    const words = kit.alignWordTimestamps(sentence, inputIds, durations, idToChar, 0, 0);
    assert.equal(words.length, 4);
    assert.equal(words[1].word, "1990");
    assert.equal(words[1].start, Number(groups[1].start.toFixed(4)));
    assert.equal(words[1].end, Number(groups[2].end.toFixed(4)));
    assert.equal(words[2].word, "human-first");
    assert.equal(words[2].start, Number(groups[3].start.toFixed(4)));
    assert.equal(words[2].end, Number(groups[4].end.toFixed(4)));
  });

  await t.test("assembleResponse uses exact durations when supplied and offsets across sentences", () => {
    const s1 = "Hello there.";
    const s2 = "Hi now.";
    const text = `${s1} ${s2}`;
    const d1 = makeDurationInput("həlˈoʊ ðˈɛɹ.", () => 2);
    const d2 = makeDurationInput("hˈaɪ nˈaʊ.", () => 2);
    // Use shared idToChar built from both sentences' vocab
    const mergedIdToChar = new Map(d1.idToChar);
    const shift = 100;
    for (const [id, ch] of d2.idToChar.entries()) mergedIdToChar.set(id + shift, ch);
    const ids2 = d2.inputIds.map((id) => (id === 0 ? 0 : id + shift));

    const resp = kit.assembleResponse(
      text,
      [
        { text: s1, phonemes: "həlˈoʊ ðˈɛɹ.", samples: seconds(1), inputIds: d1.inputIds, durations: d1.durations },
        { text: s2, phonemes: "hˈaɪ nˈaʊ.", samples: seconds(1), inputIds: ids2, durations: d2.durations },
      ],
      RATE,
      mergedIdToChar
    );
    assert.equal(resp.timestamps.length, 4);
    assert.equal(resp.timestamps[2].word, "Hi");
    assert.ok(resp.timestamps[2].start >= 1.0, `expected second sentence >= 1.0s, got ${resp.timestamps[2].start}`);
    for (const ts of resp.timestamps) {
      assert.equal(text.slice(ts.start_char, ts.end_char), ts.word);
    }
  });

  await t.test("inserts a crisp silence breath after leading section heading prefixes and shifts timestamps", () => {
    const text = "one: INTRODUCTION";
    const { inputIds, durations, idToChar } = makeDurationInput("wˈʌn: ˌɪntɹədˈʌkʃən.", () => 2);
    const baseAudio = seconds(1.2);
    const resp = kit.assembleResponse(
      text,
      [{ text, phonemes: "wˈʌn: ˌɪntɹədˈʌkʃən.", samples: baseAudio, inputIds, durations }],
      RATE,
      idToChar
    );
    assert.deepEqual(
      resp.timestamps.map((ts) => [ts.word, text.slice(ts.start_char, ts.end_char)]),
      [
        ["one:", "one:"],
        ["INTRODUCTION", "INTRODUCTION"],
      ]
    );
    const gap = resp.timestamps[1].start - resp.timestamps[0].end;
    assert.ok(gap >= 0.33, `expected >=0.33s pause between 'one:' and 'INTRODUCTION', got ${gap}`);
    const wavBytes = Buffer.from(resp.audio_base64, "base64");
    const expectedSamples = baseAudio.length + Math.round(0.3 * RATE);
    assert.equal(wavBytes.length, 44 + expectedSamples * 2);

    // Lettered subsection headings ("A. Human-in-the-Loop") also get the breath,
    // while normal sentences starting with an initial ("J. Smith wrote this.") do not.
    const sub = "A. Human-in-the-Loop";
    const subD = makeDurationInput("ˈeɪ. hjˈuːmənɪnðəlˈuːp.", () => 2);
    const subResp = kit.assembleResponse(
      sub,
      [{ text: sub, phonemes: "ˈeɪ. hjˈuːmənɪnðəlˈuːp.", samples: seconds(1.0), inputIds: subD.inputIds, durations: subD.durations }],
      RATE,
      subD.idToChar
    );
    assert.ok(subResp.timestamps[1].start - subResp.timestamps[0].end >= 0.33);

    const prose = "J. Smith wrote this.";
    const proseD = makeDurationInput("dʒˈeɪ. smˈɪθ ɹˈoʊt ðˈɪs.", () => 2);
    const proseAudio = seconds(1.0);
    const proseResp = kit.assembleResponse(
      prose,
      [{ text: prose, phonemes: "dʒˈeɪ. smˈɪθ ɹˈoʊt ðˈɪs.", samples: proseAudio, inputIds: proseD.inputIds, durations: proseD.durations }],
      RATE,
      proseD.idToChar
    );
    assert.equal(Buffer.from(proseResp.audio_base64, "base64").length, 44 + proseAudio.length * 2);
  });
});

test("isWebGpuContextLost detects GPU device loss errors for session recovery (000112)", async () => {
  const kit = await load();
  assert.equal(
    kit.isWebGpuContextLost(
      new Error(
        "failed to call OrtRun(). ERROR_CODE: 1, ERROR_MESSAGE: Mapping WebGPU buffer failed: Context lost"
      )
    ),
    true
  );
  assert.equal(kit.isWebGpuContextLost(new Error("WebGPU device is lost")), true);
  assert.equal(kit.isWebGpuContextLost("wgpu::MapAsyncStatus value: 3"), true);
  assert.equal(kit.isWebGpuContextLost(new Error("network offline")), false);
  assert.equal(kit.isWebGpuContextLost(null), false);
});
