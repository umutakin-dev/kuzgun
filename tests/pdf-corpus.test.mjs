// Real-world arXiv PDF regression corpus test suite (000119).
// Run via: npm run test:pdf-corpus
// Downloads each paper in tests/fixtures/pdfs/corpus.json once into
// .cache/pdf-corpus/ (gitignored) and validates full PDF.js -> pdfkit ->
// textkit extraction, reading order, noise skipping, and highlight-index alignment.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzePdf, ensurePdfBytes, evaluateCorpusAssertions } from "../scripts/inspect-pdf.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_PATH = path.join(ROOT, "tests", "fixtures", "pdfs", "corpus.json");
const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, "utf8"));

test("arXiv PDF regression corpus (000119)", async (t) => {
  for (const paper of manifest.papers) {
    await t.test(`${paper.id}: ${paper.archetype}`, async (sub) => {
      let bytes;
      try {
        ({ bytes } = await ensurePdfBytes({
          id: paper.id,
          url: paper.url,
          sha256: paper.sha256 || null,
        }));
      } catch (err) {
        if (process.env.KUZGUN_CORPUS_OFFLINE === "1") {
          sub.skip(`offline and not cached: ${err.message}`);
          return;
        }
        throw err;
      }

      const analysis = await analyzePdf(bytes, {
        fallbackTitle: paper.title,
        maxPages: paper.maxPages || null,
      });
      const errors = evaluateCorpusAssertions(paper, analysis);
      assert.deepEqual(
        errors,
        [],
        `Corpus regressions in ${paper.id} (${paper.url}):\n  - ${errors.join("\n  - ")}`
      );
    });
  }
});
