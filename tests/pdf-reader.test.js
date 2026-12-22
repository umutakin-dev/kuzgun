// Unit tests for extension/pdf-reader.js (000119): loads the real
// pdf-reader.html, lib/pdfkit.js, lib/textkit.js, and pdf-reader.js into JSDOM
// with a stubbed PDF.js module to verify token/URL loading, canvas + text view
// modes, single-page navigation & kuzgun:focus-range auto-turn, skip-footnotes
// toggling, error/scanned-PDF dropzones, and textkit highlight index alignment.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");

const EXT = path.join(__dirname, "..", "extension");
const kit = require(path.join(EXT, "lib", "textkit.js"));
const HTML = fs.readFileSync(path.join(EXT, "pdf-reader.html"), "utf8");
const PDFKIT_SRC = fs.readFileSync(path.join(EXT, "lib", "pdfkit.js"), "utf8");
const READER_SRC = fs.readFileSync(path.join(EXT, "pdf-reader.js"), "utf8");

function makeItem(str, x, y, width, height = 11, fontName = "g_body") {
  return {
    str,
    transform: [height, 0, 0, height, x, y],
    width,
    height,
    fontName,
  };
}

function makeSamplePages() {
  return [
    {
      width: 612,
      height: 792,
      items: [
        makeItem("Journal Header", 250, 765, 100, 9),
        makeItem("Sample Paper Title", 180, 720, 220, 18, "g_bold"),
        makeItem("First page body paragraph explains the method cleanly.", 72, 660, 420, 11),
        makeItem("Additional prose establishes the normal body font size across lines.", 72, 645, 420, 11),
        makeItem("A third body line keeps median body typography solidly at eleven points.", 72, 630, 420, 11),
        makeItem("1", 72, 75, 5, 5.5),
        makeItem("Footnote explaining an implementation detail.", 78, 72, 280, 8),
        makeItem("Page 1", 290, 30, 35, 9),
      ],
      styles: { g_bold: { fontFamily: "Times-Bold" }, g_body: { fontFamily: "Times-Roman" } },
    },
    {
      width: 612,
      height: 792,
      items: [
        makeItem("Journal Header", 250, 765, 100, 9),
        makeItem("Second page continues the discussion with clear results.", 72, 700, 430, 11),
        makeItem("Further measurements confirm consistent layout extraction across pages.", 72, 685, 430, 11),
        makeItem("Page 2", 290, 30, 35, 9),
      ],
      styles: { g_body: { fontFamily: "Times-Roman" } },
    },
  ];
}

async function waitFor(fn, { timeout = 2000, interval = 10, label = "condition" } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function loadPdfReader({
  search = "",
  storage = {},
  bgReply = () => ({ ok: false }),
  pages = makeSamplePages(),
  pdfMetaTitle = "Sample Paper Title",
  fetchImpl = null,
  getDocumentError = null,
} = {}) {
  // Strip <script> tags so JSDOM doesn't try to load them via filesystem before our stubs exist.
  const cleanHtml = HTML.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  const dom = new JSDOM(cleanHtml, {
    url: `chrome-extension://stub/pdf-reader.html${search}`,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const ctx = dom.getInternalVMContext();

  const store = { ...storage };
  const sentMessages = [];
  const renderedPages = [];
  let destroyedCount = 0;

  window.scrollTo = () => {};
  window.Element.prototype.scrollIntoView = () => {};
  window.Range.prototype.getBoundingClientRect = () => ({ width: 0, height: 12, top: 100, bottom: 112 });
  window.HTMLCanvasElement.prototype.getContext = function () {
    return {
      font: "",
      fillStyle: "",
      fillRect() {},
      measureText: (txt) => ({ width: String(txt || "").length * 6 }),
    };
  };

  window.chrome = {
    runtime: {
      lastError: undefined,
      getURL: (p) => `chrome-extension://stub/${p}`,
      sendMessage: (msg, cb) => {
        sentMessages.push(msg);
        const reply = bgReply(msg);
        Promise.resolve(reply).then((r) => cb?.(r));
      },
    },
    storage: {
      local: {
        get: async (keys) => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, store[k]]));
        },
        set: async (vals) => {
          Object.assign(store, vals);
        },
      },
    },
  };

  if (fetchImpl) window.fetch = fetchImpl;

  const fakePdfJs = {
    GlobalWorkerOptions: { workerSrc: "" },
    getDocument: () => {
      if (getDocumentError) {
        return { promise: Promise.reject(getDocumentError), destroy: async () => {} };
      }
      const pdfDoc = {
        numPages: pages.length,
        getMetadata: async () => ({ info: { Title: pdfMetaTitle } }),
        getPage: async (pageNum) => {
          const spec = pages[pageNum - 1];
          return {
            getViewport: ({ scale = 1 }) => ({
              width: spec.width * scale,
              height: spec.height * scale,
            }),
            getTextContent: async () => ({
              items: spec.items,
              styles: spec.styles || {},
            }),
            render: () => {
              renderedPages.push(pageNum);
              return { promise: Promise.resolve(), cancel() {} };
            },
          };
        },
      };
      return {
        promise: Promise.resolve(pdfDoc),
        destroy: async () => {
          destroyedCount++;
        },
      };
    },
  };

  window.pdfjsLib = fakePdfJs;
  new vm.Script(PDFKIT_SRC, { filename: "lib/pdfkit.js" }).runInContext(ctx);
  new vm.Script(READER_SRC, { filename: "pdf-reader.js" }).runInContext(ctx);

  return {
    window,
    document: window.document,
    store,
    sentMessages,
    renderedPages,
    get destroyedCount() {
      return destroyedCount;
    },
    close: () => window.close(),
  };
}

test("pdf-reader.js: landing page and file:// URL show appropriate dropzones", async () => {
  const empty = loadPdfReader();
  try {
    await waitFor(
      () =>
        !empty.document.getElementById("status-panel").hidden &&
        !empty.document.getElementById("dropzone").hidden,
      { label: "landing dropzone" }
    );
    assert.equal(empty.document.getElementById("btn-read-pdf").hidden, true);
    assert.equal(empty.document.getElementById("reader-main").hidden, true);
  } finally {
    empty.close();
  }

  const localFile = loadPdfReader({
    search: `?url=${encodeURIComponent("file:///Users/test/docs/paper.pdf")}`,
  });
  try {
    await waitFor(
      () => localFile.document.getElementById("dropzone-title").textContent.includes("paper.pdf"),
      { label: "file:// dropzone guidance" }
    );
    assert.match(localFile.document.getElementById("dropzone-hint").textContent, /\/Users\/test\/docs\/paper\.pdf/);
  } finally {
    localFile.close();
  }
});

test("pdf-reader.js: token handoff renders canvas pages, aligns textkit index, and autoplays", async () => {
  const bytesB64 = Buffer.from("%PDF-1.4 mock").toString("base64");
  const app = loadPdfReader({
    search: "?token=pdf-123&autoplay=1",
    bgReply: (msg) => {
      if (msg.type === "GET_PENDING_PDF") {
        return {
          ok: true,
          base64: bytesB64,
          url: "https://arxiv.org/pdf/2612.00001.pdf",
          title: "Sample Paper Title",
        };
      }
      return { ok: true, reading: false };
    },
  });
  try {
    await waitFor(
      () => app.document.documentElement.dataset.kuzgunPdfReady === "true",
      { label: "PDF rendered from token" }
    );
    assert.equal(app.document.documentElement.classList.contains("pdf-canvas-mode"), true);
    assert.equal(app.document.documentElement.dataset.kuzgunDocSource, "https://arxiv.org/pdf/2612.00001.pdf");
    assert.equal(app.document.querySelectorAll("#pdf-article canvas.pdf-page-canvas").length, 2);
    assert.ok(app.renderedPages.includes(1) && app.renderedPages.includes(2), "opening pages painted eagerly");
    assert.ok(
      app.sentMessages.some((m) => m.type === "TOGGLE_ACTIVE_TAB" && m.selfTab === true),
      "autoplay=1 triggers reading on selfTab"
    );

    // Every extracted paragraph in the rendered canvas overlay must be locatable in textkit's index.
    const paragraphs = kit.extractParagraphs(app.document);
    const index = kit.buildTextIndex(app.document.body);
    assert.ok(paragraphs.some((p) => p.includes("First page body paragraph")));
    assert.ok(paragraphs.some((p) => p.includes("Second page continues")));
    assert.ok(!paragraphs.some((p) => p.includes("Journal Header")), "running header excluded");
    assert.ok(!paragraphs.some((p) => p.includes("Footnote explaining")), "footnote skipped by default");

    const { chunks } = kit.buildChunks(paragraphs);
    let from = 0;
    for (const chunk of chunks) {
      const at = kit.findChunkOffset(index.text, chunk.text, from);
      assert.notEqual(at, -1, `chunk not found in canvas overlay index: ${chunk.text}`);
      from = at;
    }
  } finally {
    app.close();
  }
});

test("pdf-reader.js: view mode, single-page focus turn, and skip-footnotes controls work and persist", async () => {
  let currentlyReading = true;
  const app = loadPdfReader({
    search: `?url=${encodeURIComponent("https://example.com/paper.pdf")}`,
    fetchImpl: async () => ({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }),
    bgReply: (msg) => {
      if (msg.type === "GET_TAB_STATE") return { ok: true, reading: currentlyReading };
      if (msg.type === "TOGGLE_ACTIVE_TAB") {
        currentlyReading = !currentlyReading;
        return { ok: true };
      }
      return { ok: true };
    },
  });
  try {
    await waitFor(
      () => app.document.documentElement.dataset.kuzgunPdfReady === "true",
      { label: "PDF loaded from URL" }
    );

    // Toggle Skip footnotes off -> footnotes become spoken (no data-kuzgun-skip) and active reading stops first.
    const btnFootnotes = app.document.getElementById("btn-skip-footnotes");
    assert.equal(btnFootnotes.hidden, false);
    btnFootnotes.click();
    await waitFor(
      () =>
        app.store.pdfSkipFootnotes === false &&
        currentlyReading === false &&
        kit.extractParagraphs(app.document).some((p) => p.includes("Footnote explaining")),
      { label: "footnotes re-rendered as readable after stopping playback" }
    );

    // Switch to Single page mode and verify kuzgun:focus-range turns from page 1 to page 2.
    app.document.getElementById("btn-page-mode").click();
    assert.equal(app.document.documentElement.classList.contains("pdf-single-page"), true);
    assert.equal(app.document.getElementById("page-select").value, "1");

    const page2Section = app.document.getElementById("pdf-page-2");
    app.document.dispatchEvent(
      new app.window.CustomEvent("kuzgun:focus-range", { detail: { element: page2Section } })
    );
    assert.equal(app.document.getElementById("page-select").value, "2");
    assert.equal(page2Section.classList.contains("pdf-page--active"), true);

    // Switch from Canvas view to Text view -> removes canvases and persists preference.
    app.document.getElementById("btn-view-mode").click();
    await waitFor(
      () =>
        app.store.pdfViewMode === "text" &&
        app.document.querySelectorAll("#pdf-article canvas.pdf-page-canvas").length === 0,
      { label: "text view re-rendered without canvases" }
    );
    assert.equal(app.document.documentElement.classList.contains("pdf-canvas-mode"), false);
    assert.match(app.document.getElementById("pdf-article").textContent, /First page body paragraph/);
  } finally {
    app.close();
  }
});

test("pdf-reader.js: scanned image-only PDFs and failed loads show clear dropzone and release resources", async () => {
  const scanned = loadPdfReader({
    search: `?url=${encodeURIComponent("https://example.com/scanned.pdf")}`,
    fetchImpl: async () => ({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }),
    pages: [{ width: 612, height: 792, items: [], styles: {} }],
  });
  try {
    await waitFor(
      () => scanned.document.getElementById("dropzone-title").textContent.includes("No selectable text"),
      { label: "scanned PDF warning" }
    );
    assert.equal(scanned.destroyedCount, 1, "active PDF loading task destroyed on empty extraction");
  } finally {
    scanned.close();
  }

  const broken = loadPdfReader({
    search: `?url=${encodeURIComponent("https://example.com/broken.pdf")}`,
    fetchImpl: async () => ({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    }),
    getDocumentError: new Error("Invalid PDF structure"),
  });
  try {
    await waitFor(
      () => broken.document.getElementById("dropzone-title").textContent.includes("Couldn't read"),
      { label: "broken PDF error dropzone" }
    );
    assert.match(broken.document.getElementById("dropzone-sub").textContent, /Invalid PDF structure/);
  } finally {
    broken.close();
  }
});
