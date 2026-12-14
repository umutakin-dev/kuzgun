// Kuzgun PDF Reader page controller (000108).
//
// Extracts positioned text from a PDF via bundled PDF.js (no CDN), runs
// ReadAloudPdf's column-sorting and header/footer cleanup, renders semantic
// HTML inside <main><article>, and lets Kuzgun's normal content.js read and
// highlight sentences and words in place.
(function () {
  "use strict";

  const api = globalThis.browser ?? chrome;
  const { extractPages, titleFromUrl, documentKey } = globalThis.ReadAloudPdf;

  let pdfjsPromise = null;
  function loadPdfJs() {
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
  pageSelect: document.getElementById("page-select"),
  btnRead: document.getElementById("btn-read-pdf"),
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

// ─── Theme & typography preferences ─────────────────────────────────────────
let fontSize = 18;

function applyFontSize(next) {
  fontSize = Math.min(28, Math.max(14, next));
  document.documentElement.style.setProperty("--reader-font-size", `${fontSize}px`);
  api.storage?.local?.set?.({ pdfFontSize: fontSize }).catch?.(() => {});
}

function applyTheme(light) {
  document.documentElement.classList.toggle("light", Boolean(light));
  els.btnTheme.textContent = light ? "\u263E" : "\u263C";
  api.storage?.local?.set?.({ pdfLightTheme: Boolean(light) }).catch?.(() => {});
}

async function restorePrefs() {
  try {
    const saved = (await api.storage?.local?.get?.(["pdfFontSize", "pdfLightTheme"])) || {};
    if (Number.isFinite(saved.pdfFontSize)) {
      fontSize = Math.min(28, Math.max(14, saved.pdfFontSize));
      document.documentElement.style.setProperty("--reader-font-size", `${fontSize}px`);
    }
    if (typeof saved.pdfLightTheme === "boolean") {
      document.documentElement.classList.toggle("light", saved.pdfLightTheme);
      els.btnTheme.textContent = saved.pdfLightTheme ? "\u263E" : "\u263C";
    }
  } catch {
    /* ignore storage errors */
  }
}

els.btnFontDown.addEventListener("click", () => applyFontSize(fontSize - 2));
els.btnFontUp.addEventListener("click", () => applyFontSize(fontSize + 2));
els.btnTheme.addEventListener("click", () =>
  applyTheme(!document.documentElement.classList.contains("light"))
);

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
  els.pageSelect.hidden = true;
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

// ─── PDF extraction & rendering ─────────────────────────────────────────────
function renderExtractedDocument(doc, { sourceUrl, fileName, fileSize, fallbackTitle }) {
  const displayTitle = doc.title || fallbackTitle || "PDF Document";
  document.title = `${displayTitle} — Kuzgun`;
  els.title.textContent = displayTitle;
  document.documentElement.dataset.kuzgunDocKey = documentKey({
    url: sourceUrl,
    fileName,
    fileSize,
  });

  const nonEmptyPages = doc.pages.filter((p) => p.blocks.length > 0);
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

  const fragment = document.createDocumentFragment();
  for (const page of doc.pages) {
    const opt = document.createElement("option");
    opt.value = String(page.pageNumber);
    opt.textContent = `Page ${page.pageNumber} of ${doc.pageCount}`;
    els.pageSelect.appendChild(opt);

    if (!page.blocks.length) continue;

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
      if (block.type === "listitem") {
        if (!activeList) {
          activeList = document.createElement("ul");
          section.appendChild(activeList);
        }
        const li = document.createElement("li");
        li.textContent = block.text.replace(/^[•●▪◦‣⁃*]\s*/, "");
        activeList.appendChild(li);
        continue;
      }
      activeList = null;
      const tag =
        block.type === "heading" ? (block.level === 2 ? "h2" : "h3") : "p";
      const el = document.createElement(tag);
      el.textContent = block.text;
      section.appendChild(el);
    }

    fragment.appendChild(section);
  }

  els.article.appendChild(fragment);
  els.statusPanel.hidden = true;
  els.readerMain.hidden = false;
  els.btnRead.hidden = false;
  els.pageSelect.hidden = nonEmptyPages.length <= 1;
  document.documentElement.dataset.kuzgunPdfReady = "true";
  return true;
}

async function loadPdfBytes(bytes, { sourceUrl = "", fileName = "", fileSize = 0, fallbackTitle = "", autoplay = false } = {}) {
  await stopActiveReadingIfNeeded();
  delete document.documentElement.dataset.kuzgunPdfReady;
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
    const pdf = await loadingTask.promise;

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

    const ok = renderExtractedDocument(extracted, {
      sourceUrl,
      fileName,
      fileSize: fileSize || bytes.byteLength,
      fallbackTitle: metaTitle || fallbackTitle,
    });
    if (ok && autoplay) {
      await sendBg({ type: "TOGGLE_ACTIVE_TAB", selfTab: true });
    }
  } catch (err) {
    console.error("Kuzgun PDF load error:", err);
    showDropzone({
      title: "Couldn't read this PDF",
      sub: err?.message || "The file may be encrypted, corrupted, or not a valid PDF.",
      originalUrl: sourceUrl,
    });
  } finally {
    if (loadingTask?.destroy) await loadingTask.destroy().catch(() => {});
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
  const target = document.getElementById(`pdf-page-${els.pageSelect.value}`);
  target?.scrollIntoView({ behavior: "smooth", block: "start" });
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
