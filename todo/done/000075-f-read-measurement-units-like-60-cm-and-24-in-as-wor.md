# Read measurement units like 60 cm and 24 in as words

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-04 06:25 UTC

**Parent:** 000037

## Description

On Wikipedia's "Katana" page (Umut, 2026-12-04), `60 cm (24 in)` was read as "sixty si em" instead of "sixty centimeters".

`spokenForm()` in `extension/lib/textkit.js` already expands data sizes and rates (`5MB`, `100Mbps`, `000067`) and money/counts (`$3.8B`, `000064`), but not physical measurement units (`cm`, `mm`, `km`, `kg`, `mg`, `ml`, `in`, `ft`, `lb`, `oz`, `mph`, etc.).

Expand common measurement units after numbers in `spokenForm()` — watching out for ambiguous words like `in` (only expand `in` in clear measurement contexts like `24 in)` or `24 in.` / `60 cm (24 in)` so normal prose like "born in 1954" or "50 in total" is untouched) — and keep highlighting mapped back to the page text via `spansToPage()`.

## Definition of Done

- Common measurement units after numbers (e.g. `60 cm`, `5 mm`, `10 km`, `2.5 kg`, `24 in`) are spoken as words with singular/plural agreement
- Ambiguous abbreviations like `in` do not misfire on prose ("in 1954", "10 in total")
- Word highlighting maps back onto the original number and unit via `spansToPage()`
- Cases added to `tests/manual/speech-cases.html` and `tests/textkit.test.js`

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~19m (p75 57m)

## Actual

- **Start:** 2026-12-04 08:27 UTC
- **End:** 2026-12-04 08:31 UTC
- **Effort:** 4m

## Requirements

- [ ]

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-04 08:31 UTC
- **Note:** Took 4m against an estimate of 19m (0.2x) — measured since `todo start`.

### 2026-12-04 08:31 UTC

- **Progress:** Completed

### 2026-12-04 08:31 UTC
- **Progress:** Added measurements() to spokenForm() in textkit.js for metric/imperial lengths, weights, volumes, rates, time (ms/ns), and squared/cubed units with singular/plural agreement. Scoped 'in' after spaces to clear measurement contexts so prose like '2 in 2018' and '50 in total' stays untouched, and kept digit/unit highlights separate via spansToPage(). Added cases to tests/manual/speech-cases.html and tests/textkit.test.js; 456/456 Node tests and 15/15 real-Chrome E2E tests pass.

### 2026-12-04 08:31 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-04 08:31 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-04 08:31 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-04 08:31 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-04 08:31 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-04 08:27 UTC

- **Progress:** Started work

### 2026-12-04 06:25 UTC

- **Note:** Item created
