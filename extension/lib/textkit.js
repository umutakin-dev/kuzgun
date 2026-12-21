// Turning a document into readable chunks, and mapping those chunks back to the
// DOM so a word can be highlighted where it appears.
//
// Kept separate from content.js because this is where the subtle bugs live —
// whitespace collapsing that has to match on both sides, chunk-to-paragraph
// indices, URL handling that must not break the exact-substring property
// highlighting depends on. content.js is extension plumbing; this is testable
// logic, and it is tested in tests/textkit.test.js.
//
// Loaded as a plain script in the extension (defining a global) and as a module
// in Node. No imports either way.
const ReadAloudText = (() => {
  "use strict";

  // ─── Paragraphs ───────────────────────────────────────────────────────────
  // Paragraphs come from the page's structure rather than from newlines in
  // flattened text. Whether flattened text carries a newline where a paragraph
  // ended is a property of the source markup, not of the document: on Hacker
  // News it carries almost none, and a whole comment thread collapsed into two
  // "paragraphs".
  //
  // Shorter than this, a block has to end like a sentence to be read ("Agreed."
  // is a reply; "Share" is a button label).
  const MIN_PARAGRAPH_CHARS = 20;

  // ─── Citation markers ─────────────────────────────────────────────────────
  // Wikipedia's "[7]" and "[citation needed]", and a blog's footnote "¹" link,
  // are spoken mid-sentence as "seven" and break it in two (000047). They are
  // recognised by shape, not class names, so the rule holds on any site.
  //
  // Dropping one is safe for highlighting only because it is dropped on both
  // sides — from the extracted text and from the text index — by the one rule
  // below (skipped()), so a chunk is still an exact run of the indexed text.
  const BRACKETED = /^\[[^[\]]{1,40}\]$/;
  const MAX_FOOTNOTE_LABEL = 4;

  function isCitationMarker(element) {
    if (element.tagName !== "SUP") return false;
    const text = element.textContent.replace(/\s+/g, " ").trim();
    if (!text) return false;
    if (BRACKETED.test(text)) return true;
    // An unbracketed footnote is a short superscript made only of links into
    // the page itself. A bare "2" with no link is an exponent and is read.
    const links = element.querySelectorAll("a");
    return (
      links.length > 0 &&
      text.length <= MAX_FOOTNOTE_LABEL &&
      [...links].every((a) => (a.getAttribute("href") || "").startsWith("#"))
    );
  }

  // ─── What is not read ─────────────────────────────────────────────────────
  // Our own rules on the live page (000058), in place of Readability: it
  // rebuilt the article as new HTML and its clutter rules dropped short blocks
  // under link-heavy headers, 67 of 291 comments on one Hacker News thread.
  //
  // One predicate, used by extraction and by the text index alike, decides
  // what is skipped. Whatever one side drops the other drops too, so every
  // extracted paragraph is an exact run of the indexed text.

  // Never text a reader means to hear.
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "TITLE", "SVG", "CANVAS",
    "IFRAME", "OBJECT", "EMBED", "VIDEO", "AUDIO", "MAP", "MATH",
    // Page furniture, by what the markup says it is.
    "NAV", "ASIDE", "FORM", "BUTTON", "SELECT", "OPTION", "INPUT", "TEXTAREA",
    "LABEL", "DIALOG", "MENU",
  ]);

  const SKIP_ROLES = new Set([
    "navigation", "banner", "contentinfo", "complementary", "search", "menu",
    "menubar", "toolbar", "dialog", "alertdialog", "tablist", "button",
    "tooltip", "status",
  ]);

  // An inline "[edit]" or "[–]": brackets around nothing but links. Always
  // interface, never prose. A <sup> is left to the citation rule instead, so
  // "Read citation markers" keeps deciding those.
  const INLINE_CONTROLS = new Set(["SPAN", "SMALL", "B", "I", "EM", "STRONG", "FONT"]);

  function isBracketedControl(element) {
    // Only a small inline element can be one. Checked first, because reading
    // textContent of every container on a deeply nested page (Hacker News is
    // tables inside tables) repeats the whole page's text dozens of times.
    if (!INLINE_CONTROLS.has(element.tagName) || element.childElementCount > 4) return false;
    const text = element.textContent.replace(/\s+/g, " ").trim();
    if (!BRACKETED.test(text)) return false;
    const links = [...element.querySelectorAll("a")];
    if (!links.length) return false;
    const linked = links.reduce((n, a) => n + a.textContent.trim().length, 0);
    return linked >= text.length - 2;
  }

  const SR_ONLY_CLASS = /(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text)(?:\s|$)/i;

  function isHidden(element) {
    if (element.hidden || element.getAttribute("aria-hidden") === "true") return true;
    // Screen-reader-only navigation headings (e.g. "Repository navigation",
    // "Folders and files") are invisible on screen and clip to a 1x1 box
    // (000093). Skip standard utility classes in both browsers and jsdom.
    if (SR_ONLY_CLASS.test(element.getAttribute("class") || "")) return true;
    if (typeof element.checkVisibility === "function") {
      if (element.checkVisibility({ visibilityProperty: true })) {
        // Also catch CSS-module visually-hidden classes (like GitHub Primer's
        // InternalVisuallyHidden) that stay visibility:visible in a 1x1 clip box.
        if (typeof element.getBoundingClientRect === "function") {
          const rect = element.getBoundingClientRect();
          if (rect.width <= 1 && rect.height <= 1) {
            const computed = element.ownerDocument?.defaultView?.getComputedStyle?.(element);
            if (
              computed &&
              computed.overflow === "hidden" &&
              ((computed.clip && computed.clip !== "auto") ||
                (computed.clipPath && computed.clipPath !== "none"))
            ) {
              return true;
            }
          }
        }
        return false;
      }
      // An element with `display: contents` generates no CSS box, so
      // checkVisibility() returns false even though its children are rendered
      // (MDN lays out <main class="layout__content"> this way, 000087). Only
      // skip it when its own visibility hides the subtree; an ancestor with
      // display:none is still caught by skipped()'s parent walk.
      const computed = element.ownerDocument?.defaultView?.getComputedStyle?.(element);
      if (computed?.display === "contents") {
        return computed.visibility === "hidden" || computed.visibility === "collapse";
      }
      return true;
    }
    // jsdom, in the tests: no layout, so only what the style attribute says.
    const style = element.getAttribute("style") || "";
    return /display\s*:\s*none|visibility\s*:\s*hidden/i.test(style);
  }

  const DATA_TABLE =
    ":scope > caption, :scope > thead, :scope > tr > th, :scope > tbody > tr > th";
  const CODE_PRE_CLASS = /(?:^|\s)(?:brush:|language-|hljs(?:\s|$))/i;
  const CODE_WRAPPER_CLASS = /(?:^|\s)(?:highlight|codehilite|sourceCode)(?:\s|$)/i;
  // MediaWiki editorial maintenance banners ("This article may be affected by
  // a current event... Learn how and when to remove this message", 000098) and
  // article stub boxes ("This article about ... is a stub", 000107).
  const WIKI_MBOX_CLASS = /(?:^|\s)(?:ambox|asbox|ombox|cmbox|tmbox|fmbox|xambox)(?:\s|$)/i;
  // Legacy MediaWiki thumbnail captions; modern Wikipedia and HTML5 use <figcaption>.
  const CAPTION_CLASS = /(?:^|\s)thumbcaption(?:\s|$)/i;

  function skippedHere(element, skipCitations, skipCaptions) {
    const tag = element.tagName;
    if (SKIP_TAGS.has(tag)) return true;
    const role = element.getAttribute("role");
    if (role && SKIP_ROLES.has(role)) return true;
    const className = element.getAttribute("class") || "";
    if (WIKI_MBOX_CLASS.test(className)) return true;
    // Floating <figure> captions sit between headings and paragraphs in DOM
    // order, interrupting prose; skipped by default unless the user opts in
    // via "Read image captions" for accessibility or diagram-heavy reading (000107).
    if (
      skipCaptions &&
      (tag === "FIGCAPTION" || role === "caption" || CAPTION_CLASS.test(className))
    ) {
      return true;
    }
    // A site's header and footer go. A header inside the article or the main
    // region holds the title (Wikipedia puts its <h1> in one); a footer there
    // is still small print, unless it is an article's own.
    const within = tag === "HEADER" ? "article, main, [role=main]" : "article";
    if ((tag === "HEADER" || tag === "FOOTER") && !element.parentElement?.closest(within)) {
      return true;
    }
    // A data table (headings, a caption) reads as a stream of fragments. A
    // table without them is layout, as on Hacker News, and holds the page.
    // Only its own rows count: a nested table's headings are its own business,
    // and searching every subtree costs a lot on pages of tables in tables.
    if (tag === "TABLE" && element.querySelector(DATA_TABLE)) return true;
    // A code listing read aloud is punctuation, one symbol at a time. A <pre>
    // without code/syntax markup may be poetry or a plain-text page, and is
    // read. MDN wraps examples in <mdn-code-example> and PrismJS <pre><span
    // class="token"> (000087); GitHub, Pygments, and Rouge wrap plain <pre>
    // blocks in <div class="highlight ..."> (000093).
    if (
      tag === "MDN-CODE-EXAMPLE" ||
      (tag === "PRE" &&
        (element.querySelector("code, .token") ||
          CODE_PRE_CLASS.test(className) ||
          CODE_WRAPPER_CLASS.test(element.parentElement?.getAttribute("class") || "")))
    ) {
      return true;
    }
    if (skipCitations && tag === "SUP" && isCitationMarker(element)) return true;
    if (isBracketedControl(element)) return true;
    return isHidden(element);
  }

  // Remembers each element's answer for one pass, since the text index asks
  // for every text node's ancestors.
  function skipRule({ skipCitations = false, skipCaptions = true } = {}) {
    const memo = new Map();
    const skipped = (element) => {
      if (!element || element.nodeType !== 1) return false;
      if (!memo.has(element)) {
        memo.set(
          element,
          skippedHere(element, skipCitations, skipCaptions) || skipped(element.parentElement)
        );
      }
      return memo.get(element);
    };
    return skipped;
  }

  // ─── Where the content is ─────────────────────────────────────────────────
  // <main> when the page marks one. Otherwise go down from <body> while a
  // single child holds nearly all of the readable text; stop where it splits,
  // which is where the content is laid out. Counted without link text, so a
  // menu weighs nothing.
  const MAIN_SHARE = 0.9;
  const CONTAINERS = new Set([
    "DIV", "SECTION", "ARTICLE", "MAIN", "CENTER", "TABLE", "TBODY", "TR", "TD",
  ]);

  function chooseRoot(doc, skipped) {
    const weight = new Map();
    const measure = (node, inLink) => {
      if (node.nodeType === 3) return inLink ? 0 : node.textContent.replace(/\s+/g, "").length;
      if (node.nodeType !== 1 || skipped(node)) return 0;
      let total = 0;
      const link = inLink || node.tagName === "A";
      for (const child of node.childNodes) total += measure(child, link);
      weight.set(node, total);
      return total;
    };

    const marked = doc.querySelector("main, [role=main]");
    const hasMain = Boolean(marked && !skipped(marked));
    let root = hasMain ? marked : doc.body;
    if (!root) return doc.documentElement;
    measure(root, false);

    if (!hasMain) {
      // An article is a whole; going inside it would only lose its title.
      while (root.tagName !== "ARTICLE") {
        const total = weight.get(root) || 0;
        if (!total) break;
        let best = null;
        for (const child of root.children) {
          if ((weight.get(child) || 0) > (weight.get(best) || 0)) best = child;
        }
        if (!best || weight.get(best) < total * MAIN_SHARE) break;
        // Only into a container: a lone <p> holding 90% is still one paragraph
        // of the content, not the content.
        if (!CONTAINERS.has(best.tagName)) break;
        // The page's title is a few words beside the body of the text, so it
        // weighs little; never leave it behind.
        const title = root.querySelector("h1");
        if (title && !best.contains(title) && !skipped(title)) break;
        root = best;
      }
    }

    // A single <article> is the content, unless it is a teaser beside it or
    // leaves the page's main <h1> title outside it. Also applies inside <main>
    // so pages like GitHub repos (file tree + About sidebar alongside the
    // README <article>) read just the article (000093).
    const articles = [...root.querySelectorAll("article")].filter((a) => !skipped(a));
    if (
      articles.length === 1 &&
      (weight.get(articles[0]) || 0) >= (weight.get(root) || 0) * 0.5
    ) {
      const title = root.querySelector("h1");
      if (!title || skipped(title) || articles[0].contains(title)) {
        return articles[0];
      }
    }
    return root;
  }

  // ─── Paragraphs out of the page ───────────────────────────────────────────
  // Every element that starts a new line ends the paragraph before it. Text
  // sitting directly in a container is a paragraph of its own: Hacker News
  // writes a comment's first paragraph as bare text and only the rest in <p>,
  // and reading block elements alone lost that first line of every comment.
  const BREAKS = new Set([
    "ADDRESS", "ARTICLE", "BLOCKQUOTE", "BR", "CENTER", "DD", "DETAILS", "DIV",
    "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "H1", "H2", "H3",
    "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "OL", "P", "PRE", "SECTION",
    "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH", "THEAD", "TR", "UL",
  ]);

  // A block that is mostly link text is navigation: a menu, a comment's
  // header, "reply". Judged per block, so a short comment under a header made
  // of links is still read.
  const MAX_LINK_SHARE = 0.5;

  // A heading is read however short: "Interfaces" tells the listener where
  // they are, the way it tells a reader.
  const HEADING = /^H([1-6])$/;

  // A line opening with ">" quotes what is being answered, the way comments
  // and mail do: "> hn isn't indexed" followed by a link was a whole reply on
  // Hacker News, and the length floor dropped it (000062). Page furniture
  // never starts with ">", so a quote is read however short, as a heading is.
  const QUOTE_LINE = /^>+\s*/;

  // A list whose items are mostly links is navigation — a menu, pagination,
  // breadcrumbs — even when its current item is plain text rather than a link
  // (000072). Short items in a prose list (like "work/career;" or "traveling;")
  // are exempt from the length floor; short items in a link list are not.
  function isLinkList(list, skipped) {
    let items = 0;
    let linkItems = 0;
    for (const child of list.children) {
      if (child.tagName !== "LI" || skipped(child)) continue;
      let solid = 0;
      let link = 0;
      const count = (node, inLink) => {
        if (node.nodeType === 3) {
          const n = node.textContent.replace(/\s+/g, "").length;
          solid += n;
          if (inLink) link += n;
        } else if (
          node.nodeType === 1 &&
          node.tagName !== "UL" &&
          node.tagName !== "OL" &&
          !skipped(node)
        ) {
          const a = inLink || node.tagName === "A";
          for (const c of node.childNodes) count(c, a);
        }
      };
      count(child, false);
      if (!solid) continue;
      items++;
      if (link > solid * MAX_LINK_SHARE) linkItems++;
    }
    return items > 0 && linkItems > items * MAX_LINK_SHARE;
  }

  function worthReading(text, linkChars, heading, listItem) {
    if (!/[\p{L}\p{N}]/u.test(text)) return false;
    const solid = text.replace(/\s+/g, "").length;
    if (linkChars > solid * MAX_LINK_SHARE) return false;
    return (
      heading ||
      listItem ||
      QUOTE_LINE.test(text) ||
      text.length > MIN_PARAGRAPH_CHARS ||
      /[.!?…。！？।]["'”’)\]」』）》]*$/.test(text)
    );
  }

  function extractParagraphs(doc, options = {}) {
    const skipped = skipRule(options);
    const root = chooseRoot(doc, skipped);
    const paragraphs = [];
    const pendingHeadings = [];
    let parts = [];
    let linkChars = 0;
    let headingLevel = 0;
    let inListItem = false;
    let blockContinues = false;
    let blockContinued = false;
    let lastParagraphContinues = false;

    const flush = () => {
      const text = parts.join("").replace(/\s+/g, " ").trim();
      if (text) {
        const continuing =
          lastParagraphContinues &&
          blockContinued &&
          paragraphs.length > 0 &&
          headingLevel === 0 &&
          !pendingHeadings.length;
        if (!continuing) lastParagraphContinues = false;
        if (continuing || worthReading(text, linkChars, headingLevel > 0, inListItem)) {
          if (headingLevel > 0) {
            // Drop any pending heading at the same or deeper level that had no
            // readable body before this heading (e.g. Wikipedia's "See also"
            // whose bullets were all link-list items, 000093).
            while (
              pendingHeadings.length &&
              pendingHeadings[pendingHeadings.length - 1].level >= headingLevel
            ) {
              pendingHeadings.pop();
            }
            pendingHeadings.push({ level: headingLevel, text });
          } else {
            for (const h of pendingHeadings) paragraphs.push(h.text);
            pendingHeadings.length = 0;
            if (continuing) {
              paragraphs[paragraphs.length - 1] += " " + text;
            } else {
              paragraphs.push(text);
            }
            lastParagraphContinues = blockContinues;
          }
        }
      }
      parts = [];
      linkChars = 0;
    };

    const walk = (node, inLink, inProseList) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          parts.push(child.textContent);
          if (inLink) linkChars += child.textContent.replace(/\s+/g, "").length;
        } else if (child.nodeType === 1 && !skipped(child)) {
          const breaks = BREAKS.has(child.tagName);
          if (breaks) flush();
          const outerHeading = headingLevel;
          const outerListItem = inListItem;
          const outerContinues = blockContinues;
          const outerContinued = blockContinued;
          const hMatch = HEADING.exec(child.tagName);
          if (hMatch) headingLevel = Number(hMatch[1]);
          // Only a prose list item's own text (and direct <p> children, as
          // Markdown loose lists emit) is exempted — not metadata <div>s nested
          // inside a comment or card <li> (000072).
          if (child.tagName === "LI") {
            inListItem = inProseList;
          } else if (breaks) {
            inListItem = child.tagName === "P" && node.tagName === "LI" && inListItem;
          }
          if (breaks) {
            blockContinues = child.getAttribute?.("data-kuzgun-continues") === "true";
            blockContinued = child.getAttribute?.("data-kuzgun-continued") === "true";
          }
          const childProseList =
            child.tagName === "UL" || child.tagName === "OL"
              ? !isLinkList(child, skipped)
              : inProseList;
          walk(child, inLink || child.tagName === "A", childProseList);
          if (breaks) flush();
          headingLevel = outerHeading;
          inListItem = outerListItem;
          blockContinues = outerContinues;
          blockContinued = outerContinued;
        }
      }
    };

    const rootProseList =
      (root.tagName === "UL" || root.tagName === "OL") && !isLinkList(root, skipped);
    if (!skipped(root)) walk(root, false, rootProseList);
    flush();
    // Drop trailing orphan headings (e.g. an empty "External links" at EOF),
    // unless the whole document contained nothing but headings.
    if (!paragraphs.length && pendingHeadings.length) {
      for (const h of pendingHeadings) paragraphs.push(h.text);
    }
    return paragraphs;
  }

  // Last resort, for plain text with no structure to read (a selection, or a
  // document whose blocks all got filtered out).
  function splitIntoParagraphs(text) {
    // First try double newlines
    let paragraphs = text
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, " ").trim())
      .filter((p) => p.length > MIN_PARAGRAPH_CHARS);

    // If too few paragraphs, try single newlines
    if (paragraphs.length <= 1) {
      paragraphs = text
        .split(/\n/)
        .map((p) => p.replace(/\s+/g, " ").trim())
        .filter((p) => p.length > MIN_PARAGRAPH_CHARS);
    }

    return paragraphs;
  }

  // ─── Chunks ───────────────────────────────────────────────────────────────
  // A chunk is one sentence (000053): the unit that is synthesized, kept and
  // played. Reading starts as soon as the first sentence is ready instead of a
  // whole 500-character run, and a sentence already heard replays from the
  // page's record without synthesis. The reader still navigates paragraphs.
  // A sentence longer than the cap is cut at a clause, so no request is huge.
  const MAX_CHUNK_CHARS = 500;

  // Kokoro spells a URL out one character at a time: 16 seconds of audio for a
  // 153-character line that was mostly a Guardian link. Rewriting the text to
  // drop it is not an option — the chunk has to stay matchable against the page
  // for findParagraphOffset — but splitting *around* it is, because each
  // remaining fragment is still an exact run of the page text.
  const URL_IN_TEXT = /\bhttps?:\/\/\S+|\bwww\.\S+\.\S+/gi;

  function splitAroundUrls(text) {
    const pieces = [];
    let cursor = 0;

    const keep = (piece) => {
      const trimmed = piece.trim();
      // Whatever is left either side of a link can be punctuation on its own —
      // a stray "(" is not worth a synthesis round trip.
      if (trimmed && /[\p{L}\p{N}]/u.test(trimmed)) pieces.push(trimmed);
    };

    for (const match of text.matchAll(URL_IN_TEXT)) {
      keep(text.slice(cursor, match.index));
      cursor = match.index + match[0].length;
    }
    keep(text.slice(cursor));

    return pieces;
  }

  // ─── Sentences ────────────────────────────────────────────────────────────
  // Our own rules rather than Intl.Segmenter, which ends a sentence after
  // "Mr." and "U.S." and need not agree between Chrome and Firefox. A sentence
  // ends at . ! or ?, with any closing quotes or brackets, followed by
  // whitespace and something that can start one: a capital, a digit, or an
  // opening quote or bracket. "3.5" and "e.g. this" never qualify.
  const SENTENCE_BREAK =
    /([.!?]+["'”’)\]]*)\s+(?=["'“‘(\[¿¡]?[\p{Lu}\p{N}])|([。！？।]+[」』）》”’"']*)\s*(?=\S)/gu;

  // Words whose period does not end a sentence even before a capital.
  const ABBREVIATIONS = new Set(
    (
      "mr mrs ms dr prof sr jr st mt ft rev gen maj brig col lt adm sgt cpl pvt " +
      "capt cmdr ens gov sen rep pres hon amb atty supt vs etc no nos vol fig figs " +
      "sec secs tab tabs " +
      "ed eds pp ch pt art ref refs eq eqs approx dept est inc ltd co corp jan feb " +
      "mar apr jun jul aug sep sept oct nov dec e.g i.e cf al ca op"
    ).split(" ")
  );

  function endsWithAbbreviation(text) {
    const word = (text.match(/(\S+)\.$/) || [])[1];
    if (!word) return false;
    // An initial ("J.") or an acronym written with stops ("U.S.", "a.m.").
    if (/^(?:[A-Za-z]\.)*[A-Za-z]$/.test(word)) return true;
    // A leading Roman numeral section prefix ("II. THOUGHT EXPERIMENT", "IV. Related Work").
    const trimmed = text.trim();
    if (trimmed === `${word}.` && romanValue(word) > 0) return true;
    return ABBREVIATIONS.has(word.toLowerCase().replace(/^[("'“‘\[]+/, ""));
  }

  function splitIntoSentences(text) {
    const sentences = [];
    let start = 0;
    for (const match of text.matchAll(SENTENCE_BREAK)) {
      const stop = match[1] || match[2];
      const end = match.index + stop.length;
      const candidate = text.slice(start, end);
      if (stop.startsWith(".") && endsWithAbbreviation(candidate)) continue;
      sentences.push(candidate.trim());
      start = end;
    }
    const rest = text.slice(start).trim();
    if (rest) sentences.push(rest);
    return sentences.filter(Boolean);
  }

  // A sentence past the cap is cut at the last clause boundary that fits, or
  // the last space, so every piece stays an exact run of the page text.
  function capLength(sentence) {
    const pieces = [];
    let rest = sentence;
    while (rest.length > MAX_CHUNK_CHARS) {
      const window = rest.slice(0, MAX_CHUNK_CHARS + 1);
      let cut = Math.max(window.lastIndexOf("; "), window.lastIndexOf(", "));
      if (cut > MAX_CHUNK_CHARS / 3) cut += 1;
      else cut = window.lastIndexOf(" ");
      if (cut <= 0) cut = MAX_CHUNK_CHARS;
      pieces.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) pieces.push(rest);
    return pieces;
  }

  function splitParagraphIntoChunks(paragraph) {
    const chunks = [];
    // The quote mark is markup, not speech. What follows it is still an exact
    // run of the page text, so the chunk is found just the same.
    for (const piece of splitAroundUrls(paragraph.replace(QUOTE_LINE, ""))) {
      for (const sentence of splitIntoSentences(piece)) {
        // A lone "(1)" or "—" left between sentences is not worth a request.
        if (!/[\p{L}\p{N}]/u.test(sentence)) continue;
        chunks.push(...capLength(sentence));
      }
    }
    return chunks;
  }

  // Playback and prefetch both want a flat sequence they can walk with a single
  // index, so chunks stay flat and each one just remembers which paragraph it
  // came from. paragraphStarts is what prev/next jump between.
  function buildChunks(paragraphs) {
    const chunks = [];
    const paragraphStarts = [];

    for (const paragraph of paragraphs) {
      const pieces = splitParagraphIntoChunks(paragraph);
      if (!pieces.length) continue;
      paragraphStarts.push(chunks.length);
      const paragraphIndex = paragraphStarts.length - 1;
      for (const text of pieces) {
        chunks.push({ text, paragraph: paragraphIndex });
      }
    }

    return { chunks, paragraphStarts };
  }

  // ─── Spoken form ──────────────────────────────────────────────────────────
  // What the engine is sent may differ from what the page shows (000063).
  // Kokoro spells "GTA VI" as "G T A vee eye"; it has to be sent "GTA six".
  // A chunk's text stays the page text, because that is what is found and
  // highlighted, and the engine's word offsets, which count into the spoken
  // text, are mapped back to it, so "six" lights up "VI".
  //
  // A Roman numeral is only I, V and X here, up to 39, which keeps CD, DC, MD
  // and MIX out. The rule is cautious, because a wrong guess breaks a reading
  // that was right:
  //   - two or more letters after a capitalised word: "GTA VI", "World War II"
  //   - a lone V or X only after an all-caps name: "GTA V", never "Malcolm X"
  //   - a lone I never: it is the pronoun
  // Always the plain number. "Henry VIII" is "Henry eight", not "the eighth";
  // telling a ruler from a title would need a list of names.
  const ROMAN = /^(X{0,3})(IX|IV|V?I{0,3})$/;
  const ROMAN_CANDIDATE = /(^|[^\p{L}\p{N}_'’-])([IVX]+)(?![\p{L}\p{N}_-])/gu;
  const ROMAN_VALUES = { I: 1, V: 5, X: 10 };
  const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const TEENS = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const TENS = ["", "", "twenty", "thirty"];

  function romanValue(letters) {
    if (!ROMAN.test(letters)) return 0;
    let total = 0;
    for (let i = 0; i < letters.length; i++) {
      const value = ROMAN_VALUES[letters[i]];
      const next = ROMAN_VALUES[letters[i + 1]] || 0;
      total += value < next ? -value : value;
    }
    return total;
  }

  function numberWords(n) {
    if (n < 10) return ONES[n];
    if (n < 20) return TEENS[n - 10];
    const ones = ONES[n % 10];
    return TENS[Math.floor(n / 10)] + (ones ? `-${ones}` : "");
  }

  // The word just before `at`, if only spaces separate the two (including an
  // academic/section abbreviation with its stop, like "Sec. II" or "Vol. III").
  function wordBefore(text, at) {
    const match = text.slice(0, at).match(/([\p{L}\p{N}]+)(\.)? +$/u);
    if (!match) return null;
    if (match[2] && !ABBREVIATIONS.has(match[1].toLowerCase())) return null;
    return match[1];
  }

  // Leading Roman section heading prefixes ("I. INTRODUCTION", "II. THOUGHT EXPERIMENT",
  // "IV. Related Work") start a chunk with no preceding word, so handle them without
  // touching author initials in prose or citations ("I. Asimov wrote Foundation.", "I. M. Pei").
  function isLeadingSectionRoman(text, at, letters) {
    if (text.slice(0, at).trim() !== "") return false;
    const rest = text.slice(at + letters.length);
    const m = /^\.\s+([A-Z][A-Za-z-]{2,})/.exec(rest);
    if (!m) return false;
    if (letters.length > 1) return true;
    if (/^[A-Z]{2,}$/.test(m[1])) return true;
    const trimmed = text.trim();
    return trimmed.length <= 80 && !/[.!?,;]$/.test(trimmed);
  }

  function isRomanNumeral(text, at, letters) {
    if (!romanValue(letters)) return false;
    if (isLeadingSectionRoman(text, at, letters)) return true;
    if (letters === "I") return false;
    const before = wordBefore(text, at);
    if (!before || !/^\p{Lu}/u.test(before)) return false;
    if (letters.length > 1) return true;
    return before.length > 1 && before === before.toUpperCase() && /\p{Lu}/u.test(before);
  }

  // A run the rule above keeps as letters still has to reach the engine as
  // letters. The browser engine voices words through espeak-ng, which reads
  // any run it can place as a numeral with "roman" in front: "an IV drip" was
  // "an roman four drip", "XX" "roman twenty" (000066). Hyphenated, "I-V" is
  // read letter by letter by espeak and by the server's misaki alike.
  function romanNumerals(text) {
    const found = [];
    for (const match of text.matchAll(ROMAN_CANDIDATE)) {
      const at = match.index + match[1].length;
      const letters = match[2];
      if (isLeadingSectionRoman(text, at, letters)) {
        // Replace "I." -> "one:" so TTS keeps the heading as one natural
        // utterance (never two robotic 1-word calls) with a clean silence dip
        // right at the colon.
        found.push({
          at,
          length: letters.length + 1,
          words: `${numberWords(romanValue(letters))}:`,
        });
      } else if (isRomanNumeral(text, at, letters)) {
        found.push({ at, length: letters.length, words: numberWords(romanValue(letters)) });
      } else if (letters.length > 1) {
        found.push({ at, length: letters.length, words: letters.split("").join("-") });
      }
    }
    return found;
  }

  // Academic cross-reference abbreviations ("Fig. 1.", "Figs. 2 and 3",
  // "Eq. (4)", "Sec. II", "Tab. 3", "Ref. [7]") are pronounced literally
  // ("fig", "ek", "sek", "tab") by TTS engines when left abbreviated. Expand
  // only when followed by a number, bracketed/parenthesized index, or (when
  // capitalized) a multi-letter Roman numeral, so ordinary prose ("a fresh
  // fig.", "5 sec.", "browser tab.") stays untouched.
  const REF_ABBREV_WORDS = {
    fig: "figure",
    figs: "figures",
    eq: "equation",
    eqs: "equations",
    sec: "section",
    secs: "sections",
    tab: "table",
    tabs: "tables",
    ref: "reference",
    refs: "references",
  };
  const REF_ABBREV = /(^|[^\p{L}\p{N}_'’-])(figs?|eqs?|secs?|tabs?|refs?)\./giu;

  function referenceAbbreviations(text) {
    const found = [];
    for (const match of text.matchAll(REF_ABBREV)) {
      const lead = match[1];
      const raw = match[2];
      const key = raw.toLowerCase();
      const at = match.index + lead.length;
      const after = text.slice(match.index + match[0].length);
      // Never expand "5 sec." as "5 section" if a number starts the next sentence.
      if ((key === "sec" || key === "secs") && /\d\s+$/.test(text.slice(0, at))) continue;
      const capitalized = raw[0] === raw[0].toUpperCase();
      let validTarget = /^\s*(?:\d|\(\d|\[\d)/.test(after);
      if (!validTarget && capitalized) {
        const rom = /^\s+([IVX]{2,})(?![\p{L}\p{N}])/.exec(after);
        if (rom && romanValue(rom[1]) > 0) validTarget = true;
      }
      if (!validTarget) continue;
      const base = REF_ABBREV_WORDS[key];
      const words = capitalized ? base[0].toUpperCase() + base.slice(1) : base;
      found.push({ at, length: raw.length + 1, words });
    }
    return found;
  }

  // Common Latin abbreviations ("e.g.", "i.e.", "vs.", "etc.") are often mashed
  // together or pronounced awkwardly by TTS engines ("eegee", "eye-ee"). Expand
  // them to natural spoken English while keeping word highlights mapped back
  // onto the original abbreviation via spansToPage.
  const LATIN_ABBREV =
    /(^|[^\p{L}\p{N}_'’.-])((?:e\.g|i\.e|etc)\.|(?:vs|Vs)\.)(?![\p{L}\p{N}_])/giu;

  function latinAbbreviations(text) {
    const found = [];
    for (const match of text.matchAll(LATIN_ABBREV)) {
      const lead = match[1];
      const raw = match[2];
      const key = raw.toLowerCase();
      // Leave all-caps "VS." untouched unless clearly comparing two terms
      // ("HUMAN VS. AI"), so acronyms like "I use VS." stay intact.
      if (raw === "VS." && !/^\s+\S/.test(text.slice(match.index + match[0].length))) continue;
      const at = match.index + lead.length;
      const after = text.slice(at + raw.length);
      const capitalized = raw[0] === raw[0].toUpperCase();
      let words;
      let length = raw.length;
      if (key === "e.g.") words = capitalized ? "For example" : "for example";
      else if (key === "i.e.") words = capitalized ? "That is" : "that is";
      else if (key === "vs.") words = capitalized ? "Versus" : "versus";
      else if (key === "etc.") {
        words = capitalized ? "Et cetera" : "et cetera";
        // Preserve the sentence-ending period when "etc." closes the chunk.
        if (/^["'”’]*$/.test(after)) length = raw.length - 1;
      }
      if (words) found.push({ at, length, words });
    }
    return found;
  }

  // Kokoro read "$3.8B" as "three point eight B" and "825M" as "825 M"
  // (000064). An amount with a unit letter is sent as words, the currency
  // last, the way it is said: "3.8 billion dollars". The digits stay digits;
  // both engines read those well.
  //   - M and B (and "bn") count on their own: "825M", "32.5M units"
  //   - K and T only after a currency sign, since "4K" alone is usually a
  //     screen and "3T" a magnet; lowercase "m" and "b" too, as in "£5m"
  // An amount without a unit ("$825") is left to the engine, which says it.
  const AMOUNT = /(^|[^\p{L}\p{N}_.,])([$€£])?(\d+(?:,\d{3})*(?:\.\d+)?)(bn|tn|[KkMmBbT])(?![\p{L}\p{N}_])/gu;
  const UNIT_WORDS = { k: "thousand", m: "million", b: "billion", bn: "billion", t: "trillion", tn: "trillion" };
  const CURRENCY_WORDS = { $: "dollars", "€": "euros", "£": "pounds" };
  const UNIT_WITHOUT_CURRENCY = new Set(["M", "B", "bn"]);

  function amounts(text) {
    const found = [];
    for (const match of text.matchAll(AMOUNT)) {
      const [, lead, currency, digits, unit] = match;
      if (!currency && !UNIT_WITHOUT_CURRENCY.has(unit)) continue;
      const at = match.index + lead.length;
      const length = match[0].length - lead.length;
      const words = [digits, UNIT_WORDS[unit.toLowerCase()], currency && CURRENCY_WORDS[currency]];
      found.push({ at, length, words: words.filter(Boolean).join(" ") });
    }
    return found;
  }

  // Both engines spelled a data size out: "a 5MB file" was "a 5 M-B file",
  // "100Mbps" "100 M-B-P-S" (000067). Only the unit is replaced, so the digits
  // keep their own highlight. After "a" or "an" the size describes something
  // and stays singular ("a 5 megabyte file"); otherwise it is a quantity and
  // plural ("16 gigabytes of RAM"), unless it is 1. A bare "Mb" is left alone,
  // since people write it for megabytes as often as megabits; with "/s" or as
  // "Mbps" it is a rate, and that is bits.
  const DATA_SIZE =
    /(^|[^\p{L}\p{N}_.,])(\d+(?:,\d{3})*(?:\.\d+)?)( ?)([KMGTP]iB|[KMGTP]B|kB|[kKMGT]bps|[kKMGT]b(?=\/s))(\/s)?(?![\p{L}\p{N}_/])/gu;
  const SIZE_PREFIXES = {
    K: "kilo", k: "kilo", M: "mega", G: "giga", T: "tera", P: "peta",
    Ki: "kibi", Mi: "mebi", Gi: "gibi", Ti: "tebi", Pi: "pebi",
  };

  function dataSizes(text) {
    const found = [];
    for (const match of text.matchAll(DATA_SIZE)) {
      const [, lead, digits, space, unit, perSecond] = match;
      const rate = unit.endsWith("bps") || Boolean(perSecond);
      const prefix = SIZE_PREFIXES[unit.replace(/(bps|b|B)$/, "").replace(/iB$/, "")];
      const base = /bps$|b$/.test(unit) ? "bit" : "byte";
      const describing = !rate && /\b(?:a|an) $/i.test(text.slice(0, match.index + lead.length));
      const singular = digits === "1" || describing;
      const words = `${prefix}${base}${singular ? "" : "s"}${rate ? " per second" : ""}`;
      const at = match.index + lead.length + digits.length + space.length;
      found.push({ at, length: unit.length + (perSecond || "").length, words: (space ? "" : " ") + words });
    }
    return found;
  }

  // Both engines spelled measurement abbreviations out: "60 cm (24 in)" was
  // "sixty si em" (000075). Only the unit is replaced so the digits keep their
  // own highlight, matching dataSizes(). Bare single-letter units ("100m",
  // "5g") stay untouched because they are ambiguous; "in" after a space is only
  // expanded in clear measurement contexts (before ")", "]", punctuation, "×",
  // a dash range, or end of string) so prose like "2 in 2018" or "50 in total"
  // is never rewritten.
  const MEASURE_UNITS = {
    mm: ["millimeter", "millimeters"],
    cm: ["centimeter", "centimeters"],
    km: ["kilometer", "kilometers"],
    nm: ["nanometer", "nanometers"],
    mg: ["milligram", "milligrams"],
    kg: ["kilogram", "kilograms"],
    ml: ["milliliter", "milliliters"],
    mL: ["milliliter", "milliliters"],
    cl: ["centiliter", "centiliters"],
    cL: ["centiliter", "centiliters"],
    dl: ["deciliter", "deciliters"],
    dL: ["deciliter", "deciliters"],
    ft: ["foot", "feet"],
    yd: ["yard", "yards"],
    yds: ["yard", "yards"],
    mi: ["mile", "miles"],
    lb: ["pound", "pounds"],
    lbs: ["pound", "pounds"],
    oz: ["ounce", "ounces"],
    in: ["inch", "inches"],
    ms: ["millisecond", "milliseconds"],
    ns: ["nanosecond", "nanoseconds"],
    mph: ["mile per hour", "miles per hour", true],
    kph: ["kilometer per hour", "kilometers per hour", true],
    "km/h": ["kilometer per hour", "kilometers per hour", true],
    "m/s": ["meter per second", "meters per second", true],
    "cm/s": ["centimeter per second", "centimeters per second", true],
    "km/s": ["kilometer per second", "kilometers per second", true],
    "ft/s": ["foot per second", "feet per second", true],
    "mm²": ["square millimeter", "square millimeters"],
    "cm²": ["square centimeter", "square centimeters"],
    "m²": ["square meter", "square meters"],
    "km²": ["square kilometer", "square kilometers"],
    "ft²": ["square foot", "square feet"],
    "mi²": ["square mile", "square miles"],
    "mm³": ["cubic millimeter", "cubic millimeters"],
    "cm³": ["cubic centimeter", "cubic centimeters"],
    "m³": ["cubic meter", "cubic meters"],
    // Power, energy, and frequency units (000092). Bare single-letter "W" stays
    // untouched because it is ambiguous ("I-40W", "5W-30", "30 W 44th St"), and
    // MHz/GHz are left alone because both engines already pronounce them (000067).
    mW: ["milliwatt", "milliwatts"],
    kW: ["kilowatt", "kilowatts"],
    KW: ["kilowatt", "kilowatts"],
    MW: ["megawatt", "megawatts"],
    GW: ["gigawatt", "gigawatts"],
    TW: ["terawatt", "terawatts"],
    mWh: ["milliwatt hour", "milliwatt hours"],
    Wh: ["watt hour", "watt hours"],
    kWh: ["kilowatt hour", "kilowatt hours"],
    KWh: ["kilowatt hour", "kilowatt hours"],
    MWh: ["megawatt hour", "megawatt hours"],
    GWh: ["gigawatt hour", "gigawatt hours"],
    TWh: ["terawatt hour", "terawatt hours"],
    Hz: ["hertz", "hertz"],
    kHz: ["kilohertz", "kilohertz"],
    KHz: ["kilohertz", "kilohertz"],
    THz: ["terahertz", "terahertz"],
  };
  const MEASUREMENT =
    /(^|[^\p{L}\p{N}_.,$€£])(\d+(?:,\d{3})*(?:\.\d+)?)([ \u00A0-]?)(km\/h|km\/s|cm\/s|ft\/s|m\/s|mm²|cm²|m²|km²|ft²|mi²|mm³|cm³|m³|mph|kph|yds|lbs|mWh|[kK]Wh|MWh|GWh|TWh|[kK]Hz|THz|mm|cm|km|nm|mg|kg|m[lL]|c[lL]|d[lL]|ft|yd|mi|lb|oz|ms|ns|in|mW|[kK]W|MW|GW|TW|Wh|Hz)(?![\p{L}\p{N}_/²³])/gu;

  function measurements(text) {
    const found = [];
    for (const match of text.matchAll(MEASUREMENT)) {
      const [, lead, digits, sep, unit] = match;
      const after = text.slice(match.index + match[0].length);
      if (unit === "in" && (sep === " " || sep === "\u00A0")) {
        if (!/^[ \u00A0]*(?:[)\].,;×–—]|$)/.test(after)) continue;
      }
      const [singularWord, pluralWord, rate] = MEASURE_UNITS[unit];
      const before = text.slice(0, match.index + lead.length);
      const describing =
        !rate && (sep === "-" || /\b(?:a|an) (?:\d+(?:\.\d+)?[–-])?$/i.test(before));
      const words = digits === "1" || describing ? singularWord : pluralWord;
      const at = match.index + lead.length + digits.length + sep.length;
      found.push({ at, length: unit.length, words: (sep ? "" : " ") + words });
    }
    return found;
  }

  // "~" before a number means about it: "~$2.5B" is "about 2.5 billion
  // dollars" (000064). Elsewhere it is left alone.
  const APPROXIMATELY = /(^|[\s(])~(?=[$€£]?\d)/g;

  function approximations(text) {
    return [...text.matchAll(APPROXIMATELY)].map((match) => ({
      at: match.index + match[1].length,
      length: 1,
      words: "about ",
    }));
  }

  // The browser engine's espeak-ng spells a short all-caps word among
  // lowercase ones unless it knows it: "16 gigabytes of RAM" was "R-A-M"
  // (000068). These are the acronyms said as words, taken from the server
  // engine's dictionary, where espeak reads the lowercase form differently;
  // they are sent lowercase ("ram"). Same length, so highlighting is
  // untouched. Anything not listed (GPU, CD) is still spelled, as it should be.
  // Regenerate with `node scripts/build-word-acronyms.mjs`; never edit by hand.
  // BEGIN GENERATED by scripts/build-word-acronyms.mjs
  const WORD_ACRONYMS = new Set(`
    AIM CAL CAM CAT COM COX DAT DAX DIN FET FOB FUD HIP HUD ICE IMP LAN LEM
    MOX MUD NIC PAC PAL PEN PEP PET PIN POP RAM REM ROM SAC SAD SAM SAR SEM
    SIG SIM TAB TAM TEC TOW VAT VIN WAC WAG WAP WIC WOD YAG
  `.trim().split(/\s+/));
  // END GENERATED
  const CAPS_WORD = /(^|[^\p{L}\p{N}_'’-])(\p{Lu}{2,6})(?=(?:['’]s)?(?![\p{L}\p{N}_'’-]))/gu;

  function wordAcronyms(text) {
    const found = [];
    for (const match of text.matchAll(CAPS_WORD)) {
      const word = match[2];
      if (!WORD_ACRONYMS.has(word)) continue;
      found.push({ at: match.index + match[1].length, length: word.length, words: word.toLowerCase() });
    }
    return found;
  }

  // English espeak-ng reads every non-Latin character in inline glosses like
  // "(刀, かたな; lit. 'one-sided blade')" or "(ゴジラ)" aloud as "Japanese
  // letter, Japanese letter..." (000074). Strip non-Latin script runs and clean
  // up leftover empty parentheses/separators so spokenForm() reads smoothly and
  // spansToPage() keeps word highlighting aligned on the original page text.
  //
  // Keeps Latin letters with diacritics (nihontō, café), Common/Inherited marks
  // (IPA ː ˈ ˌ, digits), and lone Greek letters used as math/science symbols
  // (π, β, μ, Ω); strips 2+ letter Greek words (δημοκρατία) and any CJK, Kana,
  // Hangul, Cyrillic, Arabic, Hebrew, Indic, etc. letters plus CJK-only marks
  // like ー (U+30FC) and 々 (U+3005).
  const FOREIGN_LETTER =
    "(?:\\p{Script=Greek}{2,}|(?![\\p{Script=Latin}\\p{Script=Common}\\p{Script=Inherited}\\p{Script=Greek}])\\p{L})";
  const FOREIGN_TAIL = "[\\p{M}\\u3001\\u3002\\u3005\\u301C\\u30FB\\u30FC]";
  const FOREIGN_UNIT = `${FOREIGN_LETTER}(?:${FOREIGN_LETTER}|${FOREIGN_TAIL})*`;
  const FOREIGN_RUN = new RegExp(`${FOREIGN_UNIT}(?:[\\s,;:/·•–—-]+${FOREIGN_UNIT})*`, "gu");
  const LANG_LABEL = "[A-Z][a-z]+(?:\\s+[A-Z][a-z]+)?:\\s*";
  const EMPTY_PAREN_PART = `(?:${LANG_LABEL})?${FOREIGN_UNIT}(?:[\\s,;:/·•–—-]+${FOREIGN_UNIT})*`;
  const EMPTY_PARENS = new RegExp(
    `\\((?:[\\s,;:/·•–—'"“”‘’.-]*${EMPTY_PAREN_PART})+[\\s,;:/·•–—'"“”‘’.-]*\\)|` +
      `\\[(?:[\\s,;:/·•–—'"“”‘’.-]*${EMPTY_PAREN_PART})+[\\s,;:/·•–—'"“”‘’.-]*\\]`,
    "gu"
  );
  const LEADING_LANG_LABEL = new RegExp(`(?:^|[(\\[,;]\\s*)(${LANG_LABEL})$`);

  function deletionEdit(text, start, end) {
    let from = start;
    let to = end;
    const before = from > 0 ? text[from - 1] : "";
    const after = to < text.length ? text[to] : "";
    if (/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) {
      return { at: from, length: to - from, words: " " };
    }
    if (before === " " && (!after || /[\s,.;:!?)\]”’"']/.test(after))) {
      from -= 1;
    } else if (after === " " && (!before || /[\s(\[“‘"']/.test(before))) {
      to += 1;
    }
    return { at: from, length: to - from, words: "" };
  }

  function nonLatinRuns(text) {
    // Only strip when the chunk has Latin/digit speech to read around it.
    if (!/[\p{Script=Latin}\p{N}]/u.test(text)) return [];
    const found = [];
    const covered = [];

    for (const match of text.matchAll(EMPTY_PARENS)) {
      const edit = deletionEdit(text, match.index, match.index + match[0].length);
      found.push(edit);
      covered.push([edit.at, edit.at + edit.length]);
    }

    const insideCovered = (i) => covered.some(([a, b]) => i >= a && i < b);

    for (const match of text.matchAll(FOREIGN_RUN)) {
      let start = match.index;
      let end = start + match[0].length;
      if (insideCovered(start)) continue;

      // Drop a language label like "Japanese: " or "Ancient Greek: " when it
      // introduces a stripped gloss inside a parenthetical or list.
      const labelMatch = text.slice(0, start).match(LEADING_LANG_LABEL);
      if (labelMatch) start -= labelMatch[1].length;

      const before = start > 0 ? text[start - 1] : "";
      const rest = text.slice(end);
      if (before === "(" || before === "[" || start === 0) {
        const trail = rest.match(/^\s*[,;:/]\s*/);
        if (trail) end += trail[0].length;
      } else if (rest.startsWith(")") || rest.startsWith("]") || /^\s*[,;:]/.test(rest)) {
        const lead = text.slice(0, start).match(/\s*[,;:/]\s*$/);
        if (lead) start -= lead[0].length;
      }

      found.push(deletionEdit(text, start, end));
    }

    return found;
  }

  // Spaced hyphens (" - "), en-dashes (" – "), and double hyphens (" -- " or
  // word--word) act as parenthetical/clause dashes in web prose (HN, Reddit,
  // blogs). Kokoro's punctuation vocabulary pauses at em-dash ("—") while
  // stripping "-", "--", and "–" with no breath at all (000115).
  const SPACED_DASH = /(?<=\S)\s+(--?|–)\s+(?=\S)/g;
  const UNSPACED_DOUBLE_DASH = /(?<=[a-zA-Z0-9)"'”’])--(?=[a-zA-Z("'“‘])/g;

  function clauseDashes(text) {
    const found = [];
    for (const match of text.matchAll(SPACED_DASH)) {
      const full = match[0];
      const dash = match[1];
      const dashAt = match.index + full.indexOf(dash);
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + full.length);
      // Leave arithmetic subtraction ("5 - 3", "x - y") and numeric ranges alone.
      if (dash === "-" || dash === "–") {
        if (/\d$/.test(before) || /^\d/.test(after)) continue;
        if (/(?:^|\s)[a-z]$/.test(before) && /^[a-z](?:\s|$|[.,;)=+\-*/])/.test(after)) continue;
      }
      found.push({ at: dashAt, length: dash.length, words: "—" });
    }
    for (const match of text.matchAll(UNSPACED_DOUBLE_DASH)) {
      found.push({ at: match.index, length: 2, words: "—" });
    }
    return found;
  }

  // Word-attached footnote/affiliation marks ("Planötscher*,", "*Faculty",
  // "Wang†", "experimental∗") should stay silent rather than reading "asterisk"
  // aloud via espeak-ng, while leaving math ("2 * 3", "a * b", "A*"), globs
  // ("*.js"), and inline censoring ("s*it") untouched.
  const TRAILING_FOOTNOTE_MARK = /(?<=[\p{L}]{2})[*∗⁎†‡]+(?=$|[\s,.;:!?)\]"'”’])/gu;
  const LEADING_FOOTNOTE_MARK = /(?:^|(?<=\s))[*∗⁎†‡]+(?=[\p{Lu}][\p{L}])/gu;

  function footnoteMarkers(text) {
    const found = [];
    for (const match of text.matchAll(TRAILING_FOOTNOTE_MARK)) {
      found.push({ at: match.index, length: match[0].length, words: "" });
    }
    for (const match of text.matchAll(LEADING_FOOTNOTE_MARK)) {
      found.push({ at: match.index, length: match[0].length, words: "" });
    }
    return found;
  }

  // ─── Multi-language detection & voice selection (000043) ──────────────────
  // Matches the 9 Kokoro-82M v1.0 language codes (first letter of voice id).
  const VOICE_PREFIX_TO_LANG = {
    a: "en-us",
    b: "en-gb",
    e: "es",
    f: "fr",
    h: "hi",
    i: "it",
    j: "ja",
    p: "pt-br",
    z: "zh",
  };
  const DEFAULT_VOICE_BY_LANG = {
    "en-us": "af_heart",
    "en-gb": "bf_emma",
    es: "ef_dora",
    fr: "ff_siwis",
    hi: "hf_alpha",
    it: "if_sara",
    ja: "jf_alpha",
    "pt-br": "pf_dora",
    zh: "zf_xiaoxiao",
  };
  const STOPWORDS = {
    en: new Set("the and that have for not with you this but from they were been which their would there about".split(" ")),
    es: new Set("los las del que por para con una uno como pero más también está son entre sobre este esta".split(" ")),
    fr: new Set("les des une est dans pour pas plus avec sur sont qui mais cette tout nous vous aux par".split(" ")),
    it: new Set("gli della delle degli che non una per sono con anche come più questo questa nella dalla".split(" ")),
    "pt-br": new Set("dos das uma não para com por mais como mas foi são também pelo pela está isso entre".split(" ")),
  };

  function voiceLanguage(voiceId) {
    const prefix = (voiceId || "").slice(0, 1).toLowerCase();
    return VOICE_PREFIX_TO_LANG[prefix] || "en-us";
  }

  function normalizeLanguage(tag) {
    if (!tag || typeof tag !== "string") return null;
    const raw = tag.trim().toLowerCase().replace(/_/g, "-");
    if (!raw || raw === "auto") return null;
    if (raw === "en-gb" || raw === "en-uk") return "en-gb";
    if (raw === "en-us") return "en-us";
    const base = raw.split("-")[0];
    if (base === "en") return "en";
    if (base === "es") return "es";
    if (base === "fr") return "fr";
    if (base === "hi") return "hi";
    if (base === "it") return "it";
    if (base === "ja") return "ja";
    if (base === "pt") return "pt-br";
    if (base === "zh") return "zh";
    return null;
  }

  function detectLanguageFromText(text) {
    const sample = (text || "").slice(0, 4000);
    if (!sample) return "en";
    const kana = (sample.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
    if (kana >= 3) return "ja";
    const han = (sample.match(/\p{Script=Han}/gu) || []).length;
    if (han >= 4) return "zh";
    const devanagari = (sample.match(/\p{Script=Devanagari}/gu) || []).length;
    if (devanagari >= 4) return "hi";

    const words = sample.toLowerCase().match(/[\p{Script=Latin}]+/gu) || [];
    if (words.length < 4) return "en";
    const scores = { en: 0, es: 0, fr: 0, it: 0, "pt-br": 0 };
    for (const w of words) {
      for (const [lang, set] of Object.entries(STOPWORDS)) {
        if (set.has(w)) scores[lang]++;
      }
    }
    if (/[ñ¿¡]/i.test(sample)) scores.es += 3;
    if (/[œ]/i.test(sample)) scores.fr += 3;
    if (/[ãõ]/i.test(sample)) scores["pt-br"] += 3;

    let best = "en";
    let bestScore = scores.en;
    for (const [lang, score] of Object.entries(scores)) {
      if (score > bestScore) {
        best = lang;
        bestScore = score;
      }
    }
    return bestScore >= 2 ? best : "en";
  }

  // Picks the document language from <html lang> (or Content-Language meta),
  // falling back to text-based detection when absent or unrecognised (000043).
  function detectLanguage(doc, text = "") {
    const htmlLang = doc?.documentElement?.getAttribute?.("lang");
    const fromAttr = normalizeLanguage(htmlLang);
    if (fromAttr) return fromAttr;
    const meta = doc?.querySelector?.('meta[http-equiv="content-language" i]')?.getAttribute?.("content");
    const fromMeta = normalizeLanguage((meta || "").split(",")[0]);
    if (fromMeta) return fromMeta;
    return detectLanguageFromText(text);
  }

  function voiceForLanguage(language, preferredVoice = "af_heart") {
    const norm = normalizeLanguage(language) || "en";
    const prefLang = voiceLanguage(preferredVoice);
    if (norm === "en") {
      return prefLang.startsWith("en") ? preferredVoice : DEFAULT_VOICE_BY_LANG["en-us"];
    }
    if (prefLang === norm) return preferredVoice;
    return DEFAULT_VOICE_BY_LANG[norm] || preferredVoice || DEFAULT_VOICE_BY_LANG["en-us"];
  }

  // The text to send, and the edits that turn a spoken offset back into a page
  // offset: each says where it starts in both texts and how long it is in each.
  // Each rule names the page runs it replaces; where two claim the same text,
  // the one starting first wins. English-specific rewrites only run for English
  // voices so non-English/non-Latin reading is never stripped or anglicised (000043).
  function spokenForm(text, { language } = {}) {
    if (language && !/^en\b/i.test(language)) {
      return { text, edits: [] };
    }
    const replacements = [
      ...nonLatinRuns(text),
      ...romanNumerals(text),
      ...referenceAbbreviations(text),
      ...latinAbbreviations(text),
      ...amounts(text),
      ...dataSizes(text),
      ...measurements(text),
      ...approximations(text),
      ...wordAcronyms(text),
      ...clauseDashes(text),
      ...footnoteMarkers(text),
    ].sort((a, b) => a.at - b.at);
    const edits = [];
    let spoken = "";
    let cursor = 0;
    for (const { at, length, words } of replacements) {
      if (at < cursor) continue;
      spoken += text.slice(cursor, at);
      edits.push({ spokenAt: spoken.length, spokenLength: words.length, pageAt: at, pageLength: length });
      spoken += words;
      cursor = at + length;
    }
    spoken += text.slice(cursor);
    return { text: spoken, edits };
  }

  // A spoken offset as a page offset. One inside a replaced word goes to that
  // word's start, or its end when it closes a span.
  function pageOffset(offset, edits, closing) {
    let shift = 0;
    for (const edit of edits) {
      if (closing ? offset <= edit.spokenAt : offset < edit.spokenAt) break;
      const end = edit.spokenAt + edit.spokenLength;
      if (offset < end || offset === end && closing) {
        return closing ? edit.pageAt + edit.pageLength : edit.pageAt;
      }
      shift = edit.pageAt + edit.pageLength - (edit.spokenAt + edit.spokenLength);
    }
    return offset + shift;
  }

  // Rewrites each word's span from the spoken text into the page text, in
  // place. A word without a span is left for resolveWordSpans to estimate.
  function spansToPage(timestamps, edits) {
    if (!edits.length || !Array.isArray(timestamps)) return timestamps;
    for (const ts of timestamps) {
      if (ts.start_char == null || ts.end_char == null) continue;
      ts.start_char = pageOffset(ts.start_char, edits, false);
      ts.end_char = pageOffset(ts.end_char, edits, true);
    }
    return timestamps;
  }

  // ─── Text index ───────────────────────────────────────────────────────────
  // Chunk text has its whitespace collapsed, so the page text has to be
  // collapsed identically or the chunk is never found. We build that collapsed
  // string alongside a per-character map back into the DOM, which is what lets a
  // character span become a Range.
  const WHITESPACE = /\s/;

  function buildTextIndex(root, options = {}) {
    const doc = root.ownerDocument || root;
    // The same rule extraction uses, so every paragraph it found is an exact
    // run of this text: a node skipped on one side and not the other would
    // leave every chunk after it unmatchable (000047, 000058).
    const skipped = skipRule(options);
    const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, {
      acceptNode(node) {
        // Whitespace-only nodes are kept, not rejected: the space between
        // `<span>foo</span> <span>bar</span>` lives in one, and dropping it
        // would splice the two words into "foobar".
        return skipped(node.parentElement) ? 2 /* REJECT */ : 1 /* ACCEPT */;
      },
    });

    let text = "";
    const nodes = []; // nodes[i] + offsets[i] locate text[i] in the DOM
    const offsets = [];
    // The reverse: where each text node's first character landed in `text`,
    // so a point on the page (a selection's start) becomes a position (000039).
    const starts = new Map();
    let pendingSpace = false;
    let node;

    while ((node = walker.nextNode())) {
      const raw = node.textContent;
      for (let i = 0; i < raw.length; i++) {
        if (WHITESPACE.test(raw[i])) {
          // Defer it — a run of whitespace collapses to at most one space, and
          // leading whitespace is dropped entirely.
          pendingSpace = text.length > 0;
          continue;
        }
        if (!starts.has(node)) starts.set(node, nodes.length);
        if (pendingSpace) {
          text += " ";
          nodes.push(node);
          offsets.push(i);
          pendingSpace = false;
        }
        text += raw[i];
        nodes.push(node);
        offsets.push(i);
      }
    }

    return { text, nodes, offsets, starts };
  }

  // Where a point on the page falls in the index text, for a Range boundary
  // (node, offset). A point in a text node the index skipped, or between
  // elements, moves forward to the next indexed character. -1 when nothing
  // indexed follows it.
  function positionInIndex(index, node, offset) {
    if (!index?.starts || !node) return -1;
    // A collapsed space is stored under the node after it, so a point at the
    // start of a paragraph would land on the space before it, outside every
    // sentence. Step over it.
    const settle = (i) => {
      while (i < index.text.length && index.text[i] === " ") i++;
      return i < index.text.length ? i : -1;
    };
    if (node.nodeType === 3 && index.starts.has(node)) {
      let i = index.starts.get(node);
      while (i < index.nodes.length && index.nodes[i] === node && index.offsets[i] < offset) i++;
      return settle(i);
    }
    // Find the first indexed text node at or after the point.
    const doc = node.ownerDocument || node;
    const walker = doc.createTreeWalker(doc.body || doc, 4 /* SHOW_TEXT */);
    let from = node;
    if (node.nodeType === 1) {
      const child = node.childNodes[offset];
      if (child) from = child;
      else {
        // Past the last child: continue after this element's subtree.
        from = node;
        while (from && !from.nextSibling) from = from.parentNode;
        from = from?.nextSibling;
      }
    }
    if (!from) return -1;
    if (from.nodeType === 3 && index.starts.has(from)) return settle(index.starts.get(from));
    walker.currentNode = from;
    for (let next = walker.nextNode(); next; next = walker.nextNode()) {
      if (index.starts.has(next)) return settle(index.starts.get(next));
    }
    return -1;
  }

  // ─── Locating a chunk in the page ─────────────────────────────────────────
  // Chunks are read in document order, so the occurrence being spoken is always
  // at or after the previous one. Searching from the start of the document
  // instead finds the *first* copy of a repeated phrase — a quoted comment, a
  // pull quote, a repeated navigation label — and the highlight lands on the
  // wrong one, dragging the viewport with it.
  function findChunkOffset(pageText, chunkText, from = 0) {
    const ahead = pageText.indexOf(chunkText, from);
    if (ahead !== -1) return ahead;
    // Nothing ahead: the page changed under us, or the hint was stale. Falling
    // back to the whole document is still better than not highlighting.
    return from > 0 ? pageText.indexOf(chunkText) : -1;
  }

  // Where to start looking for a given chunk: at the offset of the nearest
  // chunk before it that has already been located. That handles jumping
  // backwards as well as reading forwards, which a single advancing cursor
  // would not — pressing Prev would search from a point past the target.
  function searchStartFor(resolvedOffsets, chunkIndex) {
    let nearest = -1;
    let offset = 0;
    for (const key of Object.keys(resolvedOffsets)) {
      const index = Number(key);
      if (index < chunkIndex && index > nearest) {
        nearest = index;
        offset = resolvedOffsets[key];
      }
    }
    return offset;
  }

  // ─── Word spans ───────────────────────────────────────────────────────────
  // Resolve a character span for every word once, up front. Server-aligned
  // spans are authoritative; a word the server could not align is placed
  // immediately after its predecessor, so one miss does not shift the rest —
  // the next aligned word snaps the cursor back to the truth.
  function resolveWordSpans(timestamps) {
    let cursor = 0;
    for (const ts of timestamps) {
      if (ts.start_char != null && ts.end_char != null) {
        ts._start = ts.start_char;
        ts._end = ts.end_char;
      } else {
        ts._start = cursor;
        ts._end = cursor + ts.word.length;
      }
      cursor = ts._end + 1;
    }
    return timestamps;
  }

  return {
    MIN_PARAGRAPH_CHARS,
    MAX_CHUNK_CHARS,
    isCitationMarker,
    extractParagraphs,
    skipRule,
    splitIntoParagraphs,
    splitAroundUrls,
    spokenForm,
    spansToPage,
    normalizeLanguage,
    detectLanguage,
    voiceLanguage,
    voiceForLanguage,
    splitIntoSentences,
    splitParagraphIntoChunks,
    buildChunks,
    buildTextIndex,
    findChunkOffset,
    positionInIndex,
    searchStartFor,
    resolveWordSpans,
  };
})();

// Node sees a module; the extension sees a global.
if (typeof module !== "undefined" && module.exports) {
  module.exports = ReadAloudText;
}
