# Mirror Kokoro weights on Cloudflare R2 for Chrome, Firefox, and Edge

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-13 17:36 UTC

## Description

Remove the runtime Hugging Face dependency for Chrome, Firefox, Edge, and Brave by hosting the static Kokoro fp32 weights and 28 English voices on Cloudflare R2 behind models.umutakin.com (zsh egress) with CORS enabled, and pointing transformers.js plus kokoro-js voice fetches to it.

## Definition of Done

Kokoro fp32 weights and 28 voices are hosted on models.umutakin.com via Cloudflare R2 with CORS headers, browser engine fetches exclusively from models.umutakin.com (zero requests to huggingface.co), and privacy/store docs are updated.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~7m (p75 19m)

## Actual

- **Start:** 2026-12-14 06:36 UTC
- **End:** 2026-12-14 07:10 UTC
- **Effort:** 34m

## Requirements

- [x] Provision Cloudflare R2 bucket with custom domain models.umutakin.com and CORS allowing GET/HEAD from browser extensions
- [x] Upload verified Kokoro fp32 model files and 28 English voices with immutable caching headers
- [x] Point engine remoteHost and kokoro-js voice URLs to models.umutakin.com with unit tests verifying zero huggingface.co traffic
- [x] Update privacy policy and store descriptions to reflect models.umutakin.com instead of Hugging Face

## Checklist

- [x] Design/approach decided
- [x] Implementation complete
- [x] Tested
- [x] Code reviewed
- [x] Documentation updated

## Log

### 2026-12-14 07:10 UTC
- **Note:** Took 34m against an estimate of 7m (4.9x) — measured since `todo start`.

### 2026-12-14 07:10 UTC

- **Progress:** Completed

### 2026-12-14 07:10 UTC
- **Progress:** Provisioned Cloudflare R2 bucket kuzgun-models with custom domain models.umutakin.com and CORS (*, GET/HEAD, Content-Length exposed). Uploaded all 32 verified files (324.4 MB: 4 fp32 model files + 28 English voices) with immutable caching headers and verified HTTP 200 + OPTIONS 204 live.

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Checklist): Documentation updated

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Checklist): Code reviewed

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Checklist): Design/approach decided

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Requirements): Update privacy policy and store descriptions to reflect models.umutakin.com instead of Hugging Face

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Requirements): Point engine remoteHost and kokoro-js voice URLs to models.umutakin.com with unit tests verifying zero huggingface.co traffic

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Requirements): Upload verified Kokoro fp32 model files and 28 English voices with immutable caching headers

### 2026-12-14 07:10 UTC
- **Progress:** ☑ Checked (Requirements): Provision Cloudflare R2 bucket with custom domain models.umutakin.com and CORS allowing GET/HEAD from browser extensions

### 2026-12-14 06:36 UTC

- **Progress:** Started work

### 2026-12-13 17:36 UTC

- **Note:** Item created
