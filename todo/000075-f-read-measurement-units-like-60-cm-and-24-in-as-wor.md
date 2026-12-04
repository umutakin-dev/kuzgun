# Read measurement units like 60 cm and 24 in as words

**Type:** ✨ Feature
**Status:** 📋 Backlog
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
- **Effort:**

## Actual

- **Start:**
- **End:**
- **Effort:**

## Requirements

- [ ]

## Checklist

- [ ] Design/approach decided
- [ ] Implementation complete
- [ ] Tested
- [ ] Code reviewed
- [ ] Documentation updated

## Log

### 2026-12-04 06:25 UTC

- **Note:** Item created
