# Read power and frequency units like MW and kWh as words

**Type:** ✨ Feature
**Status:** 📋 Backlog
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

### 2026-12-10 12:48 UTC
- **Note:** Dedup check: ran todo similar; open candidates 000024, 000089, and 000070 do not cover spoken-form units, and earlier measurement-units item 000075 is already done.

### 2026-12-10 12:48 UTC

- **Note:** Item created
