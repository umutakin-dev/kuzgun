// Covers extension/lib/textkit.js — paragraph extraction, chunking, the text
// index and word spans. Nearly every defect found during the code review lived
// in here, so each block below names the failure it is guarding against.
const test = require("node:test");
const assert = require("node:assert/strict");
const { JSDOM } = require("jsdom");

const kit = require("../extension/lib/textkit.js");

function bodyOf(html) {
  return new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body;
}

// What the extension reads from a page made of this body (000058).
const paragraphsOf = (body, options) => kit.extractParagraphs(body.ownerDocument, options);

// ─── extractParagraphs ──────────────────────────────────────────────────────
test("extractParagraphs", async (t) => {
  await t.test("takes one paragraph per block element", () => {
    const body = bodyOf(`
      <h1>A heading long enough to survive the filter</h1>
      <p>The first paragraph, which is comfortably past the minimum length.</p>
      <p>The second paragraph, also long enough to be worth reading aloud.</p>
    `);
    assert.equal(paragraphsOf(body).length, 3);
  });

  await t.test("does not emit a wrapper alongside the blocks inside it", () => {
    // Hacker News nests comment bodies in table cells; taking both the td and
    // its paragraphs read every comment twice.
    const body = bodyOf(`
      <td><div>
        <p>The first half of a comment, long enough to count on its own.</p>
        <p>The second half of that same comment, also long enough to count.</p>
      </div></td>
    `);
    const paragraphs = paragraphsOf(body);
    assert.equal(paragraphs.length, 2);
    assert.ok(!paragraphs.some((p) => p.includes("first half") && p.includes("second half")));
  });

  await t.test("does not emit a list item and its paragraph twice", () => {
    const body = bodyOf(`<li><p>A list item wrapping a paragraph of real text.</p></li>`);
    assert.equal(paragraphsOf(body).length, 1);
  });

  await t.test("keeps inline markup inside one paragraph", () => {
    const body = bodyOf(
      `<p>Body text with <em>emphasis</em> and a <a href="#">link</a> inside it.</p>`
    );
    const paragraphs = paragraphsOf(body);
    assert.equal(paragraphs.length, 1);
    assert.equal(paragraphs[0], "Body text with emphasis and a link inside it.");
  });

  await t.test("drops blocks too short to be worth reading", () => {
    const body = bodyOf(`<p>short</p><p>A paragraph that is long enough to keep.</p>`);
    assert.deepEqual(paragraphsOf(body), [
      "A paragraph that is long enough to keep.",
    ]);
  });

  await t.test("collapses whitespace so the text index can match it", () => {
    const body = bodyOf(`<p>  Text   with\n\n  irregular\twhitespace throughout.  </p>`);
    assert.deepEqual(paragraphsOf(body), [
      "Text with irregular whitespace throughout.",
    ]);
  });
});

// ─── splitIntoParagraphs ────────────────────────────────────────────────────
test("splitIntoParagraphs", async (t) => {
  await t.test("splits on blank lines", () => {
    const text = "The first paragraph of the text.\n\nThe second paragraph of the text.";
    assert.equal(kit.splitIntoParagraphs(text).length, 2);
  });

  await t.test("falls back to single newlines when blank lines yield one piece", () => {
    const text = "The first paragraph of the text.\nThe second paragraph of the text.";
    assert.equal(kit.splitIntoParagraphs(text).length, 2);
  });

  await t.test("drops pieces below the minimum length", () => {
    const text = "ok\n\nA paragraph that is long enough to be kept by the filter.";
    assert.equal(kit.splitIntoParagraphs(text).length, 1);
  });
});

// ─── splitAroundUrls ────────────────────────────────────────────────────────
test("splitAroundUrls", async (t) => {
  // Kokoro spells a URL out character by character — 16 seconds of audio for a
  // 153-character line that was mostly a link.
  const cases = [
    ["a bare url yields nothing to read", "https://www.theguardian.com/books/2003/nov/28/fiction.film", 0],
    ["a www-form url yields nothing", "www.example.com/some/very/long/path", 0],
    [
      "text either side of a url is kept",
      "As you'll see on goodreads https://www.goodreads.com/en/book/show/60500189 the reaction is bimodal.",
      2,
    ],
    [
      "a url after a leading word",
      "From https://www.theguardian.com/books/2000/sep/03/biography (link posted elsewhere).",
      2,
    ],
    [
      "two urls in one paragraph",
      "See https://one.example.com/a and also https://two.example.com/b for background.",
      3,
    ],
    ["a paragraph with no url is left whole", "An ordinary paragraph with no links.", 1],
    ["a scheme mentioned but not a link", "The https:// prefix marks a secure page.", 1],
  ];

  for (const [name, input, expected] of cases) {
    await t.test(name, () => {
      const pieces = kit.splitAroundUrls(input);
      assert.equal(pieces.length, expected);
      for (const piece of pieces) {
        assert.ok(
          !/https?:\/\/\S{6}|www\.\S+\.\S+/i.test(piece),
          `url survived in ${JSON.stringify(piece)}`
        );
        // The invariant highlighting depends on: a chunk must remain findable
        // in the page text with indexOf.
        assert.ok(input.includes(piece), `${JSON.stringify(piece)} is not a run of the input`);
      }
    });
  }

  await t.test("punctuation stranded beside a url is not synthesized alone", () => {
    assert.deepEqual(kit.splitAroundUrls("(https://example.com/x)"), []);
  });
});

// ─── buildChunks ────────────────────────────────────────────────────────────
test("buildChunks", async (t) => {
  const sentence = "This is a sentence of some length that goes on for a while. ";
  const short = "A short paragraph that is longer than twenty characters.";
  const long = sentence.repeat(20).trim();
  const paragraphs = [short, long, short, long];
  const { chunks, paragraphStarts } = kit.buildChunks(paragraphs);

  await t.test("keeps one start per paragraph", () => {
    assert.equal(paragraphStarts.length, paragraphs.length);
    assert.equal(paragraphStarts[0], 0);
  });

  await t.test("splits long paragraphs into several chunks", () => {
    assert.ok(chunks.length > paragraphStarts.length);
  });

  await t.test("keeps every chunk within the size cap", () => {
    for (const chunk of chunks) {
      assert.ok(chunk.text.length <= kit.MAX_CHUNK_CHARS, `${chunk.text.length} chars`);
    }
  });

  await t.test("labels each chunk with the paragraph containing it", () => {
    chunks.forEach((chunk, i) => {
      let expected = 0;
      paragraphStarts.forEach((start, p) => {
        if (i >= start) expected = p;
      });
      assert.equal(chunk.paragraph, expected);
    });
  });

  await t.test("starts are strictly increasing", () => {
    for (let i = 1; i < paragraphStarts.length; i++) {
      assert.ok(paragraphStarts[i] > paragraphStarts[i - 1]);
    }
  });

  await t.test("a paragraph's chunks rejoin to its text", () => {
    paragraphStarts.forEach((start, p) => {
      const end = p + 1 < paragraphStarts.length ? paragraphStarts[p + 1] : chunks.length;
      const rejoined = chunks
        .slice(start, end)
        .map((c) => c.text)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      assert.equal(rejoined, paragraphs[p].replace(/\s+/g, " ").trim());
    });
  });

  await t.test("a paragraph that is only a url contributes nothing", () => {
    const built = kit.buildChunks(["https://example.com/only-a-link-here-and-nothing-else"]);
    assert.deepEqual(built.chunks, []);
    assert.deepEqual(built.paragraphStarts, []);
  });
});

// ─── prev/next navigation ───────────────────────────────────────────────────
// The toolbar reported synthesis chunks as paragraphs — "Paragraph 1/366" on an
// article with far fewer. These reproduce the toolbar's arithmetic.
test("paragraph navigation", async (t) => {
  const sentence = "This is a sentence of some length that goes on for a while. ";
  const paragraphs = [
    "A short paragraph that is longer than twenty characters.",
    sentence.repeat(20).trim(),
    "Another short paragraph, also past the minimum length.",
    sentence.repeat(20).trim(),
  ];
  const { chunks, paragraphStarts } = kit.buildChunks(paragraphs);

  const paragraphOf = (chunk) => chunks[chunk].paragraph;
  const next = (chunk) => {
    const target = paragraphOf(chunk) + 1;
    return target < paragraphStarts.length ? paragraphStarts[target] : chunk;
  };
  const prev = (chunk) => {
    const here = paragraphOf(chunk);
    const target = chunk === paragraphStarts[here] ? here - 1 : here;
    return target >= 0 ? paragraphStarts[target] : chunk;
  };

  await t.test("next moves one whole paragraph", () => {
    assert.equal(paragraphOf(next(0)), 1);
  });

  await t.test("next from mid-paragraph skips the rest of it", () => {
    assert.equal(paragraphOf(next(paragraphStarts[1] + 1)), 2);
  });

  await t.test("prev from mid-paragraph restarts that paragraph", () => {
    assert.equal(prev(paragraphStarts[1] + 1), paragraphStarts[1]);
  });

  await t.test("prev at a paragraph start goes back one", () => {
    assert.equal(paragraphOf(prev(paragraphStarts[1])), 0);
  });

  await t.test("prev at the very start stays put", () => {
    assert.equal(prev(0), 0);
  });

  await t.test("next at the last paragraph stays put", () => {
    const last = paragraphStarts[paragraphStarts.length - 1];
    assert.equal(next(last), last);
  });

  await t.test("walking next visits every paragraph exactly once", () => {
    const visited = [];
    let cursor = 0;
    for (let i = 0; i < 50; i++) {
      visited.push(paragraphOf(cursor));
      const advanced = next(cursor);
      if (advanced === cursor) break;
      cursor = advanced;
    }
    assert.deepEqual(visited, [0, 1, 2, 3]);
  });
});

// ─── buildTextIndex ─────────────────────────────────────────────────────────
// Highlighting silently did nothing on most pages: chunk text had its
// whitespace collapsed while the page text did not, so the exact match failed.
test("buildTextIndex", async (t) => {
  const cases = [
    ["a single text node", `Hello world`],
    ["text split across inline elements", `The <em>quick</em> brown fox`],
    ["a whitespace-only node between elements", `<span>foo</span> <span>bar</span>`],
    ["newline-formatted markup", `\n  Hello there,\n  <b>friend</b>.\n`],
    ["leading and trailing whitespace", `   padded   `],
    ["runs of spaces and tabs", `a  \t\n  b`],
    ["a non-breaking space", `a b`],
    ["nested inline elements", `<p>An <em>emphasised <b>bold</b></em> phrase.</p>`],
  ];

  for (const [name, html] of cases) {
    await t.test(`collapses ${name} the same way chunk text is collapsed`, () => {
      const body = bodyOf(html);
      const index = kit.buildTextIndex(body);
      assert.equal(index.text, body.textContent.replace(/\s+/g, " ").trim());
    });
  }

  await t.test("does not splice words across a whitespace-only node", () => {
    // The bug this guards: rejecting whitespace-only nodes produced "foobar".
    const index = kit.buildTextIndex(bodyOf(`<span>foo</span> <span>bar</span>`));
    assert.equal(index.text, "foo bar");
  });

  await t.test("maps every character back to its source node", () => {
    const index = kit.buildTextIndex(bodyOf(`The <em>quick</em> brown fox`));
    assert.equal(index.nodes.length, index.text.length);
    assert.equal(index.offsets.length, index.text.length);
    for (let i = 0; i < index.text.length; i++) {
      if (index.text[i] === " ") continue; // collapsed spaces anchor to the next char
      assert.equal(index.nodes[i].textContent[index.offsets[i]], index.text[i]);
    }
  });

  await t.test("excludes script and style content", () => {
    const index = kit.buildTextIndex(
      bodyOf(`<p>Visible text.</p><script>var hidden = 1;</script><style>.a{}</style>`)
    );
    assert.equal(index.text, "Visible text.");
  });

  await t.test("a chunk can be located in the index it was built beside", () => {
    const html = `<p>The first paragraph here.</p><p>The second paragraph here.</p>`;
    const body = bodyOf(html);
    const index = kit.buildTextIndex(body);
    for (const paragraph of paragraphsOf(body)) {
      assert.ok(index.text.includes(paragraph), `${JSON.stringify(paragraph)} not in index`);
    }
  });
});

// ─── locating a chunk in the page ───────────────────────────────────────────
// Searching from position zero found the *first* copy of a repeated phrase, so
// the highlight landed on the wrong one and dragged the viewport with it.
test("findChunkOffset", async (t) => {
  // A quoted comment: the same sentence appears twice on the page.
  const page =
    "I think it is workman like. " + // 0
    "Someone replies: I think it is workman like. And I disagree.";
  const chunk = "I think it is workman like.";
  const second = page.indexOf(chunk, 1);

  await t.test("finds the first occurrence with no hint", () => {
    assert.equal(kit.findChunkOffset(page, chunk), 0);
  });

  await t.test("finds the occurrence being read, given a hint", () => {
    assert.equal(kit.findChunkOffset(page, chunk, 5), second);
  });

  await t.test("does not go backwards past the hint when it need not", () => {
    assert.ok(kit.findChunkOffset(page, chunk, 5) > 5);
  });

  await t.test("falls back to the whole page when nothing lies ahead", () => {
    // A stale hint, or a page that changed under us. Highlighting the wrong
    // copy still beats not highlighting.
    assert.equal(kit.findChunkOffset(page, chunk, page.length - 5), 0);
  });

  await t.test("reports a miss when the text is not there at all", () => {
    assert.equal(kit.findChunkOffset(page, "not present anywhere", 0), -1);
    assert.equal(kit.findChunkOffset(page, "not present anywhere", 10), -1);
  });

  await t.test("walking a document of repeated phrases visits each in turn", () => {
    const line = "The same line again. ";
    const document = line.repeat(5);
    const found = [];
    let from = 0;
    for (let i = 0; i < 5; i++) {
      const at = kit.findChunkOffset(document, line.trim(), from);
      found.push(at);
      from = at + line.length;
    }
    assert.deepEqual(found, [0, 21, 42, 63, 84]);
  });
});

test("searchStartFor", async (t) => {
  await t.test("starts at the beginning when nothing is resolved yet", () => {
    assert.equal(kit.searchStartFor({}, 0), 0);
  });

  await t.test("starts from the chunk immediately before", () => {
    assert.equal(kit.searchStartFor({ 0: 100, 1: 250, 2: 400 }, 3), 400);
  });

  await t.test("ignores chunks after the one being resolved", () => {
    // Jumping backwards: chunk 5 is known, but resolving chunk 2 must not
    // start from past it, or the search would run off the end.
    assert.equal(kit.searchStartFor({ 0: 100, 1: 250, 5: 900 }, 2), 250);
  });

  await t.test("starts at the beginning when jumping before everything known", () => {
    assert.equal(kit.searchStartFor({ 3: 400, 4: 550 }, 0), 0);
  });

  await t.test("takes the nearest, not the largest offset", () => {
    // Offsets are not necessarily ordered by index if a rebuild intervened.
    assert.equal(kit.searchStartFor({ 0: 900, 1: 100 }, 2), 100);
  });
});

// ─── resolveWordSpans ───────────────────────────────────────────────────────
// Offsets were re-derived by assuming one space between every token, which
// drifts as soon as Kokoro emits punctuation as its own token.
test("resolveWordSpans", async (t) => {
  await t.test("uses the server's spans when it aligned the word", () => {
    const text = "The quick brown fox.";
    const spans = kit.resolveWordSpans([
      { word: "The", start_char: 0, end_char: 3 },
      { word: "quick", start_char: 4, end_char: 9 },
      { word: "brown", start_char: 10, end_char: 15 },
      { word: "fox", start_char: 16, end_char: 19 },
    ]);
    for (const span of spans) {
      assert.equal(text.slice(span._start, span._end), span.word);
    }
  });

  await t.test("an unaligned word does not shift the ones after it", () => {
    // "1990" comes back as "nineteen" "ninety", which cannot be found in the
    // text. The next aligned word must snap back to the truth.
    const text = "In 1990 the world changed";
    const spans = kit.resolveWordSpans([
      { word: "In", start_char: 0, end_char: 2 },
      { word: "nineteen" },
      { word: "ninety" },
      { word: "the", start_char: 8, end_char: 11 },
      { word: "world", start_char: 12, end_char: 17 },
      { word: "changed", start_char: 18, end_char: 25 },
    ]);
    for (const span of spans) {
      if (span.start_char == null) continue;
      assert.equal(text.slice(span._start, span._end), span.word);
    }
  });

  await t.test("estimates from the previous word when nothing is aligned", () => {
    const spans = kit.resolveWordSpans([{ word: "one" }, { word: "two" }]);
    assert.deepEqual(
      spans.map((s) => [s._start, s._end]),
      [
        [0, 3],
        [4, 7],
      ]
    );
  });

  await t.test("handles an empty list", () => {
    assert.deepEqual(kit.resolveWordSpans([]), []);
  });
});

// ─── Citation markers (000047) ──────────────────────────────────────────────
// Wikipedia's "[7]" was read aloud as "seven", mid-sentence. The marker has to
// go from the paragraph text AND from the text index, or the chunk stops being
// an exact run of the page text and its highlighting is lost.
test("citation markers", async (t) => {
  const WIKI =
    '<p>Individuals weighted new information ("cold cognition").' +
    '<sup class="reference"><a href="#cite_note-7"><span>[</span>7<span>]</span></a></sup>' +
    ' More recent theories were motivational<sup><a href="#cite_note-2">[2]</a></sup> or affective.' +
    '<sup><i><a href="/wiki/Citation_needed">[citation needed]</a></i></sup></p>';
  const SPOKEN =
    'Individuals weighted new information ("cold cognition"). More recent theories were motivational or affective.';

  await t.test("are skipped from paragraph text when asked", () => {
    assert.deepEqual(paragraphsOf(bodyOf(WIKI), { skipCitations: true }), [SPOKEN]);
  });

  await t.test("are kept by default", () => {
    const [text] = paragraphsOf(bodyOf(WIKI));
    assert.match(text, /\[7\]/);
  });

  await t.test("the skipped paragraph is still found in the skipped index", () => {
    const body = bodyOf(WIKI);
    const [paragraph] = paragraphsOf(body, { skipCitations: true });
    const index = kit.buildTextIndex(body, { skipCitations: true });
    assert.notEqual(index.text.indexOf(paragraph), -1, index.text);
  });

  await t.test("a footnote superscript that links into the page is a marker", () => {
    const body = bodyOf('<p>As shown before<sup><a href="#fn1">1</a></sup>, it holds.</p>');
    assert.ok(kit.isCitationMarker(body.querySelector("sup")));
  });

  await t.test("an exponent is not", () => {
    const body = bodyOf("<p>E = mc<sup>2</sup> and x<sup>n+1</sup></p>");
    for (const sup of body.querySelectorAll("sup")) assert.ok(!kit.isCitationMarker(sup));
  });

  await t.test("a superscript linking off the page is not", () => {
    const body = bodyOf('<p>Trademark<sup><a href="https://example.com">TM</a></sup></p>');
    assert.ok(!kit.isCitationMarker(body.querySelector("sup")));
  });
});

// ─── Sentences (000053) ────────────────────────────────────────────────────
test("splitIntoSentences", async (t) => {
  const cases = [
    ["ends at . ! and ?", "One here. Two here! Three here? Four.", ["One here.", "Two here!", "Three here?", "Four."]],
    ["keeps text with no final stop", "First one. And then", ["First one.", "And then"]],
    ["does not end after a title", "Mr. Smith met Dr. Jones.", ["Mr. Smith met Dr. Jones."]],
    ["does not end after an initial", "J. K. Rowling wrote it. Then more.", ["J. K. Rowling wrote it.", "Then more."]],
    ["does not end after an acronym with stops", "The U.S. Army said so. Next.", ["The U.S. Army said so.", "Next."]],
    ["does not end inside a number", "It rose 3.5 percent. Then fell.", ["It rose 3.5 percent.", "Then fell."]],
    ["does not end before a lower-case word", "Use e.g. this one. Done.", ["Use e.g. this one.", "Done."]],
    ["keeps a closing quote with its sentence", 'He said "Stop." Then he left.', ['He said "Stop."', "Then he left."]],
    ["ends before an opening quote", 'It was late. "Go home," she said.', ["It was late.", '"Go home," she said.']],
    ["ends before a number", "Chapter one ends. 2024 was the year.", ["Chapter one ends.", "2024 was the year."]],
  ];
  for (const [name, text, expected] of cases) {
    await t.test(name, () => assert.deepEqual(kit.splitIntoSentences(text), expected));
  }
});

test("splitParagraphIntoChunks gives one sentence per chunk", async (t) => {
  await t.test("each sentence of a short paragraph is its own chunk", () => {
    assert.deepEqual(kit.splitParagraphIntoChunks("A first sentence here. A second one."), [
      "A first sentence here.",
      "A second one.",
    ]);
  });

  await t.test("a sentence past the cap is cut at a clause, within the cap", () => {
    const clause = "a clause that runs on for quite a while, ";
    const sentence = `Start ${clause.repeat(20)}and the end.`;
    const chunks = kit.splitParagraphIntoChunks(sentence);
    assert.ok(chunks.length > 1);
    for (const c of chunks) assert.ok(c.length <= kit.MAX_CHUNK_CHARS, `${c.length} chars`);
    assert.ok(chunks[0].endsWith(","), chunks[0].slice(-20));
    assert.equal(chunks.join(" "), sentence);
  });

  await t.test("a sentence with no clause or space past the cap is still cut", () => {
    const chunks = kit.splitParagraphIntoChunks("x".repeat(kit.MAX_CHUNK_CHARS + 10));
    assert.deepEqual(chunks.map((c) => c.length), [kit.MAX_CHUNK_CHARS, 10]);
  });

  await t.test("does not split before a dash or an ellipsis, which start no sentence", () => {
    assert.deepEqual(kit.splitParagraphIntoChunks("Before it. (…) After it."), ["Before it. (…) After it."]);
    assert.deepEqual(kit.splitParagraphIntoChunks("Before it. — After it."), ["Before it. — After it."]);
  });

  await t.test("every chunk is an exact run of the paragraph, so it can be highlighted", () => {
    const paragraph =
      'Mr. Smith said "No." Then, at 3.5 km, he stopped! Why? See https://example.com/x for more. The end';
    for (const c of kit.splitParagraphIntoChunks(paragraph)) {
      assert.ok(paragraph.includes(c), c);
    }
  });
});

// ─── What is not read (000058) ─────────────────────────────────────────────
test("extractParagraphs skips page furniture by what the markup says", async (t) => {
  const BODY = "A paragraph of the article, long enough to be read aloud.";
  const only = (html) => paragraphsOf(bodyOf(`${html}<p>${BODY}</p>`));

  const cases = [
    ["a nav", `<nav><p>Home, About, and all the other places to go.</p></nav>`],
    ["an aside", `<aside><p>A sidebar with related reading in it, long enough.</p></aside>`],
    ["a form and its labels", `<form><label>Your name, please, in full if you can.</label><textarea>draft</textarea></form>`],
    ["a button", `<p><button>Subscribe to the newsletter today.</button></p>`],
    ["role=navigation", `<div role="navigation"><p>Previous article and the next article too.</p></div>`],
    ["role=banner", `<div role="banner"><p>The site's banner with its long tagline here.</p></div>`],
    ["the hidden attribute", `<p hidden>Text the page keeps but never shows to anyone.</p>`],
    ["aria-hidden", `<p aria-hidden="true">Text hidden from assistive technology entirely.</p>`],
    ["display:none", `<p style="display: none">A collapsed section's long text, not shown.</p>`],
    ["a site header", `<header><p>The site's name and its long tagline go here.</p></header>`],
    ["a data table", `<table><tr><th>Year</th><th>Event</th></tr><tr><td>1779</td><td>Kratzenstein's vowel machine won a prize.</td></tr></table>`],
    ["a code listing", `<pre><code>for (const word of sentence.split(" ")) speak(word);</code></pre>`],
    ["a menu of links", `<ul><li><a href="/a">The first section of the site</a></li><li><a href="/b">The second section of the site</a></li></ul>`],
  ];
  for (const [name, html] of cases) {
    await t.test(`skips ${name}`, () => assert.deepEqual(only(html), [BODY]));
  }

  await t.test("reads a layout table, as on Hacker News", () => {
    const html = `<table><tr><td>A comment laid out in a table cell, long enough to read.</td></tr></table>`;
    assert.deepEqual(only(html), ["A comment laid out in a table cell, long enough to read.", BODY]);
  });

  await t.test("reads an article's own header, which holds its title", () => {
    const body = bodyOf(`<article><header><h1>Title</h1></header><p>${BODY}</p></article>`);
    assert.deepEqual(paragraphsOf(body), ["Title", BODY]);
  });

  await t.test("reads a paragraph with a link in it, as long as it is mostly prose", () => {
    const text = "Read the full report on the agency's site before deciding.";
    const html = `<p>Read the full <a href="/r">report</a> on the agency's site before deciding.</p>`;
    assert.deepEqual(only(html), [text, BODY]);
  });

  await t.test("drops [edit] beside a heading, but not a citation when asked to read them", () => {
    const body = bodyOf(
      `<h2>History<span class="mw-editsection"><span>[</span><a href="/e">edit</a><span>]</span></span></h2>` +
        `<p>${BODY}<sup><a href="#c1">[1]</a></sup></p>`
    );
    assert.deepEqual(paragraphsOf(body, { skipCitations: false }), ["History", `${BODY}[1]`]);
  });

  await t.test("goes into <main> when the page marks one", () => {
    const body = bodyOf(`<div><p>Promotional text outside the main region, long enough.</p></div><main><p>${BODY}</p></main>`);
    assert.deepEqual(paragraphsOf(body), [BODY]);
  });

  await t.test("does not skip a display:contents container whose checkVisibility() is false (000087)", () => {
    const dom = new JSDOM(
      `<!doctype html><body>
        <ul class="a11y-menu"><li><a href="#content">Skip to main content</a></li></ul>
        <main id="content" style="display: contents">
          <h1>Using the Web Speech API</h1>
          <p>${BODY}</p>
          <div style="display: contents; visibility: hidden"><p>Hidden inside display:contents with visibility:hidden.</p></div>
          <div style="display: none"><div style="display: contents"><p>Hidden inside display:none ancestor.</p></div></div>
        </main>
      </body>`
    );
    const { document, getComputedStyle } = dom.window;
    // Simulate a real browser's Element.prototype.checkVisibility(): returns
    // false for display:contents (no CSS box), display:none, and visibility:hidden.
    dom.window.Element.prototype.checkVisibility = function ({ visibilityProperty } = {}) {
      for (let el = this; el && el.nodeType === 1; el = el.parentElement) {
        const s = getComputedStyle(el);
        if (s.display === "none") return false;
        if (visibilityProperty && (s.visibility === "hidden" || s.visibility === "collapse")) {
          return false;
        }
      }
      return getComputedStyle(this).display !== "contents";
    };

    const paragraphs = kit.extractParagraphs(document);
    assert.deepEqual(paragraphs, ["Using the Web Speech API", BODY]);

    const index = kit.buildTextIndex(document.body);
    assert.ok(!index.text.includes("Hidden inside display:contents"));
    assert.ok(!index.text.includes("Hidden inside display:none"));
    for (const p of paragraphs) {
      assert.notEqual(kit.findChunkOffset(index.text, p, 0), -1, `missing in index: ${p}`);
    }
  });

  await t.test("skips <mdn-code-example> and syntax-highlighted <pre> without <code>, while reading plain <pre> (000087)", () => {
    const body = bodyOf(`
      <mdn-code-example class="brush: js">const x = 1; console.log(x);</mdn-code-example>
      <pre class="notranslate css-formal-syntax"><span class="token property">display =</span> inline | block</pre>
      <pre class="brush: js notranslate">const speech = window.speechSynthesis;</pre>
      <pre class="language-python">def greet(): return "hello world"</pre>
      <pre>Two roads diverged in a yellow wood, and sorry I could not travel both.</pre>
      <p>${BODY}</p>
    `);
    const paragraphs = paragraphsOf(body);
    assert.deepEqual(paragraphs, [
      "Two roads diverged in a yellow wood, and sorry I could not travel both.",
      BODY,
    ]);
    const index = kit.buildTextIndex(body);
    assert.ok(!index.text.includes("console.log"));
    assert.ok(!index.text.includes("display ="));
    assert.ok(!index.text.includes("speechSynthesis"));
    assert.ok(!index.text.includes("def greet"));
    for (const p of paragraphs) {
      assert.notEqual(kit.findChunkOffset(index.text, p, 0), -1, `missing in index: ${p}`);
    }
  });

  await t.test("drops orphan headings while preserving nested and populated headings (000093)", () => {
    const body = bodyOf(`
      <article>
        <h1>Raven</h1>
        <p>A raven is any of several large-bodied passerine bird species.</p>
        <h2>Behavior</h2>
        <h3>Empty subsection</h3>
        <ul><li><a href="/a">Only a link</a></li></ul>
        <h3>Intelligence</h3>
        <p>Ravens are highly intelligent birds known for problem solving.</p>
        <h2>See also</h2>
        <ul>
          <li><a href="/c">Cultural depictions of ravens</a></li>
          <li><a href="/t">Ravens of the Tower of London</a></li>
        </ul>
        <h2>References</h2>
        <p>Simpson, J.; Weiner, E., eds. (1989). Oxford English Dictionary.</p>
        <h2>External links</h2>
        <ul><li><a href="/e">External link only</a></li></ul>
      </article>
    `);
    assert.deepEqual(paragraphsOf(body), [
      "Raven",
      "A raven is any of several large-bodied passerine bird species.",
      "Behavior",
      "Intelligence",
      "Ravens are highly intelligent birds known for problem solving.",
      "References",
      "Simpson, J.; Weiner, E., eds. (1989). Oxford English Dictionary.",
    ]);

    // A degenerate document made only of headings still reads its headings.
    assert.deepEqual(paragraphsOf(bodyOf("<h1>Only a title</h1>")), ["Only a title"]);
  });

  await t.test("skips sr-only/visually-hidden elements, highlight-wrapped <pre>, and chrome around a single <article> in <main> (000093)", () => {
    const dom = new JSDOM(`<!doctype html><body>
      <main>
        <h2 class="sr-only">Repository navigation</h2>
        <div class="sidebar">
          <h2 class="visually-hidden">Sidebar</h2>
          <h3>Stars</h3>
          <h3>Forks</h3>
        </div>
        <article class="markdown-body">
          <h1>Project README</h1>
          <p>A complete introduction paragraph explaining what the project does.</p>
          <div class="highlight highlight-source-python"><pre><span class="pl-k">import</span> torch</pre></div>
          <p>Closing paragraph explaining license and usage details clearly.</p>
        </article>
      </main>
    </body>`);
    const doc = dom.window.document;
    const paragraphs = kit.extractParagraphs(doc);
    assert.deepEqual(paragraphs, [
      "Project README",
      "A complete introduction paragraph explaining what the project does.",
      "Closing paragraph explaining license and usage details clearly.",
    ]);
    const index = kit.buildTextIndex(doc.body);
    assert.ok(!index.text.includes("Repository navigation"));
    assert.ok(!index.text.includes("import torch"));
    for (const p of paragraphs) {
      assert.notEqual(kit.findChunkOffset(index.text, p, 0), -1, `missing in index: ${p}`);
    }

    // When <main> places its <h1> outside <article>, keep <main> so the title is not lost.
    const withOuterTitle = new JSDOM(`<!doctype html><body>
      <main>
        <h1>Outer Page Title</h1>
        <article><p>A complete article paragraph sitting below the outer title heading.</p></article>
      </main>
    </body>`).window.document;
    assert.deepEqual(kit.extractParagraphs(withOuterTitle), [
      "Outer Page Title",
      "A complete article paragraph sitting below the outer title heading.",
    ]);

    // Browser CSS-module 1x1 clipped visually-hidden elements are skipped too.
    const clippedDom = new JSDOM(`<!doctype html><body>
      <main>
        <h2 id="vh" class="css-hashed-vh">Hidden landmark</h2>
        <p>Visible body paragraph long enough to be read aloud cleanly.</p>
      </main>
    </body>`);
    const vh = clippedDom.window.document.getElementById("vh");
    vh.checkVisibility = () => true;
    vh.getBoundingClientRect = () => ({ width: 1, height: 1 });
    const origGetComputed = clippedDom.window.getComputedStyle;
    clippedDom.window.getComputedStyle = (el) =>
      el === vh
        ? { overflow: "hidden", clip: "rect(0px, 0px, 0px, 0px)", clipPath: "inset(50%)" }
        : origGetComputed.call(clippedDom.window, el);
    assert.deepEqual(kit.extractParagraphs(clippedDom.window.document), [
      "Visible body paragraph long enough to be read aloud cleanly.",
    ]);
  });
});

// ─── Short prose list items (000072) ───────────────────────────────────────
test("extractParagraphs reads short prose list items without leaking navigation lists (000072)", async (t) => {
  await t.test("reads short bullet items like work/career; and traveling; and finds them in the index", () => {
    const body = bodyOf(
      `<article>` +
        `<p>There are five areas I focus on every single year:</p>` +
        `<ul>` +
          `<li>work/career;</li>` +
          `<li>blogging, "public relations";</li>` +
          `<li>traveling;</li>` +
          `<li>lifestyle (mostly physical health, looks, comfort);</li>` +
          `<li>socializing and human connections.</li>` +
        `</ul>` +
      `</article>`
    );
    const paragraphs = paragraphsOf(body);
    assert.deepEqual(paragraphs, [
      "There are five areas I focus on every single year:",
      "work/career;",
      'blogging, "public relations";',
      "traveling;",
      "lifestyle (mostly physical health, looks, comfort);",
      "socializing and human connections.",
    ]);
    const index = kit.buildTextIndex(body);
    let from = 0;
    for (const chunk of kit.buildChunks(paragraphs).chunks) {
      const at = kit.findChunkOffset(index.text, chunk.text, from);
      assert.notEqual(at, -1, `not in index: ${chunk.text}`);
      from = at;
    }
  });

  await t.test("reads short items in loose Markdown lists (<li><p>...</p></li>) and nested lists", () => {
    const body = bodyOf(
      `<article>` +
        `<ul>` +
          `<li><p>Milk</p></li>` +
          `<li><p>Eggs</p></li>` +
          `<li>Fruit<ul><li>Apples</li><li>Pears</li></ul></li>` +
        `</ul>` +
      `</article>`
    );
    assert.deepEqual(paragraphsOf(body), ["Milk", "Eggs", "Fruit", "Apples", "Pears"]);
  });

  await t.test("skips plain active items inside link menus, pagination, and breadcrumbs", () => {
    const BODY = "A paragraph of the article, long enough to be read aloud.";
    const body = bodyOf(
      `<div class="tabs"><ul><li><a href="/">Home</a></li><li><strong>Blog</strong></li><li><a href="/about">About</a></li></ul></div>` +
      `<ol class="crumbs"><li><a href="/">Home</a></li><li><a href="/train">Train</a></li><li>Goals</li></ol>` +
      `<p>${BODY}</p>` +
      `<ul class="pages"><li><a href="?p=1">1</a></li><li class="current">2</li><li><a href="?p=3">3</a></li><li><a href="?p=2">Next</a></li></ul>`
    );
    assert.deepEqual(paragraphsOf(body), [BODY]);
  });

  await t.test("does not leak short metadata divs inside comment or card list items", () => {
    const body = bodyOf(
      `<ol class="comments">` +
        `<li>` +
          `<div class="meta"><span>Alice</span> <time>2 hours ago</time></div>` +
          `<p>This is a full comment worth reading aloud.</p>` +
        `</li>` +
      `</ol>`
    );
    assert.deepEqual(paragraphsOf(body), ["This is a full comment worth reading aloud."]);
  });

  await t.test("still skips link-only items inside a prose list", () => {
    const body = bodyOf(
      `<article>` +
        `<ul>` +
          `<li>work/career;</li>` +
          `<li><a href="/more">Read more</a></li>` +
          `<li>traveling;</li>` +
        `</ul>` +
      `</article>`
    );
    assert.deepEqual(paragraphsOf(body), ["work/career;", "traveling;"]);
  });
});

// ─── From a point on the page to the index (000039) ─────────────────────────
test("positionInIndex", async (t) => {
  const body = bodyOf(
    `<p>First para here.</p>\n  <p>Second <b>bold</b> para.</p><script>var x = 1;</script><p>Third.</p>`
  );
  const index = kit.buildTextIndex(body);
  const [p1, p2, , p3] = body.children;
  const text = (i) => index.text.slice(i, i + 6);

  await t.test("a point inside a text node lands on that character", () => {
    assert.equal(text(kit.positionInIndex(index, p1.firstChild, 6)), "para h");
  });

  await t.test("the start of a paragraph lands on its first letter, not the space before it", () => {
    assert.equal(text(kit.positionInIndex(index, p2.firstChild, 0)), "Second");
  });

  await t.test("a point between elements moves forward to the next text", () => {
    assert.equal(text(kit.positionInIndex(index, p2, 1)), "bold p");
  });

  await t.test("a point in text the index skips moves forward past it", () => {
    const script = body.querySelector("script");
    assert.equal(text(kit.positionInIndex(index, script.firstChild, 2)), "Third.");
  });

  await t.test("nothing after the point gives -1", () => {
    assert.equal(kit.positionInIndex(index, p3.firstChild, 6), -1);
  });

  await t.test("every character maps back to itself", () => {
    for (let i = 0; i < index.text.length; i++) {
      if (index.text[i] === " ") continue;
      assert.equal(kit.positionInIndex(index, index.nodes[i], index.offsets[i]), i);
    }
  });
});

// Kokoro spelled "GTA VI" as letters (000063). The engine is sent a spoken
// form, and its word spans are mapped back so the page's "VI" lights up.
test("spokenForm reads Roman numerals as numbers", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("two or more letters after a capitalised word", () => {
    assert.equal(spoken("Now with the launch of GTA VI you may lose"), "Now with the launch of GTA six you may lose");
    assert.equal(spoken("After World War II ended."), "After World War two ended.");
    assert.equal(spoken("Rocky IV, then Chapter XXXIX."), "Rocky four, then Chapter thirty-nine.");
    assert.equal(spoken("Henry VIII"), "Henry eight");
  });

  await t.test("a lone V or X only after an all-caps name", () => {
    assert.equal(spoken("still making millions from GTA V."), "still making millions from GTA five.");
    assert.equal(spoken("replace GTA V online"), "replace GTA five online");
    assert.equal(spoken("Mac OS X"), "Mac OS ten");
    assert.equal(spoken("Malcolm X spoke"), "Malcolm X spoke");
    assert.equal(spoken("Plan V"), "Plan V");
  });

  await t.test("leaves everything else alone", () => {
    for (const text of [
      "I think I said so.",       // the pronoun
      "Then I went home.",        // after a capital, still the pronoun
      "Buy the CD and MIX it",    // not made of I, V and X alone
      "GTA-V and GTA VIs",        // joined to something
      "Mr. V",                    // punctuation between
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  // espeak-ng, behind the browser engine, read "an IV drip" as "an roman
  // four drip" (000066). A run kept as letters is sent spelled out.
  await t.test("a run kept as letters is sent hyphenated, so it is spelled", () => {
    assert.equal(spoken("The nurse started an IV drip."), "The nurse started an I-V drip.");
    assert.equal(spoken("VI is an editor"), "V-I is an editor");
    assert.equal(spoken("Section IIII"), "Section I-I-I-I");
    assert.equal(spoken("Malcolm X spoke"), "Malcolm X spoke");
  });

  await t.test("a spelled run is highlighted as written", () => {
    const page = "an IV drip";
    const { text, edits } = kit.spokenForm(page);
    const spans = kit.spansToPage(
      [
        { word: "an", start_char: 0, end_char: 2 },
        { word: "I-V", start_char: text.indexOf("I-V"), end_char: text.indexOf("I-V") + 3 },
        { word: "drip", start_char: text.indexOf("drip"), end_char: text.indexOf("drip") + 4 },
      ],
      edits
    );
    assert.deepEqual(spans.map((s) => page.slice(s.start_char, s.end_char)), ["an", "IV", "drip"]);
  });

  await t.test("leading Roman section headings read as numbers and stay one chunk", () => {
    assert.deepEqual(kit.splitParagraphIntoChunks("I. INTRODUCTION"), ["I. INTRODUCTION"]);
    assert.deepEqual(kit.splitParagraphIntoChunks("II. THOUGHT EXPERIMENT"), ["II. THOUGHT EXPERIMENT"]);
    assert.deepEqual(kit.splitParagraphIntoChunks("III. CONCLUSION"), ["III. CONCLUSION"]);
    assert.deepEqual(
      kit.splitParagraphIntoChunks("We finished Part II. Next we begin."),
      ["We finished Part II.", "Next we begin."]
    );

    assert.equal(spoken("I. INTRODUCTION"), "one: INTRODUCTION");
    assert.equal(spoken("II. THOUGHT EXPERIMENT"), "two: THOUGHT EXPERIMENT");
    assert.equal(spoken("III. CONCLUSION"), "three: CONCLUSION");
    assert.equal(spoken("IV. Related Work"), "four: Related Work");
    assert.equal(spoken("I. Introduction"), "one: Introduction");

    // Word highlights map "one:" back onto "I." and keep "INTRODUCTION" exact.
    const { text: headingSpoken, edits: headingEdits } = kit.spokenForm("I. INTRODUCTION");
    const headingSpans = kit.spansToPage(
      [
        { word: "one:", start_char: 0, end_char: 4 },
        { word: "INTRODUCTION", start_char: 5, end_char: 17 },
      ],
      headingEdits
    );
    assert.equal(headingSpoken, "one: INTRODUCTION");
    assert.deepEqual(
      headingSpans.map((s) => "I. INTRODUCTION".slice(s.start_char, s.end_char)),
      ["I.", "INTRODUCTION"]
    );

    // Author initials in prose/citations stay untouched.
    assert.equal(spoken("I. Asimov wrote Foundation."), "I. Asimov wrote Foundation.");
    assert.equal(spoken("I. M. Pei designed the museum."), "I. M. Pei designed the museum.");
    assert.equal(spoken("X. Wang et al., 2026."), "X. Wang et al., 2026.");
  });

  await t.test("no edits when nothing changes", () => {
    assert.deepEqual(kit.spokenForm("Plain text.").edits, []);
  });
});

test("spansToPage maps spoken offsets back onto the page text", async (t) => {
  // Spans as the server returns them, counted into the spoken text.
  const spansOf = (spokenText, words) => {
    let from = 0;
    return words.map((word) => {
      const at = spokenText.indexOf(word, from);
      from = at + word.length;
      return { word, start_char: at, end_char: at + word.length };
    });
  };

  await t.test("a replaced word covers the numeral, and later words shift back", () => {
    const page = "From GTA V to GTA VI soon.";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "From GTA five to GTA six soon.");
    const spans = kit.spansToPage(spansOf(text, ["From", "GTA", "five", "to", "GTA", "six", "soon", "."]), edits);
    assert.deepEqual(
      spans.map((s) => page.slice(s.start_char, s.end_char)),
      ["From", "GTA", "V", "to", "GTA", "VI", "soon", "."]
    );
  });

  await t.test("a span over part of a replaced word still covers the numeral", () => {
    const page = "Part XXI ends";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "Part twenty-one ends");
    // A tokenizer may split "twenty-one" into "twenty", "-" and "one".
    const spans = kit.spansToPage(spansOf(text, ["twenty", "-", "one", "ends"]), edits);
    assert.deepEqual(spans.map((s) => page.slice(s.start_char, s.end_char)), ["XXI", "XXI", "XXI", "ends"]);
  });

  await t.test("a word without a span is left for resolveWordSpans", () => {
    const { edits } = kit.spokenForm("GTA VI");
    const spans = kit.spansToPage([{ word: "six", start_char: null, end_char: null }], edits);
    assert.equal(spans[0].start_char, null);
  });
});

// Kokoro read "$3.8B" as "three point eight B" (000064).
test("spokenForm reads amounts with a unit letter as words", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("the amounts on the page that found it", () => {
    assert.equal(spoken("They've made ~825M last 12 month"), "They've made about 825 million last 12 month");
    assert.equal(spoken("announced $3.8B in gross sales"), "announced 3.8 billion dollars in gross sales");
    assert.equal(spoken("(about 32.5M units)."), "(about 32.5 million units).");
    assert.equal(spoken("made ~$2.5B in revenue"), "made about 2.5 billion dollars in revenue");
  });

  await t.test("other currencies, units and spellings", () => {
    assert.equal(spoken("£5m a year"), "5 million pounds a year");
    assert.equal(spoken("€1.2bn deal"), "1.2 billion euros deal");
    assert.equal(spoken("a $50K salary"), "a 50 thousand dollars salary");
    assert.equal(spoken("$1.1T market"), "1.1 trillion dollars market");
    assert.equal(spoken("1,200M users"), "1,200 million users");
    assert.equal(spoken("70B parameters"), "70 billion parameters");
    assert.equal(spoken("$5M/year"), "5 million dollars/year");
  });

  await t.test("leaves everything else alone", () => {
    for (const text of [
      "a 4K screen",          // K needs a currency sign
      "a 3T magnet",          // so does T
      "ran 100m",             // lowercase m without one is metres
      "costs $825 now",       // no unit: the engine says dollars itself
      "code 0x1B",            // part of a hex number
      "about ~ half",         // a tilde before no number
      "path~2",               // a tilde inside a word
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("a highlighted word lands on the amount it came from", () => {
    const page = "made ~$2.5B in revenue";
    const { text, edits } = kit.spokenForm(page);
    const words = ["made", "about", "2.5", "billion", "dollars", "in", "revenue"];
    let from = 0;
    const spans = words.map((word) => {
      const at = text.indexOf(word, from);
      from = at + word.length;
      return { word, start_char: at, end_char: at + word.length };
    });
    kit.spansToPage(spans, edits);
    assert.deepEqual(
      spans.map((s) => page.slice(s.start_char, s.end_char)),
      ["made", "~", "$2.5B", "$2.5B", "$2.5B", "in", "revenue"]
    );
  });
});

// Both engines spelled "a 5MB file" as "a 5 M-B file" (000067).
test("spokenForm reads data sizes and rates as words", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("a size describing something stays singular, a quantity is plural", () => {
    assert.equal(spoken("a 5MB file"), "a 5 megabyte file");
    assert.equal(spoken("a 2TB disk and an 8GiB stick"), "a 2 terabyte disk and an 8 gibibyte stick");
    assert.equal(spoken("16GB of RAM"), "16 gigabytes of ram");
    assert.equal(spoken("it is 5 MB"), "it is 5 megabytes");
    assert.equal(spoken("only 1GB left"), "only 1 gigabyte left");
    assert.equal(spoken("500KB and 3kB"), "500 kilobytes and 3 kilobytes");
  });

  await t.test("rates are per second, in bits or bytes as written", () => {
    assert.equal(spoken("a 100Mbps link"), "a 100 megabits per second link");
    assert.equal(spoken("10Gb/s over fibre"), "10 gigabits per second over fibre");
    assert.equal(spoken("copies at 50 MB/s"), "copies at 50 megabytes per second");
  });

  await t.test("leaves everything else alone", () => {
    for (const text of [
      "a 5Mb file",      // bare Mb: megabits or megabytes, nobody agrees
      "5MBs",            // the unit runs into more letters
      "a 3GHz chip",     // the engines say GHz themselves
      "the MB was fine", // no number
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("the digits keep their own highlight", () => {
    const page = "a 5MB file";
    const { text, edits } = kit.spokenForm(page);
    const words = ["a", "5", "megabyte", "file"];
    let from = 0;
    const spans = words.map((word) => {
      const at = text.indexOf(word, from);
      from = at + word.length;
      return { word, start_char: at, end_char: at + word.length };
    });
    kit.spansToPage(spans, edits);
    assert.deepEqual(spans.map((s) => page.slice(s.start_char, s.end_char)), ["a", "5", "MB", "file"]);
  });
});

// espeak-ng, behind the browser engine, spelled "RAM" as "R-A-M" (000068).
test("spokenForm sends acronyms said as words in lowercase", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("the listed ones", () => {
    assert.equal(spoken("16 gigabytes of RAM and a LAN party"), "16 gigabytes of ram and a lan party");
    assert.equal(spoken("Enter your PIN, then the ROM loads."), "Enter your pin, then the rom loads.");
  });

  await t.test("leaves the rest as written", () => {
    for (const text of [
      "the GPU and the CD",  // spelled, rightly
      "NASA and ASCII",      // espeak already says these
      "RAMs and ROM-based",  // joined to more
      "Ram and ram",         // not capitals
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("the list is generated, sorted and all capitals", () => {
    const source = require("node:fs").readFileSync(require.resolve("../extension/lib/textkit.js"), "utf8");
    const block = source.slice(source.indexOf("BEGIN GENERATED"), source.indexOf("END GENERATED"));
    const words = block.slice(block.indexOf("`") + 1, block.lastIndexOf("`")).trim().split(/\s+/);
    assert.ok(words.includes("RAM"));
    assert.deepEqual(words, [...words].sort());
    assert.ok(words.every((w) => /^[A-Z]{2,6}$/.test(w)));
  });
});

// English espeak-ng read every Japanese/CJK character as "Japanese letter" (000074).
test("spokenForm skips non-Latin script runs and cleans up glosses (000074)", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("strips katana and Godzilla Wikipedia glosses cleanly", () => {
    assert.equal(
      spoken("A katana (刀, かたな; lit. 'one-sided blade') is a Japanese sword."),
      "A katana (lit. 'one-sided blade') is a Japanese sword."
    );
    assert.equal(
      spoken("The specific term is uchigatana (打刀, うちがたな; lit. 'striking sword') and the term katana (刀) often refers to swords."),
      "The specific term is uchigatana (lit. 'striking sword') and the term katana often refers to swords."
    );
    assert.equal(
      spoken('Godzilla (Japanese: ゴジラ, Hepburn: Gojira) comes from gorira (ゴリラ, "gorilla") and kujira (鯨, "whale").'),
      'Godzilla (Hepburn: Gojira) comes from gorira ("gorilla") and kujira ("whale").'
    );
    assert.equal(
      spoken("Gojira (ゴジラ), or Gujira (グジラ), is famous."),
      "Gojira, or Gujira, is famous."
    );
  });

  await t.test("handles other non-Latin scripts, trailing glosses, and inline runs", () => {
    assert.equal(spoken("Tokyo (Japanese: 東京) is huge."), "Tokyo is huge.");
    assert.equal(spoken("Beijing (Chinese: 北京; pinyin: Běijīng) and Moscow (Russian: Москва)."), "Beijing (pinyin: Běijīng) and Moscow.");
    assert.equal(spoken("Democracy (Ancient Greek: δημοκρατία, romanized: dēmokratía) began early."), "Democracy (romanized: dēmokratía) began early.");
    assert.equal(spoken("Cairo (Arabic: القاهرة, romanized: al-Qāhirah) sits on the Nile."), "Cairo (romanized: al-Qāhirah) sits on the Nile.");
    assert.equal(spoken("From gorilla (gorira, ゴリラ) and whale (kujira, 鯨)."), "From gorilla (gorira) and whale (kujira).");
    assert.equal(spoken("The word 刀 means blade."), "The word means blade.");
    assert.equal(spoken("PortalのGLaDOS speaks."), "Portal GLaDOS speaks.");
    assert.equal(spoken("A ゲームキャラ review."), "A review.");
  });

  await t.test("keeps Latin diacritics, IPA marks, and lone Greek math/science symbols", () => {
    for (const text of [
      "The katana belongs to the nihontō family, also known as daitō.",
      "Café, naïve résumé in İstanbul and München.",
      "Vowel notation [aː] and /ˈklɪə/ stays intact.",
      "A 5 μm wire, a β-blocker, 3.14π, and a 10 Ω resistor.",
    ]) {
      assert.equal(spoken(text), text);
      assert.deepEqual(kit.spokenForm(text).edits, []);
    }
  });

  await t.test("keeps word highlighting aligned on the original page text via spansToPage", () => {
    const page = "A katana (刀, かたな; lit. 'one-sided blade') and katana (刀) often appear.";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "A katana (lit. 'one-sided blade') and katana often appear.");
    const words = ["A", "katana", "lit.", "one-sided", "blade", "and", "katana", "often", "appear"];
    let from = 0;
    const spans = words.map((word) => {
      const at = text.indexOf(word, from);
      assert.notEqual(at, -1, word);
      from = at + word.length;
      return { word, start_char: at, end_char: at + word.length };
    });
    kit.spansToPage(spans, edits);
    assert.deepEqual(
      spans.map((s) => page.slice(s.start_char, s.end_char)),
      words
    );
  });
});

// Wikipedia's Katana page had "60 cm (24 in)" read as "sixty si em" (000075).
test("spokenForm reads measurement units as words (000075)", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("expands metric, imperial, rate, time, and area/volume units with agreement", () => {
    assert.equal(spoken("approximately 60 cm (24 in)."), "approximately 60 centimeters (24 inches).");
    assert.equal(spoken("60cm and 5mm and 10 km"), "60 centimeters and 5 millimeters and 10 kilometers");
    assert.equal(spoken("1 cm, 1 ft, 1 lb, 1 oz, 1 ms"), "1 centimeter, 1 foot, 1 pound, 1 ounce, 1 millisecond");
    assert.equal(spoken("6 ft, 2.5 kg, 500 mL, 12 lbs, 8 oz"), "6 feet, 2.5 kilograms, 500 milliliters, 12 pounds, 8 ounces");
    assert.equal(spoken("120 km/h (75 mph) or 10 m/s"), "120 kilometers per hour (75 miles per hour) or 10 meters per second");
    assert.equal(spoken("15ms latency and 50 ns"), "15 milliseconds latency and 50 nanoseconds");
    assert.equal(spoken("50 km² and 1 m² and 250 cm³"), "50 square kilometers and 1 square meter and 250 cubic centimeters");
    assert.equal(spoken("~60 cm long"), "about 60 centimeters long");
  });

  await t.test("keeps modifiers singular after a/an or a hyphen", () => {
    assert.equal(spoken("a 60 cm blade"), "a 60 centimeter blade");
    assert.equal(spoken("a 60-cm blade and a 24-in bar"), "a 60-centimeter blade and a 24-inch bar");
    assert.equal(spoken("an 8 mm bolt and a 60–70 cm sword"), "an 8 millimeter bolt and a 60–70 centimeter sword");
    assert.equal(spoken("a 3nm chip"), "a 3 nanometer chip");
  });

  await t.test("handles 'in' only in measurement contexts and never in prose", () => {
    assert.equal(spoken("60 cm (24 in)"), "60 centimeters (24 inches)");
    assert.equal(spoken("The blade is 24 in."), "The blade is 24 inches.");
    assert.equal(spoken("12 in × 24 in"), "12 inches × 24 inches");
    assert.equal(spoken("24in monitor"), "24 inches monitor");
    for (const text of [
      "born in 1954",
      "50 in total",
      "2 in 2018, which demonstrated it",
      "2005 in macOS Tiger",
      "1 in 5 people",
      "2024 in-depth report",
      "about $5 in)",
      "measured in cm",
      "ran 100m",
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("keeps digits and unit highlights separate via spansToPage", () => {
    const page = "approximately 60 cm (24 in) and 5mm.";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "approximately 60 centimeters (24 inches) and 5 millimeters.");
    const words = ["approximately", "60", "centimeters", "24", "inches", "and", "5", "millimeters"];
    let from = 0;
    const spans = words.map((word) => {
      const at = text.indexOf(word, from);
      assert.notEqual(at, -1, word);
      from = at + word.length;
      return { word, start_char: at, end_char: at + word.length };
    });
    kit.spansToPage(spans, edits);
    assert.deepEqual(
      spans.map((s) => page.slice(s.start_char, s.end_char)),
      ["approximately", "60", "cm", "24", "in", "and", "5", "mm"]
    );
  });
});

// Wikipedia's Kuzgun Dam page read "23 MW" as "23 M-W" (000092).
test("spokenForm reads power, energy, and frequency units as words (000092)", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("expands power, energy, and frequency units with singular/plural agreement", () => {
    assert.equal(
      spoken("The dam has a 23 MW power station and generates 36 GWh."),
      "The dam has a 23 megawatt power station and generates 36 gigawatt hours."
    );
    assert.equal(
      spoken("Installed capacity is 23 MW, 10 kW, 5 GW, 2 TW, and 500 mW."),
      "Installed capacity is 23 megawatts, 10 kilowatts, 5 gigawatts, 2 terawatts, and 500 milliwatts."
    );
    assert.equal(
      spoken("1 MW, 1 kW, 1 kWh, 1 Wh, and 1 Hz"),
      "1 megawatt, 1 kilowatt, 1 kilowatt hour, 1 watt hour, and 1 hertz"
    );
    assert.equal(
      spoken("500 mWh, 50 Wh, 100 kWh, 10 MWh, and 1.5 TWh"),
      "500 milliwatt hours, 50 watt hours, 100 kilowatt hours, 10 megawatt hours, and 1.5 terawatt hours"
    );
    assert.equal(
      spoken("60 Hz display, 44.1 kHz audio, and 2 THz radiation"),
      "60 hertz display, 44.1 kilohertz audio, and 2 terahertz radiation"
    );
    assert.equal(
      spoken("23MW, 100KW, 50KWh, and 44.1KHz"),
      "23 megawatts, 100 kilowatts, 50 kilowatt hours, and 44.1 kilohertz"
    );
  });

  await t.test("keeps modifiers singular after a/an or a hyphen", () => {
    assert.equal(
      spoken("a 100-kWh battery, a 250 kW charger, and a 500-mW laser"),
      "a 100-kilowatt hour battery, a 250 kilowatt charger, and a 500-milliwatt laser"
    );
    assert.equal(spoken("a 20–30 MW plant"), "a 20–30 megawatt plant");
  });

  await t.test("leaves MHz/GHz, bare W, and non-unit contexts untouched", () => {
    for (const text of [
      "a 3GHz chip and 100 MHz radio",
      "I-40W and 5W-30 oil",
      "MW is a unit of power",
      "23MWs",
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("keeps digits and unit highlights aligned via spansToPage", () => {
    const page = "a 23 MW station and 36GWh total.";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "a 23 megawatt station and 36 gigawatt hours total.");
    const words = ["a", "23", "megawatt", "station", "and", "36", "gigawatt", "hours", "total"];
    let from = 0;
    const spans = words.map((word) => {
      const at = text.indexOf(word, from);
      assert.notEqual(at, -1, word);
      from = at + word.length;
      return { word, start_char: at, end_char: at + word.length };
    });
    kit.spansToPage(spans, edits);
    assert.deepEqual(
      spans.map((s) => page.slice(s.start_char, s.end_char)),
      ["a", "23", "MW", "station", "and", "36", "GWh", "GWh", "total"]
    );
  });
});

// Multi-language support (000043).
test("detectLanguage, voiceForLanguage, Unicode sentences, and language-scoped spokenForm (000043)", async (t) => {
  await t.test("detects language from <html lang> before falling back to text", () => {
    const doc = (lang, html = "<p>Hello world.</p>") =>
      new JSDOM(`<!doctype html><html${lang ? ` lang="${lang}"` : ""}><body>${html}</body></html>`).window.document;

    assert.equal(kit.detectLanguage(doc("fr-CA"), "Hello world"), "fr");
    assert.equal(kit.detectLanguage(doc("es-MX"), ""), "es");
    assert.equal(kit.detectLanguage(doc("en-GB"), ""), "en-gb");
    assert.equal(kit.detectLanguage(doc("pt-BR"), ""), "pt-br");
    assert.equal(kit.detectLanguage(doc("ja-JP"), ""), "ja");
    assert.equal(kit.detectLanguage(doc("zh-Hans"), ""), "zh");
    assert.equal(kit.detectLanguage(doc("hi-IN"), ""), "hi");

    // Without <html lang>, detects from script and stopwords.
    assert.equal(kit.detectLanguage(doc(""), "東京は日本の首都です。大阪も大きな都市です。"), "ja");
    assert.equal(kit.detectLanguage(doc(""), "北京是中国的首都，上海也很有名。"), "zh");
    assert.equal(kit.detectLanguage(doc(""), "नमस्ते दुनिया, यह एक हिंदी अनुच्छेद है।"), "hi");
    assert.equal(kit.detectLanguage(doc(""), "Les articles dans cette revue sont plus longs avec des exemples."), "fr");
    assert.equal(kit.detectLanguage(doc(""), "Los artículos en esta revista son más largos para los lectores."), "es");
    assert.equal(kit.detectLanguage(doc(""), "Gli articoli della rivista sono anche più lunghi per questo motivo."), "it");
    assert.equal(kit.detectLanguage(doc(""), "Os artigos desta revista não são mais longos para os leitores."), "pt-br");
    assert.equal(kit.detectLanguage(doc(""), "The articles in this magazine are longer than their summaries."), "en");
  });

  await t.test("picks a matching voice for the page language while preserving preferred voice when compatible", () => {
    assert.equal(kit.voiceForLanguage("en", "bm_george"), "bm_george");
    assert.equal(kit.voiceForLanguage("en", "ff_siwis"), "af_heart");
    assert.equal(kit.voiceForLanguage("fr", "af_heart"), "ff_siwis");
    assert.equal(kit.voiceForLanguage("es", "em_alex"), "em_alex");
    assert.equal(kit.voiceForLanguage("ja", "af_heart"), "jf_alpha");
    assert.equal(kit.voiceForLanguage("zh", "af_heart"), "zf_xiaoxiao");
  });

  await t.test("splits CJK and Devanagari sentences and keeps non-Latin chunks", () => {
    assert.deepEqual(
      kit.splitParagraphIntoChunks("東京は日本の首都です。大阪も有名です。"),
      ["東京は日本の首都です。", "大阪も有名です。"]
    );
    assert.deepEqual(
      kit.splitParagraphIntoChunks("¡Hola mundo! ¿Cómo estás hoy?"),
      ["¡Hola mundo!", "¿Cómo estás hoy?"]
    );
  });

  await t.test("spokenForm skips English-only rewrites and non-Latin stripping for non-English voices", () => {
    const jp = "刀（かたな）は日本の伝統的な剣です。";
    assert.deepEqual(kit.spokenForm(jp, { language: "ja" }), { text: jp, edits: [] });
    const fr = "La lame mesure 60 cm et coûte 5M euros.";
    assert.deepEqual(kit.spokenForm(fr, { language: "fr" }), { text: fr, edits: [] });
    // English voices still run all rules.
    assert.equal(kit.spokenForm("A katana (刀) is 60 cm.", { language: "en-us" }).text, "A katana is 60 centimeters.");
  });
});

// Title abbreviations, Wikipedia maintenance banners, and possessive word acronyms (000098).
test("military/title abbreviations, MediaWiki mbox skipping, and possessive word acronyms (000098)", async (t) => {
  await t.test("does not split sentences after Maj., Brig., Adm., or academic abbreviations", () => {
    assert.deepEqual(
      kit.splitParagraphIntoChunks("After Maj. Gen. Udi Adam resigned in October 2006, he took command."),
      ["After Maj. Gen. Udi Adam resigned in October 2006, he took command."]
    );
    assert.deepEqual(
      kit.splitParagraphIntoChunks("Brig. Gen. Smith met Adm. Jones to review Fig. 2 and pp. 12."),
      ["Brig. Gen. Smith met Adm. Jones to review Fig. 2 and pp. 12."]
    );
  });

  await t.test("skips MediaWiki editorial maintenance banners (ambox/xambox)", () => {
    const doc = new JSDOM(
      `<!doctype html><html><body><main>` +
        `<h1>Gadi Eisenkot</h1>` +
        `<table class="plainlinks metadata ambox ambox-content" role="presentation">` +
          `<tbody><tr><td>This article may be affected by a current event. (Learn how and when to remove this message)</td></tr></tbody>` +
        `</table>` +
        `<p>He was the 21st chief of staff of the Israel Defense Forces (IDF) from 2015 to 2019.</p>` +
      `</main></body></html>`
    ).window.document;
    const paras = kit.extractParagraphs(doc);
    assert.deepEqual(paras, [
      "Gadi Eisenkot",
      "He was the 21st chief of staff of the Israel Defense Forces (IDF) from 2015 to 2019.",
    ]);

    // Also verified against the real saved Wikipedia fixture (which has an ambox).
    const fs = require("node:fs");
    const path = require("node:path");
    const wikiDoc = new JSDOM(
      fs.readFileSync(path.join(__dirname, "fixtures", "pages", "wikipedia.html"), "utf8")
    ).window.document;
    const wikiText = kit.extractParagraphs(wikiDoc).join("\n");
    assert.ok(!wikiText.includes("Learn how and when to remove this message"), "Wikipedia ambox should be skipped");
  });

  await t.test("lowercases possessive word acronyms like RAM's", () => {
    assert.equal(kit.spokenForm("The RAM's bandwidth and the SIM's PIN.").text, "The ram's bandwidth and the sim's pin.");
  });
});

test("image captions and MediaWiki stub boxes (000107)", async (t) => {
  await t.test("skips figcaption, role=caption, and legacy thumbcaption by default, and reads them when skipCaptions is false", () => {
    const html =
      `<!doctype html><html><body><main>` +
        `<h1>2026 Barič explosions</h1>` +
        `<h2>Background</h2>` +
        `<figure><img src="plant.jpg" alt=""><figcaption>Aerial view over Barič plant, 2015</figcaption></figure>` +
        `<div class="thumb"><div class="thumbinner"><div class="thumbcaption">Legacy MediaWiki thumbnail caption text</div></div></div>` +
        `<div role="caption">Diagram showing blast radius across the river</div>` +
        `<p>The suburb of Barič has a population of around 6,600.</p>` +
      `</main></body></html>`;
    const doc = new JSDOM(html).window.document;

    const skippedParas = kit.extractParagraphs(doc);
    assert.deepEqual(skippedParas, [
      "2026 Barič explosions",
      "Background",
      "The suburb of Barič has a population of around 6,600.",
    ]);
    const skippedIndex = kit.buildTextIndex(doc.body);
    assert.ok(!skippedIndex.text.includes("Aerial view over Barič plant"));

    const withCaptions = kit.extractParagraphs(doc, { skipCaptions: false });
    assert.deepEqual(withCaptions, [
      "2026 Barič explosions",
      "Background",
      "Aerial view over Barič plant, 2015",
      "Legacy MediaWiki thumbnail caption text",
      "Diagram showing blast radius across the river",
      "The suburb of Barič has a population of around 6,600.",
    ]);
    const withIndex = kit.buildTextIndex(doc.body, { skipCaptions: false });
    for (const para of withCaptions) {
      assert.notEqual(kit.findChunkOffset(withIndex.text, para, 0), -1, `missing in index: ${para}`);
    }
  });

  await t.test("skips MediaWiki asbox stub notices unconditionally and drops orphan References heading above them", () => {
    const html =
      `<!doctype html><html><body><main>` +
        `<h1>Kuzgun Dam</h1>` +
        `<p>The Kuzgun Dam is an embankment dam on the Serçeme River in Erzurum Province, Turkey.</p>` +
        `<section>` +
          `<h2>References</h2>` +
          `<ul><li><a href="https://example.org/dsi">DSI Archived 2012-05-15 at the Wayback Machine</a></li></ul>` +
          `<div role="note" class="metadata plainlinks asbox stub">` +
            `<table role="presentation"><tbody><tr><td>` +
              `<p class="asbox-body">This article about a dam, floodgate or hydroelectric station in Turkey is a <a href="/wiki/Wikipedia:Stub">stub</a>. You can help Wikipedia by <a href="/edit">adding missing information</a>.</p>` +
            `</td></tr></tbody></table>` +
          `</div>` +
        `</section>` +
      `</main></body></html>`;
    const doc = new JSDOM(html).window.document;

    // Even when captions are enabled, stub boilerplate and the empty References heading stay skipped.
    for (const opts of [{}, { skipCaptions: false }]) {
      const paras = kit.extractParagraphs(doc, opts);
      assert.deepEqual(paras, [
        "Kuzgun Dam",
        "The Kuzgun Dam is an embankment dam on the Serçeme River in Erzurum Province, Turkey.",
      ]);
    }
  });
});

test("spokenForm turns spaced clause dashes into em-dashes for a natural breath (000115)", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("converts spaced -, --, en-dash, and unspaced -- between words to em-dash", () => {
    assert.equal(
      spoken("And worse, they're right - developing a feature can increase baseline profits."),
      "And worse, they're right — developing a feature can increase baseline profits."
    );
    assert.equal(
      spoken("Software quality -- the long-term kind – takes patience."),
      "Software quality — the long-term kind — takes patience."
    );
    assert.equal(
      spoken("Not shortcuts--really."),
      "Not shortcuts—really."
    );
  });

  await t.test("leaves compound hyphens, CLI flags, and arithmetic subtraction alone", () => {
    for (const text of [
      "The effects of software quality are long-term.",
      "Compute 5 - 3 and 10 – 2.",
      "Given x - y = 0 in the equation.",
      "Run git commit -m or npm test --verbose.",
      "See pages 10–20 for details.",
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("keeps word highlighting aligned on page text via spansToPage", () => {
    const page = "they're right -- developing a feature";
    const { text, edits } = kit.spokenForm(page);
    const word = "developing";
    const at = text.indexOf(word);
    const spans = [{ word, start_char: at, end_char: at + word.length }];
    kit.spansToPage(spans, edits);
    assert.equal(page.slice(spans[0].start_char, spans[0].end_char), "developing");
  });
});

test("spokenForm strips word-attached footnote asterisks and daggers without touching math or globs", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("strips trailing and leading affiliation/footnote marks", () => {
    assert.equal(
      spoken("Daniel Planötscher*, Moritz Mock∗, and Xiaofeng Wang†."),
      "Daniel Planötscher, Moritz Mock, and Xiaofeng Wang."
    );
    assert.equal(
      spoken("*Faculty of Engineering, Free University of Bozen-Bolzano."),
      "Faculty of Engineering, Free University of Bozen-Bolzano."
    );
    assert.equal(
      spoken("∗Equal contribution and experimental* features."),
      "Equal contribution and experimental features."
    );
  });

  await t.test("leaves math operators, A* search, globs, and inline censoring alone", () => {
    for (const text of [
      "Compute 2 * 3 and a * b.",
      "Use A* search for pathfinding.",
      "Match *.js files and int *ptr.",
      "Avoid s*it and f*** in prose.",
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("keeps word highlighting aligned on page text via spansToPage", () => {
    const page = "*Faculty of Engineering, Daniel Planötscher*, Moritz Mock";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "Faculty of Engineering, Daniel Planötscher, Moritz Mock");
    for (const word of ["Faculty", "Planötscher", "Moritz"]) {
      const at = text.indexOf(word);
      const spans = [{ word, start_char: at, end_char: at + word.length }];
      kit.spansToPage(spans, edits);
      assert.equal(page.slice(spans[0].start_char, spans[0].end_char), word);
    }
  });
});

test("extractParagraphs joins cross-page PDF continuations when nothing spoken intervenes", () => {
  const skippedFootnotesDoc = new JSDOM(
    `<article id="pdf-article">` +
      `<section class="pdf-page" data-page="1">` +
        `<div class="pdf-page-label" aria-hidden="true">Page 1</div>` +
        `<p data-kuzgun-continues="true"><span>In all its work, the team uses GenAI as an </span></p>` +
        `<p class="pdf-block--nonprose" aria-hidden="true"><span>1 https://example.com</span></p>` +
      `</section>` +
      `<section class="pdf-page" data-page="2">` +
        `<div class="pdf-page-label" aria-hidden="true">Page 2</div>` +
        `<p data-kuzgun-continued="true"><span>assistant for coding and testing.</span></p>` +
      `</section>` +
    `</article>`
  ).window.document;

  const paragraphs = kit.extractParagraphs(skippedFootnotesDoc);
  assert.deepEqual(paragraphs, [
    "In all its work, the team uses GenAI as an assistant for coding and testing.",
  ]);
  const index = kit.buildTextIndex(skippedFootnotesDoc.body);
  assert.equal(kit.findChunkOffset(index.text, paragraphs[0], 0), 0);

  // When footnotes are spoken (not aria-hidden), the continuation must NOT merge over them.
  const spokenFootnotesDoc = new JSDOM(
    `<article id="pdf-article">` +
      `<section class="pdf-page" data-page="1">` +
        `<p data-kuzgun-continues="true"><span>In all its work, the team uses GenAI as an </span></p>` +
        `<p><span>1 Example footnote text here.</span></p>` +
      `</section>` +
      `<section class="pdf-page" data-page="2">` +
        `<p data-kuzgun-continued="true"><span>assistant for coding and testing.</span></p>` +
      `</section>` +
    `</article>`
  ).window.document;
  assert.deepEqual(kit.extractParagraphs(spokenFootnotesDoc), [
    "In all its work, the team uses GenAI as an",
    "1 Example footnote text here.",
    "assistant for coding and testing.",
  ]);
});

test("spokenForm expands academic reference abbreviations like Fig. 1. while leaving ordinary words alone", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("expands Fig./Figs./Eq./Sec./Tab./Ref. before numbers or section numerals", () => {
    assert.equal(spoken("Fig. 1."), "Figure 1.");
    assert.equal(
      spoken("Fig. 1. The feature's path through both boards."),
      "Figure 1. The feature's path through both boards."
    );
    assert.equal(spoken("As shown in Fig. 2a, latency drops."), "As shown in Figure 2a, latency drops.");
    assert.equal(spoken("See Figs. 1 and 2 for details."), "See Figures 1 and 2 for details.");
    assert.equal(spoken("See fig. 3 in the appendix."), "See figure 3 in the appendix.");
    assert.equal(spoken("From Eq. (4) and Eqs. (1)-(3), we derive"), "From Equation (4) and Equations (1)-(3), we derive");
    assert.equal(spoken("In Sec. II and Sec. 3.1, we compare Tab. 2 and Ref. [7]."), "In Section two and Section 3.1, we compare Table 2 and Reference [7].");
    assert.equal(spoken("TAB. 1 summarizes the results."), "Table 1 summarizes the results.");
  });

  await t.test("leaves ordinary prose words and timing units untouched", () => {
    for (const text of [
      "She ate a fresh fig. It tasted sweet.",
      "He ate a fig. I liked it.",
      "Open a new tab. Close the old one.",
      "Wait 5 sec. 2 minutes later it finished.",
      "Check the ref. notes before kickoff.",
    ]) {
      assert.equal(spoken(text), text);
    }
  });

  await t.test("keeps sentence splitting and word highlighting aligned via spansToPage", () => {
    const caption = "Fig. 1. The feature's path through both boards.";
    assert.deepEqual(kit.splitIntoSentences(caption), [
      "Fig. 1.",
      "The feature's path through both boards.",
    ]);
    assert.deepEqual(kit.splitIntoSentences("See Sec. II and Tab. 3 for details."), [
      "See Sec. II and Tab. 3 for details.",
    ]);

    const page = "As shown in Fig. 1, Sec. II confirms this.";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "As shown in Figure 1, Section two confirms this.");
    for (const [spokenWord, pageWord] of [
      ["Figure", "Fig."],
      ["1", "1"],
      ["Section", "Sec."],
      ["two", "II"],
      ["confirms", "confirms"],
    ]) {
      const at = text.indexOf(spokenWord);
      const spans = [{ word: spokenWord, start_char: at, end_char: at + spokenWord.length }];
      kit.spansToPage(spans, edits);
      assert.equal(page.slice(spans[0].start_char, spans[0].end_char), pageWord);
    }
  });
});

test("spokenForm expands Latin abbreviations (e.g., i.e., vs., etc.) and preserves word alignment", async (t) => {
  const spoken = (text) => kit.spokenForm(text).text;

  await t.test("expands e.g., i.e., vs., and etc. with natural punctuation and casing", () => {
    assert.equal(
      spoken("capture what the accountant needs, e.g., that the exported file must import."),
      "capture what the accountant needs, for example, that the exported file must import."
    );
    assert.equal(spoken("E.g., automated checks catch regressions."), "For example, automated checks catch regressions.");
    assert.equal(
      spoken("In one mode, i.e., a software factory, agents verify code."),
      "In one mode, that is, a software factory, agents verify code."
    );
    assert.equal(spoken("I.e., the workflow changes."), "That is, the workflow changes.");
    assert.equal(spoken("Compare latency vs. throughput."), "Compare latency versus throughput.");
    assert.equal(spoken("Vs. the baseline, recall improves."), "Versus the baseline, recall improves.");
    assert.equal(spoken("Automate coding, testing, etc."), "Automate coding, testing, et cetera.");
    assert.equal(spoken("Coding, testing, etc., are automated."), "Coding, testing, et cetera, are automated.");
    assert.equal(spoken("Open VS Code and run tests."), "Open VS Code and run tests.");
  });

  await t.test("maps expanded words back to the original abbreviation via spansToPage", () => {
    const page = "needs, e.g., that the file (i.e., CSV) works vs. XML, etc.";
    const { text, edits } = kit.spokenForm(page);
    assert.equal(text, "needs, for example, that the file (that is, CSV) works versus XML, et cetera.");
    for (const [spokenWord, pageWord] of [
      ["for", "e.g."],
      ["example", "e.g."],
      ["that", "i.e."],
      ["is", "i.e."],
      ["versus", "vs."],
      ["cetera", "etc"],
      ["XML", "XML"],
    ]) {
      const at = text.indexOf(spokenWord, spokenWord === "that" ? 26 : 0);
      const spans = [{ word: spokenWord, start_char: at, end_char: at + spokenWord.length }];
      kit.spansToPage(spans, edits);
      assert.equal(page.slice(spans[0].start_char, spans[0].end_char), pageWord);
    }
  });
});
