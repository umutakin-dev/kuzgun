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
  assert.equal(pdfkit.joinWrappedLines("human-", "first"), "human-first");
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
    const runJoined = block.lines
      .flatMap((l) => l.runs || [])
      .map((r) => r.text + r.joiner)
      .join("");
    assert.equal(runJoined, block.text);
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

test("extractPages detects narrow 12pt IEEE 2-column gutter, strips Unicode math asterisks, and detects Roman headings", () => {
  // Mirrors real IEEEtran Letter layout (612x792): left column ends at x=300.0,
  // right column starts at x=312.0 (12pt \columnsep), LaTeX \ast emits U+2217,
  // and small-caps section headings split initial cap (9.96pt) + rest (7.97pt).
  const pageHeight = 792;
  const hItem = (str, x, topY, width, fontSize = 9.96, fontName = "g_d0_f1") => ({
    str,
    width,
    height: fontSize,
    fontName,
    transform: [fontSize, 0, 0, fontSize, x, pageHeight - topY],
  });

  const items = [
    hItem("Human-in-the-Loop Is Dead", 167.5, 71.1, 277, 23.91),
    hItem("A Vision for the Human Role in Software Development", 76.1, 97.4, 459.8, 19.93),
    hItem("Daniel Planötscher", 112.0, 128.8, 84.2, 10.96),
    hItem("∗", 196.2, 124.9, 4.2, 7.97),
    hItem(", Moritz Mock", 200.9, 128.8, 65.8, 10.96),
    hItem("∗", 266.7, 124.9, 4.3, 7.97),
    hItem(", Xiaofeng Wang", 271.5, 128.8, 76.5, 10.96),
    hItem("†", 348.0, 124.9, 3.8, 7.97),
    hItem("∗", 152.0, 137.7, 4.3, 7.97),
    hItem("Faculty of Engineering, Free University of Bozen-Bolzano", 156.8, 141.3, 303.2, 9.96),
    hItem("†", 144.2, 150.0, 3.8, 7.97),
    hItem("LUT School of Engineering Sciences, LUT University", 148.5, 153.6, 319.3, 9.96),

    // Left column (x=49..300)
    hItem("Abstract—Generative AI supports many software", 49.0, 202.4, 251.0, 8.97),
    hItem("development tasks such as refining user stories,", 49.0, 212.3, 251.0, 8.97),
    hItem("estimating effort, and generating code and tests.", 49.0, 222.3, 251.0, 8.97),
    hItem("I. I", 135.6, 250.0, 15.1, 9.96),
    hItem("NTRODUCTION", 151.2, 250.0, 62.2, 7.97),
    hItem("GenAI has become part of everyday software", 49.0, 270.0, 251.0, 9.96),
    hItem("development with developers using AI tools daily", 49.0, 282.0, 220.0, 9.96),
    hItem("1", 269.5, 278.4, 3.5, 6.97),
    hItem(".", 273.5, 282.0, 2.5, 9.96),
    hItem("Left column finishes before right column starts.", 49.0, 294.0, 251.0, 9.96),

    // Right column (x=312..563), including a short item at x=312 that must stay in right column
    hItem("to", 312.0, 202.4, 7.0, 9.96),
    hItem("sustain human oversight at every step.", 322.0, 202.4, 241.0, 9.96),
    hItem("Some practitioners automate verification as well", 312.0, 214.3, 251.0, 9.96),
    hItem("in what they call software factories", 312.0, 226.3, 180.0, 9.96),
    hItem("2,3", 492.5, 222.7, 9.7, 6.97),
    hItem(".", 502.7, 226.3, 2.5, 9.96),
    hItem("II. T", 378.8, 250.0, 21.7, 9.96),
    hItem("HOUGHT", 401.0, 250.0, 36.1, 7.97),
    hItem("E", 440.0, 250.0, 6.5, 9.96),
    hItem("XPERIMENT", 446.7, 250.0, 49.5, 7.97),
    hItem("We follow one feature through two scenarios.", 312.0, 270.0, 251.0, 9.96),
    hItem("Right column prose continues cleanly here.", 312.0, 282.0, 251.0, 9.96),
    hItem("Nothing from the right mixes into the abstract.", 312.0, 294.0, 251.0, 9.96),
    // IEEE lettered subsection heading (italic, body-sized, separated above)
    hItem("A. Human-in-the-Loop", 312.0, 314.0, 95.0, 9.96),
    hItem("In the first scenario, the company organises its work.", 324.0, 326.0, 239.0, 9.96),
  ];

  const result = pdfkit.extractPages([{ pageNumber: 1, width: 612, height: pageHeight, items, styles: {} }]);
  const blocks = result.pages[0].blocks;
  const joined = blocks.map((b) => b.text).join("\n");

  // Unicode math asterisks (∗ U+2217) and daggers (†) stripped with no stray space before comma/period.
  assert.ok(!/[∗†]/.test(joined), `superscript markers leaked: ${joined}`);
  assert.ok(joined.includes("Daniel Planötscher, Moritz Mock, Xiaofeng Wang"), `author row corrupted: ${joined}`);
  assert.ok(joined.includes("Faculty of Engineering, Free University of Bozen-Bolzano"));
  assert.ok(joined.includes("using AI tools daily."), `period spacing broken after superscript: ${joined}`);
  assert.ok(joined.includes("software factories."), `period spacing broken after 2,3 superscript: ${joined}`);

  // Left column completely precedes right column (short "to" at x=312 stays in right column).
  assert.ok(joined.indexOf("Left column finishes") < joined.indexOf("to sustain human oversight"));
  assert.ok(!blocks.find((b) => b.text.startsWith("Abstract"))?.text.includes("to sustain"));

  // Small-caps Roman numeral section headings recognized as headings, and
  // larger title + smaller subtitle stay separate h2/h3 blocks for a natural pause.
  const headings = blocks.filter((b) => b.type === "heading");
  const headingTexts = headings.map((b) => b.text);
  assert.ok(headingTexts.includes("Human-in-the-Loop Is Dead"), `missing title heading: ${headingTexts}`);
  assert.ok(
    headingTexts.includes("A Vision for the Human Role in Software Development"),
    `missing subtitle heading: ${headingTexts}`
  );
  assert.equal(headings[0].level, 2);
  assert.equal(headings[1].level, 3);
  assert.ok(headingTexts.includes("I. INTRODUCTION"), `missing I. INTRODUCTION heading: ${headingTexts}`);
  assert.ok(headingTexts.includes("II. THOUGHT EXPERIMENT"), `missing II. THOUGHT EXPERIMENT heading: ${headingTexts}`);
  assert.ok(headingTexts.includes("A. Human-in-the-Loop"), `missing A. Human-in-the-Loop subsection heading: ${headingTexts}`);
  assert.ok(
    blocks.some((b) => b.type === "paragraph" && b.text === "In the first scenario, the company organises its work."),
    "body paragraph after lettered subsection must stay separate from heading"
  );

  // Per-run text + joiner reconstructs every block's exact text for pixel-aligned highlights.
  for (const block of blocks) {
    const runJoined = block.lines
      .flatMap((l) => l.runs)
      .map((r) => r.text + r.joiner)
      .join("");
    assert.equal(runJoined, block.text);
  }
});

test("extractPages merges mid-sentence 2-column continuations (even over deferred footnotes) and marks cross-page continuations", () => {
  const pageHeight = 792;
  const hItem = (str, x, topY, width, fontSize = 9.96, fontName = "g_d0_f1") => ({
    str,
    width,
    height: fontSize,
    fontName,
    transform: [fontSize, 0, 0, fontSize, x, pageHeight - topY],
  });

  // Page 1: left column ends mid-sentence above a footnote, right column
  // continues that sentence and ends mid-sentence at the bottom of page 1.
  const page1Items = [
    // Left column (x=49..300)
    hItem("However, as GenAI becomes more deeply integrated into", 60.0, 620.0, 240.0),
    hItem("software development, it can increase the volume of code", 49.0, 632.0, 251.0),
    hItem("and other artefacts developers must review [9]. Reviewing this", 49.0, 644.0, 251.0),
    hItem("growing output adds to developers' cognitive load and can lead", 49.0, 656.0, 251.0),
    hItem("to cognitive overload [9], [10], making it increas-", 49.0, 668.0, 251.0),
    // Bottom-of-left-column footnote (deferred after right column)
    hItem("1", 49.0, 725.0, 4.0, 6.97),
    hItem("https://survey.stackoverflow.co/2025/ai", 54.0, 728.0, 180.0, 8.2),

    // Right column (x=312..563): continues hyphenated word & sentence from left column
    hItem("ingly difficult to sustain human oversight at every step.", 312.0, 120.0, 251.0),
    hItem("Some practitioners have therefore begun to automate", 312.0, 132.0, 251.0),
    hItem("verification as well, in what they call software factories.", 312.0, 144.0, 251.0),
    // New indented paragraph at bottom of right column, wrapping onto page 2
    hItem("In the first scenario, the company organises its work", 324.0, 644.0, 239.0),
    hItem("in a Scrum team. In all its work, the team uses GenAI as an", 312.0, 656.0, 251.0),
    // Bottom-of-right-column footnote
    hItem("2", 312.0, 725.0, 4.0, 6.97),
    hItem("Agentastic, What Is an AI Software Factory?", 317.0, 728.0, 200.0, 8.2),
  ];

  // Page 2: continues the sentence from the bottom-right of page 1, then starts
  // a fresh column after a complete sentence (must NOT merge across that column break).
  const page2Items = [
    // Left column (x=49..300)
    hItem("assistant for coding, testing, and documentation tasks.", 49.0, 120.0, 251.0),
    hItem("The team reviews every pull request manually.", 49.0, 132.0, 251.0),
    hItem("This left column ends on a complete sentence.", 49.0, 144.0, 251.0),
    hItem("Another line so left column has plenty of rows.", 49.0, 156.0, 251.0),
    // Right column (x=312..563): new paragraph after completed sentence
    hItem("In the second scenario, a software factory replaces", 312.0, 120.0, 251.0),
    hItem("manual review with automated verification checks.", 312.0, 132.0, 251.0),
    hItem("Right column prose stays in its own paragraph.", 312.0, 144.0, 251.0),
    hItem("Fourth line so gutter detection is rock solid.", 312.0, 156.0, 251.0),
  ];

  const result = pdfkit.extractPages([
    { pageNumber: 1, width: 612, height: pageHeight, items: page1Items, styles: {} },
    { pageNumber: 2, width: 612, height: pageHeight, items: page2Items, styles: {} },
  ]);

  const p1Prose = result.pages[0].blocks.filter((b) => b.type !== "footnote");
  assert.equal(p1Prose.length, 2, `expected merged column block + 2nd para, got: ${JSON.stringify(p1Prose.map((b) => b.text))}`);
  assert.ok(
    p1Prose[0].text.includes("making it increasingly difficult to sustain human oversight at every step."),
    `column continuation did not merge/de-hyphenate cleanly: ${p1Prose[0].text}`
  );
  // Every merged block preserves per-line and per-run text reconstruction.
  for (const page of result.pages) {
    for (const block of page.blocks) {
      assert.equal(block.lines.map((l) => l.text + l.joiner).join(""), block.text);
      assert.equal(
        block.lines.flatMap((l) => l.runs).map((r) => r.text + r.joiner).join(""),
        block.text
      );
    }
  }

  // Page 1's last prose block wraps mid-sentence onto Page 2's first block.
  assert.equal(p1Prose[1].continuesNext, true);
  assert.equal(result.pages[1].blocks[0].continuedFromPrev, true);

  // Page 2's left column ends with a period, so left and right columns stay separate blocks.
  const p2Prose = result.pages[1].blocks.filter((b) => b.type !== "footnote");
  assert.equal(p2Prose.length, 2);
  assert.ok(p2Prose[0].text.endsWith("plenty of rows."));
  assert.ok(p2Prose[1].text.startsWith("In the second scenario"));
});

test("extractPages skips vector diagram text above Fig. N. captions while keeping captions and prose above inline figures", () => {
  const pageHeight = 792;
  const hItem = (str, x, topY, width, fontSize = 9.96, fontName = "g_d0_f1") => ({
    str,
    width,
    height: fontSize,
    fontName,
    transform: [fontSize, 0, 0, fontSize, x, pageHeight - topY],
  });

  // Page 1: Mirrors the IEEE 2-column page with a top-of-left-column workflow
  // diagram ((a) Human-in-the-Loop, (b) Software Factory, boxed stage labels,
  // aligned sub-box descriptions, and a small arrow label) right above "Fig. 1.",
  // alongside right-column section B prose.
  const page1Items = [
    // Left column: vector diagram graphic above Fig. 1.
    hItem("(a) Human-in-the-Loop", 55, 80, 95, 8.97, "g_d0_f1-Bold"),
    hItem("Backlog", 60, 108, 30, 8.97),
    hItem("To do", 108, 108, 22, 8.97),
    hItem("In progress", 148, 108, 42, 8.97),
    hItem("In review", 220, 108, 34, 8.97),
    hItem("Done", 268, 108, 20, 8.97),
    hItem("stories by", 58, 124, 34, 7.5),
    hItem("chosen in", 105, 124, 32, 7.5),
    hItem("developer with", 146, 124, 46, 7.5),
    hItem("GenAI reviewer,", 212, 124, 50, 7.5),
    hItem("story accepted", 264, 124, 42, 7.5),
    hItem("product owner", 56, 134, 42, 7.5),
    hItem("sprint planning", 104, 134, 44, 7.5),
    hItem("coding assistant", 145, 134, 48, 7.5),
    hItem("peer, then", 220, 134, 32, 7.5),
    hItem("(b) Software Factory", 55, 158, 86, 8.97, "g_d0_f1-Bold"),
    hItem("software factory", 95, 174, 48, 7.5),
    hItem("feedback", 168, 174, 28, 7.5),
    hItem("Backlog", 55, 198, 28, 8.97),
    hItem("To do", 98, 198, 22, 8.97),
    hItem("In progress", 135, 198, 38, 8.97),
    hItem("In verification", 186, 198, 42, 8.97),
    hItem("Approval", 238, 198, 30, 8.97),
    hItem("Done", 278, 198, 18, 8.97),
    hItem("requests,", 55, 214, 26, 7.5),
    hItem("ready tasks,", 96, 214, 34, 7.5),
    hItem("coding agent", 136, 214, 38, 7.5),
    hItem("simulated users,", 184, 214, 46, 7.5),
    hItem("product", 240, 214, 24, 7.5),
    hItem("released", 274, 214, 24, 7.5),
    hItem("monitoring: errors become new tasks", 128, 246, 110, 7.5),
    // Fig. 1. caption (must remain spoken and separate from the diagram above)
    hItem("Fig. 1. The feature's path through both boards. Purple", 49, 260, 251, 8.97),
    hItem("robots are GenAI assistants. Orange robots are autonomous", 49, 271, 251, 8.97),
    hItem("agents, which run the grey columns.", 49, 282, 160, 8.97),
    // Left column body prose below the figure (must remain spoken)
    hItem("In the first scenario, developers retain full review control.", 49, 312, 251, 9.96),
    hItem("Every pull request passes human inspection before merge.", 49, 324, 251, 9.96),

    // Right column: section heading + normal prose
    hItem("B. Software Factory", 312, 80, 90, 9.96),
    hItem("In the second scenario, autonomous agents execute tasks", 324, 96, 239, 9.96),
    hItem("and simulated users verify reliability and security before", 312, 108, 251, 9.96),
    hItem("the product engineer approves features for release.", 312, 120, 251, 9.96),
    hItem("In this scenario, human engineers focus on system design", 324, 140, 239, 9.96),
    hItem("and platform guardrails rather than line-by-line review.", 312, 152, 251, 9.96),
  ];

  // Page 2: Inline figure with normal body prose ABOVE it; prose must stay spoken.
  const page2Items = [
    hItem("Section 2 discusses how automated verification scales across", 49, 100, 480, 9.96),
    hItem("teams without overloading reviewers during peak delivery.", 49, 112, 460, 9.96),
    hItem("Input", 100, 150, 25, 8.5),
    hItem("Verification", 210, 150, 45, 8.5),
    hItem("Approval", 340, 150, 38, 8.5),
    hItem("Release", 460, 150, 32, 8.5),
    hItem("Figure 2: Pipeline stages from input to automated release.", 49, 175, 360, 8.97),
    hItem("After release, telemetry feeds new tasks back into the backlog.", 49, 205, 480, 9.96),
  ];

  const result = pdfkit.extractPages([
    { pageNumber: 1, width: 612, height: pageHeight, items: page1Items, styles: {} },
    { pageNumber: 2, width: 612, height: pageHeight, items: page2Items, styles: {} },
  ]);

  const p1Spoken = result.pages[0].blocks.filter((b) => !b.skipSpeech).map((b) => b.text);
  const p1Skipped = result.pages[0].blocks.filter((b) => b.skipSpeech).map((b) => b.text);
  const p1SpokenJoined = p1Spoken.join("\n");

  // All diagram internals are skipped from speech, while Fig. 1. caption and prose stay spoken.
  assert.ok(p1Skipped.length >= 4, `expected skipped diagram blocks, got: ${JSON.stringify(p1Skipped)}`);
  for (const diagramNoise of [
    "Human-in-the-Loop",
    "Backlog",
    "In verification",
    "monitoring: errors become new tasks",
    "software factory",
  ]) {
    assert.ok(!p1SpokenJoined.includes(diagramNoise), `diagram noise leaked into speech: ${diagramNoise}\n${p1SpokenJoined}`);
  }
  assert.ok(
    p1Spoken.some((t) => t.startsWith("Fig. 1. The feature's path through both boards.")),
    `Fig. 1. caption missing or merged with diagram:\n${p1SpokenJoined}`
  );
  assert.ok(p1SpokenJoined.includes("developers retain full review control."));
  assert.ok(p1SpokenJoined.includes("B. Software Factory"));
  assert.ok(p1SpokenJoined.includes("autonomous agents execute tasks"));

  // Page 2: Body prose above inline Figure 2 stays spoken, diagram row skipped, caption spoken.
  const p2Spoken = result.pages[1].blocks.filter((b) => !b.skipSpeech).map((b) => b.text).join("\n");
  assert.ok(p2Spoken.includes("Section 2 discusses how automated verification scales"));
  assert.ok(!p2Spoken.includes("Input") && !p2Spoken.includes("Verification"));
  assert.ok(p2Spoken.includes("Figure 2: Pipeline stages from input to automated release."));
  assert.ok(p2Spoken.includes("telemetry feeds new tasks back into the backlog."));
});

test("extractPages defers top-of-page and top-of-column floats until after an interrupted paragraph finishes", () => {
  const pageHeight = 792;
  const hItem = (str, x, topY, width, fontSize = 9.96, fontName = "g_d0_f1") => ({
    str,
    width,
    height: fontSize,
    fontName,
    transform: [fontSize, 0, 0, fontSize, x, pageHeight - topY],
  });

  // Page 1: Left column ends mid-sentence and continues into right column AFTER
  // a top-of-right-column figure float; right column then ends mid-sentence
  // above footnotes, continuing onto Page 2 AFTER a top-of-Page-2 figure float.
  const page1Items = [
    // Left column (x=49..300)
    hItem("However, as GenAI becomes more deeply integrated into", 60, 620, 240),
    hItem("software development, reviewing growing output can lead", 49, 632, 251),
    hItem("to cognitive overload, making it increas-", 49, 644, 251),

    // Right column (x=312..563): top float (diagram + Fig. 0.) interrupts left-column sentence
    hItem("Stage A", 320, 90, 35, 8.5),
    hItem("Stage B", 415, 90, 35, 8.5),
    hItem("Stage C", 510, 90, 35, 8.5),
    hItem("Fig. 0. Top-of-column diagram floated above continuation.", 312, 114, 251, 8.97),
    // Continuation of left-column sentence right below the right-column float
    hItem("ingly difficult to sustain human oversight at every step.", 312, 140, 251),
    // New paragraph ending mid-sentence at bottom of Page 1 right column
    hItem("In the first scenario, the company organises its work", 324, 620, 239),
    hItem("in a Scrum team. In all its work, the team uses GenAI as an", 312, 632, 251),
    // Bottom footnotes on Page 1
    hItem("2", 312, 725, 4, 6.97),
    hItem("Agentastic, What Is an AI Software Factory?", 317, 728, 200, 8.2),
  ];

  // Page 2: Top of left column has diagram + Fig. 1., followed by "assistant and follows..."
  const page2Items = [
    hItem("(a) Human-in-the-Loop", 55, 80, 95, 8.97, "g_d0_f1-Bold"),
    hItem("Backlog", 60, 108, 30, 8.97),
    hItem("To do", 120, 108, 22, 8.97),
    hItem("In progress", 175, 108, 42, 8.97),
    hItem("Done", 255, 108, 20, 8.97),
    hItem("Fig. 1. The feature's path through both boards.", 49, 136, 251, 8.97),
    hItem("assistant and follows a human-in-the-loop approach, in which", 49, 166, 251),
    hItem("a human checks every step.", 49, 178, 120),
    hItem("Before a sprint, the product owner turns incoming requests", 60, 196, 240),
    hItem("into user stories and places them in the Backlog.", 49, 208, 251),

    // Right column so 2-column layout is detected on Page 2
    hItem("B. Software Factory", 312, 80, 90),
    hItem("In the second scenario, autonomous agents run verification", 324, 96, 239),
    hItem("checks in parallel while engineers approve features.", 312, 108, 251),
    hItem("This page ends on a complete sentence right here.", 312, 120, 251),
  ];

  // Page 3: Starts with a top float after Page 2 ended on a COMPLETE sentence -> must NOT reorder.
  const page3Items = [
    hItem("Fig. 2. Summary metrics across all teams.", 49, 100, 251, 8.97),
    hItem("Finally, we conclude with open research questions for teams.", 49, 128, 251),
  ];

  const result = pdfkit.extractPages([
    { pageNumber: 1, width: 612, height: pageHeight, items: page1Items, styles: {} },
    { pageNumber: 2, width: 612, height: pageHeight, items: page2Items, styles: {} },
    { pageNumber: 3, width: 612, height: pageHeight, items: page3Items, styles: {} },
  ]);

  // Page 1: left-column sentence merges across the top-of-right-column float,
  // and Fig. 0. is read immediately after that completed paragraph.
  const p1Spoken = result.pages[0].blocks
    .filter((b) => !b.skipSpeech && b.type !== "footnote")
    .map((b) => b.text);
  assert.equal(p1Spoken.length, 3, `unexpected Page 1 blocks: ${JSON.stringify(p1Spoken)}`);
  assert.ok(p1Spoken[0].includes("making it increasingly difficult to sustain human oversight at every step."));
  assert.ok(p1Spoken[1].startsWith("Fig. 0."));
  assert.ok(p1Spoken[2].endsWith("uses GenAI as an"));

  // Page 1 -> Page 2: "assistant and follows..." moves ahead of Page 2's top float
  // and connects as a cross-page continuation, followed immediately by Fig. 1. and "Before a sprint..."
  const p1LastProse = result.pages[0].blocks.find((b) => b.text.endsWith("uses GenAI as an"));
  assert.equal(p1LastProse.continuesNext, true);
  assert.equal(result.pages[1].blocks[0].continuedFromPrev, true);
  assert.ok(result.pages[1].blocks[0].text.startsWith("assistant and follows"));

  const p2Spoken = result.pages[1].blocks.filter((b) => !b.skipSpeech).map((b) => b.text);
  assert.ok(p2Spoken[0].startsWith("assistant and follows a human-in-the-loop approach"));
  assert.ok(p2Spoken[1].startsWith("Fig. 1. The feature's path through both boards."));
  assert.ok(p2Spoken[2].startsWith("Before a sprint, the product owner"));

  // Page 2 -> Page 3: Page 2 ended with a period, so Fig. 2. stays in place before "Finally..."
  const p3Spoken = result.pages[2].blocks.filter((b) => !b.skipSpeech).map((b) => b.text);
  assert.ok(p3Spoken[0].startsWith("Fig. 2."));
  assert.ok(p3Spoken[1].startsWith("Finally, we conclude"));
});
