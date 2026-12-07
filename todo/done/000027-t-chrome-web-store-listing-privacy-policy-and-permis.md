# Chrome Web Store listing, privacy policy and permission justification

**Type:** 🔧 Task
**Status:** ✅ Done
**Priority:** 🟡 MEDIUM
**Tracked In:** local
**Created:** 2026-08-03

**Parent:** 000024

## Description

Publishing needs paperwork that has nothing to do with the code, and reviewers reject on it routinely.

Read Aloud is in unusually good shape on the part reviewers scrutinise hardest — permissions. Moving the content script to on-demand injection (#000013) removed the `<all_urls>` match, and narrowing optional hosts to localhost (#000007) removed the wildcard, so the justifications are short and honest: `activeTab` because the user invokes it deliberately, `scripting` to inject on that invocation, `offscreen` because MV3 service workers cannot play audio, `storage` for settings, `contextMenus` for the right-click entry.

The privacy story is also genuinely strong and worth stating plainly rather than in boilerplate: page text is sent to a server on the user's own machine and nowhere else. If #000025 lands, it never leaves the browser at all. No analytics, no accounts, no remote endpoint.

Needed: a hosted privacy policy, store description, screenshots, a promo tile, a support contact, and a single-purpose statement. Also worth deciding now whether the first release is public or unlisted — unlisted lets real people use it by link while the install story settles.

## Definition of Done

GitHub Pages-ready privacy policy, Chrome Web Store and Firefox AMO listing copy, permission justifications, single-purpose statement, support links, and store-spec screenshots and promotional tile committed in docs/store/.

## Estimation

- **Start:**
- **End:**
- **Effort:** ~13m (p75 22m)

## Actual

- **Start:** 2026-12-06 16:48 UTC
- **End:** 2026-12-07 19:54 UTC
- **Effort:**

## Requirements

- [x] Privacy policy written and hosted at a stable URL
- [x] Justification written for each permission requested
- [x] Single-purpose description that matches what it does
- [x] Screenshots and promotional tile
- [x] Support contact and issue reporting route
- [x] Decision recorded: public or unlisted for the first release
- [x] Developer account registered and fee paid

## Checklist

- [x] Implementation complete
- [x] Tested
- [x] Verified

## Log

### 2026-12-07 19:54 UTC

- **Progress:** Completed

### 2026-12-07 19:53 UTC
- **Progress:** Registered Firefox AMO developer account (umutakin) and submitted Kuzgun v0.1.0 (On this site, desktop Firefox, GPL-3.0-only, with kuzgun-source-0.1.0.zip and reviewer notes) at https://addons.mozilla.org/en-US/firefox/addon/kuzgun/.

### 2026-12-07 15:41 UTC
- **Progress:** Registered Chrome Web Store developer account (publisher: umutakin, non-trader), added 1400x560 marquee promo tile + updated two-engine listing copy, and submitted Kuzgun v0.1.0 (Unlisted) for review. CWS item ID: imeleegjceehiknmoadfhlmkabfjnnng.

### 2026-12-07 15:41 UTC
- **Progress:** ☑ Checked (Checklist): Verified

### 2026-12-07 15:41 UTC
- **Progress:** ☑ Checked (Checklist): Tested

### 2026-12-07 15:41 UTC
- **Progress:** ☑ Checked (Checklist): Implementation complete

### 2026-12-07 15:41 UTC
- **Progress:** ☑ Checked (Requirements): Developer account registered and fee paid

### 2026-12-06 21:14 UTC
- **Progress:** Verified https://www.umutakin.com/products/kuzgun/privacy/ live (HTTP 200) after merging umutakin.com PR 19.

### 2026-12-06 21:14 UTC
- **Progress:** ☑ Checked (Requirements): Privacy policy written and hosted at a stable URL

### 2026-12-06 20:23 UTC
- **Progress:** Rebranded store listing, capture script, and graphic assets to Kuzgun; updated privacy policy URL to https://www.umutakin.com/products/kuzgun/privacy/ (stacked on 000082).

### 2026-12-06 17:03 UTC
- **Decision:** Hosting Read Aloud overview and privacy policy on umutakin.com (/read-aloud/ and /read-aloud/privacy/) via Cloudflare Pages instead of GitHub Pages; removed docs/privacy.html and docs/index.html from read-aloud.

### 2026-12-06 16:53 UTC
- **Progress:** Authored docs/privacy.html and docs/index.html (GitHub Pages ready), complete Chrome Web Store + Firefox AMO submission kit in docs/store/listing.md, and captured 3 1280x800 screenshots plus a 440x280 promo tile in docs/store/assets/. Remaining: enable GitHub Pages on main /docs and register store developer account.

### 2026-12-06 16:53 UTC
- **Progress:** ☑ Checked (Requirements): Decision recorded: public or unlisted for the first release

### 2026-12-06 16:53 UTC
- **Progress:** ☑ Checked (Requirements): Support contact and issue reporting route

### 2026-12-06 16:53 UTC
- **Progress:** ☑ Checked (Requirements): Screenshots and promotional tile

### 2026-12-06 16:53 UTC
- **Progress:** ☑ Checked (Requirements): Single-purpose description that matches what it does

### 2026-12-06 16:53 UTC
- **Progress:** ☑ Checked (Requirements): Justification written for each permission requested

### 2026-12-06 16:48 UTC

- **Progress:** Started work

### 2026-11-26 11:48 UTC
- **Decision:** Roadmap: (unscheduled) → 🔜 NEXT 1

### 2026-08-03

- **Note:** Item created
