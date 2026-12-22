// Kuzgun PDF Reader page controller (000108, 000113).
//
// Extracts positioned text from a PDF via bundled PDF.js (no CDN), runs
// ReadAloudPdf's column-sorting and header/footer cleanup, and renders either
// actual PDF pages on <canvas> (preserving figures, charts, math, and tables)
// with a pixel-aligned transparent text overlay or reflowed HTML text cards.
// Kuzgun's normal content.js reads and highlights sentences and words in place.
(function () {
  "use strict";

  const api = globalThis.browser ?? chrome;
  const { extractPages, titleFromUrl, documentKey } = globalThis.ReadAloudPdf;

  const LAYER_FONT_FAMILY = '"Times New Roman", Times, Georgia, serif';
  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");

  let pdfjsPromise = null;
  function loadPdfJs() {
    if (globalThis.pdfjsLib) return Promise.resolve(globalThis.pdfjsLib);
    if (!pdfjsPromise) {
      pdfjsPromise = import(chrome.runtime.getURL("pdf/pdf.min.mjs")).then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf/pdf.worker.min.mjs");
        return lib;
      });
    }
    return pdfjsPromise;
  }

  const els = {
    title: document.getElementById("pdf-title"),
    meta: document.getElementById("pdf-meta"),
    pageNav: document.getElementById("page-nav"),
    btnPagePrev: document.getElementById("btn-page-prev"),
    pageSelect: document.getElementById("page-select"),
    btnPageNext: document.getElementById("btn-page-next"),
    btnRead: document.getElementById("btn-read-pdf"),
    btnPageMode: document.getElementById("btn-page-mode"),
    btnViewMode: document.getElementById("btn-view-mode"),
    btnSkipFootnotes: document.getElementById("btn-skip-footnotes"),
    btnOpenFile: document.getElementById("btn-open-file"),
    linkOriginal: document.getElementById("link-original"),
    btnFontDown: document.getElementById("btn-font-down"),
    btnFontUp: document.getElementById("btn-font-up"),
    btnTheme: document.getElementById("btn-theme"),
    fileInput: document.getElementById("file-input"),
    statusPanel: document.getElementById("status-panel"),
    loadingBox: document.getElementById("loading-box"),
    loadingText: document.getElementById("loading-text"),
    loadingFill: document.getElementById("loading-fill"),
    dropzone: document.getElementById("dropzone"),
    dropzoneTitle: document.getElementById("dropzone-title"),
    dropzoneSub: document.getElementById("dropzone-sub"),
    dropzoneOriginal: document.getElementById("dropzone-original"),
    dropzoneHint: document.getElementById("dropzone-hint"),
    btnPickFile: document.getElementById("btn-pick-file"),
    readerMain: document.getElementById("reader-main"),
    article: document.getElementById("pdf-article"),
    dropOverlay: document.getElementById("drop-overlay"),
  };

  function sendBg(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, (res) => {
        void chrome.runtime.lastError;
        resolve(res ?? null);
      });
    });
  }

  function base64ToUint8Array(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  // ─── Active PDF document & canvas lifecycle ─────────────────────────────────
  let activeLoadingTask = null;
  let activePdfDoc = null;
  let currentExtracted = null;
  let currentMeta = null;
  let pageObserver = null;
  let renderGeneration = 0;
  const pageStates = new Map(); // pageNumber -> { canvas, scale, renderedGen, renderTask }

  function cancelAllCanvasRenders() {
    renderGeneration++;
    if (pageObserver) {
      pageObserver.disconnect();
      pageObserver = null;
    }
    for (const st of pageStates.values()) {
      try {
        st.renderTask?.cancel?.();
      } catch {
        /* ignore */
      }
    }
    pageStates.clear();
  }

  async function releaseActivePdf() {
    cancelAllCanvasRenders();
    activePdfDoc = null;
    const prev = activeLoadingTask;
    activeLoadingTask = null;
    if (prev?.destroy) {
      await prev.destroy().catch(() => {});
    }
  }

  window.addEventListener("pagehide", () => {
    void releaseActivePdf();
  });

  // ─── Theme, view mode, zoom & typography preferences ────────────────────────
  let fontSize = 18;
  let pdfZoom = 1.0;
  let viewMode = "canvas"; // "canvas" (actual PDF pages) | "text" (reflowed reader cards)
  let pageMode = "continuous"; // "continuous" (scroll all pages) | "single" (page-by-page)
  let activePage = 1;
  let skipFootnotes = true;

  function updatePageModeUI() {
    const isSingle = pageMode === "single";
    document.documentElement.classList.toggle("pdf-single-page", isSingle);
    if (!els.btnPageMode) return;
    els.btnPageMode.textContent = isSingle ? "Continuous" : "Single page";
    els.btnPageMode.classList.toggle("active", isSingle);
    els.btnPageMode.setAttribute("aria-pressed", String(isSingle));
    els.btnPageMode.title = isSingle
      ? "Switch to continuous scrolling across all pages"
      : "Show one page at a time with automatic page turns";
  }

  function setActivePage(pageNum, { scroll = true, instant = false } = {}) {
    const total = currentExtracted?.pageCount || 1;
    const clamped = Math.max(1, Math.min(total, Number(pageNum) || 1));
    activePage = clamped;

    const sections = els.article.querySelectorAll(".pdf-page");
    for (const sec of sections) {
      sec.classList.toggle("pdf-page--active", Number(sec.dataset.page) === clamped);
    }
    if (els.pageSelect && els.pageSelect.value !== String(clamped)) {
      els.pageSelect.value = String(clamped);
    }
    if (els.btnPagePrev) els.btnPagePrev.disabled = clamped <= 1;
    if (els.btnPageNext) els.btnPageNext.disabled = clamped >= total;

    if (viewMode === "canvas") {
      void renderPageCanvas(clamped);
      if (clamped < total) void renderPageCanvas(clamped + 1);
    }

    if (scroll) {
      if (pageMode === "single") {
        window.scrollTo({ top: 0, behavior: instant ? "instant" : "smooth" });
      } else {
        const target = document.getElementById(`pdf-page-${clamped}`);
        target?.scrollIntoView({ behavior: instant ? "instant" : "smooth", block: "start" });
      }
    }
  }

  function updateSkipFootnotesUI() {
    if (!els.btnSkipFootnotes) return;
    els.btnSkipFootnotes.classList.toggle("active", skipFootnotes);
    els.btnSkipFootnotes.setAttribute("aria-pressed", String(skipFootnotes));
    els.btnSkipFootnotes.textContent = skipFootnotes ? "Skip footnotes: on" : "Skip footnotes: off";
  }

  function updateViewModeUI() {
    const isCanvas = viewMode === "canvas";
    document.documentElement.classList.toggle("pdf-canvas-mode", isCanvas);
    els.btnViewMode.textContent = isCanvas ? "Text view" : "PDF view";
    els.btnViewMode.title = isCanvas
      ? "Switch to reflowed text view"
      : "Switch to original PDF page view with figures and tables";
    els.btnFontDown.title = isCanvas ? "Zoom out" : "Smaller text";
    els.btnFontDown.setAttribute("aria-label", isCanvas ? "Zoom out" : "Smaller text");
    els.btnFontUp.title = isCanvas ? "Zoom in" : "Larger text";
    els.btnFontUp.setAttribute("aria-label", isCanvas ? "Zoom in" : "Larger text");
  }

  function applyFontSize(next) {
    fontSize = Math.min(28, Math.max(14, next));
    document.documentElement.style.setProperty("--reader-font-size", `${fontSize}px`);
    api.storage?.local?.set?.({ pdfFontSize: fontSize }).catch?.(() => {});
  }

  async function applyPdfZoom(next) {
    const clamped = Math.round(Math.min(2.0, Math.max(0.65, next)) * 100) / 100;
    if (clamped === pdfZoom) return;
    pdfZoom = clamped;
    api.storage?.local?.set?.({ pdfZoom }).catch?.(() => {});
    if (currentExtracted && currentMeta && viewMode === "canvas") {
      await stopActiveReadingIfNeeded();
      renderExtractedDocument(currentExtracted, currentMeta);
    }
  }

  function applyTheme(light) {
    document.documentElement.classList.toggle("light", Boolean(light));
    els.btnTheme.textContent = light ? "\u263E" : "\u263C";
    api.storage?.local?.set?.({ pdfLightTheme: Boolean(light) }).catch?.(() => {});
  }

  async function restorePrefs() {
    try {
      const saved =
        (await api.storage?.local?.get?.([
          "pdfFontSize",
          "pdfLightTheme",
          "pdfViewMode",
          "pdfPageMode",
          "pdfZoom",
          "pdfSkipFootnotes",
        ])) || {};
      if (Number.isFinite(saved.pdfFontSize)) {
        fontSize = Math.min(28, Math.max(14, saved.pdfFontSize));
        document.documentElement.style.setProperty("--reader-font-size", `${fontSize}px`);
      }
      if (Number.isFinite(saved.pdfZoom)) {
        pdfZoom = Math.min(2.0, Math.max(0.65, saved.pdfZoom));
      }
      if (saved.pdfViewMode === "text" || saved.pdfViewMode === "canvas") {
        viewMode = saved.pdfViewMode;
      }
      if (saved.pdfPageMode === "single" || saved.pdfPageMode === "continuous") {
        pageMode = saved.pdfPageMode;
      }
      if (typeof saved.pdfSkipFootnotes === "boolean") {
        skipFootnotes = saved.pdfSkipFootnotes;
      }
      if (typeof saved.pdfLightTheme === "boolean") {
        document.documentElement.classList.toggle("light", saved.pdfLightTheme);
        els.btnTheme.textContent = saved.pdfLightTheme ? "\u263E" : "\u263C";
      }
    } catch {
      /* ignore storage errors */
    }
    updateViewModeUI();
    updatePageModeUI();
    updateSkipFootnotesUI();
  }

  els.btnFontDown.addEventListener("click", () => {
    if (viewMode === "canvas") void applyPdfZoom(pdfZoom - 0.15);
    else applyFontSize(fontSize - 2);
  });
  els.btnFontUp.addEventListener("click", () => {
    if (viewMode === "canvas") void applyPdfZoom(pdfZoom + 0.15);
    else applyFontSize(fontSize + 2);
  });
  els.btnTheme.addEventListener("click", () =>
    applyTheme(!document.documentElement.classList.contains("light"))
  );
  els.btnPageMode?.addEventListener("click", () => {
    pageMode = pageMode === "single" ? "continuous" : "single";
    api.storage?.local?.set?.({ pdfPageMode: pageMode }).catch?.(() => {});
    updatePageModeUI();
    if (currentExtracted) {
      setActivePage(activePage, { scroll: true, instant: true });
    }
  });
  els.btnViewMode.addEventListener("click", async () => {
    viewMode = viewMode === "canvas" ? "text" : "canvas";
    api.storage?.local?.set?.({ pdfViewMode: viewMode }).catch?.(() => {});
    updateViewModeUI();
    if (currentExtracted && currentMeta) {
      await stopActiveReadingIfNeeded();
      renderExtractedDocument(currentExtracted, currentMeta);
    }
  });
  els.btnSkipFootnotes?.addEventListener("click", async () => {
    skipFootnotes = !skipFootnotes;
    api.storage?.local?.set?.({ pdfSkipFootnotes: skipFootnotes }).catch?.(() => {});
    updateSkipFootnotesUI();
    if (currentExtracted && currentMeta) {
      await stopActiveReadingIfNeeded();
      renderExtractedDocument(currentExtracted, currentMeta);
    }
  });

  // ─── View states ────────────────────────────────────────────────────────────
  function showLoading(message, percent = 0) {
    els.readerMain.hidden = true;
    els.statusPanel.hidden = false;
    els.loadingBox.hidden = false;
    els.dropzone.hidden = true;
    els.loadingText.textContent = message;
    els.loadingFill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }

  function showDropzone({ title, sub, hint = "", originalUrl = "" } = {}) {
    els.readerMain.hidden = true;
    els.statusPanel.hidden = false;
    els.loadingBox.hidden = true;
    els.dropzone.hidden = false;
    els.btnRead.hidden = true;
    if (els.btnPageMode) els.btnPageMode.hidden = true;
    els.btnViewMode.hidden = true;
    if (els.btnSkipFootnotes) els.btnSkipFootnotes.hidden = true;
    if (els.pageNav) els.pageNav.hidden = true;
    if (title) els.dropzoneTitle.textContent = title;
    if (sub) els.dropzoneSub.textContent = sub;
    if (hint) {
      els.dropzoneHint.textContent = hint;
      els.dropzoneHint.hidden = false;
    } else {
      els.dropzoneHint.hidden = true;
    }
    if (originalUrl && /^https?:/i.test(originalUrl)) {
      els.dropzoneOriginal.href = originalUrl;
      els.dropzoneOriginal.hidden = false;
    } else {
      els.dropzoneOriginal.hidden = true;
    }
  }

  function setOriginalLink(url) {
    if (url && /^https?:/i.test(url)) {
      els.linkOriginal.href = url;
      els.linkOriginal.hidden = false;
    } else {
      els.linkOriginal.hidden = true;
    }
  }

  async function stopActiveReadingIfNeeded() {
    const res = await sendBg({ type: "GET_TAB_STATE", selfTab: true });
    if (res?.ok && res.reading) {
      await sendBg({ type: "TOGGLE_ACTIVE_TAB", selfTab: true });
    }
  }

  // ─── Canvas rendering & aligned text overlay (000113) ───────────────────────
  function computePageScale(pageWidth) {
    const avail = Math.min(860, Math.max(320, (window.innerWidth || 1024) - 64));
    const baseScale = avail / (pageWidth || 612);
    return Math.max(0.5, baseScale * pdfZoom);
  }

  async function renderPageCanvas(pageNumber) {
    const pdf = activePdfDoc;
    const st = pageStates.get(pageNumber);
    if (!pdf || !st || st.renderedGen === renderGeneration) return;
    const myGen = renderGeneration;
    st.renderedGen = myGen;

    try {
      const pdfPage = await pdf.getPage(pageNumber);
      if (myGen !== renderGeneration || activePdfDoc !== pdf) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const viewport = pdfPage.getViewport({ scale: st.scale * dpr });
      const canvas = st.canvas;
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const renderTask = pdfPage.render({ canvasContext: ctx, viewport });
      st.renderTask = renderTask;
      await renderTask.promise;
    } catch (err) {
      if (err?.name !== "RenderingCancelledException") {
        console.warn(`Kuzgun PDF canvas render failed on page ${pageNumber}:`, err);
      }
    } finally {
      if (st.renderTask && st.renderedGen === myGen) {
        st.renderTask = null;
      }
    }
  }

  function appendLineSpans(container, block, scale, pendingAlign, { trailingSpace = false } = {}) {
    const lines = block.lines || [];
    let stripListBullet = block.type === "listitem";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const runs = line.runs?.length
        ? line.runs
        : [
            {
              text: line.text || "",
              joiner: line.joiner || "",
              x: line.x,
              right: line.right,
              fontSize: line.fontSize,
              bold: false,
            },
          ];

      for (let rIdx = 0; rIdx < runs.length; rIdx++) {
        const run = runs[rIdx];
        const isLastRun = i === lines.length - 1 && rIdx === runs.length - 1;
        let text = run.text || "";
        const joiner = run.joiner || (isLastRun && trailingSpace ? " " : "");
        let runX = run.x || 0;
        const runRight = run.right || runX;
        if (stripListBullet && text) {
          const stripped = text.replace(/^[•●▪◦‣⁃*]\s*/, "");
          if (stripped.length !== text.length && text.length > 0) {
            const frac = (text.length - stripped.length) / text.length;
            runX += (runRight - runX) * frac;
          }
          text = stripped;
          stripListBullet = false;
        }
        if (!text && !joiner) continue;

        const span = document.createElement("span");
        span.className = "pdf-line";
        span.textContent = text + joiner;

        const fs = Math.max(6, (run.fontSize || line.fontSize || 11) * scale);
        const left = runX * scale;
        const top = (line.y || 0) * scale - fs * 0.88;
        const targetW = Math.max(2, (runRight - runX) * scale);

        span.style.left = `${left.toFixed(1)}px`;
        span.style.top = `${top.toFixed(1)}px`;
        span.style.fontSize = `${fs.toFixed(1)}px`;
        if (run.bold) span.style.fontWeight = "700";
        container.appendChild(span);

        if (text.length) {
          pendingAlign.push({
            span,
            textLen: text.length,
            targetW,
            fs,
            bold: Boolean(run.bold),
            text,
          });
        }
      }
    }
  }

  // Scales each transparent overlay span against its actual rendered DOM width
  // (excluding trailing joiner spaces). Measuring the live DOM avoids browser
  // Canvas2D vs CSS font mismatches (e.g. Firefox resolving -apple-system to
  // Helvetica on canvas while rendering SF Pro in DOM, which shrank highlights
  // by ~8% across every line). Reads are batched before writes so layout runs once.
  function alignTextLayerSpans(items) {
    if (!items.length) return;
    const range = typeof document.createRange === "function" ? document.createRange() : null;
    const widths = items.map(({ span, textLen, fs, bold, text }) => {
      if (range && span.firstChild) {
        range.setStart(span.firstChild, 0);
        range.setEnd(span.firstChild, textLen);
        const rectW = range.getBoundingClientRect().width;
        if (rectW > 0) return rectW;
      }
      if (measureCtx) {
        measureCtx.font = `${bold ? "700 " : ""}${fs.toFixed(1)}px ${LAYER_FONT_FAMILY}`;
        return measureCtx.measureText(text).width;
      }
      return 0;
    });
    for (let i = 0; i < items.length; i++) {
      const w = widths[i];
      if (w > 0) {
        const scaleX = Math.min(2.4, Math.max(0.35, items[i].targetW / w));
        items[i].span.style.transform = `scaleX(${scaleX.toFixed(4)})`;
      }
    }
  }

  function renderCanvasPageSection(page, pendingAlign) {
    const scale = computePageScale(page.width);
    const displayW = Math.round((page.width || 612) * scale);
    const displayH = Math.round((page.height || 792) * scale);

    const section = document.createElement("section");
    section.className = "pdf-page pdf-page--canvas";
    section.id = `pdf-page-${page.pageNumber}`;
    section.dataset.page = String(page.pageNumber);

    const label = document.createElement("div");
    label.className = "pdf-page-label";
    label.setAttribute("aria-hidden", "true");
    label.textContent = `Page ${page.pageNumber}`;
    section.appendChild(label);

    const stage = document.createElement("div");
    stage.className = "pdf-page-stage";
    stage.style.width = `${displayW}px`;
    stage.style.height = `${displayH}px`;

    const canvas = document.createElement("canvas");
    canvas.className = "pdf-page-canvas";
    canvas.setAttribute("aria-hidden", "true");
    stage.appendChild(canvas);

    const textLayer = document.createElement("div");
    textLayer.className = "pdf-text-layer";

    let activeList = null;
    for (const block of page.blocks) {
      const skipInSpeech = Boolean(block.skipSpeech || (skipFootnotes && block.type === "footnote"));
      if (block.type === "listitem") {
        if (!activeList) {
          activeList = document.createElement("ul");
          activeList.className = "pdf-block";
          textLayer.appendChild(activeList);
        }
        const li = document.createElement("li");
        li.className = "pdf-block" + (skipInSpeech ? " pdf-block--nonprose" : "");
        if (skipInSpeech) {
          li.setAttribute("aria-hidden", "true");
        } else {
          if (block.continuesNext) li.dataset.kuzgunContinues = "true";
          if (block.continuedFromPrev) li.dataset.kuzgunContinued = "true";
        }
        appendLineSpans(li, block, scale, pendingAlign, {
          trailingSpace: !skipInSpeech && Boolean(block.continuesNext),
        });
        activeList.appendChild(li);
        continue;
      }
      activeList = null;
      const tag = block.type === "heading" ? (block.level === 2 ? "h2" : "h3") : "p";
      const el = document.createElement(tag);
      el.className = "pdf-block" + (skipInSpeech ? " pdf-block--nonprose" : "");
      if (skipInSpeech) {
        el.setAttribute("aria-hidden", "true");
      } else {
        if (block.continuesNext) el.dataset.kuzgunContinues = "true";
        if (block.continuedFromPrev) el.dataset.kuzgunContinued = "true";
      }
      appendLineSpans(el, block, scale, pendingAlign, {
        trailingSpace: !skipInSpeech && Boolean(block.continuesNext),
      });
      textLayer.appendChild(el);
    }

    stage.appendChild(textLayer);
    section.appendChild(stage);
    pageStates.set(page.pageNumber, { canvas, scale, renderedGen: -1, renderTask: null });
    return section;
  }

  function renderTextPageSection(page) {
    const section = document.createElement("section");
    section.className = "pdf-page";
    section.id = `pdf-page-${page.pageNumber}`;
    section.dataset.page = String(page.pageNumber);

    const marker = document.createElement("div");
    marker.className = "pdf-page-marker";
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = `Page ${page.pageNumber}`;
    section.appendChild(marker);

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
          li.className = "pdf-block--nonprose";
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
        el.className = "pdf-block--nonprose";
        el.setAttribute("aria-hidden", "true");
      } else {
        if (block.continuesNext) el.dataset.kuzgunContinues = "true";
        if (block.continuedFromPrev) el.dataset.kuzgunContinued = "true";
      }
      el.textContent = block.text + (!skipInSpeech && block.continuesNext ? " " : "");
      section.appendChild(el);
    }
    return section;
  }

  // ─── PDF extraction & rendering ─────────────────────────────────────────────
  function renderExtractedDocument(doc, meta) {
    const { sourceUrl, fileName, fileSize, fallbackTitle } = meta;
    cancelAllCanvasRenders();
    updateViewModeUI();

    const displayTitle = doc.title || fallbackTitle || "PDF Document";
    document.title = `${displayTitle} — Kuzgun`;
    els.title.textContent = displayTitle;
    document.documentElement.dataset.kuzgunDocKey = documentKey({
      url: sourceUrl,
      fileName,
      fileSize,
    });
    document.documentElement.dataset.kuzgunDocSource =
      sourceUrl || (fileName ? `file:${fileName}` : "");

    const skippedNote = doc.skippedHeadersFooters
      ? ` · ${doc.skippedHeadersFooters} header/footer line${doc.skippedHeadersFooters === 1 ? "" : "s"} skipped`
      : "";
    els.meta.textContent = `${doc.pageCount} page${doc.pageCount === 1 ? "" : "s"}${skippedNote}`;

    els.article.textContent = "";
    els.pageSelect.textContent = "";

    if (doc.totalChars === 0) {
      showDropzone({
        title: "No selectable text found in this PDF",
        sub: "This document appears to contain scanned images rather than embedded text, so Kuzgun cannot extract sentences from it yet.",
        originalUrl: sourceUrl,
      });
      return false;
    }

    const useCanvas = viewMode === "canvas" && Boolean(activePdfDoc);
    document.documentElement.classList.toggle("pdf-canvas-mode", useCanvas);

    const fragment = document.createDocumentFragment();
    const renderedSections = [];
    const pendingAlign = [];
    for (const page of doc.pages) {
      const opt = document.createElement("option");
      opt.value = String(page.pageNumber);
      opt.textContent = `Page ${page.pageNumber} of ${doc.pageCount}`;
      els.pageSelect.appendChild(opt);

      if (!useCanvas && !page.blocks.length) continue;

      const section = useCanvas
        ? renderCanvasPageSection(page, pendingAlign)
        : renderTextPageSection(page);
      renderedSections.push(section);
      fragment.appendChild(section);
    }

    els.article.appendChild(fragment);
    els.statusPanel.hidden = true;
    els.readerMain.hidden = false;
    if (useCanvas) alignTextLayerSpans(pendingAlign);
    els.btnRead.hidden = false;
    els.btnViewMode.hidden = !activePdfDoc;
    if (els.btnSkipFootnotes) {
      const hasFootnotes = doc.pages.some((p) => p.blocks.some((b) => b.type === "footnote"));
      els.btnSkipFootnotes.hidden = !hasFootnotes;
      updateSkipFootnotesUI();
    }
    const multiPage = renderedSections.length > 1;
    if (els.pageNav) els.pageNav.hidden = !multiPage;
    if (els.btnPageMode) els.btnPageMode.hidden = !multiPage;
    updatePageModeUI();
    setActivePage(Math.min(activePage, doc.pageCount), { scroll: false });

    if (useCanvas) {
      if (typeof IntersectionObserver === "function") {
        pageObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              const pageNum = Number(entry.target.dataset.page);
              if (pageNum) void renderPageCanvas(pageNum);
            }
          },
          { rootMargin: "700px 0px" }
        );
        for (const sec of renderedSections) pageObserver.observe(sec);
      }
      // Eagerly paint the opening pages so the first screen is crisp right away.
      for (let p = 1; p <= Math.min(2, doc.pageCount); p++) {
        void renderPageCanvas(p);
      }
    }

    document.documentElement.dataset.kuzgunPdfReady = "true";
    return true;
  }

  async function loadPdfBytes(
    bytes,
    { sourceUrl = "", fileName = "", fileSize = 0, fallbackTitle = "", autoplay = false } = {}
  ) {
    await stopActiveReadingIfNeeded();
    await releaseActivePdf();
    currentExtracted = null;
    currentMeta = null;
    activePage = 1;
    delete document.documentElement.dataset.kuzgunPdfReady;
    delete document.documentElement.dataset.kuzgunDocSource;
    setOriginalLink(sourceUrl);
    showLoading("Opening PDF...", 5);

    let loadingTask = null;
    try {
      const pdfjsLib = await loadPdfJs();
      loadingTask = pdfjsLib.getDocument({
        data: bytes,
        cMapUrl: chrome.runtime.getURL("pdf/cmaps/"),
        cMapPacked: true,
        useSystemFonts: true,
      });
      activeLoadingTask = loadingTask;
      const pdf = await loadingTask.promise;
      activePdfDoc = pdf;

      let metaTitle = "";
      try {
        const meta = await pdf.getMetadata();
        metaTitle = (meta?.info?.Title || "").trim();
      } catch {
        /* metadata is optional */
      }

      const rawPages = [];
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const pct = Math.round(10 + (pageNum / pdf.numPages) * 85);
        showLoading(`Extracting page ${pageNum} of ${pdf.numPages}...`, pct);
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

      showLoading("Formatting reading order...", 98);
      const extracted = extractPages(rawPages, {
        fallbackTitle: metaTitle || fallbackTitle || titleFromUrl(sourceUrl) || fileName || "PDF Document",
      });
      if (metaTitle && metaTitle.length <= 120 && !/^untitled/i.test(metaTitle)) {
        extracted.title = metaTitle;
      }

      currentExtracted = extracted;
      currentMeta = {
        sourceUrl,
        fileName,
        fileSize: fileSize || bytes.byteLength,
        fallbackTitle: metaTitle || fallbackTitle,
      };

      const ok = renderExtractedDocument(extracted, currentMeta);
      if (!ok) {
        await releaseActivePdf();
      } else if (autoplay) {
        await sendBg({ type: "TOGGLE_ACTIVE_TAB", selfTab: true });
      }
    } catch (err) {
      console.error("Kuzgun PDF load error:", err);
      await releaseActivePdf();
      showDropzone({
        title: "Couldn't read this PDF",
        sub: err?.message || "The file may be encrypted, corrupted, or not a valid PDF.",
        originalUrl: sourceUrl,
      });
    }
  }

  async function loadFromFile(file, { autoplay = false } = {}) {
    if (!file) return;
    showLoading(`Reading ${file.name}...`, 2);
    const buf = await file.arrayBuffer();
    await loadPdfBytes(new Uint8Array(buf), {
      fileName: file.name,
      fileSize: file.size,
      fallbackTitle: file.name.replace(/\.pdf$/i, ""),
      autoplay,
    });
  }

  async function loadFromUrl(url, { fallbackTitle = "", autoplay = false } = {}) {
    setOriginalLink(url);
    if (/^file:/i.test(url)) {
      const name = titleFromUrl(url);
      els.title.textContent = name;
      showDropzone({
        title: `Open "${name}.pdf" to read`,
        sub: "Browsers restrict extensions from reading local file:// paths automatically. Choose or drop the PDF below to read it locally.",
        hint: `Path: ${decodeURIComponent(url.replace(/^file:\/\//i, ""))}`,
      });
      return;
    }

    showLoading("Fetching PDF...", 5);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      await loadPdfBytes(new Uint8Array(buf), {
        sourceUrl: url,
        fileSize: buf.byteLength,
        fallbackTitle: fallbackTitle || titleFromUrl(url),
        autoplay,
      });
    } catch (err) {
      console.warn("Kuzgun PDF direct fetch blocked:", err);
      showDropzone({
        title: "Drop or choose this PDF to read it",
        sub: "This site restricts cross-origin PDF fetches from extension pages. Save the PDF and drop it here — Kuzgun reads it 100% locally.",
        hint: url,
        originalUrl: url,
      });
    }
  }

  // ─── Controls & drag-and-drop ───────────────────────────────────────────────
  els.btnRead.addEventListener("click", () => {
    sendBg({ type: "TOGGLE_ACTIVE_TAB", selfTab: true });
  });

  els.pageSelect.addEventListener("change", () => {
    const pageNum = Number(els.pageSelect.value);
    if (pageNum) setActivePage(pageNum, { scroll: true });
  });
  els.btnPagePrev?.addEventListener("click", () => {
    setActivePage(activePage - 1, { scroll: true });
  });
  els.btnPageNext?.addEventListener("click", () => {
    setActivePage(activePage + 1, { scroll: true });
  });
  document.addEventListener("kuzgun:focus-range", (e) => {
    const sec = e.detail?.element?.closest?.(".pdf-page");
    const pageNum = Number(sec?.dataset?.page);
    if (pageNum && pageNum !== activePage) {
      setActivePage(pageNum, { scroll: pageMode === "single", instant: true });
    }
  });

  const openFilePicker = () => {
    els.fileInput.value = "";
    els.fileInput.click();
  };

  els.btnOpenFile.addEventListener("click", openFilePicker);
  els.btnPickFile.addEventListener("click", (e) => {
    e.stopPropagation();
    openFilePicker();
  });
  els.dropzone.addEventListener("click", openFilePicker);
  els.dropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openFilePicker();
    }
  });

  els.fileInput.addEventListener("change", () => {
    const file = els.fileInput.files?.[0];
    if (file) loadFromFile(file);
  });

  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.hidden = false;
  });
  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) els.dropOverlay.hidden = true;
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.hidden = true;
    const file = e.dataTransfer?.files?.[0];
    if (file) loadFromFile(file);
  });

  // ─── Entry point ────────────────────────────────────────────────────────────
  async function init() {
    await restorePrefs();
    const params = new URLSearchParams(location.search);
    const token = params.get("token") || "";
    const url = params.get("url") || "";
    const title = params.get("title") || "";
    const autoplay = params.get("autoplay") === "1";

    if (token) {
      showLoading("Loading PDF from tab...", 5);
      const pending = await sendBg({ type: "GET_PENDING_PDF", token });
      if (pending?.ok && pending.base64) {
        await loadPdfBytes(base64ToUint8Array(pending.base64), {
          sourceUrl: pending.url || url,
          fallbackTitle: pending.title || title,
          autoplay,
        });
        return;
      }
    }

    if (url) {
      await loadFromUrl(url, { fallbackTitle: title, autoplay });
      return;
    }

    showDropzone();
  }

  init();
})();
