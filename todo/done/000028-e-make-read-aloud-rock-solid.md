# Make Read Aloud rock solid

**Type:** 👑 Epic
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-08-03

## Description

The code review epic (#000001) fixed 22 defects, but every one of them was verified by hand and by throwaway scripts that live in a scratchpad. Nothing in the repository stops any of them coming back — there is no `package.json`, no test directory, no CI. "Rock solid" is not a property of the current code, it is a property of being able to change the code without breaking it, and that does not exist yet.

Most of the subtle logic is pure and trivially testable: whitespace collapsing, chunk and paragraph mapping, URL splitting, token alignment, the CORS policy, the preload handshake, orphan detection. The tests for all of it were already written during the review; they are simply in the wrong place (#000029).

Alongside that, two real defects are visible in the merged code — a paragraph lookup that finds the wrong occurrence (#000031) and British voices being given American pronunciation (#000032) — plus four robustness gaps that a general audience will hit far sooner than a developer will: second tabs, single-page apps, reloads, and abandoned GPU work.


## Items

- #000029 🔧 Test suite for the logic that is easy to get subtly wrong
- #000030 🔧 Run the test suite on push and pull request
- #000031 🐛 Paragraph lookup matches the first occurrence, not the right one
- #000032 🐛 British voices are pronounced with American phonemes
- #000033 🐛 Reading in a second tab silently breaks the first
- #000034 🐛 Text index goes stale on single-page-app navigation
- #000035 ✨ Remember reading position across a reload
- #000036 🔧 Cancel in-flight synthesis when playback stops
- #000048 🐛 Highlight jumps ahead at the start of each paragraph
- #000049 🐛 Server runs Kokoro on the Apple GPU (MPS) on macOS
- #000052 ✨ Debug log the extension records and the popup downloads
- #000054 🐛 Playback stopped mid-sentence and re-synthesized the chunk on the browser engine
- #000056 🐛 Audio keeps playing after the reading page reloads or navigates away
- #000057 🐛 Hacker News: each comment's first paragraph and short comments are not read
- #000058 ✨ Our own text extractor in place of Readability, reading the live page
- #000059 🐛 Reading stalls for seconds while its tab is hidden, because the tab chooses each next sentence
- #000071 🐛 Chrome kills the offscreen document after 30s while downloading the browser model
- #000072 🐛 Short prose list items are skipped by MIN_PARAGRAPH_CHARS
- #000073 🐛 Jumping back to an evicted sentence hangs playback
- #000076 🔧 Extend test suite with automated browser end-to-end tests


## Progress
████████████████████ 100% (20/20, 2 retired)

- ✅ #000029 Test suite for the logic that is easy to get subtly wrong
- ✅ #000030 Run the test suite on push and pull request
- ✅ #000031 Paragraph lookup matches the first occurrence, not the right one
- ✅ #000032 British voices are pronounced with American phonemes
- ✅ #000033 Reading in a second tab silently breaks the first
- ✅ #000034 Text index goes stale on single-page-app navigation
- ✅ #000035 Remember reading position across a reload
- 🗄️ #000036 Cancel in-flight synthesis when playback stops
- ✅ #000048 Highlight jumps ahead at the start of each paragraph
- ✅ #000049 Server runs Kokoro on the Apple GPU (MPS) on macOS
- ✅ #000052 Debug log the extension records and the popup downloads
- 🗄️ #000054 Playback stopped mid-sentence and re-synthesized the chunk on the browser engine
- ✅ #000056 Audio keeps playing after the reading page reloads or navigates away
- ✅ #000057 Hacker News: each comment's first paragraph and short comments are not read
- ✅ #000058 Our own text extractor in place of Readability, reading the live page
- ✅ #000059 Reading stalls for seconds while its tab is hidden, because the tab chooses each next sentence
- ✅ #000071 Chrome kills the offscreen document after 30s while downloading the browser model
- ✅ #000072 Short prose list items are skipped by MIN_PARAGRAPH_CHARS
- ✅ #000073 Jumping back to an evicted sentence hangs playback
- ✅ #000076 Extend test suite with automated browser end-to-end tests

## Estimation

- **Start:**
- **End:**
- **Effort:**

## Actual

- **Start:** 2026-12-04 10:08 UTC
- **End:** 2026-12-04 10:29 UTC
- **Effort:** 21m

## Requirements

- [ ]

## Checklist

- [ ] All child features identified and created
- [ ] Requirements reviewed
- [ ] All child features completed
- [ ] Integration tested end-to-end
- [ ] Documentation updated

## Log

### 2026-12-04 10:29 UTC

- **Progress:** Completed

### 2026-12-04 06:26 UTC
- **Note:** Added #000076 Extend test suite with automated browser end-to-end tests to Items

### 2026-12-04 06:24 UTC
- **Note:** Added #000073 Jumping back to an evicted sentence hangs playback to Items

### 2026-12-03 09:15 UTC
- **Note:** Added #000072 Short prose list items are skipped by MIN_PARAGRAPH_CHARS to Items

### 2026-12-02 21:31 UTC
- **Note:** Added #000071 Chrome kills the offscreen document after 30s while downloading the browser model to Items

### 2026-11-23 22:34 UTC
- **Note:** Added #000059 Reading stalls for seconds while its tab is hidden, because the tab chooses each next sentence to Items

### 2026-11-23 21:55 UTC
- **Note:** Added #000058 Our own text extractor in place of Readability, reading the live page to Items

### 2026-11-23 21:24 UTC
- **Note:** Added #000057 Hacker News: each comment's first paragraph and short comments are not read to Items

### 2026-11-23 21:24 UTC
- **Note:** Added #000056 Audio keeps playing after the reading page reloads or navigates away to Items

### 2026-11-23 12:52 UTC
- **Note:** Added #000054 Playback stopped mid-sentence and re-synthesized the chunk on the browser engine to Items

### 2026-11-23 12:52 UTC
- **Note:** Added #000052 Debug log the extension records and the popup downloads to Items

### 2026-11-23 10:51 UTC
- **Note:** Added #000049 Server runs Kokoro on the Apple GPU (MPS) on macOS to Items

### 2026-11-16 11:21 UTC
- **Note:** Added #000048 Highlight jumps ahead at the start of each paragraph to Items

### 2026-08-03
- **Note:** Added #000036 Cancel in-flight synthesis when playback stops to Items

### 2026-08-03
- **Note:** Added #000035 Remember reading position across a reload to Items

### 2026-08-03
- **Note:** Added #000034 Text index goes stale on single-page-app navigation to Items

### 2026-08-03
- **Note:** Added #000033 Reading in a second tab silently breaks the first to Items

### 2026-08-03
- **Note:** Added #000032 British voices are pronounced with American phonemes to Items

### 2026-08-03
- **Note:** Added #000031 Paragraph lookup matches the first occurrence, not the right one to Items

### 2026-08-03
- **Note:** Added #000030 Run the test suite on push and pull request to Items

### 2026-08-03
- **Note:** Added #000029 Test suite for the logic that is easy to get subtly wrong to Items

### 2026-08-03

- **Note:** Item created
