// Pure PDF text-layout and cleanup logic for Kuzgun's PDF reader view (000108).
//
// Loaded via <script> in pdf-reader.html (exposes globalThis.ReadAloudPdf) and
// via require/vm in Node unit tests. Kept free of DOM and pdfjs-dist imports so
// layout sorting, column detection, header/footer removal, and de-hyphenation
// are fast and directly unit-testable.
(function (root) {
  "use strict";

  // Only prefixes that almost always keep a real hyphen when wrapped (000113).
  // Common syllable prefixes like "pre-", "re-", "ex-", "sub-", "co-" wrap
  // ordinary unhyphenated words ("pre-serves", "re-duction", "ex-ists").
  const KEPT_HYPHEN_PREFIXES = new Set([
    "all", "anti", "counter", "cross", "eighty", "fifty", "forty", "full",
    "half", "high", "human", "long", "low", "mid", "multi", "ninety",
    "non", "open", "post", "real", "self", "seventy",
    "short", "sixty", "thirty", "twenty", "well",
  ]);

  const LIST_MARKER_RE = /^(?:[•●▪◦‣⁃*]|[-–—]\s|\d{1,3}[.)]\s|[a-zA-Z][.)]\s|\([a-zA-Z0-9]{1,3}\)\s)/;
  const STANDALONE_PAGE_NUM_RE =
    /^(?:(?:page|p\.?|pp\.?)\s*)?\d{1,5}(?:\s*(?:of|\/)\s*\d{1,5})?$|^[-–—]\s*\d{1,5}\s*[-–—]$|^[ivxlcdm]{1,6}$/i;
  const TERMINAL_PUNCT_RE = /[.!?…]["”’')\]]*$/;
  // Raised superscript author-affiliation / footnote markers (e.g. "1,2", "3",
  // "∗" U+2217 from LaTeX \ast / \IEEEauthorrefmark{1}, "†", "1,*", "*,†").
  const PURE_FOOTNOTE_SYMBOL_RE = /^[†‡§¶*∗⁎⋆✱‖]+$/;
  const SUPERSCRIPT_MARKER_RE =
    /^(?:\d{1,2}|[†‡§¶*∗⁎⋆✱‖]+)(?:\s*[,–-]\s*(?:\d{1,2}|[†‡§¶*∗⁎⋆✱‖]+))*$/;

  function isSuperscriptMarker(item, prevKept, nextItem, dominantY, dominantFontSize) {
    const trimmed = item.text.trim();
    if (!SUPERSCRIPT_MARKER_RE.test(trimmed)) return false;
    const isRaisedSmall =
      item.fontSize <= dominantFontSize * 0.86 &&
      dominantY - item.y >= dominantFontSize * 0.12;
    const isBaselineSymbol = !isRaisedSmall && PURE_FOOTNOTE_SYMBOL_RE.test(trimmed);
    if (!isRaisedSmall && !isBaselineSymbol) return false;

    const maxAdjGap = isBaselineSymbol ? dominantFontSize * 0.18 : dominantFontSize * 0.6;
    const adjacentPrev = prevKept && item.x - prevKept.right < maxAdjGap;
    if (adjacentPrev) {
      const prevText = prevKept.text.trim();
      // Preserve real math exponents/operators after digits/signs ("10²", "10−55"),
      // single-letter variables ("x²", "R²", "A*"), or short math expressions ("(x)²").
      if (/[\d+\-−–]$/.test(prevText)) return false;
      if (/(?:^|[\s(\[{=+\-−×·/∈⊆])[a-zA-Zℓ]$/.test(prevText)) return false;
      if (/[)\]}|]$/.test(prevText) && !/(?:[a-zA-Z]{3,}|\b(?:19|20)\d{2})[)\]}]$/.test(prevText)) {
        return false;
      }
      // A same-baseline symbol directly inside a word ("foo*bar") is not a footnote mark.
      if (
        isBaselineSymbol &&
        nextItem &&
        nextItem.x - item.right < dominantFontSize * 0.18 &&
        /^[a-zA-Z0-9]/.test(nextItem.text)
      ) {
        return false;
      }
      return true;
    }

    // Leading superscript at the start of an affiliation or footnote line
    // ("¹National...", "∗Faculty...", "†LUT...", "¹We release...").
    if (isBaselineSymbol) {
      return Boolean(
        !prevKept &&
        nextItem &&
        nextItem.x - item.right < dominantFontSize * 0.18 &&
        /^[A-Za-z\u00C0-\u024F]/.test(nextItem.text)
      );
    }
    return Boolean(nextItem && /[a-zA-Z]/.test(nextItem.text));
  }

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

  function isRotatedTransform(t) {
    // Skip vertically/steeply rotated runs (arXiv left-margin stamps, vertical
    // chart y-axis labels) whose baseline is perpendicular to prose (000111).
    const sx = Math.abs(t[0]);
    const sy = Math.abs(t[3]);
    const rx = Math.abs(t[1]);
    const ry = Math.abs(t[2]);
    return rx > sx * 0.5 || ry > sy * 0.5;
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
      if (isRotatedTransform(t)) continue;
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

    // Use ~1pt horizontal bins with half-open coverage [x, right) so narrow
    // academic gutters (e.g. IEEEtran 12pt \columnsep on 612pt Letter) are not
    // erased by coarse bin quantization.
    const bins = Math.min(800, Math.max(200, Math.round(pageWidth)));
    const binWidth = pageWidth / bins;
    const counts = new Int32Array(bins);
    for (const it of bodyItems) {
      const start = Math.max(0, Math.floor(it.x / binWidth));
      const end = Math.min(bins - 1, Math.ceil(it.right / binWidth) - 1);
      if (end < start) continue;
      for (let b = start; b <= end; b++) counts[b]++;
    }

    // Search for the widest valley in [38%, 62%]. A page with a centered
    // author/affiliation block or spanning table caption has a few items
    // crossing the middle, so allow a valley whose density drops sharply below
    // both neighboring columns (000111).
    const baseMaxCrossing = Math.max(0, Math.floor(bodyItems.length * 0.03));
    const binSliceMedian = (from, to) => {
      const vals = [];
      for (let i = Math.max(0, from); i <= Math.min(bins - 1, to); i++) vals.push(counts[i]);
      return median(vals);
    };
    const searchStart = Math.floor(bins * 0.38);
    const searchEnd = Math.ceil(bins * 0.62);
    const sideNear = Math.max(2, Math.round((bodyFontSize * 1.2) / binWidth));
    const sideFar = Math.max(sideNear + 4, Math.round(bins * 0.12));
    let bestStart = -1;
    let bestLen = 0;
    let curStart = -1;
    for (let b = searchStart; b <= searchEnd; b++) {
      const leftDensity = binSliceMedian(b - sideFar, b - sideNear);
      const rightDensity = binSliceMedian(b + sideNear, b + sideFar);
      const sideMin = Math.min(leftDensity, rightDensity);
      const valleyLimit =
        sideMin >= 4 && sideMin - counts[b] >= 3
          ? Math.max(baseMaxCrossing, Math.floor(sideMin * 0.45))
          : baseMaxCrossing;
      if (counts[b] <= valleyLimit) {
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
    const minGutterWidth = Math.max(6, bodyFontSize * 0.65);
    if (bestLen * binWidth < minGutterWidth) return null;

    const gutterX = (bestStart + bestLen / 2) * binWidth;
    const gutterTol = Math.max(2, binWidth * 2);
    let leftChars = 0;
    let rightChars = 0;
    let leftLines = new Set();
    let rightLines = new Set();
    let minLeftY = Infinity;
    let maxLeftY = -Infinity;
    let minRightY = Infinity;
    let maxRightY = -Infinity;
    for (const it of bodyItems) {
      const center = (it.x + it.right) / 2;
      const yBucket = Math.round(it.y / Math.max(4, bodyFontSize));
      if (it.x < gutterX && it.right <= gutterX + gutterTol) {
        leftChars += it.text.trim().length;
        leftLines.add(yBucket);
        if (it.y < minLeftY) minLeftY = it.y;
        if (it.y > maxLeftY) maxLeftY = it.y;
      } else if (it.right > gutterX && it.x >= gutterX - gutterTol) {
        rightChars += it.text.trim().length;
        rightLines.add(yBucket);
        if (it.y < minRightY) minRightY = it.y;
        if (it.y > maxRightY) maxRightY = it.y;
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
    const verticalOverlap = Math.min(maxLeftY, maxRightY) - Math.max(minLeftY, minRightY);
    if (verticalOverlap < bodyFontSize * 2) return null;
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
        // Use 0.50 * max fontSize so raised superscripts (e.g. 6-8pt markers
        // raised ~4pt above an 8.5-11pt baseline) attach to their line instead
        // of floating onto a separate line ahead of it (000111).
        const tol = Math.max(2, 0.5 * Math.max(item.fontSize, g.fontSize));
        if (Math.abs(item.y - g.y) <= tol) {
          target = g;
          break;
        }
        if (item.y - g.y > tol * 2) break;
      }
      const weight = item.fontSize * Math.max(1, item.text.trim().length);
      if (!target) {
        groups.push({ y: item.y, weight, fontSize: item.fontSize, items: [item] });
      } else {
        target.items.push(item);
        const totalWeight = target.weight + weight;
        target.y = (target.y * target.weight + item.y * weight) / totalWeight;
        target.weight = totalWeight;
        target.fontSize = Math.max(target.fontSize, item.fontSize);
      }
    }

    groups.sort((a, b) => a.y - b.y);
    const lines = [];
    for (const g of groups) {
      g.items.sort((a, b) => a.x - b.x);
      // Measure the line's dominant baseline and font size from its full-size
      // runs so raised superscript affiliation/footnote markers can be skipped
      // without disturbing math exponents (000111).
      let domSizeSum = 0;
      let domYSum = 0;
      let domWeight = 0;
      for (const it of g.items) {
        if (it.fontSize < g.fontSize * 0.85) continue;
        const w = Math.max(1, it.text.trim().length);
        domSizeSum += it.fontSize * w;
        domYSum += it.y * w;
        domWeight += w;
      }
      const dominantFontSize = domWeight ? domSizeSum / domWeight : g.fontSize;
      const dominantY = domWeight ? domYSum / domWeight : g.y;

      const runs = [];
      let text = "";
      let prev = null;
      let hadLeadingSuperscript = false;
      let skippedSincePrev = false;
      let hasWideGap = false;
      let boldChars = 0;
      let totalChars = 0;
      let minX = Infinity;
      let maxRight = -Infinity;
      let weightedSize = 0;
      let maxItemSize = 0;

      for (let idx = 0; idx < g.items.length; idx++) {
        const it = g.items[idx];
        const next = g.items[idx + 1] || null;
        if (isSuperscriptMarker(it, prev, next, dominantY, dominantFontSize)) {
          if (!prev) hadLeadingSuperscript = true;
          else skippedSincePrev = true;
          continue;
        }
        const pieceText = it.text.replace(/\s+/g, " ").trim();
        if (!pieceText) continue;
        const trimmedLen = pieceText.length;
        totalChars += trimmedLen;
        weightedSize += it.fontSize * trimmedLen;
        if (it.fontSize > maxItemSize) maxItemSize = it.fontSize;
        if (it.bold) boldChars += trimmedLen;
        if (it.x < minX) minX = it.x;
        if (it.right > maxRight) maxRight = it.right;

        if (!prev) {
          text = pieceText;
        } else {
          const gap = it.x - prev.right;
          const avgSize = (prev.fontSize + it.fontSize) / 2;
          const prevTail = text.trimEnd();
          const hadExplicitSpace = /\s$/.test(prev.text) || /^\s/.test(it.text);
          // Wide horizontal whitespace between distinct title-cased items on a
          // single line (e.g. multiple authors or affiliations in a paper header)
          // becomes a comma pause so TTS does not run names together (000116).
          const isWideItemGap =
            gap > avgSize * 1.4 &&
            /[a-zA-Z]{2,}$/.test(prevTail) &&
            /^[A-Z][a-zA-Z]/.test(pieceText);
          let sep = "";
          if (isWideItemGap) {
            hasWideGap = true;
            sep = ", ";
          } else {
            const punctAfterSuperscript = skippedSincePrev && /^[,.;:!?)\]]/.test(pieceText);
            const needsSpace =
              !punctAfterSuperscript &&
              (hadExplicitSpace ||
                (gap > avgSize * 0.16 && !(/^[,.;:!?)\]]/.test(pieceText) && gap < avgSize * 0.35)));
            sep = needsSpace ? " " : "";
          }
          runs[runs.length - 1].joiner = sep;
          text += sep + pieceText;
        }
        runs.push({
          text: pieceText,
          joiner: "",
          x: it.x,
          right: it.right,
          fontSize: it.fontSize,
          bold: it.bold,
        });
        prev = it;
        skippedSincePrev = false;
      }

      const cleaned = text.trim();
      if (!cleaned) continue;
      lines.push({
        text: cleaned,
        x: minX,
        right: maxRight,
        y: dominantY,
        fontSize: totalChars ? weightedSize / totalChars : dominantFontSize,
        maxFontSize: maxItemSize || dominantFontSize,
        bold: totalChars > 0 && boldChars / totalChars >= 0.7,
        leadingSuperscript: hadLeadingSuperscript,
        hasWideGap,
        regionId,
        topRatio: pageHeight ? dominantY / pageHeight : 0.5,
        runs,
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

    const crossTol = Math.max(2, pageWidth * 0.005);
    const crossing = [];
    for (const it of items) {
      if (it.right > gutterX + crossTol && it.x < gutterX - crossTol) {
        crossing.push(it);
      }
    }

    // Any item sharing a visual line with a gutter-crossing item (e.g. left
    // and right authors on a centered multi-author row) belongs to that same
    // spanning line rather than fragmenting across left/span/right (000111).
    const onSpanningLine = (it) =>
      crossing.some((c) => Math.abs(it.y - c.y) <= Math.max(2, 0.45 * Math.max(it.fontSize, c.fontSize)));

    const spanning = [];
    const left = [];
    const right = [];
    for (const it of items) {
      if ((it.right > gutterX + crossTol && it.x < gutterX - crossTol) || onSpanningLine(it)) {
        spanning.push(it);
      } else if (it.x < gutterX && (it.x + it.right) / 2 < gutterX) {
        left.push(it);
      } else {
        right.push(it);
      }
    }

    const spanLines = assembleLines(spanning, pageHeight, "span");
    const bands = [];
    let prevY = -Infinity;
    let bandIdx = 0;

    for (const sLine of spanLines) {
      const bandLeft = left.filter((it) => it.y > prevY && it.y < sLine.y - 2);
      const bandRight = right.filter((it) => it.y > prevY && it.y < sLine.y - 2);
      if (bandLeft.length || bandRight.length) {
        if (bandLeft.length) bands.push(...assembleLines(bandLeft, pageHeight, `b${bandIdx}-left`));
        if (bandRight.length) bands.push(...assembleLines(bandRight, pageHeight, `b${bandIdx}-right`));
        bandIdx++;
      }
      bands.push({ ...sLine, regionId: `b${bandIdx}-span` });
      prevY = sLine.y + 2;
    }

    const tailLeft = left.filter((it) => it.y > prevY);
    const tailRight = right.filter((it) => it.y > prevY);
    if (tailLeft.length) bands.push(...assembleLines(tailLeft, pageHeight, `b${bandIdx + 1}-left`));
    if (tailRight.length) bands.push(...assembleLines(tailRight, pageHeight, `b${bandIdx + 1}-right`));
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

  function joinLinePair(prevText, nextText) {
    if (!prevText) return { prev: "", joiner: "", joined: nextText };
    if (!nextText) return { prev: prevText, joiner: "", joined: prevText };
    // Soft hyphen is always an explicit line-break hyphen.
    if (prevText.endsWith("\u00AD")) {
      const prev = prevText.slice(0, -1);
      return { prev, joiner: "", joined: prev + nextText };
    }
    const hyphenMatch = /([a-zA-Z]+)-$/.exec(prevText);
    if (hyphenMatch && /^[a-z]/.test(nextText)) {
      const stem = hyphenMatch[1].toLowerCase();
      if (!KEPT_HYPHEN_PREFIXES.has(stem)) {
        const prev = prevText.slice(0, -1);
        return { prev, joiner: "", joined: prev + nextText };
      }
      return { prev: prevText, joiner: "", joined: prevText + nextText };
    }
    return { prev: prevText, joiner: " ", joined: `${prevText} ${nextText}` };
  }

  function joinWrappedLines(prevText, nextText) {
    return joinLinePair(prevText, nextText).joined;
  }

  const CAPTION_START_RE = /^(?:figure|fig\.|table|tab\.|algorithm|listing)\s+\d+/i;
  const CAPTION_LABEL_RE = /^(?:figure|fig\.|table|tab\.|algorithm|listing)\s+\d+[a-z]?\s*[:.—–-]/i;
  const FIGURE_CAPTION_RE = /^(?:figure|fig\.)\s+\d+[a-z]?\s*[:.—–-]/i;
  const SUBFIGURE_LABEL_RE = /^(?:\([a-z0-9]{1,2}\)|[a-z]\))\s+\S/i;
  const ABBREV_END_RE =
    /(?:et al|e\.g|i\.e|vs|cf|etc|fig|figs|sec|eq|eqs|ref|refs|no|vol|pp|dr|mr|mrs|ms|prof)\.$/i;
  const METADATA_LABEL_RE = /^(?:index terms|keywords|correspondence)\b/i;
  const NUMERIC_CELL_RE = /^[<>≤≥±~≈+-]?\d+(?:[.,:/−–-]\d+)*(?:%|d|x|k|m|b)?$|^[–—-]$/i;
  const PLAIN_WORD_RE = /^[a-zA-Z]{2,}[.,;:!?]?$/;

  function countWideGaps(line) {
    const runs = line?.runs || [];
    let gaps = 0;
    for (let i = 1; i < runs.length; i++) {
      const prev = runs[i - 1];
      const cur = runs[i];
      const avgSize =
        ((prev.fontSize || line.fontSize || 10) + (cur.fontSize || line.fontSize || 10)) / 2;
      if (cur.x - prev.right > avgSize * 1.15) gaps++;
    }
    return gaps;
  }

  function weightedBlockFontSize(lines, fallback) {
    let sizeSum = 0;
    let charSum = 0;
    for (const l of lines || []) {
      const w = Math.max(1, (l.text || "").length);
      sizeSum += (l.fontSize || fallback) * w;
      charSum += w;
    }
    return charSum ? sizeSum / charSum : fallback;
  }

  // Identifies diagram boxes, subfigure labels ("(a) Human-in-the-Loop"),
  // multi-column node descriptions, and arrow/legend labels sitting directly
  // above a "Fig. N." / "Figure N." caption so vector figure internals stay
  // visible on the PDF canvas without garbling speech, while the caption
  // itself and any normal prose above the figure remain spoken.
  function isFigureGraphicBlock(block, bodyFontSize, regionBounds) {
    if (!block) return false;
    if (block.skipSpeech) return true;
    const text = (block.text || "").trim();
    if (!text) return true;
    if (CAPTION_START_RE.test(text)) return false;

    const lines = block.lines || [];
    const avgFontSize = weightedBlockFontSize(lines, bodyFontSize);

    // Never swallow real section headings above a figure.
    if (block.type === "heading") {
      if (
        STANDARD_HEADING_RE.test(text) ||
        NUMBERED_SECTION_RE.test(text) ||
        (bodyFontSize > 0 && avgFontSize >= bodyFontSize * 1.18)
      ) {
        return false;
      }
      return !TERMINAL_PUNCT_RE.test(text);
    }

    // Subfigure panel labels like "(a) Human-in-the-Loop" or "(b) Software Factory".
    if (SUBFIGURE_LABEL_RE.test(text) && !/[.,;!?]$/.test(text) && text.length <= 100) {
      return true;
    }

    let totalWideGaps = 0;
    let wideGapLines = 0;
    let maxLineWideGaps = 0;
    for (const l of lines) {
      const g = countWideGaps(l);
      totalWideGaps += g;
      if (g > 0) wideGapLines++;
      if (g > maxLineWideGaps) maxLineWideGaps = g;
    }

    const hasTerminalPunct = TERMINAL_PUNCT_RE.test(text);
    const hasMidSentencePeriod = /[a-zA-Z]{2,}[.!?]\s+[A-Z]/.test(text);
    const colWidth = regionBounds ? regionBounds.right - regionBounds.left : 0;

    // Multi-box / multi-column diagram rows ("Backlog  To do  In progress  Done"
    // and aligned sub-box descriptions) have wide horizontal gaps between items.
    if (maxLineWideGaps >= 2 || (wideGapLines >= 2 && !hasMidSentencePeriod)) {
      return true;
    }

    // Smaller-than-body diagram annotations, arrow labels ("monitoring: errors
    // become new tasks"), or legend entries without multi-sentence prose.
    if (
      bodyFontSize > 0 &&
      avgFontSize <= bodyFontSize * 0.89 &&
      !hasMidSentencePeriod &&
      (!hasTerminalPunct || lines.length <= 2 || totalWideGaps >= 1)
    ) {
      return true;
    }

    // Normal body-sized prose (a complete sentence, or a multi-line paragraph
    // filling the column without diagram gaps) stops the walk above a figure.
    if (bodyFontSize > 0 && avgFontSize >= bodyFontSize * 0.9 && totalWideGaps === 0) {
      if (hasTerminalPunct || hasMidSentencePeriod) return false;
      if (lines.length >= 2 && colWidth > bodyFontSize * 10) {
        const wideLines = lines.filter((l) => l.right - l.x >= colWidth * 0.72).length;
        if (wideLines >= Math.max(1, lines.length - 1)) return false;
      }
    }

    // Short non-sentence fragments, single-gap label rows, or narrow stacked
    // diagram labels right above a figure caption.
    if (!hasTerminalPunct && !hasMidSentencePeriod) {
      if (totalWideGaps >= 1 || lines.length === 1) return true;
      if (colWidth > bodyFontSize * 10) {
        const maxFill = Math.max(...lines.map((l) => (l.right - l.x) / colWidth));
        if (maxFill < 0.68) return true;
      }
    }

    return false;
  }

  function markFigureGraphicBlocks(blocks, regionMeta, bounds, bodyFontSize) {
    for (let i = 0; i < blocks.length; i++) {
      if (!FIGURE_CAPTION_RE.test(blocks[i].text)) continue;
      const captionMeta = regionMeta[i];
      const captionTopY = blocks[i].lines?.[0]?.y ?? Infinity;
      const spanMatch = /^b(\d+)-span$/.exec(captionMeta.startRegion || "");

      const walkBack = (allowedRegion) => {
        let sawAny = false;
        let stopped = false;
        for (let j = i - 1; j >= 0; j--) {
          if (regionMeta[j].endRegion !== allowedRegion) continue;
          const lastY = blocks[j].lines?.[blocks[j].lines.length - 1]?.y ?? Infinity;
          if (lastY >= captionTopY) continue;
          sawAny = true;
          if (isFigureGraphicBlock(blocks[j], bodyFontSize, bounds.get(allowedRegion))) {
            blocks[j].skipSpeech = true;
          } else {
            stopped = true;
            break;
          }
        }
        return { sawAny, stopped };
      };

      if (spanMatch) {
        const bandNum = Number(spanMatch[1]);
        const cur = walkBack(captionMeta.startRegion);
        if (!cur.stopped) {
          for (let b = bandNum - 1; b >= 0; b--) {
            const leftRes = walkBack(`b${b}-left`);
            const rightRes = walkBack(`b${b}-right`);
            if (leftRes.stopped || rightRes.stopped) break;
            const prevSpan = walkBack(`b${b}-span`);
            if (prevSpan.stopped) break;
          }
        }
      } else {
        walkBack(captionMeta.startRegion);
      }
    }
  }

  // Identifies chart axis ticks, tiny plot annotations, and dense numeric table
  // dumps that should remain visible on the PDF canvas without being read aloud
  // digit-by-digit (000113).
  function isNonProseDataBlock(block, bodyFontSize) {
    if (!block || block.type === "heading") return false;
    const text = (block.text || "").trim();
    if (!text) return false;
    if (CAPTION_START_RE.test(text)) return false;

    const tokens = text.split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;

    const numericCount = tokens.filter((tok) => NUMERIC_CELL_RE.test(tok)).length;
    const numericRatio = numericCount / tokens.length;

    // Dense numeric tables (e.g. benchmark result matrices with dozens of decimals).
    if (tokens.length >= 10 && numericCount >= 8 && numericRatio >= 0.5) {
      return true;
    }
    if (tokens.length >= 8 && numericCount >= 6 && numericRatio >= 0.55 && !TERMINAL_PUNCT_RE.test(text)) {
      return true;
    }

    // Tiny chart/figure annotations (font significantly smaller than body prose)
    // that lack a real multi-word prose run.
    const lines = block.lines || [];
    if (lines.length && bodyFontSize > 0) {
      let sizeSum = 0;
      let charSum = 0;
      for (const l of lines) {
        const w = Math.max(1, (l.text || "").length);
        sizeSum += (l.fontSize || bodyFontSize) * w;
        charSum += w;
      }
      const avgFontSize = charSum ? sizeSum / charSum : bodyFontSize;
      if (avgFontSize < bodyFontSize * 0.78) {
        let maxWordRun = 0;
        let run = 0;
        let plainWords = 0;
        for (const tok of tokens) {
          if (PLAIN_WORD_RE.test(tok)) {
            plainWords++;
            run++;
            if (run > maxWordRun) maxWordRun = run;
          } else {
            run = 0;
          }
        }
        const plainRatio = plainWords / tokens.length;
        if (maxWordRun < 5 || plainRatio < 0.55) {
          return true;
        }
      }
    }

    return false;
  }

  // Standalone academic headings and numbered section headings that LaTeX
  // embeds under opaque font names (e.g. g_d0_f1) lacking "Bold" (000116).
  const STANDARD_HEADING_RE =
    /^(?:abstract|introduction|background|related work|methodology|methods?|experiments?|experimental setup|evaluation|results|discussion|limitations|ethics statement|broader impact|conclusions?|future work|acknowledgm?ents?|references|bibliography|appendix(?:\s+[A-Z0-9.]+)?)$/i;
  const NUMBERED_SECTION_RE =
    /^(?:\d+(?:\.\d+)*|[A-Z]\.(?:\d+)?|(?:I|II|III|IV|V|VI|VII|VIII|IX|X|XI|XII)\.)\s+[A-Z]/;

  function isHeadingLine(line, prevLine, bodyFontSize, medianGap) {
    if (line.text.length > 140) return false;
    if (/[,;]$/.test(line.text)) return false;
    // Larger typography (including numbered headings like "1. Introduction")
    // is always a heading, not a list item.
    if (line.fontSize >= bodyFontSize * 1.18) return true;
    const separatedAbove =
      !prevLine ||
      prevLine.regionId !== line.regionId ||
      line.y - prevLine.y >= Math.max(line.fontSize * 1.3, medianGap * 1.15);
    const headingSize = Math.max(line.fontSize, line.maxFontSize || 0);
    if (
      !TERMINAL_PUNCT_RE.test(line.text) &&
      headingSize >= bodyFontSize * 0.96 &&
      (separatedAbove || line.fontSize >= bodyFontSize * 1.05)
    ) {
      if (STANDARD_HEADING_RE.test(line.text)) return true;
      if (line.text.length <= 80 && NUMBERED_SECTION_RE.test(line.text)) return true;
    }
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

  function isCenteredHeaderLine(line, pageWidth) {
    if (!line || !(pageWidth > 0) || line.topRatio >= 0.45) return false;
    const width = line.right - line.x;
    const center = (line.x + line.right) / 2;
    return (
      Math.abs(center - pageWidth / 2) <= pageWidth * 0.08 &&
      line.x >= pageWidth * 0.12 &&
      pageWidth - line.right >= pageWidth * 0.12 &&
      width <= pageWidth * 0.76
    );
  }

  function computeRegionBounds(lines) {
    const bounds = new Map();
    for (const line of lines) {
      const b = bounds.get(line.regionId) || { left: Infinity, right: -Infinity };
      if (line.x < b.left) b.left = line.x;
      if (line.right > b.right) b.right = line.right;
      bounds.set(line.regionId, b);
    }
    return bounds;
  }

  function isFloatBlock(block) {
    if (!block) return false;
    return Boolean(block.skipSpeech || CAPTION_LABEL_RE.test(block.text || ""));
  }

  function isMidSentenceContinuation(prevBlock, nextBlock, prevBounds, nextBounds, bodyFontSize) {
    if (!prevBlock || !nextBlock) return false;
    if (
      (prevBlock.type !== "paragraph" && prevBlock.type !== "listitem") ||
      nextBlock.type !== "paragraph" ||
      prevBlock.skipSpeech ||
      nextBlock.skipSpeech
    ) {
      return false;
    }
    if (CAPTION_LABEL_RE.test(nextBlock.text)) return false;
    if (METADATA_LABEL_RE.test(prevBlock.text)) return false;

    const prevLast = prevBlock.lines?.[prevBlock.lines.length - 1];
    const nextFirst = nextBlock.lines?.[0];
    if (!prevLast || !nextFirst) return false;

    const maxFs = Math.max(prevLast.fontSize || 0, nextFirst.fontSize || 0);
    if (maxFs > 0 && Math.abs(prevLast.fontSize - nextFirst.fontSize) > maxFs * 0.08) {
      return false;
    }

    const nextColWidth = nextBounds ? nextBounds.right - nextBounds.left : 0;
    if (
      nextColWidth > bodyFontSize * 15 &&
      nextFirst.x - nextBounds.left > bodyFontSize * 1.1 &&
      !/^[a-z,;)\]]/.test(nextBlock.text)
    ) {
      return false;
    }

    const endsMidSentence =
      !TERMINAL_PUNCT_RE.test(prevBlock.text) ||
      (ABBREV_END_RE.test(prevBlock.text) && /^[a-z0-9]/.test(nextBlock.text));
    if (!endsMidSentence) return false;

    const prevColWidth = prevBounds ? prevBounds.right - prevBounds.left : 0;
    const prevLineFills =
      prevColWidth > 0 && prevLast.right - prevBounds.left >= prevColWidth * 0.55;
    const hyphenWrap =
      /([a-zA-Z]-|\u00AD)$/.test(prevBlock.text) && /^[a-z]/.test(nextBlock.text);
    return (
      prevBlock.lines.length >= 2 ||
      prevLineFills ||
      hyphenWrap ||
      /^[a-z,;)\]]/.test(nextBlock.text)
    );
  }

  function mergeContinuationBlock(prevBlock, nextBlock) {
    const prevEntry = prevBlock.lines[prevBlock.lines.length - 1];
    const firstNextLine = nextBlock.lines[0];
    const { prev, joiner } = joinLinePair(prevEntry.text, firstNextLine.text);
    if (prevEntry.runs?.length) {
      const lastRun = prevEntry.runs[prevEntry.runs.length - 1];
      const trimLen = prevEntry.text.length - prev.length;
      if (trimLen > 0 && lastRun.text.length >= trimLen) {
        lastRun.text = lastRun.text.slice(0, -trimLen);
      }
      lastRun.joiner = joiner;
    }
    prevEntry.text = prev;
    prevEntry.joiner = joiner;
    prevBlock.lines.push(...nextBlock.lines);
    prevBlock.text = joinWrappedLines(prevBlock.text, nextBlock.text);
  }

  function buildPageBlocks(lines, bodyFontSize, medianGap, pageWidth = 0, blockRegions = null) {
    if (!lines.length) return [];

    // Estimate left/right bounds per region so short lines and indented starts
    // signal paragraph boundaries accurately.
    const bounds = computeRegionBounds(lines);

    const blocks = [];
    const footnotes = [];
    const regionMeta = [];
    let current = null;
    let prev = null;
    let inFootnoteRegion = null; // regionId where bottom-of-column footnote(s) started

    const makeLineEntry = (line) => ({
      text: line.text,
      joiner: "",
      x: line.x,
      right: line.right,
      y: line.y,
      fontSize: line.fontSize,
      runs: (line.runs || []).map((r) => ({ ...r })),
    });

    const appendLineToCurrent = (line) => {
      const prevEntry = current.lines[current.lines.length - 1];
      const { prev, joiner } = joinLinePair(prevEntry.text, line.text);
      if (prevEntry.runs?.length) {
        const lastRun = prevEntry.runs[prevEntry.runs.length - 1];
        const trimLen = prevEntry.text.length - prev.length;
        if (trimLen > 0 && lastRun.text.length >= trimLen) {
          lastRun.text = lastRun.text.slice(0, -trimLen);
        }
        lastRun.joiner = joiner;
      }
      prevEntry.text = prev;
      prevEntry.joiner = joiner;
      current.lines.push(makeLineEntry(line));
      current.text = joinWrappedLines(current.text, line.text);
      current.endRegion = line.regionId;
    };

    const flush = () => {
      if (current && current.text.trim()) {
        const block = {
          type: current.type,
          ...(current.level ? { level: current.level } : {}),
          text: current.text.trim(),
          lines: current.lines,
        };
        if (isNonProseDataBlock(block, bodyFontSize)) {
          block.skipSpeech = true;
        }
        if (current.footnote) {
          footnotes.push(block);
        } else {
          blocks.push(block);
          regionMeta.push({ startRegion: current.startRegion, endRegion: current.endRegion });
        }
      }
      current = null;
    };

    for (const line of lines) {
      const sameRegion = prev && prev.regionId === line.regionId;
      if (!sameRegion) inFootnoteRegion = null;
      const gap = sameRegion ? line.y - prev.y : Infinity;
      const normalGapLimit = Math.max(line.fontSize * 1.65, medianGap * 1.42);
      const isSmallFootnoteLine =
        line.topRatio >= 0.7 && line.fontSize <= bodyFontSize * 0.92;
      const startsFootnote = Boolean(line.leadingSuperscript && isSmallFootnoteLine);
      if (startsFootnote) inFootnoteRegion = line.regionId;
      const isFootnoteLine =
        startsFootnote || (inFootnoteRegion === line.regionId && isSmallFootnoteLine);

      const heading = !isFootnoteLine && isHeadingLine(line, prev, bodyFontSize, medianGap);
      const listItem = !heading && !isFootnoteLine && LIST_MARKER_RE.test(line.text);
      const regionBounds = bounds.get(line.regionId);
      const colWidth = regionBounds ? regionBounds.right - regionBounds.left : 0;

      if (heading) {
        const sameHeadingSize =
          prev &&
          Math.abs(line.fontSize - prev.fontSize) <= Math.max(line.fontSize, prev.fontSize) * 0.08;
        if (
          current &&
          current.type === "heading" &&
          sameRegion &&
          sameHeadingSize &&
          gap <= line.fontSize * 1.6
        ) {
          appendLineToCurrent(line);
        } else {
          // A smaller heading right below an h2 title is a subtitle; give it h3
          // so textkit's pendingHeadings keeps both as separate spoken chunks.
          // CVPR/IEEE/ACL paper titles are commonly ~1.4x body size (14pt on 10pt),
          // so use 1.35x for h2 instead of 1.5x to prevent author headings below
          // from popping the paper title as an orphan h3 (000119).
          let level = line.fontSize >= bodyFontSize * 1.35 ? 2 : 3;
          if (
            current &&
            current.type === "heading" &&
            current.level === 2 &&
            sameRegion &&
            !sameHeadingSize &&
            line.fontSize < prev.fontSize
          ) {
            level = 3;
          }
          flush();
          current = {
            type: "heading",
            level,
            text: line.text,
            lines: [makeLineEntry(line)],
            startRegion: line.regionId,
            endRegion: line.regionId,
          };
        }
        prev = line;
        continue;
      }

      if (listItem) {
        flush();
        current = {
          type: "listitem",
          text: line.text,
          lines: [makeLineEntry(line)],
          startRegion: line.regionId,
          endRegion: line.regionId,
        };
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
      // Centered short rows in a paper's top author/affiliation/correspondence
      // block should pause as separate blocks rather than running together
      // (keep very short rows attached so textkit's 20-char floor never drops
      // them, 000116).
      const centeredHeaderBreak =
        sameRegion &&
        current?.type === "paragraph" &&
        !prev.text.endsWith("-") &&
        isCenteredHeaderLine(prev, pageWidth) &&
        isCenteredHeaderLine(line, pageWidth) &&
        current.text.length > 20 &&
        line.text.length > 20 &&
        (prev.hasWideGap ||
          line.hasWideGap ||
          /^Correspondence:|^Equal contribution|^Preprint|@/i.test(line.text) ||
          prev.topRatio < 0.35);

      // A figure/table caption ("Fig. 1. ...", "Table 2: ...") must start its own
      // block so diagram/table labels immediately above it never merge into it.
      const startsCaption =
        CAPTION_LABEL_RE.test(line.text) &&
        (!prev ||
          !sameRegion ||
          TERMINAL_PUNCT_RE.test(prev.text) ||
          Math.abs(line.fontSize - prev.fontSize) > Math.max(line.fontSize, prev.fontSize) * 0.06 ||
          (colWidth > 0 && prev.right < regionBounds.right - bodyFontSize * 2) ||
          countWideGaps(prev) >= 1);

      const canContinue =
        current &&
        Boolean(current.footnote) === isFootnoteLine &&
        !startsFootnote &&
        !startsCaption &&
        (current.type === "paragraph" || current.type === "listitem" || current.type === "footnote") &&
        sameRegion &&
        gap >= -line.fontSize * 0.5 &&
        gap <= normalGapLimit &&
        !prevEndedShort &&
        !indentedNewPara &&
        !centeredHeaderBreak;

      if (canContinue) {
        appendLineToCurrent(line);
      } else {
        flush();
        current = {
          type: isFootnoteLine ? "footnote" : "paragraph",
          footnote: isFootnoteLine,
          text: line.text,
          lines: [makeLineEntry(line)],
          startRegion: line.regionId,
          endRegion: line.regionId,
        };
      }
      prev = line;
    }

    flush();

    // Flag diagram/figure graphic blocks sitting directly above "Fig. N." /
    // "Figure N." captions as skipSpeech while keeping the caption itself spoken.
    markFigureGraphicBlocks(blocks, regionMeta, bounds, bodyFontSize);

    // Merge mid-sentence continuations across a same-page 2-column break
    // (left column -> right column in the same vertical band). Footnotes are
    // already deferred below, and if the right column opens with a floated
    // figure/table ahead of the continuation, finish the paragraph first and
    // place the float immediately after it.
    const mergedBlocks = [];
    const mergedMeta = [];
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const meta = regionMeta[i];
      const prevBlock = mergedBlocks[mergedBlocks.length - 1];
      const prevMeta = mergedMeta[mergedMeta.length - 1];
      const leftMatch = prevMeta && /^(b\d+)-left$/.exec(prevMeta.endRegion || "");
      const rightRegion = leftMatch ? `${leftMatch[1]}-right` : null;
      if (rightRegion && meta.startRegion === rightRegion) {
        let floatEnd = i;
        while (
          floatEnd < blocks.length &&
          regionMeta[floatEnd].startRegion === rightRegion &&
          isFloatBlock(blocks[floatEnd])
        ) {
          floatEnd++;
        }
        if (
          floatEnd < blocks.length &&
          regionMeta[floatEnd].startRegion === rightRegion &&
          isMidSentenceContinuation(
            prevBlock,
            blocks[floatEnd],
            bounds.get(prevMeta.endRegion),
            bounds.get(regionMeta[floatEnd].startRegion),
            bodyFontSize
          )
        ) {
          mergeContinuationBlock(prevBlock, blocks[floatEnd]);
          prevMeta.endRegion = regionMeta[floatEnd].endRegion;
          for (let f = i; f < floatEnd; f++) {
            mergedBlocks.push(blocks[f]);
            mergedMeta.push({ ...regionMeta[f] });
          }
          i = floatEnd;
          continue;
        }
      }
      mergedBlocks.push(block);
      mergedMeta.push({ ...meta });
    }

    if (blockRegions) {
      for (let i = 0; i < mergedBlocks.length; i++) {
        blockRegions.set(mergedBlocks[i], mergedMeta[i]);
      }
    }

    // Defer bottom-of-column footnotes to the end of the page so left-column
    // prose flows uninterrupted into the right column (000111).
    return footnotes.length ? mergedBlocks.concat(footnotes) : mergedBlocks;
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

    const blockRegions = new WeakMap();
    const pageRegionBounds = cleanLinesPerPage.map((lines) => computeRegionBounds(lines));
    const pages = normalizedPerPage.map((p, idx) => ({
      pageNumber: p.pageNumber,
      width: p.width,
      height: p.height,
      blocks: buildPageBlocks(cleanLinesPerPage[idx], bodyFontSize, medianGap, p.width, blockRegions),
    }));

    // De-hyphenate a word split right across a page break (last non-footnote
    // paragraph of page N ends with "algo-", first paragraph of page N+1 starts "rithm"),
    // and mark mid-sentence cross-page continuations so the reader keeps one
    // uninterrupted sentence across the page boundary.
    for (let i = 0; i < pages.length - 1; i++) {
      let prevBlock = null;
      for (let k = pages[i].blocks.length - 1; k >= 0; k--) {
        if (pages[i].blocks[k].type !== "footnote") {
          prevBlock = pages[i].blocks[k];
          break;
        }
      }
      if (!prevBlock) continue;

      // If page i+1 opens with a top float (skipped diagram/table blocks and/or
      // a "Fig. N." / "Table N:" caption) ahead of a mid-sentence continuation
      // of page i's closing paragraph, defer the float until right after that
      // paragraph finishes so the sentence reads uninterrupted.
      const nextBlocks = pages[i + 1].blocks;
      let floatEnd = 0;
      while (floatEnd < nextBlocks.length && isFloatBlock(nextBlocks[floatEnd])) {
        floatEnd++;
      }
      if (floatEnd > 0 && floatEnd < nextBlocks.length) {
        const prevMeta = blockRegions.get(prevBlock);
        const contMeta = blockRegions.get(nextBlocks[floatEnd]);
        const prevBounds = prevMeta ? pageRegionBounds[i].get(prevMeta.endRegion) : null;
        const contBounds = contMeta ? pageRegionBounds[i + 1].get(contMeta.startRegion) : null;
        if (isMidSentenceContinuation(prevBlock, nextBlocks[floatEnd], prevBounds, contBounds, bodyFontSize)) {
          const contBlock = nextBlocks.splice(floatEnd, 1)[0];
          nextBlocks.unshift(contBlock);
        }
      }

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
        if (prevBlock.lines?.length) {
          const lastLine = prevBlock.lines[prevBlock.lines.length - 1];
          lastLine.text = joinWrappedLines(lastLine.text, tail);
          if (lastLine.runs?.length) {
            const lastRun = lastLine.runs[lastLine.runs.length - 1];
            lastRun.text = joinWrappedLines(lastRun.text, tail);
          }
        }
        if (rest) {
          nextBlock.text = rest;
          if (nextBlock.lines?.length) {
            const firstLine = nextBlock.lines[0];
            if (firstLine.text.startsWith(tail)) {
              const trimmed = firstLine.text.slice(tail.length).replace(/^\s+/, "");
              if (trimmed) {
                const stripCount = firstLine.text.length - trimmed.length;
                firstLine.text = trimmed;
                if (firstLine.runs?.length) {
                  let leftToStrip = stripCount;
                  while (leftToStrip > 0 && firstLine.runs.length) {
                    const r = firstLine.runs[0];
                    const fullLen = r.text.length + r.joiner.length;
                    if (leftToStrip >= fullLen) {
                      leftToStrip -= fullLen;
                      firstLine.runs.shift();
                    } else if (leftToStrip < r.text.length) {
                      const ratio = leftToStrip / Math.max(1, r.text.length);
                      r.x += (r.right - r.x) * ratio;
                      r.text = r.text.slice(leftToStrip);
                      leftToStrip = 0;
                    } else {
                      const joinStrip = leftToStrip - r.text.length;
                      r.text = "";
                      r.joiner = r.joiner.slice(joinStrip);
                      leftToStrip = 0;
                      if (!r.joiner) firstLine.runs.shift();
                    }
                  }
                }
              } else {
                nextBlock.lines.shift();
              }
            }
          }
        } else {
          pages[i + 1].blocks.shift();
        }
      }

      const nextAfter = pages[i + 1].blocks[0];
      if (prevBlock && nextAfter) {
        const prevMeta = blockRegions.get(prevBlock);
        const nextMeta = blockRegions.get(nextAfter);
        const prevBounds = prevMeta ? pageRegionBounds[i].get(prevMeta.endRegion) : null;
        const nextBounds = nextMeta ? pageRegionBounds[i + 1].get(nextMeta.startRegion) : null;
        if (isMidSentenceContinuation(prevBlock, nextAfter, prevBounds, nextBounds, bodyFontSize)) {
          prevBlock.continuesNext = true;
          nextAfter.continuedFromPrev = true;
        }
      }
    }

    const firstHeading = pages[0]?.blocks.find((b) => b.type === "heading")?.text;
    const totalChars = pages.reduce(
      (sum, p) => sum + p.blocks.reduce((s, b) => s + (b.skipSpeech ? 0 : b.text.length), 0),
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
    isNonProseDataBlock,
    isFigureGraphicBlock,
  };

  root.ReadAloudPdf = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : self);
