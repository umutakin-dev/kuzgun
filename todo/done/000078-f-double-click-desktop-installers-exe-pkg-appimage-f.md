# Double-click desktop installers (.exe, .pkg, .AppImage) for the local TTS server

**Type:** ✨ Feature
**Status:** ✅ Done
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
- **Effort:** ~6m (p75 19m)

## Actual

- **Start:** 2026-12-04 13:48 UTC
- **End:** 2026-12-04 13:52 UTC
- **Effort:** 4m

## Requirements

- [x] Windows Inno Setup installer (installers/windows/read-aloud-server.iss) installs per-user without admin, offers optional language/CPU flags, and uninstalls cleanly from Installed Apps
- [x] macOS installer builder (installers/macos/build-pkg.sh) produces a per-user .pkg with an uninstaller helper
- [x] Linux AppImage builder (installers/linux/build-appimage.sh) produces a runnable .AppImage with terminal and GUI (zenity/kdialog) support
- [x] GitHub Actions workflow (.github/workflows/release-installers.yml) builds all three installers on workflow_dispatch and v* tags
- [x] Automated tests verify installer definitions, POSIX shell syntax, and AppRun behavior
- [x] README.md documents the desktop installers and GitHub Releases downloads

## Checklist

- [ ] Design/approach decided
- [ ] Implementation complete
- [ ] Tested
- [ ] Code reviewed
- [ ] Documentation updated

## Log

### 2026-12-04 13:52 UTC

- **Progress:** Completed

### 2026-12-04 13:51 UTC
- **Progress:** ☑ Checked (Requirements): README.md documents the desktop installers and GitHub Releases downloads

### 2026-12-04 13:51 UTC
- **Progress:** ☑ Checked (Requirements): Automated tests verify installer definitions, POSIX shell syntax, and AppRun behavior

### 2026-12-04 13:51 UTC
- **Progress:** ☑ Checked (Requirements): GitHub Actions workflow (.github/workflows/release-installers.yml) builds all three installers on workflow_dispatch and v* tags

### 2026-12-04 13:51 UTC
- **Progress:** ☑ Checked (Requirements): Linux AppImage builder (installers/linux/build-appimage.sh) produces a runnable .AppImage with terminal and GUI (zenity/kdialog) support

### 2026-12-04 13:51 UTC
- **Progress:** ☑ Checked (Requirements): macOS installer builder (installers/macos/build-pkg.sh) produces a per-user .pkg with an uninstaller helper

### 2026-12-04 13:51 UTC
- **Progress:** ☑ Checked (Requirements): Windows Inno Setup installer (installers/windows/read-aloud-server.iss) installs per-user without admin, offers optional language/CPU flags, and uninstalls cleanly from Installed Apps

### 2026-12-04 13:48 UTC

- **Progress:** Started work

### 2026-12-04 13:36 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 13:35 UTC

- **Note:** Item created
