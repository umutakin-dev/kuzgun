// Standalone, offline Kokoro ONNX engine with exact per-word timestamps from
// the model's duration output (spike 000079). Uses only onnxruntime-node and
// the bundled WASM phonemizer — no Python, no uv, no network at runtime.
import fs from "node:fs/promises";
import path from "node:path";
import ort from "onnxruntime-node";
import { phonemize } from "phonemizer";

export const SAMPLE_RATE = 24000;
const MAGIC_DIVISOR = 80; // 24000 Hz / 600 samples-per-frame = 40 fps; half-frames = 80

// Normalize eSpeak-NG IPA output to match Kokoro's vocabulary (same rules as kokoro-js).
function normalizePhonemes(ipa, langCode) {
  let s = ipa
    .replace(/kəkˈoːɹoʊ/g, "kˈoʊkəɹoʊ")
    .replace(/kəkˈɔːɹəʊ/g, "kˈəʊkəɹəʊ")
    .replace(/ʲ/g, "j")
    .replace(/r/g, "ɹ")
    .replace(/x/g, "k")
    .replace(/ɬ/g, "l")
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, " ")
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, "z");
  if (langCode === "a") {
    s = s.replace(/(?<=nˈaɪn)ti(?!ː)/g, "di");
  }
  return s.trim();
}

function normalizeWordForPhonemizer(word) {
  return word
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/^Dr\.$/i, "Doctor")
    .replace(/^Mr\.$/i, "Mister")
    .replace(/^Ms\.$/i, "Miss")
    .replace(/^Mrs\.$/i, "Missus");
}

const PUNCT_CHARS = new Set([";", ":", ",", ".", "!", "?", "—", "…", '"', "«", "»", "“", "”", "(", ")", "{", "}", "[", "]"]);

// Split input text into ordered tokens preserving exact character offsets and
// trailing whitespace so join_timestamps maps directly back to the source string.
export function tokenizeText(text) {
  const tokens = [];
  const re = /([A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*|[;:,.!?—…"«»“”(){}[\]])(\s*)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const raw = m[1];
    const ws = m[2];
    const isPunct = raw.length === 1 && PUNCT_CHARS.has(raw);
    tokens.push({
      text: raw,
      start_char: m.index,
      end_char: m.index + raw.length,
      isPunct,
      whitespace: ws.length > 0,
      phonemes: "",
    });
  }
  return tokens;
}

// Convert tokens + raw ONNX durations to exact word timestamps, mirroring
// kokoro.model.KModel.forward_with_tokens (`torch.round(duration).clamp(min=1)`)
// and kokoro.pipeline.KPipeline.join_timestamps.
export function joinTimestamps(tokens, rawDurations) {
  if (!tokens.length || rawDurations.length < 3) return [];
  const predDur = Array.from(rawDurations, (v) => Math.max(1, Math.round(Number(v))));
  let left = 2 * Math.max(0, predDur[0] - 3);
  let right = left;
  let i = 1;
  const out = [];

  for (const t of tokens) {
    if (i >= predDur.length - 1) break;
    if (!t.phonemes) {
      if (t.whitespace) {
        i += 1;
        left = right + (predDur[i] ?? 0);
        right = left + (predDur[i] ?? 0);
        i += 1;
      }
      continue;
    }
    const j = i + t.phonemes.length;
    if (j >= predDur.length) break;
    const start = left / MAGIC_DIVISOR;
    let tokenDur = 0;
    for (let k = i; k < j; k++) tokenDur += predDur[k];
    const spaceDur = t.whitespace ? predDur[j] : 0;
    left = right + 2 * tokenDur + spaceDur;
    const end = left / MAGIC_DIVISOR;
    right = left + spaceDur;
    i = j + (t.whitespace ? 1 : 0);

    if (!t.isPunct) {
      out.push({
        word: t.text,
        start: Number(start.toFixed(4)),
        end: Number(end.toFixed(4)),
        start_char: t.start_char,
        end_char: t.end_char,
      });
    }
  }
  return out;
}

export function float32ToWavBuffer(samples, sampleRate = SAMPLE_RATE) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buf = Buffer.allocUnsafe(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20);  // PCM format
  buf.writeUInt16LE(1, 22);  // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);  // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), 44 + i * 2);
  }
  return buf;
}

export class KokoroOnnxEngine {
  constructor({ session, vocab, voicesDir, provider }) {
    this.session = session;
    this.vocab = vocab;
    this.voicesDir = voicesDir;
    this.provider = provider;
    this.voiceCache = new Map();
  }

  static async create({ modelPath, tokenizerPath, voicesDir, executionProviders = ["cpu"] }) {
    const tokJson = JSON.parse(await fs.readFile(tokenizerPath, "utf8"));
    const vocab = tokJson.model?.vocab || tokJson;
    const session = await ort.InferenceSession.create(modelPath, {
      executionProviders,
      graphOptimizationLevel: "all",
    });
    return new KokoroOnnxEngine({
      session,
      vocab,
      voicesDir,
      provider: executionProviders.join(","),
    });
  }

  async loadVoice(voiceId) {
    if (this.voiceCache.has(voiceId)) return this.voiceCache.get(voiceId);
    const buf = await fs.readFile(path.join(this.voicesDir, `${voiceId}.bin`));
    const arr = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    this.voiceCache.set(voiceId, arr);
    return arr;
  }

  async phonemizeTokens(tokens, langCode = "a") {
    const espeakLang = langCode === "b" ? "en-gb" : "en-us";
    for (const t of tokens) {
      if (t.isPunct) {
        t.phonemes = this.vocab[t.text] !== undefined ? t.text : "";
      } else {
        const norm = normalizeWordForPhonemizer(t.text);
        const raw = (await phonemize(norm, espeakLang)).join(" ");
        const clean = normalizePhonemes(raw, langCode);
        // Keep only characters in Kokoro's vocabulary so pred_dur indices align 1:1.
        let filtered = "";
        for (const ch of clean) {
          if (this.vocab[ch] !== undefined) filtered += ch;
        }
        t.phonemes = filtered;
      }
    }
    return tokens;
  }

  buildInputIds(tokens) {
    const spaceId = this.vocab[" "];
    const ids = [0n]; // <bos>
    for (const t of tokens) {
      for (const ch of t.phonemes) {
        ids.push(BigInt(this.vocab[ch]));
      }
      if (t.whitespace && spaceId !== undefined) {
        ids.push(BigInt(spaceId));
      }
    }
    // Truncate to Kokoro's 510-phoneme limit if needed
    const capped = ids.length > 511 ? ids.slice(0, 511) : ids;
    capped.push(0n); // <eos>
    return BigInt64Array.from(capped);
  }

  async synthesizeWithTimestamps(text, { voice = "af_heart", speed = 1.0 } = {}) {
    const langCode = voice.charAt(0) || "a";
    const tokens = tokenizeText(text);
    await this.phonemizeTokens(tokens, langCode);
    const inputIds = this.buildInputIds(tokens);

    const voiceData = await this.loadVoice(voice);
    const styleOffset = 256 * Math.min(Math.max(inputIds.length - 2, 0), 509);
    const styleVec = voiceData.slice(styleOffset, styleOffset + 256);

    const inputNames = this.session.inputNames;
    const feeds = {};
    feeds[inputNames.find((n) => n.includes("input") || n.includes("token")) || "input_ids"] =
      new ort.Tensor("int64", inputIds, [1, inputIds.length]);
    feeds[inputNames.find((n) => n.includes("style")) || "style"] =
      new ort.Tensor("float32", styleVec, [1, 256]);
    feeds[inputNames.find((n) => n.includes("speed")) || "speed"] =
      new ort.Tensor("float32", Float32Array.from([speed]), [1]);

    const outputs = await this.session.run(feeds);
    const outNames = this.session.outputNames;
    const waveName = outNames.find((n) => n.includes("wave") || n.includes("audio")) || outNames[0];
    const durName = outNames.find((n) => n.includes("dur"));

    const waveform = outputs[waveName].data;
    const predDur = durName ? outputs[durName].data : null;
    const timestamps = predDur ? joinTimestamps(tokens, predDur) : [];

    return {
      waveform,
      sampleRate: SAMPLE_RATE,
      timestamps,
      predDurLength: predDur ? predDur.length : 0,
      inputLength: inputIds.length,
    };
  }
}
