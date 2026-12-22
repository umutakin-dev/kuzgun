// Offline unit tests for the PDF regression corpus manifest and runner (000119).
// Validates tests/fixtures/pdfs/corpus.json schema and exercises scripts/inspect-pdf.mjs
// end-to-end against the two committed binary PDF fixtures with zero network access.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const FIXTURES = path.join(ROOT, "tests", "fixtures", "pdfs");

test("PDF corpus manifest schema is valid and references arXiv URLs without committing large PDFs", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, "corpus.json"), "utf8"));
  assert.equal(manifest.schemaVersion, 1);
  assert.ok(Array.isArray(manifest.papers) && manifest.papers.length >= 4);

  const ids = new Set();
  for (const p of manifest.papers) {
    assert.ok(typeof p.id === "string" && /^[a-z0-9-]+$/.test(p.id), `invalid id: ${p.id}`);
    assert.ok(!ids.has(p.id), `duplicate corpus id: ${p.id}`);
    ids.add(p.id);
    assert.match(p.url, /^https:\/\/arxiv\.org\/pdf\/.+\.pdf$/);
    assert.ok(Array.isArray(p.mustRead) && p.mustRead.length >= 2);
    assert.ok(Array.isArray(p.mustSkip) && p.mustSkip.length >= 1);
    assert.ok(Array.isArray(p.order) && p.order.length >= 1);
  }
});

test("inspect-pdf.mjs analyzes local binary PDF fixtures and evaluates corpus assertions cleanly", async () => {
  const { ensurePdfBytes, analyzePdf, evaluateCorpusAssertions } = await import(
    pathToFileURL(path.join(ROOT, "scripts", "inspect-pdf.mjs")).href
  );

  const { bytes } = await ensurePdfBytes({ filePath: "tests/fixtures/pdfs/two-column-paper.pdf" });
  const analysis = await analyzePdf(bytes, { fallbackTitle: "two-column-paper" });
  assert.equal(analysis.totalPages, 2);
  assert.equal(analysis.missingIndexChunks.length, 0);
  assert.equal(analysis.emptySpokenChunks.length, 0);

  const passingErrors = evaluateCorpusAssertions(
    {
      minParagraphs: 10,
      mustRead: ["efficient algorithms on WebGPU", "Right column describes"],
      mustSkip: ["Journal of Neural Audio"],
      order: [
        ["Left column finishes cleanly", "2. Architecture"],
        ["2. Architecture", "3. Evaluation"],
      ],
    },
    analysis
  );
  assert.deepEqual(passingErrors, []);

  // Verify assertion failures are surfaced clearly when invariants break.
  const failingErrors = evaluateCorpusAssertions(
    {
      mustRead: ["phrase that does not exist"],
      mustSkip: ["Local Neural Reading"],
      order: [["3. Evaluation", "1. Introduction"]],
    },
    analysis
  );
  assert.equal(failingErrors.length, 3);
  assert.match(failingErrors[0], /mustRead missing/);
  assert.match(failingErrors[1], /mustSkip leaked/);
  assert.match(failingErrors[2], /order violated/);
});
