// Minimal standalone HTTP server implementing Read Aloud's /api/* contract
// directly on top of KokoroOnnxEngine — zero Python, zero uv, offline after
// model files are placed in .models/ (spike 000079).
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KokoroOnnxEngine, SAMPLE_RATE, float32ToWavBuffer } from "./kokoro-onnx.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = process.env.KOKORO_MODELS_DIR || path.join(HERE, ".models");
const MODEL_FILE = process.env.KOKORO_MODEL_FILE || "model_quantized.onnx";
const PORT = Number(process.env.PORT || 7861);
const EP = (process.env.KOKORO_EP || "cpu").split(",").map((s) => s.trim()).filter(Boolean);

let enginePromise = null;
function getEngine() {
  if (!enginePromise) {
    enginePromise = KokoroOnnxEngine.create({
      modelPath: path.join(MODELS_DIR, MODEL_FILE),
      tokenizerPath: path.join(MODELS_DIR, "tokenizer.json"),
      voicesDir: path.join(MODELS_DIR, "voices"),
      executionProviders: EP,
    });
  }
  return enginePromise;
}

const VOICES = [
  { id: "af_heart", name: "Heart", language: "en-us", gender: "Female" },
  { id: "af_bella", name: "Bella", language: "en-us", gender: "Female" },
  { id: "am_michael", name: "Michael", language: "en-us", gender: "Male" },
  { id: "bf_emma", name: "Emma", language: "en-gb", gender: "Female" },
  { id: "bm_george", name: "George", language: "en-gb", gender: "Male" },
];

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/api/health") {
      return sendJson(res, 200, { status: "ok", engine: "kokoro-onnx" });
    }
    if (req.method === "GET" && req.url === "/api/voices") {
      return sendJson(res, 200, VOICES);
    }
    if (req.method === "POST" && req.url === "/api/tts-with-timestamps") {
      const body = await readJson(req);
      const engine = await getEngine();
      const { waveform, timestamps } = await engine.synthesizeWithTimestamps(body.text, {
        voice: body.voice || "af_heart",
        speed: body.speed || 1.0,
      });
      const wav = float32ToWavBuffer(waveform, SAMPLE_RATE);
      return sendJson(res, 200, {
        audio_base64: wav.toString("base64"),
        sample_rate: SAMPLE_RATE,
        timestamps,
      });
    }
    sendJson(res, 404, { detail: "Not found" });
  } catch (err) {
    sendJson(res, 500, { detail: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Kokoro ONNX spike server listening on http://127.0.0.1:${PORT} (model=${MODEL_FILE}, ep=${EP.join(",")})`);
});
