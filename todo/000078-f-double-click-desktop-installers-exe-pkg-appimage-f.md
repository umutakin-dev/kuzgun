# Double-click desktop installers (.exe, .pkg, .AppImage) for the local TTS server

**Type:** ✨ Feature
**Status:** 📋 Backlog
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-12-04 13:35 UTC

**Parent:** 000024

## Description

Build thin double-click desktop installers for Windows (.exe via Inno Setup), macOS (.pkg via pkgbuild/productbuild), and Linux (.AppImage or .deb) in GitHub Actions release workflows. Each installer drives uv + tts-server + read-aloud-server install-service behind a click-through wizard with OS-native uninstall (e.g. Windows Add/Remove Programs running uninstall-service + uv tool uninstall), keeping exact word timestamps, CUDA/MPS acceleration, and all 9 Kokoro languages in a small (~5 MB) installer download.

## Definition of Done

Installer definitions for Windows (.exe), macOS (.pkg), and Linux (.AppImage) and a GitHub Actions workflow build all three artifacts cleanly on release tags and upload them to GitHub Releases, with documented install and uninstall flows.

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

### 2026-12-04 13:36 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 13:35 UTC

- **Note:** Item created
