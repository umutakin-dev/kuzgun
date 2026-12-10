# Test desktop installers end-to-end on Windows, macOS, and Linux

**Type:** 🔧 Task
**Status:** 📋 Backlog
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-12-04 14:28 UTC

**Parent:** 000024

## Description

Manually verify each desktop installer built by release-installers.yml on real hardware: run the installer without admin rights, confirm the server starts and answers /api/health and reads a page in Chrome and Firefox, verify persistence across OS logout/login, and confirm clean removal via the OS-native uninstall path.

## Definition of Done

Windows (.exe), macOS (.pkg), and Linux (.AppImage) installers have each been verified on real machines through install, status check, browser reading, login persistence, and clean uninstall, with any defects fixed.

## Estimation

- **Start:**
- **End:**
- **Effort:**

## Actual

- **Start:**
- **End:**
- **Effort:**

## Requirements

- [ ] Windows ReadAloudServer-Setup-.exe installs without UAC, starts the server, survives sign-out/sign-in, and uninstalls cleanly from Installed apps
- [ ] macOS ReadAloudServer-.pkg installs per-user, starts the launchd agent, survives logout/login, and uninstalls via uninstall.command
- [ ] Linux ReadAloudServer-.AppImage runs via GUI/CLI, enables systemd --user service, survives logout/login, and uninstalls cleanly

## Checklist

- [ ] Implementation complete
- [ ] Tested
- [ ] Verified

## Log

### 2026-12-10 14:31 UTC
- **Progress:** Verified macOS KuzgunServer-0.1.0.pkg end-to-end: per-user home install without admin prompt, launchd agent started and answered /api/health, MPS synthesis (9.8x realtime), idempotent reinstall without launchctl error, live Chrome reading on GitHub via local server, and clean uninstall via uninstall.command removing plist, tool, and support dir. Only macOS logout/login persistence remains.

### 2026-12-06 14:41 UTC
- **Progress:** Caught macOS reinstall bug when testing ReadAloudServer-0.1.0.pkg with the server already running: launchctl bootout returns asynchronously while uvicorn shuts down (~260ms), so the immediate launchctl bootstrap 4ms later hit Bootstrap failed: 5: Input/output error. Fixing service.py to poll launchctl print until launchd removes the service before bootstrapping.

### 2026-12-04 16:33 UTC
- **Progress:** Caught real Windows 11 bug when testing the .exe-installed server: Inno Setup 6.7 enables RedirectionGuard by default, inherited by [Run] -> pythonw.exe, which caused OSError Errno 22 when Kokoro opened Hugging Face Hub's symlinked config.json. Fixed by setting RedirectionGuard=no in read-aloud-server.iss.

### 2026-12-04 15:51 UTC
- **Progress:** Verified Windows ReadAloudServer-Setup-0.1.0.exe end-to-end: installed without UAC, started hidden pythonw server on CUDA RTX 4070 Ti SUPER, appeared in Installed apps. Applied three UX fixes from test: runhidden + installer.log, DefaultDirName={autopf} with DisableDirPage=yes, and clearer Finish message.

### 2026-12-04 14:29 UTC
- **Note:** Parent set to #000024 (Ship Read Aloud without a local server)

### 2026-12-04 14:28 UTC

- **Note:** Item created
