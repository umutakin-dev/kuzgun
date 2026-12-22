// Real PDF.js + pdfkit + textkit inspection & corpus runner helper (000119).
//
// Downloads URL PDFs once into .cache/pdf-corpus/ (gitignored) or reads local
// PDFs, runs them through pdfjs-dist -> ReadAloudPdf.extractPages -> simulated
// reader DOM -> ReadAloudText (extractParagraphs, buildTextIndex, buildChunks,
// spokenForm, findChunkOffset), and reports spoken blocks, skipped noise, and
// highlight-index invariants.
//
// CLI usage:
//   node scripts/inspect-pdf.mjs https://arxiv.org/pdf/1706.03762.pdf --pages 1-2
//   node scripts/inspect-pdf.mjs tests/fixtures/pdfs/two-column-paper.pdf --json
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_DIR = path.join(ROOT, ".cache", "pdf-corpus");
const CMAP_URL = pathToFileURL(path.join(ROOT, "node_modules", "pdfjs-dist", "cmaps")).href + "/";

const require = createRequire(import.meta.url);
const pdfkit = require(path.join(ROOT, "extension", "lib", "pdfkit.js"));
const textkit = require(path.join(ROOT, "extension", "lib", "textkit.js"));

let pdfjsLibPromise = null;
async function loadPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import(
      pathToFileURL(path.join(ROOT, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href
    );
  }
  return pdfjsLibPromise;
}

export async function ensurePdfBytes({ id, url, filePath, sha256 = null, cacheDir = CACHE_DIR }) {
  if (filePath) {
    const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(ROOT, filePath);
    return { bytes: new Uint8Array(await fs.readFile(resolved)), cachedPath: resolved };
  }
  if (!url) throw new Error("ensurePdfBytes requires url or filePath");

  const slug = id || createHash("sha256").update(url).digest("hex").slice(0, 16);
  const dest = path.join(cacheDir, `${slug}.pdf`);

  try {
    const buf = await fs.readFile(dest);
    if (buf.byteLength > 100) {
      if (!sha256 || createHash("sha256").update(buf).digest("hex") === sha256) {
        return { bytes: new Uint8Array(buf), cachedPath: dest };
      }
    }
  } catch {
    // Not cached yet.
  }

  await fs.mkdir(cacheDir, { recursive: true });
  const res = await fetch(url, {
    headers: { "User-Agent": "kuzgun-pdf-corpus/1.0 (+https://github.com/umutakin-dev/kuzgun)" },
  });
  if (!res.ok) throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  const arr = new Uint8Array(await res.arrayBuffer());
  if (sha256) {
    const actual = createHash("sha256").update(arr).digest("hex");
    if (actual !== sha256) {
      throw new Error(`SHA-256 mismatch for ${url}: expected ${sha256}, got ${actual}`);
    }
  }
  const tmp = `${dest}.tmp`;
  await fs.writeFile(tmp, arr);
  await fs.rename(tmp, dest);
  return { bytes: arr, cachedPath: dest };
}

// Mirrors extension/pdf-reader.js's spoken DOM semantics (aria-hidden="true"
// for skipped non-prose/footnotes, data-kuzgun-continues/continued, <ul><li>
// lists, and heading tags) so textkit's extraction and index alignment match
// real browser behavior verbatim.
function renderBlocksToDocument(extracted, { skipFootnotes = true } = {}) {
  const dom = new JSDOM("<!doctype html><body><main><article id='pdf-article'></article></main></body>");
  const { document } = dom.window;
  const article = document.getElementById("pdf-article");

  for (const page of extracted.pages) {
    const section = document.createElement("section");
    section.className = "pdf-page";
    section.dataset.page = String(page.pageNumber);

    let activeList = null;
    for (const block of page.blocks) {
      const skipInSpeech = Boolean(block.skipSpeech || (skipFootnotes && block.type === "footnote"));
      if (block.type === "listitem") {
        if (!activeList) {
          activeList = document.createElement("ul");
          section.appendChild(activeList);
        }
        const li = document.createElement("li");
        if (skipInSpeech) {
          li.setAttribute("aria-hidden", "true");
        } else {
          if (block.continuesNext) li.dataset.kuzgunContinues = "true";
          if (block.continuedFromPrev) li.dataset.kuzgunContinued = "true";
        }
        li.textContent =
          block.text.replace(/^[•●▪◦‣⁃*]\s*/, "") +
          (!skipInSpeech && block.continuesNext ? " " : "");
        activeList.appendChild(li);
        continue;
      }

      activeList = null;
      const tag = block.type === "heading" ? (block.level === 2 ? "h2" : "h3") : "p";
      const el = document.createElement(tag);
      if (skipInSpeech) {
        el.setAttribute("aria-hidden", "true");
      } else {
        if (block.continuesNext) el.dataset.kuzgunContinues = "true";
        if (block.continuedFromPrev) el.dataset.kuzgunContinued = "true";
      }
      el.textContent = block.text + (!skipInSpeech && block.continuesNext ? " " : "");
      section.appendChild(el);
    }
    article.appendChild(section);
  }
  return dom;
}

export async function analyzePdf(bytes, { fallbackTitle = "PDF Document", maxPages = null, skipFootnotes = true } = {}) {
  const pdfjsLib = await loadPdfJs();
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    cMapUrl: CMAP_URL,
    cMapPacked: true,
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  let metaTitle = "";
  try {
    const meta = await pdf.getMetadata();
    metaTitle = (meta?.info?.Title || "").trim();
  } catch {
    /* optional */
  }

  const totalPages = pdf.numPages;
  const limit = maxPages ? Math.min(totalPages, maxPages) : totalPages;
  const rawPages = [];

  for (let pageNum = 1; pageNum <= limit; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent({ includeMarkedContent: false });
    rawPages.push({
      pageNumber: pageNum,
      width: viewport.width,
      height: viewport.height,
      items: textContent.items,
      styles: textContent.styles,
    });
  }

  await loadingTask.destroy().catch(() => {});

  const extracted = pdfkit.extractPages(rawPages, {
    fallbackTitle: metaTitle || fallbackTitle,
  });

  const dom = renderBlocksToDocument(extracted, { skipFootnotes });
  try {
    const paragraphs = textkit.extractParagraphs(dom.window.document, { skipCitations: true });
    const index = textkit.buildTextIndex(dom.window.document.body, { skipCitations: true });
    const { chunks } = textkit.buildChunks(paragraphs);

    const missingIndexChunks = [];
    const emptySpokenChunks = [];
    let from = 0;
    for (const chunk of chunks) {
      const at = textkit.findChunkOffset(index.text, chunk.text, from);
      if (at === -1) {
        missingIndexChunks.push(chunk.text);
      } else {
        from = at;
      }
      const spoken = textkit.spokenForm(chunk.text);
      if (!spoken.text || !spoken.text.trim()) {
        emptySpokenChunks.push(chunk.text);
      }
    }

    const spokenText = paragraphs.join("\n");
    const skippedBlocks = extracted.pages.flatMap((p) =>
      p.blocks
        .filter((b) => b.skipSpeech || (skipFootnotes && b.type === "footnote"))
        .map((b) => ({ page: p.pageNumber, type: b.type, text: b.text }))
    );

    return {
      title: extracted.title,
      totalPages,
      analyzedPages: limit,
      skippedHeadersFooters: extracted.skippedHeadersFooters,
      totalChars: extracted.totalChars,
      pages: extracted.pages,
      paragraphs,
      chunks,
      spokenText,
      skippedBlocks,
      missingIndexChunks,
      emptySpokenChunks,
    };
  } finally {
    dom.window.close();
  }
}

export function evaluateCorpusAssertions(entry, analysis) {
  const errors = [];

  if (analysis.missingIndexChunks.length > 0) {
    errors.push(
      `${analysis.missingIndexChunks.length} chunk(s) missing from textkit index (first: "${analysis.missingIndexChunks[0].slice(0, 80)}")`
    );
  }
  if (analysis.emptySpokenChunks.length > 0) {
    errors.push(
      `${analysis.emptySpokenChunks.length} chunk(s) became empty after spokenForm (first: "${analysis.emptySpokenChunks[0].slice(0, 80)}")`
    );
  }
  if (entry.minParagraphs && analysis.paragraphs.length < entry.minParagraphs) {
    errors.push(`expected >= ${entry.minParagraphs} paragraphs, got ${analysis.paragraphs.length}`);
  }
  if (entry.minChars && analysis.spokenText.length < entry.minChars) {
    errors.push(`expected >= ${entry.minChars} spoken chars, got ${analysis.spokenText.length}`);
  }

  for (const phrase of entry.mustRead || []) {
    if (!analysis.spokenText.includes(phrase)) {
      errors.push(`mustRead missing: "${phrase}"`);
    }
  }
  for (const noise of entry.mustSkip || []) {
    if (analysis.spokenText.includes(noise)) {
      errors.push(`mustSkip leaked into spoken text: "${noise}"`);
    }
  }
  for (const [first, second] of entry.order || []) {
    const a = analysis.spokenText.indexOf(first);
    const b = analysis.spokenText.indexOf(second);
    if (a === -1) errors.push(`order[0] missing: "${first}"`);
    else if (b === -1) errors.push(`order[1] missing: "${second}"`);
    else if (a >= b) errors.push(`order violated: "${first}" (${a}) should precede "${second}" (${b})`);
  }

  return errors;
}

function parsePageRange(spec) {
  if (!spec) return null;
  const m = String(spec).match(/^(\d+)(?:-(\d+))?$/);
  if (!m) throw new Error(`Invalid --pages range: ${spec} (use e.g. 1-3 or 2)`);
  const start = Number(m[1]);
  const end = m[2] ? Number(m[2]) : start;
  return { start, end };
}

async function main() {
  const args = process.argv.slice(2);
  let target = null;
  let pagesSpec = null;
  let asJson = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--pages") pagesSpec = parsePageRange(args[++i]);
    else if (a === "--json") asJson = true;
    else if (!target) target = a;
  }

  if (!target) {
    console.error("Usage: node scripts/inspect-pdf.mjs <url-or-file> [--pages 1-3] [--json]");
    process.exit(2);
  }

  const isUrl = /^https?:\/\//i.test(target);
  const { bytes, cachedPath } = await ensurePdfBytes(isUrl ? { url: target } : { filePath: target });
  const analysis = await analyzePdf(bytes, {
    fallbackTitle: path.basename(cachedPath, ".pdf"),
    maxPages: pagesSpec?.end || null,
  });

  if (asJson) {
    console.log(
      JSON.stringify(
        {
          title: analysis.title,
          totalPages: analysis.totalPages,
          analyzedPages: analysis.analyzedPages,
          skippedHeadersFooters: analysis.skippedHeadersFooters,
          paragraphCount: analysis.paragraphs.length,
          chunkCount: analysis.chunks.length,
          missingIndexChunks: analysis.missingIndexChunks,
          emptySpokenChunks: analysis.emptySpokenChunks,
        },
        null,
        2
      )
    );
    return;
  }

  console.log(`Title: ${analysis.title}`);
  console.log(
    `Pages: ${analysis.analyzedPages}/${analysis.totalPages} | Paragraphs: ${analysis.paragraphs.length} | Chunks: ${analysis.chunks.length} | Headers/footers skipped: ${analysis.skippedHeadersFooters}`
  );
  console.log(
    `Invariants: missingIndex=${analysis.missingIndexChunks.length}, emptySpoken=${analysis.emptySpokenChunks.length}`
  );

  for (const page of analysis.pages) {
    if (pagesSpec && (page.pageNumber < pagesSpec.start || page.pageNumber > pagesSpec.end)) {
      continue;
    }
    console.log(`\n=== Page ${page.pageNumber} (${page.blocks.length} blocks) ===`);
    for (const b of page.blocks) {
      const tag = b.skipSpeech ? "[SKIP]" : b.type === "footnote" ? "[FOOTNOTE]" : `[${b.type.toUpperCase()}]`;
      const cont = b.continuation ? " (cont)" : "";
      console.log(`  ${tag}${cont} ${b.text.slice(0, 140)}${b.text.length > 140 ? "..." : ""}`);
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
