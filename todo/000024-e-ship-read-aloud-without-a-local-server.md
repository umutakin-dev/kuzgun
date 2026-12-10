# Ship Read Aloud without a local server

**Type:** 👑 Epic
**Status:** 📋 Backlog
**Priority:** 🔴 HIGH
**Tracked In:** local
**Created:** 2026-08-03

## Description

The target is general users, not developers. Today, using Read Aloud means: install Python, install uv, install espeak-ng onto your PATH, run a uvicorn process, and keep a terminal open for as long as you want to listen. On the Chrome Web Store that is not friction, it is an extinction event — almost nobody will complete it, and the ones who fail will leave one-star reviews about an extension that "doesn't work".

Every other improvement is downstream of solving this. It is also the one that could *delete* work rather than add it: if Kokoro can run in the browser, the FastAPI server, the CORS policy, the host permissions, the health polling, the reconnect handling and the service-worker relay all stop existing.

So the sequence is: find out whether the browser can do it (#000025), and only if it cannot, make installing the server somebody else's problem (#000026). Store paperwork (#000027) is needed either way and can proceed in parallel.


## Items

- #000025 🔧 Spike Kokoro in the browser and whether timestamps survive
- #000026 🔧 Package the server so it installs and runs itself
- #000027 🔧 Chrome Web Store listing, privacy policy and permission justification
- #000046 ✨ In-browser Kokoro engine on WebGPU, with the server as an optional upgrade
- #000051 🐛 Toolbar says Kokoro · server while the browser engine downloads its model
- #000055 🔧 Build a Chrome and a Firefox package from the one extension tree
- #000069 ✨ Without WebGPU, read with the system voice instead of nothing
- #000070 ✨ Install the server with one command and have it start at login
- #000077 ✨ One-line install scripts for the local TTS server (install.sh and install.ps1)
- #000078 ✨ Double-click desktop installers (.exe, .pkg, .AppImage) for the local TTS server
- #000079 🔧 Spike an offline self-contained ONNX server bundle
- #000080 🔧 Test desktop installers end-to-end on Windows, macOS, and Linux
- #000081 🔧 Automate Chrome and Firefox E2E tests across Windows, macOS, and Linux
- #000082 🔧 Rename Read Aloud to Kuzgun across extension, server, and installers
- #000083 🔧 Smoke-test Edge and Brave and publish to Edge Add-ons
- #000091 ✨ Package and run Kuzgun as a macOS Safari Web Extension


## Progress
████████████████░░░░ 81% (13/16, 1 retired)

- ✅ #000025 Spike Kokoro in the browser and whether timestamps survive
- 🗄️ #000026 Package the server so it installs and runs itself
- ✅ #000027 Chrome Web Store listing, privacy policy and permission justification
- ✅ #000046 In-browser Kokoro engine on WebGPU, with the server as an optional upgrade
- ✅ #000051 Toolbar says Kokoro · server while the browser engine downloads its model
- ✅ #000055 Build a Chrome and a Firefox package from the one extension tree
- ✅ #000069 Without WebGPU, read with the system voice instead of nothing
- 🔨 #000070 Install the server with one command and have it start at login
- ✅ #000077 One-line install scripts for the local TTS server (install.sh and install.ps1)
- ✅ #000078 Double-click desktop installers (.exe, .pkg, .AppImage) for the local TTS server
- ✅ #000079 Spike an offline self-contained ONNX server bundle
- 📋 #000080 Test desktop installers end-to-end on Windows, macOS, and Linux
- ✅ #000081 Automate Chrome and Firefox E2E tests across Windows, macOS, and Linux
- ✅ #000082 Rename Read Aloud to Kuzgun across extension, server, and installers
- ✅ #000083 Smoke-test Edge and Brave and publish to Edge Add-ons
- 🔨 #000091 Package and run Kuzgun as a macOS Safari Web Extension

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

- [ ] All child features identified and created
- [ ] Requirements reviewed
- [ ] All child features completed
- [ ] Integration tested end-to-end
- [ ] Documentation updated

## Log

### 2026-12-10 10:57 UTC
- **Note:** Added #000091 Package and run Kuzgun as a macOS Safari Web Extension to Items

### 2026-12-06 21:40 UTC
- **Note:** Added #000083 Smoke-test Edge and Brave and publish to Edge Add-ons to Items

### 2026-12-06 17:45 UTC
- **Note:** Added #000082 Rename Read Aloud to Kuzgun across extension, server, and installers to Items

### 2026-12-04 14:30 UTC
- **Note:** Added #000081 Automate Chrome and Firefox E2E tests across Windows, macOS, and Linux to Items

### 2026-12-04 14:29 UTC
- **Note:** Added #000080 Test desktop installers end-to-end on Windows, macOS, and Linux to Items

### 2026-12-04 13:48 UTC
- **Note:** Added #000079 Spike an offline self-contained ONNX server bundle to Items

### 2026-12-04 13:36 UTC
- **Note:** Added #000078 Double-click desktop installers (.exe, .pkg, .AppImage) for the local TTS server to Items

### 2026-12-04 13:35 UTC
- **Note:** Added #000077 One-line install scripts for the local TTS server (install.sh and install.ps1) to Items

### 2026-11-26 11:48 UTC
- **Decision:** Server offered as a choice (Umut, 2026-11-26).

Without WebGPU, the system voice is not acceptable as the only way to read: it stays available, but nobody would choose it. The server is the real answer for those browsers. It is offered at two levels:

- Level 1, now: 000070 (install the server with one command and have it start at login), PR #33. No new extension permission, since `http://localhost:7860/*` is already in `host_permissions`.
- Level 2, only if level 1 users complain about running a server: native messaging with per-platform installers and an ONNX port. That is what 000026 (package the server so it installs and runs itself) described, retired today. It would add the `nativeMessaging` permission for 000027 (store listing, privacy policy and permission justifications) to justify.

Order: 000070 merges and is tried for real, then 000027.

### 2026-11-26 11:30 UTC
- **Note:** Added #000070 Install the server with one command and have it start at login to Items

### 2026-11-26 09:52 UTC
- **Note:** Added #000069 Without WebGPU, read with the system voice instead of nothing to Items

### 2026-11-26 09:51 UTC
- **Decision:** Umut, 2026-11-26: no server is the default and nothing may depend on one. 000026 retired. Browsers without WebGPU fall back to the system voice automatically (new item). First release unlisted on both Chrome and Firefox; privacy policy on GitHub Pages, support via GitHub issues (000027).

### 2026-11-23 20:32 UTC
- **Note:** Added #000055 Build a Chrome and a Firefox package from the one extension tree to Items

### 2026-11-23 12:26 UTC
- **Note:** Added #000051 Toolbar says Kokoro · server while the browser engine downloads its model to Items

### 2026-11-16 08:43 UTC
- **Note:** Added #000046 In-browser Kokoro engine on WebGPU, with the server as an optional upgrade to Items

### 2026-08-03
- **Note:** Added #000027 Chrome Web Store listing, privacy policy and permission justification to Items

### 2026-08-03
- **Note:** Added #000026 Package the server so it installs and runs itself to Items

### 2026-08-03
- **Note:** Added #000025 Spike Kokoro in the browser and whether timestamps survive to Items

### 2026-08-03

- **Note:** Item created
