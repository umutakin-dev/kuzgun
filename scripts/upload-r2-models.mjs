// Uploads the verified Kokoro fp32 weights and all 28 English voices to
// Cloudflare R2 so Chrome, Firefox, Edge, and Brave fetch from
// https://models.umutakin.com/ instead of huggingface.co (000106).
//
// Files <= 250 MiB upload directly with `wrangler r2 object put --remote`.
// Wrangler caps single-file R2 uploads at 300 MiB (model.onnx is 310.5 MiB),
// so files > 250 MiB upload via R2 native multipart through an ephemeral,
// single-use token-authenticated Worker that is deleted immediately in finally.
//
// Usage:
//   npx wrangler login   # once
//   node scripts/upload-r2-models.mjs --dry-run
//   node scripts/upload-r2-models.mjs
//
// Environment overrides:
//   R2_BUCKET=kuzgun-models
//   KUZGUN_MODEL_CACHE_DIR=.cache/kokoro-fp32/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX-timestamped";
const HF_BASE_URL = `https://huggingface.co/${MODEL}/resolve/main`;
const KEY_PREFIX = `${MODEL}/resolve/main`;
const BUCKET = process.env.R2_BUCKET || "kuzgun-models";
const CACHE_DIR = path.resolve(
  process.env.KUZGUN_MODEL_CACHE_DIR || path.join(ROOT, ".cache", "kokoro-fp32", MODEL)
);
const VOICES_SRC = path.join(ROOT, "node_modules", "kokoro-js", "voices");
const ENGLISH_VOICE_RE = /^(af|am|bf|bm)_.*\.bin$/;
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const WRANGLER_SINGLE_MAX_BYTES = 250 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 25 * 1024 * 1024;
const DRY_RUN = process.argv.includes("--dry-run");
const SKIP_CORS = process.argv.includes("--skip-cors");
const ONLY_LARGE = process.argv.includes("--only-large");

const MODEL_FILES = [
  { rel: "config.json", size: 44, contentType: "application/json" },
  { rel: "tokenizer.json", size: 3497, contentType: "application/json" },
  { rel: "tokenizer_config.json", size: 113, contentType: "application/json" },
  {
    rel: "onnx/model.onnx",
    size: 325532171,
    sha256: "651ea8291843a92276a4a003581a215cb07d15e47dde6fcfb1b768f9a1682054",
    contentType: "application/octet-stream",
  },
];

const CORS_POLICY = {
  rules: [
    {
      allowed: {
        origins: ["*"],
        methods: ["GET", "HEAD"],
        headers: ["*"],
      },
      exposeHeaders: ["Content-Length", "ETag", "Content-Type"],
      maxAgeSeconds: 86400,
    },
  ],
};

const EPHEMERAL_WORKER_SRC = `export default {
  async fetch(request, env) {
    if (request.headers.get("authorization") !== "Bearer " + env.UPLOAD_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }
    const url = new URL(request.url);
    if (url.pathname === "/ready") {
      return new Response("ok", { status: 200 });
    }
    const key = url.searchParams.get("key");
    if (!key) return new Response("Missing key", { status: 400 });

    if (url.pathname === "/start" && request.method === "POST") {
      const { contentType, cacheControl } = await request.json();
      const upload = await env.BUCKET.createMultipartUpload(key, {
        httpMetadata: { contentType, cacheControl },
      });
      return Response.json({ uploadId: upload.uploadId });
    }
    if (url.pathname === "/part" && request.method === "PUT") {
      const uploadId = url.searchParams.get("uploadId");
      const partNumber = Number(url.searchParams.get("partNumber"));
      const upload = env.BUCKET.resumeMultipartUpload(key, uploadId);
      const part = await upload.uploadPart(partNumber, request.body);
      return Response.json(part);
    }
    if (url.pathname === "/complete" && request.method === "POST") {
      const { uploadId, parts } = await request.json();
      const upload = env.BUCKET.resumeMultipartUpload(key, uploadId);
      const obj = await upload.complete(parts);
      return Response.json({ key: obj.key, size: obj.size, etag: obj.httpEtag });
    }
    if (url.pathname === "/abort" && request.method === "POST") {
      const { uploadId } = await request.json();
      const upload = env.BUCKET.resumeMultipartUpload(key, uploadId);
      await upload.abort();
      return Response.json({ aborted: true });
    }
    return new Response("Not found", { status: 404 });
  },
};
`;

async function sha256File(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolve, reject) => {
    createReadStream(filePath)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", resolve)
      .on("error", reject);
  });
  return hash.digest("hex");
}

const WIN_NPX_CLI =
  process.platform === "win32"
    ? path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js")
    : null;

function spawnWrangler(args, opts) {
  if (WIN_NPX_CLI && existsSync(WIN_NPX_CLI)) {
    return spawnSync(process.execPath, [WIN_NPX_CLI, "--yes", "wrangler", ...args], opts);
  }
  return spawnSync("npx", ["--yes", "wrangler", ...args], opts);
}

function runWrangler(args, label, { cwd, capture = false } = {}) {
  const res = spawnWrangler(args, {
    cwd,
    env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });
  if (res.error) {
    console.error(`${label} failed: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    if (capture) {
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
    }
    console.error(`${label} exited with code ${res.status}`);
    process.exit(res.status ?? 1);
  }
  return res;
}

async function uploadLargeFilesViaMultipartWorker(items) {
  const workerName = `kuzgun-r2-upload-${process.pid}`;
  const secret = randomBytes(32).toString("hex");
  const tmpDir = path.join(os.tmpdir(), workerName);
  await mkdir(tmpDir, { recursive: true });
  await writeFile(path.join(tmpDir, "index.js"), EPHEMERAL_WORKER_SRC);
  await writeFile(
    path.join(tmpDir, "wrangler.jsonc"),
    JSON.stringify(
      {
        name: workerName,
        main: "index.js",
        compatibility_date: "2026-01-01",
        r2_buckets: [{ binding: "BUCKET", bucket_name: BUCKET }],
        vars: { UPLOAD_SECRET: secret },
      },
      null,
      2
    )
  );

  let deployed = false;
  try {
    console.log(`Deploying ephemeral multipart upload Worker (${workerName})...`);
    const deploy = runWrangler(["deploy"], "wrangler deploy", { cwd: tmpDir, capture: true });
    deployed = true;
    const output = `${deploy.stdout}\n${deploy.stderr}`;
    const urlMatch = output.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/i);
    if (!urlMatch) {
      throw new Error(`Could not find workers.dev URL in deploy output:\n${output}`);
    }
    const baseUrl = urlMatch[0];
    const auth = { authorization: `Bearer ${secret}` };

    // A brand-new workers.dev subdomain takes a few seconds to propagate on Cloudflare's edge.
    let ready = false;
    for (let attempt = 1; attempt <= 20; attempt++) {
      const ping = await fetch(`${baseUrl}/ready`, { headers: auth }).catch(() => null);
      if (ping?.ok) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!ready) {
      throw new Error(`Ephemeral Worker ${baseUrl} did not become ready within 40s`);
    }

    for (const item of items) {
      const totalParts = Math.ceil(item.size / MULTIPART_CHUNK_BYTES);
      console.log(
        `Multipart uploading ${item.key} (${(item.size / 2 ** 20).toFixed(1)} MB in ${totalParts} parts)...`
      );
      const startRes = await fetch(`${baseUrl}/start?key=${encodeURIComponent(item.key)}`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ contentType: item.contentType, cacheControl: CACHE_CONTROL }),
      });
      if (!startRes.ok) {
        throw new Error(`Multipart /start failed: HTTP ${startRes.status} ${await startRes.text()}`);
      }
      const { uploadId } = await startRes.json();
      const parts = [];
      const fh = await open(item.localPath, "r");
      try {
        let offset = 0;
        for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
          const length = Math.min(MULTIPART_CHUNK_BYTES, item.size - offset);
          const buf = Buffer.allocUnsafe(length);
          const { bytesRead } = await fh.read(buf, 0, length, offset);
          offset += bytesRead;
          const chunk = bytesRead === length ? buf : buf.subarray(0, bytesRead);

          let part = null;
          let lastErr = null;
          for (let attempt = 1; attempt <= 4; attempt++) {
            try {
              const partRes = await fetch(
                `${baseUrl}/part?key=${encodeURIComponent(item.key)}&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`,
                { method: "PUT", headers: auth, body: chunk }
              );
              if (!partRes.ok) {
                throw new Error(
                  `Multipart /part ${partNumber} failed: HTTP ${partRes.status} ${await partRes.text()}`
                );
              }
              part = await partRes.json();
              break;
            } catch (err) {
              lastErr = err;
              if (attempt < 4) {
                console.warn(`  part ${partNumber}/${totalParts} attempt ${attempt} failed (${err.message}), retrying...`);
                await new Promise((r) => setTimeout(r, 1500 * attempt));
              }
            }
          }
          if (!part) throw lastErr;
          parts.push(part);
          console.log(
            `  part ${partNumber}/${totalParts} uploaded (${(offset / 2 ** 20).toFixed(1)}/${(item.size / 2 ** 20).toFixed(1)} MB)`
          );
        }

        const completeRes = await fetch(`${baseUrl}/complete?key=${encodeURIComponent(item.key)}`, {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({ uploadId, parts }),
        });
        if (!completeRes.ok) {
          throw new Error(
            `Multipart /complete failed: HTTP ${completeRes.status} ${await completeRes.text()}`
          );
        }
        const done = await completeRes.json();
        console.log(`  completed ${done.key} (${done.size} bytes, etag ${done.etag})`);
      } catch (err) {
        await fetch(`${baseUrl}/abort?key=${encodeURIComponent(item.key)}`, {
          method: "POST",
          headers: { ...auth, "content-type": "application/json" },
          body: JSON.stringify({ uploadId }),
        }).catch(() => {});
        throw err;
      } finally {
        await fh.close();
      }
    }
  } finally {
    if (deployed) {
      console.log(`Deleting ephemeral Worker (${workerName})...`);
      spawnWrangler(["delete", "--force"], {
        cwd: tmpDir,
        env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
        stdio: "inherit",
      });
    }
    await rm(tmpDir, { recursive: true, force: true });
  }
}

async function ensureCachedFile(localPath, spec) {
  const existing = await stat(localPath).catch(() => null);
  if (existing && existing.size === spec.size) {
    if (!spec.sha256 || (await sha256File(localPath)) === spec.sha256) {
      return existing;
    }
  }
  await mkdir(path.dirname(localPath), { recursive: true });
  const url = `${HF_BASE_URL}/${spec.rel}`;
  const mb = (spec.size / 2 ** 20).toFixed(1);
  console.log(
    `Downloading ${spec.rel} (${spec.size > 1024 * 1024 ? `${mb} MB` : `${spec.size} B`}) from Hugging Face...`
  );
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  }
  const tmp = `${localPath}.tmp`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  const info = await stat(tmp);
  if (info.size !== spec.size) {
    await rm(tmp, { force: true });
    throw new Error(`Size mismatch for ${spec.rel}: got ${info.size}, expected ${spec.size}`);
  }
  if (spec.sha256) {
    const digest = await sha256File(tmp);
    if (digest !== spec.sha256) {
      await rm(tmp, { force: true });
      throw new Error(`SHA256 mismatch for ${spec.rel}: got ${digest}`);
    }
  }
  await rename(tmp, localPath);
  return info;
}

const uploads = [];

for (const spec of MODEL_FILES) {
  const localPath = path.join(CACHE_DIR, spec.rel);
  const info = await ensureCachedFile(localPath, spec);
  uploads.push({
    localPath,
    key: `${KEY_PREFIX}/${spec.rel}`,
    contentType: spec.contentType,
    size: info.size,
  });
}

const voiceFiles = (await readdir(VOICES_SRC)).filter((f) => ENGLISH_VOICE_RE.test(f)).sort();
if (voiceFiles.length !== 28) {
  console.error(`Expected 28 English voices in ${VOICES_SRC}, found ${voiceFiles.length}`);
  process.exit(1);
}
for (const file of voiceFiles) {
  const localPath = path.join(VOICES_SRC, file);
  const info = await stat(localPath);
  uploads.push({
    localPath,
    key: `${KEY_PREFIX}/voices/${file}`,
    contentType: "application/octet-stream",
    size: info.size,
  });
}

const smallUploads = uploads.filter((u) => u.size <= WRANGLER_SINGLE_MAX_BYTES);
const largeUploads = uploads.filter((u) => u.size > WRANGLER_SINGLE_MAX_BYTES);
const totalMb = (uploads.reduce((sum, u) => sum + u.size, 0) / 2 ** 20).toFixed(1);
console.log(
  `Prepared ${uploads.length} files (${totalMb} MB: ${smallUploads.length} direct, ${largeUploads.length} multipart) for R2 bucket "${BUCKET}"`
);

if (DRY_RUN) {
  for (const item of uploads) {
    const mode = item.size > WRANGLER_SINGLE_MAX_BYTES ? "multipart" : "direct";
    console.log(`  [dry-run:${mode}] ${BUCKET}/${item.key} (${item.contentType}, ${item.size} B)`);
  }
  console.log("Dry run complete.");
  process.exit(0);
}

if (!SKIP_CORS) {
  const corsFile = path.join(os.tmpdir(), `kuzgun-r2-cors-${process.pid}.json`);
  await writeFile(corsFile, JSON.stringify(CORS_POLICY, null, 2));
  try {
    console.log(`Applying CORS policy to R2 bucket "${BUCKET}"...`);
    runWrangler(["r2", "bucket", "cors", "set", BUCKET, "--file", corsFile, "--force"], "r2 cors set");
  } finally {
    await rm(corsFile, { force: true });
  }
}

if (!ONLY_LARGE) {
  for (let i = 0; i < smallUploads.length; i++) {
    const item = smallUploads[i];
    console.log(`[${i + 1}/${smallUploads.length}] Uploading ${item.key}...`);
    runWrangler(
      [
        "r2",
        "object",
        "put",
        `${BUCKET}/${item.key}`,
        "--remote",
        "--file",
        item.localPath,
        "--content-type",
        item.contentType,
        "--cache-control",
        CACHE_CONTROL,
      ],
      `r2 object put ${item.key}`
    );
  }
}

if (largeUploads.length > 0) {
  await uploadLargeFilesViaMultipartWorker(largeUploads);
}

console.log(`\nUploaded ${uploads.length} files (${totalMb} MB) to R2 bucket "${BUCKET}".`);
