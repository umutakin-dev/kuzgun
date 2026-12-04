# Without WebGPU, read with the system voice instead of nothing

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-11-26 09:52 UTC

**Parent:** 000024

## Description

A browser without WebGPU (Firefox on Linux, for one) cannot run the in-browser Kokoro engine, and with no server running the toolbar just says No engine: nothing is ever read. Browser speech is opt-in (000018), which was right when the only engine was a server that might be started any moment, but here no Kokoro will ever come.

Umut, 2026-11-26: fall back automatically. When the browser engine is unsupported for want of WebGPU, and the engine setting is not server-only, read with the system voice and say why in the toolbar; switch to Kokoro if a server appears. A server that is merely down, with the setting on server, still waits.

## Definition of Done

Without WebGPU and with no server up, auto mode reads with system voice even when allowBrowserFallback is off Toolbar explains WebGPU is unavailable and points to the local server When the server comes up, reading hands over to Kokoro Server-only mode still waits instead of falling back Verified end-to-end in real Chrome launched without WebGPU (--disable-gpu)

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~19m (p75 57m)

## Actual

- **Start:** 2026-11-26 09:52 UTC
- **End:** 2026-12-04 07:50 UTC
- **Effort:** 19m

## Requirements

- [ ]

## Checklist

- [ ] Design/approach decided
- [ ] Implementation complete
- [ ] Tested
- [ ] Code reviewed
- [ ] Documentation updated

## Log

### 2026-12-04 07:50 UTC

- **Progress:** Completed

### 2026-12-04 07:50 UTC
- **Progress:** Verified end-to-end in real Chrome launched with --disable-gpu (navigator.gpu.requestAdapter() === null): auto mode with allowBrowserFallback: false reads via Browser TTS with explanatory tooltip, hands over to Kokoro server when the 2s poll detects it, and server-only mode still waits.

### 2026-11-26 11:48 UTC
- **Note:** PR #32 merged 2026-11-26. Left open: not yet tried in a browser without WebGPU (Firefox on Linux is the likely one). Close once heard reading with the system voice and handing over to Kokoro when the server comes up.

### 2026-11-26 09:54 UTC
- **Progress:** PR #32 opened: noKokoro in the health answer, system voice used where Kokoro cannot run, hand-over to Kokoro at the next sentence. Not yet tried in a browser without WebGPU.

### 2026-11-26 09:52 UTC

- **Progress:** Started work

### 2026-11-26 09:52 UTC

- **Note:** Item created
