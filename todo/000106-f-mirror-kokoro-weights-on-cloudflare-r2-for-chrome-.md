# Mirror Kokoro weights on Cloudflare R2 for Chrome, Firefox, and Edge

**Type:** ✨ Feature
**Status:** 📋 Backlog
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
- **Effort:**

## Actual

- **Start:**
- **End:**
- **Effort:**

## Requirements

- [ ] Provision Cloudflare R2 bucket with custom domain models.umutakin.com and CORS allowing GET/HEAD from browser extensions
- [ ] Upload verified Kokoro fp32 model files and 28 English voices with immutable caching headers
- [ ] Point engine remoteHost and kokoro-js voice URLs to models.umutakin.com with unit tests verifying zero huggingface.co traffic
- [ ] Update privacy policy and store descriptions to reflect models.umutakin.com instead of Hugging Face

## Checklist

- [ ] Design/approach decided
- [ ] Implementation complete
- [ ] Tested
- [ ] Code reviewed
- [ ] Documentation updated

## Log

### 2026-12-13 17:36 UTC

- **Note:** Item created
