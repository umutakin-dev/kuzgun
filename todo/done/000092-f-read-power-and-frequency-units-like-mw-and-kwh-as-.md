# Read power and frequency units like MW and kWh as words

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-10 12:48 UTC

**Parent:** 000037

## Description

On Wikipedia's Kuzgun Dam page, 23 MW was read as M-W instead of megawatt. Extend spokenForm() in extension/lib/textkit.js to expand power, energy, and frequency units after numbers (W, kW, MW, GW, Wh, kWh, MWh, GWh, Hz, kHz, MHz, GHz) with singular/plural agreement and modifier forms (e.g. a 23 MW power station -> megawatt), keeping spansToPage() highlighting aligned.

## Definition of Done

Power, energy, and frequency units after numbers (MW, kW, GW, kWh, MWh, GWh, Hz, kHz, MHz, GHz) speak naturally with singular/plural agreement, highlighting stays aligned via spansToPage(), and cases are added to tests/manual/speech-cases.html and tests/textkit.test.js.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~6m (p75 19m)

## Actual

- **Start:** 2026-12-10 12:57 UTC
- **End:** 2026-12-10 13:01 UTC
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

### 2026-12-10 13:01 UTC

- **Progress:** Completed

### 2026-12-10 13:01 UTC
- **Delivered:** PR #71 (feat: read power, energy, and frequency units like MW and kWh as words)

### 2026-12-10 12:59 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-10 12:59 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-10 12:59 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-10 12:59 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-10 12:59 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-10 12:59 UTC
- **Progress:** Expanded power (mW, kW/KW, MW, GW, TW), energy (mWh, Wh, kWh/KWh, MWh, GWh, TWh), and frequency (Hz, kHz/KHz, THz) units in spokenForm() with singular/plural agreement and aligned spansToPage() highlighting. Verified with espeak-ng that MHz/GHz are already spoken natively (kept untouched per 000067) and bare W stays untouched like 100m/5g. Added speech-cases.html and textkit.test.js coverage; 520/520 tests pass.

### 2026-12-10 12:57 UTC

- **Progress:** Started work

### 2026-12-10 12:48 UTC
- **Note:** Dedup check: ran todo similar; open candidates 000024, 000089, and 000070 do not cover spoken-form units, and earlier measurement-units item 000075 is already done.

### 2026-12-10 12:48 UTC

- **Note:** Item created
