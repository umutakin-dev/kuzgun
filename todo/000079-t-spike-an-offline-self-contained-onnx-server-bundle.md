# Spike an offline self-contained ONNX server bundle

**Type:** 🔧 Task
**Status:** 📋 Backlog
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-04 13:47 UTC

**Parent:** 000024

## Description

Timeboxed experiment in spikes/ to test a fully offline, self-contained local Kokoro server bundle using ONNX Runtime (no Python, no uv, no internet required after download). Measure bundle size, cold startup, CPU and GPU realtime factor, whether exact per-word timestamps can be recovered from ONNX duration outputs, and how G2P/espeak data and Kokoro voice weights package cleanly per OS.

## Definition of Done

Working prototype and findings report in spikes/ answering: total offline bundle size, CPU/GPU realtime factor, exact word-timestamp fidelity vs PyTorch Kokoro, and a go/no-go recommendation for replacing or supplementing the uv-backed desktop installers.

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

- [ ] Implementation complete
- [ ] Tested
- [ ] Verified

## Log

### 2026-12-04 13:48 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 13:47 UTC

- **Note:** Item created
