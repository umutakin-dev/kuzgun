// Tests extension/lib/pdfkit.js (000108), including real pdfjs-dist extraction
// against saved binary PDF fixtures in tests/fixtures/pdfs/.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const pdfkit = require("../extension/lib/pdfkit.js");

const FIXTURES = path.join(__dirname, "fixtures", "pdfs");

async function extractFixture(name) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
  const task = pdfjs.getDocument({ data, verbosity: 0 });
  const doc = await task.promise;
  try {
    const rawPages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1.0 });
      const content = await page.getTextContent({ includeMarkedContent: false });
      rawPages.push({
        pageNumber: i,
        width: viewport.width,
        height: viewport.height,
        items: content.items,
        styles: content.styles,
      });
    }
    return pdfkit.extractPages(rawPages);
  } finally {
    await task.destroy();
  }
}

test("isPdfUrl identifies web, extensionless arXiv/OpenReview, and local PDF URLs", () => {
  assert.equal(pdfkit.isPdfUrl("https://example.com/papers/guide.pdf"), true);
  assert.equal(pdfkit.isPdfUrl("https://example.com/REPORT.PDF?download=1#page=3"), true);
  assert.equal(pdfkit.isPdfUrl("https://arxiv.org/pdf/2401.12345"), true);
  assert.equal(pdfkit.isPdfUrl("https://openreview.net/pdf?id=abc123"), true);
  assert.equal(pdfkit.isPdfUrl("https://example.com/view?file=notes.pdf"), true);
  assert.equal(pdfkit.isPdfUrl("file:///Users/test/Desktop/book.pdf"), true);

  // Regular pages and our own extension reader page must NOT match.
  assert.equal(pdfkit.isPdfUrl("https://en.wikipedia.org/wiki/PDF"), false);
  assert.equal(pdfkit.isPdfUrl("https://example.com/article.html"), false);
  assert.equal(
    pdfkit.isPdfUrl("chrome-extension://abcdef/pdf-reader.html?url=https%3A%2F%2Fexample.com%2Fa.pdf"),
    false
  );
  assert.equal(pdfkit.isPdfUrl("chrome://settings"), false);
  assert.equal(pdfkit.isPdfUrl(""), false);
});

test("documentKey generates stable per-document resume keys", () => {
  assert.equal(
    pdfkit.documentKey({ url: "https://example.com/docs/a.pdf?token=123#page=2" }),
    "pdf:url:https://example.com/docs/a.pdf"
  );
  assert.equal(
    pdfkit.documentKey({ url: "https://openreview.net/pdf?id=xyz" }),
    "pdf:url:https://openreview.net/pdf?id=xyz"
  );
  assert.equal(
    pdfkit.documentKey({ fileName: "thesis.pdf", fileSize: 42000 }),
    "pdf:file:thesis.pdf:42000"
  );
});

test("joinWrappedLines de-hyphenates line breaks while preserving real compound prefixes", () => {
  assert.equal(pdfkit.joinWrappedLines("efficient algo-", "rithms"), "efficient algorithms");
  assert.equal(pdfkit.joinWrappedLines("soft\u00AD", "hyphen"), "softhyphen");
  assert.equal(pdfkit.joinWrappedLines("self-", "contained"), "self-contained");
  assert.equal(pdfkit.joinWrappedLines("non-", "trivial"), "non-trivial");
  assert.equal(pdfkit.joinWrappedLines("twenty-", "one"), "twenty-one");
  assert.equal(pdfkit.joinWrappedLines("plain line", "continues"), "plain line continues");
});

test("extractPages reads real 2-column PDF fixture in column order, skips headers/footers, and de-hyphenates", async () => {
  const result = await extractFixture("two-column-paper.pdf");
  assert.equal(result.pageCount, 2);
  assert.ok(result.skippedHeadersFooters >= 4, `expected headers+footers skipped, got ${result.skippedHeadersFooters}`);

  const page1Texts = result.pages[0].blocks.map((b) => b.text);
  const page1Joined = page1Texts.join("\n");

  // Running header and footer must not appear in extracted blocks.
  assert.ok(!page1Joined.includes("Journal of Neural Audio"), `running header leaked: ${page1Joined}`);
  assert.ok(!/\bPage 1\b/.test(page1Joined), `footer leaked: ${page1Joined}`);

  // Full-width title comes first, then entire left column, then right column.
  const titleIdx = page1Joined.indexOf("Local Neural Reading in Modern Browsers");
  const introIdx = page1Joined.indexOf("1. Introduction");
  const leftEndIdx = page1Joined.indexOf("Left column finishes cleanly");
  const archIdx = page1Joined.indexOf("2. Architecture");
  const rightEndIdx = page1Joined.indexOf("preserve user privacy.");
  assert.ok(titleIdx >= 0 && introIdx > titleIdx, "title precedes 1. Introduction");
  assert.ok(leftEndIdx > introIdx, "left column paragraphs stay together");
  assert.ok(archIdx > leftEndIdx, "2. Architecture (right column) follows left column");
  assert.ok(rightEndIdx > archIdx, "right column finishes cleanly");

  // Numbered section headings with larger typography stay headings, not bullets.
  assert.ok(
    result.pages[0].blocks.some((b) => b.type === "heading" && b.text === "1. Introduction"),
    "1. Introduction detected as heading"
  );
  assert.ok(
    result.pages[0].blocks.some((b) => b.type === "heading" && b.text === "2. Architecture"),
    "2. Architecture detected as heading"
  );

  // Line-break hyphenation joined cleanly.
  assert.ok(page1Joined.includes("efficient algorithms on WebGPU"), `expected de-hyphenation: ${page1Joined}`);

  // Page 2 also drops running chrome and keeps numbered list items & columns ordered.
  const page2Joined = result.pages[1].blocks.map((b) => b.text).join("\n");
  assert.ok(!page2Joined.includes("Journal of Neural Audio"), "page 2 running header skipped");
  assert.ok(!/\bPage 2\b/.test(page2Joined), "page 2 footer skipped");
  assert.ok(
    page2Joined.indexOf("3. Evaluation") < page2Joined.indexOf("4. Conclusion"),
    "page 2 left column precedes right column"
  );
  assert.ok(
    result.pages[1].blocks.some((b) => b.type === "listitem" && b.text.includes("Zero cloud text transmission")),
    "numbered list items detected"
  );
});

test("extractPages handles single-column PDF fixture, cross-page de-hyphenation, and page numbers", async () => {
  const result = await extractFixture("single-column-guide.pdf");
  assert.equal(result.pageCount, 2);
  assert.ok(result.skippedHeadersFooters >= 4, `expected headers+page numbers skipped, got ${result.skippedHeadersFooters}`);

  const allText = result.pages.flatMap((p) => p.blocks.map((b) => b.text)).join("\n");
  assert.ok(!allText.includes("Kuzgun Field Guide"), "running header skipped");
  assert.ok(!/^1$/m.test(allText) && !/^2$/m.test(allText), "standalone page numbers skipped");
  assert.ok(allText.includes("fully interoperable"), `expected cross-page de-hyphenation: ${allText}`);
  assert.ok(allText.includes("24 kHz") && allText.includes("150ms"));
});

test("extractPages reports totalChars=0 cleanly for scanned/empty PDFs", () => {
  const result = pdfkit.extractPages([{ pageNumber: 1, width: 612, height: 792, items: [] }]);
  assert.equal(result.pageCount, 1);
  assert.equal(result.totalChars, 0);
  assert.deepEqual(result.pages[0].blocks, []);
});
