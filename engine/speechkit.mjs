// The browser engine's pure logic: turning Kokoro's per-sentence output into
// the exact response the local server gives, so content.js cannot tell the two
// engines apart.
//
// With `onnx-community/Kokoro-82M-v1.0-ONNX-timestamped`, the ONNX graph emits
// both `waveform` and `durations` (one predicted frame count per phoneme token,
// 0-sample drift vs the waveform, 99.2% exact match to PyTorch Kokoro — spike
// 000079). We convert those exact token durations into timed phoneme groups and
// align them to the sentence's words with clause-punctuation anchoring + DP
// alignment (handling eSpeak merges like "in which" -> "ɪnwˌɪtʃ" and splits
// like "GenAI" -> "dʒˈɛn ˌeɪˈaɪ"). When durations are absent, we fall back to
// weighted estimation.
//
// No imports and no browser APIs, so tests/speechkit.test.js runs it in Node.

// 24000 Hz / 600 samples-per-frame = 40 fps; half-frames = 80 (matches
// kokoro.pipeline.KPipeline.join_timestamps).
const MAGIC_DIVISOR = 80;
const SAMPLES_PER_FRAME = 600;
const HEADING_PREFIX_RE =
  /^(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:-[a-z]+)?|\d+(?:\.\d+)*|[A-Z])([:.])\s+\S/;
const HEADING_PAUSE_SEC = 0.3;

// Stress marks are not sounds and punctuation is not spoken, so neither carries
// weight. The length mark ː is kept: it genuinely means a longer vowel.
const NOT_A_SOUND = /[ˈˌ.,;:!?¡¿—…"«»“”()]/g;
const CLAUSE_PUNCT_RE = /^[;:,.!?¡¿—…]$/;
const ANY_PUNCT_RE = /^[;:,.!?¡¿—…"«»“”(){}[\]]$/;
const TRAIL_CLAUSE_PUNCT_RE = /([;:,.!?¡¿—…])["'”’)\]}»]*$/;

export function phonemeWeight(group) {
  return group.replace(NOT_A_SOUND, "").length;
}

// Converts raw ONNX per-token durations + input_ids into ordered timed phoneme
// groups and punctuation events, mirroring KModel.forward_with_tokens
// (`torch.round(duration).clamp(min=1)`) and KPipeline.join_timestamps.
export function extractTimedGroups(inputIds, rawDurations, idToChar, startTime = 0) {
  if (!inputIds?.length || !rawDurations?.length || rawDurations.length < 3) return [];
  const len = Math.min(inputIds.length, rawDurations.length);
  const predDur = new Int32Array(len);
  for (let i = 0; i < len; i++) {
    predDur[i] = Math.max(1, Math.round(Number(rawDurations[i]) || 0));
  }

  const lookup = (id) => (idToChar instanceof Map ? idToChar.get(id) : idToChar?.[id]) || "";

  let left = 2 * Math.max(0, predDur[0] - 3);
  let right = left;
  const items = [];
  let curText = "";
  let curDur = 0;

  const flushGroup = (spaceDur) => {
    if (!curText) return;
    const start = startTime + left / MAGIC_DIVISOR;
    left = right + 2 * curDur + spaceDur;
    const end = startTime + left / MAGIC_DIVISOR;
    right = left + spaceDur;
    items.push({ kind: "group", text: curText, start, end });
    curText = "";
    curDur = 0;
  };

  for (let i = 1; i < len - 1; i++) {
    const ch = lookup(Number(inputIds[i]));
    const d = predDur[i];
    if (!ch || ch === " ") {
      if (curText) {
        flushGroup(d);
      } else {
        // Space after punctuation or consecutive spaces: advance both cursors.
        left = right + d;
        right = left + d;
      }
      continue;
    }
    if (ANY_PUNCT_RE.test(ch)) {
      flushGroup(0);
      const start = startTime + left / MAGIC_DIVISOR;
      left = right + 2 * d;
      const end = startTime + left / MAGIC_DIVISOR;
      right = left;
      items.push({ kind: "punct", text: ch, start, end });
      continue;
    }
    curText += ch;
    curDur += d;
  }
  flushGroup(0);
  return items;
}

// Broad articulatory skeleton so English spelling and IPA phonemes align
// cleanly even when eSpeak merges function words ("in which" -> "ɪnwˌɪtʃ") or
// splits compounds/acronyms ("GenAI" -> "dʒˈɛn ˌeɪˈaɪ", "human-first").
function wordSkeleton(raw) {
  let s = raw
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/ph/g, "f")
    .replace(/th/g, "t")
    .replace(/sh|ch|tch/g, "s")
    .replace(/qu/g, "kw")
    .replace(/ck/g, "k")
    .replace(/gh(?=$|t)/g, "")
    .replace(/kn(?=[aeiou])/g, "n")
    .replace(/wr(?=[aeiou])/g, "r")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/g(?=[eiy])/g, "s")
    .replace(/e$/g, "");
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    let cls = "";
    if ("pb".includes(c)) cls = "B";
    else if ("fv".includes(c)) cls = "F";
    else if ("td".includes(c)) cls = "T";
    else if ("szjx".includes(c)) cls = "S";
    else if ("kcqg".includes(c)) cls = "K";
    else if (c === "m") cls = "M";
    else if (c === "n") cls = "N";
    else if (c === "l") cls = "L";
    else if (c === "r") cls = "R";
    else if (c === "w") cls = "W";
    else if (c === "h") cls = "H";
    else if (c === "y") cls = i === 0 ? "Y" : "V";
    else if ("aeiou".includes(c)) cls = "V";
    else if (/\d/.test(c)) cls = "D";
    if (cls && cls !== out.at(-1)) out += cls;
  }
  return out || "V";
}

function ipaSkeleton(raw) {
  let out = "";
  for (const c of raw) {
    let cls = "";
    if ("pb".includes(c)) cls = "B";
    else if ("fv".includes(c)) cls = "F";
    else if ("tdθðɾ".includes(c)) cls = "T";
    else if ("szʃʒ".includes(c)) cls = "S";
    else if ("kgɡ".includes(c)) cls = "K";
    else if (c === "m") cls = "M";
    else if ("nŋ".includes(c)) cls = "N";
    else if ("lɫ".includes(c)) cls = "L";
    else if ("rɹɚ".includes(c)) cls = "R";
    else if (c === "w") cls = "W";
    else if (c === "h") cls = "H";
    else if (c === "j") cls = "Y";
    else if ("aeiouɑɒæɛɜɪɔʊʌəɐᵻ".includes(c)) cls = "V";
    if (cls && cls !== out.at(-1)) out += cls;
  }
  return out || "V";
}

function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const dp = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

function pairCost(wordText, ipaText) {
  const wSkel = wordSkeleton(wordText);
  const gSkel = ipaSkeleton(ipaText);
  const hasDigits = /\d/.test(wordText);
  if (hasDigits) {
    // Digits expand into full number words ("1990" -> "nˈaɪntiːn nˈaɪndi"), so
    // skip orthographic consonant comparison and rely on surrounding anchors.
    return 0.25;
  }
  const maxLen = Math.max(wSkel.length, gSkel.length, 1);
  const dist = editDistance(wSkel, gSkel) / maxLen;
  const wCons = wSkel.replace(/V/g, "");
  const gCons = gSkel.replace(/V/g, "");
  const consMax = Math.max(wCons.length, gCons.length, 1);
  const consDist = wCons.length || gCons.length ? editDistance(wCons, gCons) / consMax : 0;
  const lenRatio = Math.abs(Math.max(1, wordText.replace(/[^a-zA-Z]/g, "").length) - Math.max(1, phonemeWeight(ipaText))) /
    Math.max(4, wordText.length, phonemeWeight(ipaText));
  return dist * 0.65 + consDist * 0.85 + lenRatio * 0.25;
}

function isCompoundOrAcronym(word) {
  const core = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
  if (/[-–—/]|\d/.test(core)) return true;
  // CamelCase ("GenAI", "WebGPU") or all-caps acronym ("GPU", "API", "TTS")
  if (/[a-z][A-Z]/.test(core) || /^[A-Z]{2,}$/.test(core)) return true;
  return false;
}

// Aligns a clause's words to its timed phoneme groups using DP so 1:1, 2:1
// merges ("in which" -> "ɪnwˌɪtʃ"), and 1:k splits ("GenAI" -> "dʒˈɛn ˌeɪˈaɪ")
// all receive exact ONNX timestamps without shifting neighboring words.
function alignClause(words, groups, charOffset) {
  const W = words.length;
  const G = groups.length;
  if (!W || !G) return [];

  const maxSplit = Math.min(G, Math.max(6, Math.ceil(G / W) + 4));
  const INF = 1e9;
  const cols = G + 1;
  const dp = new Float64Array((W + 1) * cols).fill(INF);
  const backW = new Int16Array((W + 1) * cols);
  const backG = new Int16Array((W + 1) * cols);
  dp[0] = 0;

  for (let i = 0; i < W; i++) {
    for (let j = 0; j < G; j++) {
      const base = dp[i * cols + j];
      if (base >= INF) continue;

      // 1:1 word -> group
      {
        const c = base + pairCost(words[i].word, groups[j].text);
        const idx = (i + 1) * cols + (j + 1);
        if (c < dp[idx]) {
          dp[idx] = c;
          backW[idx] = 1;
          backG[idx] = 1;
        }
      }

      // 2:1 and 3:1 merged words -> single phoneme group ("in which" -> "ɪnwˌɪtʃ")
      for (let dw = 2; dw <= 3 && i + dw <= W; dw++) {
        let joined = words[i].word;
        for (let k = 1; k < dw; k++) joined += words[i + k].word;
        const mergePenalty = dw === 2 ? 0.35 : 0.8;
        const c = base + mergePenalty + pairCost(joined, groups[j].text);
        const idx = (i + dw) * cols + (j + 1);
        if (c < dp[idx]) {
          dp[idx] = c;
          backW[idx] = dw;
          backG[idx] = 1;
        }
      }

      // 1:k single word -> multiple phoneme groups ("GenAI", "human-first", "1990")
      const splitStep = isCompoundOrAcronym(words[i].word) ? 0.15 : 0.45;
      let combinedIpa = groups[j].text;
      for (let dg = 2; dg <= maxSplit && j + dg <= G; dg++) {
        combinedIpa += groups[j + dg - 1].text;
        const c = base + (dg - 1) * splitStep + pairCost(words[i].word, combinedIpa);
        const idx = (i + 1) * cols + (j + dg);
        if (c < dp[idx]) {
          dp[idx] = c;
          backW[idx] = 1;
          backG[idx] = dg;
        }
      }
    }
  }

  if (dp[W * cols + G] >= INF) return null;

  // Reconstruct alignment steps in forward order.
  const steps = [];
  let ci = W;
  let cj = G;
  while (ci > 0 && cj > 0) {
    const idx = ci * cols + cj;
    const dw = backW[idx];
    const dg = backG[idx];
    if (!dw || !dg) return null;
    steps.push({ wStart: ci - dw, dw, gStart: cj - dg, dg });
    ci -= dw;
    cj -= dg;
  }
  if (ci !== 0 || cj !== 0) return null;
  steps.reverse();

  const out = [];
  for (const { wStart, dw, gStart, dg } of steps) {
    const spanStart = groups[gStart].start;
    const spanEnd = groups[gStart + dg - 1].end;
    if (dw === 1) {
      const m = words[wStart];
      out.push({
        word: m.word,
        start: Number(spanStart.toFixed(4)),
        end: Number(spanEnd.toFixed(4)),
        start_char: charOffset == null ? null : charOffset + m.index,
        end_char: charOffset == null ? null : charOffset + m.index + m.word.length,
      });
    } else {
      // Split a merged phoneme group proportionally across its words.
      const subWords = words.slice(wStart, wStart + dw);
      const weights = subWords.map((m) => Math.max(1, wordSkeleton(m.word).length));
      const total = weights.reduce((a, b) => a + b, 0);
      const dur = spanEnd - spanStart;
      let t = spanStart;
      for (let k = 0; k < subWords.length; k++) {
        const m = subWords[k];
        const nextT = k === subWords.length - 1 ? spanEnd : t + (weights[k] / total) * dur;
        out.push({
          word: m.word,
          start: Number(t.toFixed(4)),
          end: Number(nextT.toFixed(4)),
          start_char: charOffset == null ? null : charOffset + m.index,
          end_char: charOffset == null ? null : charOffset + m.index + m.word.length,
        });
        t = nextT;
      }
    }
  }
  return out;
}

// Aligns a sentence's words to exact ONNX per-token durations. Anchors on
// internal clause punctuation (commas, semicolons, colons, em-dashes) so pauses
// stay sample-exact, then runs clause-level DP alignment.
export function alignWordTimestamps(sentence, inputIds, rawDurations, idToChar, startTime, charOffset) {
  const words = [...sentence.matchAll(/\S+/g)].map((m) => ({ word: m[0], index: m.index }));
  if (!words.length) return [];

  const timedItems = extractTimedGroups(inputIds, rawDurations, idToChar, startTime);
  if (!timedItems.length) return null;

  // Partition words into clauses separated by internal clause punctuation.
  const wordClauses = [];
  const wordPuncts = [];
  let curWords = [];
  for (let i = 0; i < words.length; i++) {
    curWords.push(words[i]);
    if (i < words.length - 1) {
      const m = TRAIL_CLAUSE_PUNCT_RE.exec(words[i].word);
      if (m) {
        wordClauses.push(curWords);
        wordPuncts.push(m[1]);
        curWords = [];
      }
    }
  }
  if (curWords.length) wordClauses.push(curWords);

  // Partition timed groups at matching internal clause punctuation tokens.
  const groupClauses = [];
  const groupPuncts = [];
  let curGroups = [];
  for (const item of timedItems) {
    if (item.kind === "group") {
      curGroups.push(item);
    } else if (CLAUSE_PUNCT_RE.test(item.text) && curGroups.length) {
      groupClauses.push(curGroups);
      groupPuncts.push(item.text);
      curGroups = [];
    }
  }
  if (curGroups.length) groupClauses.push(curGroups);
  else if (groupPuncts.length) groupPuncts.pop(); // trailing sentence-final punct

  const clausesMatch =
    wordClauses.length === groupClauses.length &&
    wordPuncts.length === groupPuncts.length &&
    wordPuncts.every((p, i) => p === groupPuncts[i]);

  if (clausesMatch && wordClauses.length > 1) {
    const out = [];
    for (let c = 0; c < wordClauses.length; c++) {
      const aligned = alignClause(wordClauses[c], groupClauses[c], charOffset);
      if (!aligned) return null;
      out.push(...aligned);
    }
    return out;
  }

  const allGroups = timedItems.filter((it) => it.kind === "group");
  return alignClause(words, allGroups, charOffset);
}

// Words of one sentence, timed by weight within [startTime, startTime+duration].
// Used as fallback when ONNX durations are unavailable.
//
// charOffset places the sentence inside the request text. Pass null when the
// sentence could not be located; the words then carry no character span and
// the client places them itself (resolveWordSpans in textkit).
export function estimateWordTimestamps(sentence, phonemes, startTime, duration, charOffset) {
  const words = [...sentence.matchAll(/\S+/g)];
  if (words.length === 0) return [];

  const groups = phonemes?.match(/\S+/g) ?? [];
  const byPhonemes = groups.length === words.length;
  const weights = words.map((m, i) =>
    Math.max(byPhonemes ? phonemeWeight(groups[i]) : m[0].length, 1)
  );
  const total = weights.reduce((sum, w) => sum + w, 0);

  let elapsed = startTime;
  return words.map((m, i) => {
    const share = (weights[i] / total) * duration;
    const ts = {
      word: m[0],
      start: elapsed,
      end: elapsed + share,
      start_char: charOffset == null ? null : charOffset + m.index,
      end_char: charOffset == null ? null : charOffset + m.index + m[0].length,
    };
    elapsed += share;
    return ts;
  });
}

// Where each sentence Kokoro produced sits in the request text. Searched in
// order from a cursor, so a sentence repeated within one chunk maps to the
// right occurrence. Kokoro's splitter trims, and may normalize whitespace, so a
// miss is possible; it yields null for that sentence rather than a wrong span,
// and the search carries on from where the last hit ended.
export function locateSentences(text, sentences) {
  const collapse = (s) => s.replace(/\s+/g, " ").trim();
  let cursor = 0;
  return sentences.map((sentence) => {
    const target = collapse(sentence);
    if (!target) return null;
    let at = text.indexOf(target, cursor);
    if (at === -1) at = text.indexOf(sentence.trim(), cursor);
    if (at === -1) return null;
    cursor = at + target.length;
    return at;
  });
}

export function concatFloat32(parts) {
  const length = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Float32Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// 16-bit PCM mono WAV — the format the server returns and the player decodes.
export function encodeWav(samples, sampleRate) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));

  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] || 0));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

// btoa over a byte array, in slices: String.fromCharCode(...bytes) on a whole
// paragraph of audio exceeds the argument limit.
export function bytesToBase64(bytes) {
  let binary = "";
  const SLICE = 0x8000;
  for (let i = 0; i < bytes.length; i += SLICE) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + SLICE));
  }
  return btoa(binary);
}

// Kokoro allocates only 25-50ms to punctuation right after a short section
// prefix ("one: INTRODUCTION.", "1. Introduction."), which runs the number
// into the heading at 2x speed. When exact ONNX durations locate that prefix
// punctuation, splice a brief click-free silence breath right inside it and
// shift subsequent word timestamps by the exact inserted duration.
function insertHeadingPrefixPause(sentence, samples, inputIds, rawDurations, idToChar, sampleRate, words) {
  const trimmed = sentence.trim();
  if (/[.!?…]$/.test(trimmed)) return { samples, words };
  const m = HEADING_PREFIX_RE.exec(trimmed);
  if (!m || !samples?.length || !inputIds?.length || !rawDurations?.length || !idToChar || words.length < 2) {
    return { samples, words };
  }
  const targetPunct = m[1];
  const lookup = (id) => (idToChar instanceof Map ? idToChar.get(id) : idToChar?.[id]) || "";
  const len = Math.min(inputIds.length, rawDurations.length);
  let frame = 0;
  let punctStartFrame = -1;
  let punctFrames = 0;
  for (let i = 0; i < len - 1; i++) {
    const d = Math.max(1, Math.round(Number(rawDurations[i]) || 0));
    if (i > 0 && lookup(Number(inputIds[i])) === targetPunct) {
      punctStartFrame = frame;
      punctFrames = d;
      break;
    }
    frame += d;
  }
  if (punctStartFrame < 0) return { samples, words };

  const padSamples = Math.round(HEADING_PAUSE_SEC * sampleRate);
  if (padSamples <= 0) return { samples, words };
  const spliceAt = Math.min(
    samples.length,
    Math.round((punctStartFrame + punctFrames / 2) * SAMPLES_PER_FRAME)
  );
  const out = new Float32Array(samples.length + padSamples);
  out.set(samples.subarray(0, spliceAt), 0);
  out.set(samples.subarray(spliceAt), spliceAt + padSamples);

  // Smooth 4ms cosine taper around the splice so even non-zero tails stay click-free.
  const fade = Math.min(Math.round(0.004 * sampleRate), spliceAt, samples.length - spliceAt);
  for (let i = 0; i < fade; i++) {
    const gain = 0.5 * (1 + Math.cos((Math.PI * (i + 1)) / (fade + 1)));
    out[spliceAt - fade + i] *= gain;
    out[spliceAt + padSamples + i] *= 1 - gain;
  }

  const shiftSec = padSamples / sampleRate;
  const shifted = words.map((w, idx) =>
    idx === 0
      ? w
      : {
          ...w,
          start: Number((w.start + shiftSec).toFixed(4)),
          end: Number((w.end + shiftSec).toFixed(4)),
        }
  );
  return { samples: out, words: shifted };
}

// Assembles one request's response from the sentences Kokoro streamed for it.
// `sentences` is [{ text, phonemes, samples, inputIds?, durations? }], in order.
// When `inputIds`, `durations`, and `idToChar` are present (from
// Kokoro-82M-v1.0-ONNX-timestamped), word timestamps come directly from Kokoro's
// duration predictor; otherwise falls back to weighted estimation.
export function assembleResponse(requestText, sentences, sampleRate, idToChar = null) {
  const offsets = locateSentences(
    requestText,
    sentences.map((s) => s.text)
  );
  const timestamps = [];
  const audioParts = [];
  let time = 0;
  sentences.forEach((s, i) => {
    let samples = s.samples;
    const duration = samples.length / sampleRate;
    const exact =
      s.durations && s.inputIds && idToChar
        ? alignWordTimestamps(s.text, s.inputIds, s.durations, idToChar, time, offsets[i])
        : null;
    if (exact && exact.length) {
      const padded = insertHeadingPrefixPause(
        s.text,
        samples,
        s.inputIds,
        s.durations,
        idToChar,
        sampleRate,
        exact
      );
      samples = padded.samples;
      timestamps.push(...padded.words);
    } else {
      timestamps.push(...estimateWordTimestamps(s.text, s.phonemes, time, duration, offsets[i]));
    }
    audioParts.push(samples);
    time += samples.length / sampleRate;
  });
  const audio = concatFloat32(audioParts);
  return {
    audio_base64: bytesToBase64(encodeWav(audio, sampleRate)),
    sample_rate: sampleRate,
    timestamps,
  };
}

// Detects ONNX Runtime / browser WebGPU device loss errors (e.g. Firefox's
// "Mapping WebGPU buffer failed: Context lost" after sustained inference) so
// the engine can drop its dead session and reload cleanly (000112).
export function isWebGpuContextLost(err) {
  const msg = typeof err === "string" ? err : err?.message || String(err || "");
  return /context lost|device\s*(is\s*)?lost|webgpu.*lost|instance.*dropped|MapAsyncStatus|Invalid input shape:\s*\{0\}/i.test(msg);
}
