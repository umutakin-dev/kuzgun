# One-line install scripts for the local TTS server (install.sh and install.ps1)

**Type:** ✨ Feature
**Status:** ✅ Done
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-04 13:34 UTC

**Parent:** 000024

## Description

Provide single-command bootstrap scripts (scripts/install.sh for macOS and Linux, scripts/install.ps1 for Windows) that install uv if missing, install tts-server as a uv tool (with optional --all-languages and --cpu flags), register and start the login service via read-aloud-server install-service, wait briefly for /api/health, and print read-aloud-server status plus uninstall instructions.

## Definition of Done

scripts/install.sh and scripts/install.ps1 exist, support --all-languages, --cpu, --uninstall, and --source overrides, are documented as the primary one-line install in README.md, and pass automated mocked end-to-end tests in CI.

## Items

## Estimation

- **Start:**
- **End:**
- **Effort:** ~7m (p75 19m)

## Actual

- **Start:** 2026-12-04 13:38 UTC
- **End:** 2026-12-04 13:43 UTC
- **Effort:** 5m

## Requirements

- [x] scripts/install.sh installs uv if missing, installs tts-server, registers the login service, and checks status on macOS and Linux
- [x] scripts/install.ps1 does the same on Windows PowerShell without requiring admin rights
- [x] Both scripts support --all-languages, --cpu, and --uninstall options
- [x] README.md documents both one-line install commands
- [x] Automated tests verify both scripts with mocked uv/read-aloud-server binaries

## Checklist

- [ ] Design/approach decided
- [ ] Implementation complete
- [ ] Tested
- [ ] Code reviewed
- [ ] Documentation updated

## Log

### 2026-12-04 13:43 UTC

- **Progress:** Completed

### 2026-12-04 13:42 UTC
- **Progress:** ☑ Checked (Requirements): Automated tests verify both scripts with mocked uv/read-aloud-server binaries

### 2026-12-04 13:42 UTC
- **Progress:** ☑ Checked (Requirements): README.md documents both one-line install commands

### 2026-12-04 13:42 UTC
- **Progress:** ☑ Checked (Requirements): Both scripts support --all-languages, --cpu, and --uninstall options

### 2026-12-04 13:42 UTC
- **Progress:** ☑ Checked (Requirements): scripts/install.ps1 does the same on Windows PowerShell without requiring admin rights

### 2026-12-04 13:42 UTC
- **Progress:** ☑ Checked (Requirements): scripts/install.sh installs uv if missing, installs tts-server, registers the login service, and checks status on macOS and Linux

### 2026-12-04 13:38 UTC

- **Progress:** Started work

### 2026-12-04 13:35 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 13:34 UTC

- **Note:** Item created
