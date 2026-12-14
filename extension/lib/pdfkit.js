// Pure PDF text-layout and cleanup logic for Kuzgun's PDF reader view (000108).
//
// Loaded via <script> in pdf-reader.html (exposes globalThis.ReadAloudPdf) and
// via require/vm in Node unit tests. Kept free of DOM and pdfjs-dist imports so
// layout sorting, column detection, header/footer removal, and de-hyphenation
// are fast and directly unit-testable.
(function (root) {
  "use strict";

  const KEPT_HYPHEN_PREFIXES = new Set([
    "all", "anti", "co", "counter", "cross", "ex", "fifty", "forty", "full",
    "half", "high", "long", "low", "mid", "multi", "ninety",
    "non", "open", "over", "post", "pre", "re", "real", "self", "seventy",
    "short", "sixty", "sub", "thirty", "twenty", "under", "well", "eighty",
  ]);

  const LIST_MARKER_RE = /^(?:[•●▪◦‣⁃*]|[-–—]\s|\d{1,3}[.)]\s|[a-zA-Z][.)]\s|\([a-zA-Z0-9]{1,3}\)\s)/;
  const STANDALONE_PAGE_NUM_RE =
    /^(?:(?:page|p\.?|pp\.?)\s*)?\d{1,5}(?:\s*(?:of|\/)\s*\d{1,5})?$|^[-–—]\s*\d{1,5}\s*[-–—]$|^[ivxlcdm]{1,6}$/i;
  const TERMINAL_PUNCT_RE = /[.!?…]["”’')\]]*$/;

  function isPdfUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return false;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return false;
    }
    if (!/^(https?|file):$/i.test(parsed.protocol)) return false;
    const pathname = decodeURIComponent(parsed.pathname || "");
    if (/\.pdf$/i.test(pathname)) return true;
    // Common extensionless PDF routes (e.g. arxiv.org/pdf/2401.12345, openreview.net/pdf?id=...).
    if (/\/pdf(?:\/[^/]+)?\/?$/i.test(pathname) && !/\.[a-z]{2,5}$/i.test(pathname)) {
      if (parsed.hostname.includes("arxiv.org") || parsed.hostname.includes("openreview.net")) {
        return true;
      }
    }
    for (const val of parsed.searchParams.values()) {
      if (/\.pdf$/i.test(val)) return true;
    }
    return false;
  }

  function titleFromUrl(rawUrl) {
    if (!rawUrl) return "PDF Document";
    try {
      const parsed = new URL(rawUrl);
      const segments = decodeURIComponent(parsed.pathname).split("/").filter(Boolean);
      const last = segments.at(-1) || parsed.hostname;
      return last.replace(/\.pdf$/i, "") || "PDF Document";
    } catch {
      return "PDF Document";
    }
  }

  function documentKey({ url, fileName, fileSize } = {}) {
    if (url) {
      try {
        const parsed = new URL(url);
        const id = parsed.searchParams.get("id");
        const suffix = id && /\/pdf\/?$/i.test(parsed.pathname) ? `?id=${id}` : "";
        return `pdf:url:${parsed.origin}${parsed.pathname}${suffix}`;
      } catch {
        return `pdf:url:${url}`;
      }
    }
    if (fileName) {
      return `pdf:file:${fileName}:${fileSize || 0}`;
    }
    return "pdf:unknown";
  }

  function median(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function weightedMedianFontSize(items) {
    const pairs = [];
    let totalWeight = 0;
    for (const item of items) {
      const w = item.text.trim().length;
      if (w <= 0 || item.fontSize <= 0) continue;
      pairs.push([item.fontSize, w]);
      totalWeight += w;
    }
    if (!pairs.length) return 12;
    pairs.sort((a, b) => a[0] - b[0]);
    const half = totalWeight / 2;
    let acc = 0;
    for (const [size, w] of pairs) {
      acc += w;
      if (acc >= half) return size;
    }
    return pairs.at(-1)[0];
  }

  function normalizeItems(rawPage) {
    const pageHeight = rawPage.height || 792;
    const styles = rawPage.styles || {};
    const out = [];
    for (const item of rawPage.items || []) {
      if (!item || typeof item.str !== "string") continue;
      const text = item.str.replace(/\u0000/g, "");
      if (!text.trim()) continue;
      const t = Array.isArray(item.transform) ? item.transform : [12, 0, 0, 12, 0, 0];
      const fontSize = Math.hypot(t[0], t[1]) || Math.hypot(t[2], t[3]) || item.height || 12;
      const x = Number.isFinite(t[4]) ? t[4] : 0;
      const y = pageHeight - (Number.isFinite(t[5]) ? t[5] : 0);
      const width = Number.isFinite(item.width) && item.width > 0 ? item.width : text.length * fontSize * 0.5;
      const fontName = item.fontName || "";
      const styleFamily = styles[fontName]?.fontFamily || "";
      const bold = /bold|black|heavy|demi|semi/i.test(`${fontName} ${styleFamily}`);
      out.push({
        text,
        x,
        y,
        width,
        right: x + width,
        fontSize,
        fontName,
        bold,
        hasEOL: Boolean(item.hasEOL),
      });
    }
    return out;
  }

  // Detects a clean 2-column vertical gutter near the horizontal middle of the
  // page (e.g. academic papers, magazines). Returns gutter X or null.
  function detectTwoColumnGutter(items, pageWidth, pageHeight, bodyFontSize) {
    if (!pageWidth || items.length < 8) return null;
    const bodyItems = items.filter(
      (it) =>
        it.y > pageHeight * 0.08 &&
        it.y < pageHeight * 0.92 &&
        it.fontSize >= bodyFontSize * 0.75 &&
        it.fontSize <= bodyFontSize * 1.35 &&
        it.width < pageWidth * 0.52
    );
    if (bodyItems.length < 8) return null;

    const bins = 100;
    const binWidth = pageWidth / bins;
    const counts = new Int32Array(bins);
    for (const it of bodyItems) {
      const start = Math.max(0, Math.floor(it.x / binWidth));
      const end = Math.min(bins - 1, Math.floor(it.right / binWidth));
      for (let b = start; b <= end; b++) counts[b]++;
    }

    // Search for the widest empty (or near-empty) vertical band in [38%, 62%].
    const maxCrossing = Math.max(0, Math.floor(bodyItems.length * 0.03));
    let bestStart = -1;
    let bestLen = 0;
    let curStart = -1;
    for (let b = 38; b <= 62; b++) {
      if (counts[b] <= maxCrossing) {
        if (curStart === -1) curStart = b;
        const len = b - curStart + 1;
        if (len > bestLen) {
          bestLen = len;
          bestStart = curStart;
        }
      } else {
        curStart = -1;
      }
    }
    if (bestLen < 2) return null;

    const gutterX = (bestStart + bestLen / 2) * binWidth;
    let leftChars = 0;
    let rightChars = 0;
    let leftLines = new Set();
    let rightLines = new Set();
    for (const it of bodyItems) {
      const center = (it.x + it.right) / 2;
      const yBucket = Math.round(it.y / Math.max(4, bodyFontSize));
      if (it.right <= gutterX + binWidth) {
        leftChars += it.text.trim().length;
        leftLines.add(yBucket);
      } else if (it.x >= gutterX - binWidth) {
        rightChars += it.text.trim().length;
        rightLines.add(yBucket);
      } else if (center < gutterX) {
        leftChars += it.text.trim().length;
      } else {
        rightChars += it.text.trim().length;
      }
    }
    const total = leftChars + rightChars;
    if (total === 0) return null;
    if (leftChars / total < 0.2 || rightChars / total < 0.2) return null;
    if (leftLines.size < 3 || rightLines.size < 3) return null;
    return gutterX;
  }

  function assembleLines(items, pageHeight, regionId) {
    if (!items.length) return [];
    const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
    const groups = [];
    for (const item of sorted) {
      let target = null;
      for (let i = groups.length - 1; i >= 0; i--) {
        const g = groups[i];
        const tol = Math.max(2, 0.45 * Math.min(item.fontSize, g.fontSize));
        if (Math.abs(item.y - g.y) <= tol) {
          target = g;
          break;
        }
        if (item.y - g.y > tol * 2) break;
      }
      if (!target) {
        groups.push({ y: item.y, fontSize: item.fontSize, items: [item] });
      } else {
        target.items.push(item);
        target.y = (target.y * (target.items.length - 1) + item.y) / target.items.length;
        target.fontSize = Math.max(target.fontSize, item.fontSize);
      }
    }

    groups.sort((a, b) => a.y - b.y);
    const lines = [];
    for (const g of groups) {
      g.items.sort((a, b) => a.x - b.x);
      let text = "";
      let prev = null;
      let boldChars = 0;
      let totalChars = 0;
      let minX = Infinity;
      let maxRight = -Infinity;
      let weightedSize = 0;

      for (const it of g.items) {
        const piece = it.text;
        const trimmedLen = piece.trim().length;
        if (trimmedLen) {
          totalChars += trimmedLen;
          weightedSize += it.fontSize * trimmedLen;
          if (it.bold) boldChars += trimmedLen;
        }
        if (it.x < minX) minX = it.x;
        if (it.right > maxRight) maxRight = it.right;

        if (!prev) {
          text = piece;
        } else {
          const gap = it.x - prev.right;
          const avgSize = (prev.fontSize + it.fontSize) / 2;
          const needsSpace =
            !/\s$/.test(text) &&
            !/^\s/.test(piece) &&
            gap > avgSize * 0.16 &&
            !(/^[,.;:!?)\]]/.test(piece) && gap < avgSize * 0.35);
          text += (needsSpace ? " " : "") + piece;
        }
        prev = it;
      }

      const cleaned = text.replace(/\s+/g, " ").trim();
      if (!cleaned) continue;
      lines.push({
        text: cleaned,
        x: minX,
        right: maxRight,
        y: g.y,
        fontSize: totalChars ? weightedSize / totalChars : g.fontSize,
        bold: totalChars > 0 && boldChars / totalChars >= 0.7,
        regionId,
        topRatio: pageHeight ? g.y / pageHeight : 0.5,
      });
    }
    return lines;
  }

  // Segments a page into ordered regions: full-width spanning bands (titles,
  // wide abstracts, footers) interleave cleanly with left-then-right columns.
  function extractPageLines(items, pageWidth, pageHeight, bodyFontSize) {
    const gutterX = detectTwoColumnGutter(items, pageWidth, pageHeight, bodyFontSize);
    if (gutterX == null) {
      return assembleLines(items, pageHeight, "single");
    }

    const tol = Math.max(4, pageWidth * 0.015);
    const spanning = [];
    const left = [];
    const right = [];
    for (const it of items) {
      if (it.right <= gutterX + tol) {
        left.push(it);
      } else if (it.x >= gutterX - tol) {
        right.push(it);
      } else {
        spanning.push(it);
      }
    }

    const spanLines = assembleLines(spanning, pageHeight, "span");
    const bands = [];
    let prevY = -Infinity;
    let bandIdx = 0;

    for (const sLine of spanLines) {
      const bandLeft = left.filter((it) => it.y > prevY && it.y < sLine.y - 2);
      const bandRight = right.filter((it) => it.y > prevY && it.y < sLine.y - 2);
      if (bandLeft.length) bands.push(...assembleLines(bandLeft, pageHeight, `b${bandIdx}-left`));
      if (bandRight.length) bands.push(...assembleLines(bandRight, pageHeight, `b${bandIdx}-right`));
      bands.push({ ...sLine, regionId: `b${bandIdx}-span` });
      prevY = sLine.y + 2;
      bandIdx++;
    }

    const tailLeft = left.filter((it) => it.y > prevY);
    const tailRight = right.filter((it) => it.y > prevY);
    if (tailLeft.length) bands.push(...assembleLines(tailLeft, pageHeight, `b${bandIdx}-left`));
    if (tailRight.length) bands.push(...assembleLines(tailRight, pageHeight, `b${bandIdx}-right`));
    return bands;
  }

  function normalizeMarginSignature(text) {
    return text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
  }

  function filterChromeLines(pageLinesList) {
    const pageCount = pageLinesList.length;
    const topCounts = new Map();
    const bottomCounts = new Map();

    if (pageCount >= 2) {
      for (const lines of pageLinesList) {
        const seenTop = new Set();
        const seenBottom = new Set();
        for (const line of lines) {
          if (line.topRatio <= 0.12) {
            const sig = normalizeMarginSignature(line.text);
            if (sig && !seenTop.has(sig)) {
              seenTop.add(sig);
              topCounts.set(sig, (topCounts.get(sig) || 0) + 1);
            }
          } else if (line.topRatio >= 0.88) {
            const sig = normalizeMarginSignature(line.text);
            if (sig && !seenBottom.has(sig)) {
              seenBottom.add(sig);
              bottomCounts.set(sig, (bottomCounts.get(sig) || 0) + 1);
            }
          }
        }
      }
    }

    const repeatThreshold = pageCount <= 4 ? 2 : Math.max(2, Math.ceil(pageCount * 0.35));
    let skipped = 0;

    const filtered = pageLinesList.map((lines) =>
      lines.filter((line) => {
        const inTop = line.topRatio <= 0.12;
        const inBottom = line.topRatio >= 0.88;
        if (!inTop && !inBottom) return true;

        if (STANDALONE_PAGE_NUM_RE.test(line.text)) {
          skipped++;
          return false;
        }
        if (pageCount >= 2) {
          const sig = normalizeMarginSignature(line.text);
          const count = inTop ? topCounts.get(sig) || 0 : bottomCounts.get(sig) || 0;
          if (count >= repeatThreshold) {
            skipped++;
            return false;
          }
        }
        return true;
      })
    );

    return { filtered, skipped };
  }

  function joinWrappedLines(prevText, nextText) {
    if (!prevText) return nextText;
    if (!nextText) return prevText;
    // Soft hyphen is always an explicit line-break hyphen.
    if (prevText.endsWith("\u00AD")) {
      return prevText.slice(0, -1) + nextText;
    }
    const hyphenMatch = /([a-zA-Z]+)-$/.exec(prevText);
    if (hyphenMatch && /^[a-z]/.test(nextText)) {
      const stem = hyphenMatch[1].toLowerCase();
      if (!KEPT_HYPHEN_PREFIXES.has(stem)) {
        return prevText.slice(0, -1) + nextText;
      }
      return prevText + nextText;
    }
    return `${prevText} ${nextText}`;
  }

  function isHeadingLine(line, prevLine, bodyFontSize, medianGap) {
    if (line.text.length > 140) return false;
    if (/[,;]$/.test(line.text)) return false;
    // Larger typography (including numbered headings like "1. Introduction")
    // is always a heading, not a list item.
    if (line.fontSize >= bodyFontSize * 1.18) return true;
    if (LIST_MARKER_RE.test(line.text)) return false;
    if (
      line.bold &&
      line.text.length <= 90 &&
      !TERMINAL_PUNCT_RE.test(line.text) &&
      (!prevLine ||
        prevLine.regionId !== line.regionId ||
        line.y - prevLine.y >= Math.max(line.fontSize * 1.45, medianGap * 1.3))
    ) {
      return true;
    }
    return false;
  }

  function buildPageBlocks(lines, bodyFontSize, medianGap) {
    if (!lines.length) return [];

    // Estimate left/right bounds per region so short lines and indented starts
    // signal paragraph boundaries accurately.
    const bounds = new Map();
    for (const line of lines) {
      const b = bounds.get(line.regionId) || { left: Infinity, right: -Infinity };
      if (line.x < b.left) b.left = line.x;
      if (line.right > b.right) b.right = line.right;
      bounds.set(line.regionId, b);
    }

    const blocks = [];
    let current = null;
    let prev = null;

    const flush = () => {
      if (current && current.text.trim()) {
        blocks.push({
          type: current.type,
          ...(current.level ? { level: current.level } : {}),
          text: current.text.trim(),
        });
      }
      current = null;
    };

    for (const line of lines) {
      const sameRegion = prev && prev.regionId === line.regionId;
      const gap = sameRegion ? line.y - prev.y : Infinity;
      const normalGapLimit = Math.max(line.fontSize * 1.65, medianGap * 1.42);
      const heading = isHeadingLine(line, prev, bodyFontSize, medianGap);
      const listItem = !heading && LIST_MARKER_RE.test(line.text);
      const regionBounds = bounds.get(line.regionId);
      const colWidth = regionBounds ? regionBounds.right - regionBounds.left : 0;

      if (heading) {
        const level = line.fontSize >= bodyFontSize * 1.5 ? 2 : 3;
        if (
          current &&
          current.type === "heading" &&
          current.level === level &&
          sameRegion &&
          gap <= line.fontSize * 1.6
        ) {
          current.text = joinWrappedLines(current.text, line.text);
        } else {
          flush();
          current = { type: "heading", level, text: line.text };
        }
        prev = line;
        continue;
      }

      if (listItem) {
        flush();
        current = { type: "listitem", text: line.text };
        prev = line;
        continue;
      }

      const prevEndedShort =
        sameRegion &&
        colWidth > bodyFontSize * 15 &&
        prev.right < regionBounds.right - bodyFontSize * 3.5 &&
        TERMINAL_PUNCT_RE.test(prev.text);
      const indentedNewPara =
        sameRegion &&
        colWidth > bodyFontSize * 15 &&
        line.x - regionBounds.left > bodyFontSize * 1.1 &&
        TERMINAL_PUNCT_RE.test(prev.text);

      const canContinue =
        current &&
        (current.type === "paragraph" || current.type === "listitem") &&
        sameRegion &&
        gap >= -line.fontSize * 0.5 &&
        gap <= normalGapLimit &&
        !prevEndedShort &&
        !indentedNewPara;

      if (canContinue) {
        current.text = joinWrappedLines(current.text, line.text);
      } else {
        flush();
        current = { type: "paragraph", text: line.text };
      }
      prev = line;
    }

    flush();
    return blocks;
  }

  function extractPages(rawPages, { fallbackTitle = "PDF Document" } = {}) {
    const normalizedPerPage = (rawPages || []).map((raw, i) => ({
      pageNumber: raw.pageNumber || i + 1,
      width: raw.width || 612,
      height: raw.height || 792,
      items: normalizeItems(raw),
    }));

    const allItems = normalizedPerPage.flatMap((p) => p.items);
    const bodyFontSize = weightedMedianFontSize(allItems);

    const rawLinesPerPage = normalizedPerPage.map((p) =>
      extractPageLines(p.items, p.width, p.height, bodyFontSize)
    );

    const { filtered: cleanLinesPerPage, skipped: skippedHeadersFooters } =
      filterChromeLines(rawLinesPerPage);

    // Measure typical baseline-to-baseline spacing for body text across the doc.
    const bodyGaps = [];
    for (const lines of cleanLinesPerPage) {
      for (let i = 1; i < lines.length; i++) {
        const a = lines[i - 1];
        const b = lines[i];
        if (a.regionId !== b.regionId) continue;
        if (Math.abs(a.fontSize - bodyFontSize) > bodyFontSize * 0.25) continue;
        if (Math.abs(b.fontSize - bodyFontSize) > bodyFontSize * 0.25) continue;
        const g = b.y - a.y;
        if (g > bodyFontSize * 0.7 && g < bodyFontSize * 2.2) bodyGaps.push(g);
      }
    }
    const medianGap = bodyGaps.length ? median(bodyGaps) : bodyFontSize * 1.25;

    const pages = normalizedPerPage.map((p, idx) => ({
      pageNumber: p.pageNumber,
      blocks: buildPageBlocks(cleanLinesPerPage[idx], bodyFontSize, medianGap),
    }));

    // De-hyphenate a word split right across a page break (last paragraph of
    // page N ends with "algo-", first paragraph of page N+1 starts "rithm").
    for (let i = 0; i < pages.length - 1; i++) {
      const prevBlock = pages[i].blocks.at(-1);
      const nextBlock = pages[i + 1].blocks[0];
      if (
        prevBlock &&
        nextBlock &&
        prevBlock.type === "paragraph" &&
        nextBlock.type === "paragraph" &&
        /[a-zA-Z]-$/.test(prevBlock.text) &&
        /^[a-z]/.test(nextBlock.text)
      ) {
        const firstSpace = nextBlock.text.indexOf(" ");
        const tail = firstSpace === -1 ? nextBlock.text : nextBlock.text.slice(0, firstSpace);
        const rest = firstSpace === -1 ? "" : nextBlock.text.slice(firstSpace + 1);
        prevBlock.text = joinWrappedLines(prevBlock.text, tail);
        if (rest) nextBlock.text = rest;
        else pages[i + 1].blocks.shift();
      }
    }

    const firstHeading = pages[0]?.blocks.find((b) => b.type === "heading")?.text;
    const totalChars = pages.reduce(
      (sum, p) => sum + p.blocks.reduce((s, b) => s + b.text.length, 0),
      0
    );

    return {
      title: firstHeading && firstHeading.length <= 120 ? firstHeading : fallbackTitle,
      pageCount: pages.length,
      bodyFontSize,
      skippedHeadersFooters,
      totalChars,
      pages,
    };
  }

  const api = {
    isPdfUrl,
    titleFromUrl,
    documentKey,
    extractPages,
    joinWrappedLines,
    detectTwoColumnGutter,
  };

  root.ReadAloudPdf = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
