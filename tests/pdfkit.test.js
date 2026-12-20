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
  assert.equal(pdfkit.joinWrappedLines("explicitly pre-", "serves"), "explicitly preserves");
  assert.equal(pdfkit.joinWrappedLines("dimensionality re-", "duction"), "dimensionality reduction");
  assert.equal(pdfkit.joinWrappedLines("properties ex-", "ists"), "properties exists");
  assert.equal(pdfkit.joinWrappedLines("post-", "hoc"), "post-hoc");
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

test("extractPages splits 2-column arXiv page with centered author block, skips rotated stamps, and attaches superscripts (000111)", () => {
  // Mirrors real arXiv page 1 geometry (595x842): centered title + 5 centered
  // author/affiliation rows crossing the gutter, rotated left-margin arXiv
  // stamp + vertical chart axis label, left-column abstract + intro with
  // raised superscript footnote marker, and right-column figure + prose.
  const pageHeight = 842;
  const hItem = (str, x, topY, width, fontSize = 10.2, fontName = "F1") => ({
    str,
    width,
    height: fontSize,
    fontName,
    transform: [fontSize, 0, 0, fontSize, x, pageHeight - topY],
  });
  const rotItem = (str, x, topY, fontSize = 20) => ({
    str,
    width: 0,
    height: fontSize,
    fontName: "F1",
    transform: [0, fontSize, -fontSize, 0, x, pageHeight - topY],
  });

  const items = [
    // Full-width title
    hItem("On Post-Hoc Dimensionality Reduction", 114, 90, 366, 14.3, "F1-Bold"),
    // Multi-span centered author rows crossing x=297.5 with raised superscripts (4.4pt above baseline)
    hItem("1,2", 262, 120.2, 10, 8),
    hItem("2", 384, 120.2, 4, 8),
    hItem("Alice Author", 117, 124.6, 145, 12),
    hItem("Bob Middle", 288, 124.6, 96, 12),
    hItem("Carol Right", 403, 124.6, 74, 12),
    hItem("1", 122, 148.2, 4, 8),
    hItem("University of Athens", 127, 152.5, 229, 12),
    hItem("University of Zurich", 375, 152.5, 98, 12),
    hItem("Czech Technical University in Prague", 180, 166.5, 239, 12),
    hItem("Correspondence:", 178, 180.4, 81, 12),
    hItem("author@example.edu", 262, 180.4, 155, 12),
    // Extra centered line crossing gutter (5 total crossing body-sized items > 3% of items)
    hItem("Preprint under review", 240, 196, 120, 10.2),

    // Rotated vertical arXiv watermark & vertical chart y-axis label
    rotItem("arXiv:2612.29450v1 [cs.CL] 17 Dec 2026", 38, 596, 20),
    rotItem("Recall@K", 320, 316, 6.8),

    // Left column: Abstract + Section 1 with raised footnote marker "3" (4pt above baseline)
    hItem("Abstract", 158, 231, 44, 12, "F1-Bold"),
    hItem("Text embeddings are a core representation in", 88, 252, 184, 10.2),
    hItem("modern NLP, supporting tasks such as retrieval,", 88, 264, 185, 10.2),
    hItem("clustering, classification, and semantic search.", 88, 276, 186, 10.2),
    hItem("However, embeddings often have hundreds", 88, 288, 184, 10.2),
    hItem("or thousands of dimensions, creating substan-", 88, 300, 186, 10.2),
    hItem("tial storage and efficiency challenges at scale.", 88, 312, 186, 10.2),
    hItem("In this work, we present a systematic study", 88, 324, 185, 10.2),
    hItem("of post-hoc dimensionality reduction meth-", 88, 336, 186, 10.2),
    hItem("ods across multiple embedding backbones.", 88, 348, 185, 10.2),
    hItem("1 Introduction", 88, 380, 90, 12, "F1-Bold"),
    hItem("Embeddings provide a shared vector space", 88, 400, 185, 10.2),
    hItem("for any system that outputs fixed-size vectors.", 88, 412, 186, 10.2),
    hItem("3", 274, 408, 4, 8),
    hItem("Significance: p < 10", 88, 424, 98, 10.2),
    hItem("−", 186, 420, 4, 7),
    hItem("55", 190, 420, 8, 7),
    hItem("on tests.", 202, 424, 55, 10.2),
    hItem("Left column ends right here cleanly.", 88, 436, 180, 10.2),
    // Bottom-of-left-column footnote (topRatio >= 0.70, smaller font + leading superscript)
    hItem("1", 88, 729, 4, 6),
    hItem("We release our code and model weights.", 94, 733, 175, 8.8),

    // Right column: small chart labels + Figure 1 caption + right-column prose
    hItem("K=1", 379, 233, 13, 5.9),
    hItem("16D", 354, 249, 14, 5.9),
    hItem("0.8", 325, 276, 10, 5.9),
    hItem("0.6", 325, 298, 10, 5.9),
    hItem("Figure 1: Effect of embedding dimensionality", 315, 340, 185, 9.5),
    hItem("on search latency and recall.", 315, 352, 160, 9.5),
    hItem("Due to their utility, embeddings are often", 315, 380, 185, 10.2),
    hItem("produced at massive scale across systems.", 315, 392, 185, 10.2),
    hItem("Right column prose continues smoothly", 315, 404, 185, 10.2),
    hItem("without ever mixing into the abstract.", 315, 416, 185, 10.2),
    hItem("Compression ratios are evaluated across", 315, 428, 185, 10.2),
    hItem("four modern encoder backbones.", 315, 440, 185, 10.2),
  ];

  const result = pdfkit.extractPages([{ pageNumber: 1, width: 595, height: pageHeight, items, styles: {} }]);
  const text = result.pages[0].blocks.map((b) => b.text).join("\n");

  // Rotated vertical stamps and axis labels are dropped.
  assert.ok(!text.includes("arXiv:2612.29450v1"), `rotated arXiv stamp leaked: ${text}`);
  assert.ok(!text.includes("Recall@K"), `rotated y-axis label leaked: ${text}`);

  // Centered multi-span author row stays intact left-to-right with affiliation
  // superscripts stripped, wide gaps turned into commas, and each centered
  // author/affiliation/correspondence row separated into its own block (000116).
  assert.ok(text.includes("Alice Author, Bob Middle, Carol Right"), `author row fragmented or kept markers: ${text}`);
  assert.ok(text.includes("University of Athens, University of Zurich"), `affiliation superscript leaked: ${text}`);
  assert.ok(
    result.pages[0].blocks.some((b) => b.text === "Alice Author, Bob Middle, Carol Right"),
    "author row should be its own block for a natural pause"
  );
  assert.ok(
    result.pages[0].blocks.some((b) => b.text === "University of Athens, University of Zurich"),
    "affiliation row should be its own block for a natural pause"
  );

  // Left-column abstract is never interleaved with right-column chart ticks and de-hyphenates cleanly.
  assert.ok(text.includes("creating substantial storage"), `abstract de-hyphenation broke: ${text}`);
  assert.ok(text.includes("reduction methods across"), `abstract de-hyphenation broke: ${text}`);
  assert.ok(!text.includes("substan- 0.6 tial"), `chart tick interleaved into abstract: ${text}`);

  // Superscript footnote marker is dropped while real math exponents ("10−55") are preserved.
  assert.ok(text.includes("fixed-size vectors."), `sentence missing: ${text}`);
  assert.ok(!text.includes("vectors.3") && !text.includes("space 3 for"), `footnote superscript leaked: ${text}`);
  assert.ok(text.includes("p < 10−55"), `math exponent dropped: ${text}`);

  // Entire left column precedes right column, and bottom-of-left-column
  // footnotes are deferred until after the right column finishes (000111).
  assert.ok(
    text.indexOf("Left column ends right here cleanly.") < text.indexOf("Figure 1:"),
    `2-column ordering failed:\n${text}`
  );
  assert.ok(
    text.indexOf("four modern encoder backbones.") < text.indexOf("We release our code and model weights."),
    `left-column footnote was read before right column:\n${text}`
  );
  const fnBlock = result.pages[0].blocks.find((b) => b.text.includes("We release our code"));
  assert.equal(fnBlock?.type, "footnote");

  // Every block carries positioned lines whose concatenation matches block.text (000113).
  for (const block of result.pages[0].blocks) {
    assert.ok(Array.isArray(block.lines) && block.lines.length > 0, `missing lines on ${block.text}`);
    const joined = block.lines.map((l) => l.text + l.joiner).join("");
    assert.equal(joined, block.text);
  }

  // Tiny chart ticks are flagged skipSpeech while the real Figure 1 caption is spoken (000113).
  const tickBlocks = result.pages[0].blocks.filter((b) => /\b16D\b|\b0\.8\b|\b0\.6\b/.test(b.text));
  assert.ok(tickBlocks.length > 0, "expected chart tick block");
  assert.ok(tickBlocks.every((b) => b.skipSpeech === true), "chart ticks must be flagged skipSpeech");
  const figCaption = result.pages[0].blocks.find((b) => b.text.startsWith("Figure 1:"));
  assert.ok(figCaption && !figCaption.skipSpeech, "Figure 1 caption must stay spoken");
});

test("isNonProseDataBlock flags dense numeric tables while preserving captions and prose (000113)", () => {
  assert.equal(
    pdfkit.isNonProseDataBlock(
      {
        type: "paragraph",
        text: "Dim Method 1024 - 0.7712 0.8006 0.7677 0.8607 0.8410 0.8460 0.8116 0.8718",
        lines: [{ text: "Dim Method 1024", fontSize: 10 }],
      },
      10
    ),
    true
  );
  assert.equal(
    pdfkit.isNonProseDataBlock(
      {
        type: "paragraph",
        text: "Table 11: Raw task scores for Qwen/Qwen3-Embedding-0.6B.",
        lines: [{ text: "Table 11: Raw task scores", fontSize: 9.5 }],
      },
      10
    ),
    false
  );
  assert.equal(
    pdfkit.isNonProseDataBlock(
      {
        type: "paragraph",
        text: "We evaluate dimensions 16, 32, 64, 128, 256, and 512 across four modern embedding models.",
        lines: [{ text: "We evaluate dimensions...", fontSize: 10 }],
      },
      10
    ),
    false
  );
});

test("extractPages classifies standalone academic headings with opaque font names as headings (000116)", () => {
  const pageHeight = 842;
  const hItem = (str, x, topY, width, fontSize = 10.9, fontName = "g_d0_f2") => ({
    str,
    width,
    height: fontSize,
    fontName,
    transform: [fontSize, 0, 0, fontSize, x, pageHeight - topY],
  });
  const items = [
    hItem("Abstract", 158, 120, 44, 11.9, "g_d0_f1"),
    hItem("This is the first line of the abstract paragraph with normal body prose.", 71, 145, 220, 10.9),
    hItem("It wraps onto a second line with standard leading and concludes here.", 71, 159, 220, 10.9),
    hItem("1", 71, 190, 6, 11.9, "g_d0_f1"),
    hItem("Introduction", 89, 190, 65, 11.9, "g_d0_f1"),
    hItem("First sentence of the introduction paragraph explaining the problem.", 71, 212, 220, 10.9),
    hItem("3.1", 71, 244, 14, 10.9, "g_d0_f1"),
    hItem("Defining the Post-Hoc Setting", 95, 244, 140, 10.9, "g_d0_f1"),
    hItem("Given a frozen embedding model, we map vectors into lower dimensions.", 71, 260, 220, 10.9),
  ];

  const result = pdfkit.extractPages([{ pageNumber: 1, width: 595, height: pageHeight, items, styles: {} }]);
  const headings = result.pages[0].blocks.filter((b) => b.type === "heading").map((b) => b.text);
  assert.deepEqual(headings, ["Abstract", "1 Introduction", "3.1 Defining the Post-Hoc Setting"]);
});
