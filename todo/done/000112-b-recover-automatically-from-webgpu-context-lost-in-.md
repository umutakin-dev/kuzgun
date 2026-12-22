# Recover automatically from WebGPU Context lost in browser Kokoro engine

**Type:** 🐛 Bug
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-18

## Description



## Estimation

- **Start:**
- **End:**
- **Effort:**

## Actual

- **Start:** 2026-12-18
- **End:** 2026-12-20
- **Effort:**

## Requirements

- [ ]

## Checklist

- [ ] Reproduced
- [ ] Root cause identified
- [ ] Fix implemented
- [ ] Fix verified — bug no longer reproduces
- [ ] Regression tested

## Log

### 2026-12-20

- **Progress:** Completed

### 2026-12-18
- **Progress:** Capped browser-engine lookahead to 6 chunks ahead and stopped lookahead while paused in content.js; added cache-busted engine.js?r=N module re-import in offscreen.js on WebGPU Context lost for fresh WASM/GPUDevice recovery

### 2026-12-18
- **Progress:** Added isWebGpuContextLost detection in speechkit.mjs and automatic session/WebGPU device reset + single retry in engine.mjs; added unit tests and rebuilt engine bundle

### 2026-12-18

- **Progress:** Started work

### 2026-12-18

- **Note:** Item created
