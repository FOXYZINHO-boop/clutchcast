# Changelog

All notable changes to **ClutchCast** are documented in this file.

## [1.0.1] - 2026-12-24

### Security

- Require same-origin requests to the local API and validate loopback hosts. Mark API responses as non-cacheable and enforce static file boundaries.
- Update server and test dependencies. The release passed npm audit with zero reported vulnerabilities.

### Privacy

- Strengthen Streamer Mode across the UI, Share Cards, and video exports. Hide custom titles and discard late raw-mode responses after Streamer Mode is re-enabled.
- Use opaque local match IDs and migrate existing favorites and custom titles.

### Parsers and Storage

- Fix Codex token and cost accounting, duplicate turns, and per-turn EFFORT.
- Limit upload sizes, handle malformed uploads, and serialize Add Folder configuration writes.
- Tolerate corrupt lines during log detection and evaluate TOKEN BURN in a single pass.

### Demo, PWA, and Export

- Scope the service worker to the GitHub Pages deployment at /clutchcast/ and serve fonts with the app.
- Fit long titles, clean up recording resources, and keep replay and battle grids inside narrow viewports.

## [1.0.0] - 2026-12-23

Initial public release of **ClutchCast** — 100% local 60 FPS pixel-art esports replay player for AI coding agent logs.

### Added
- **Multi-Agent Real Parsers & Auto-Discovery:**
  - Native parsers for **Claude Code** (`.jsonl`), **Codex CLI** (`.jsonl` / `.json`), **Antigravity / Gemini CLI** (`.jsonl` / `.json`), and **Cursor** (`.json` / `.jsonl`) with universal drag-and-drop auto-detection (`detectAndParse`).
  - Automatic scanning of default agent folders across Windows, macOS, and Linux, plus persistent custom folder management (`ADD FOLDER` + `RESCAN NOW`).
  - Streaming token deduplication, per-turn `reasoningEffort`, clean model naming, and fair `VICTORY` / `DEFEAT` / `ABORTED` classification.
- **60 FPS Pixel Art Arena & 6 Procedural Mascots:**
  - Crisp pixel-art Canvas 2D mascots for Claude (Clawd), Antigravity/Gemini, Codex, DeepSeek (Blue Whale), Muse, and Cursor.
  - 22+ animated states including parallel **Subagent Portals**, `MCP_CALL`, `WEB_SEARCH`, `PANIC_DELETE`, `OVERHEAT`, `BIG_BUILD_WIN`, `CLUTCH`, `TOKEN_BURN`, `LOOP_DETECTED`, and `ONE_SHOT`, paired with synthetic Web Audio API SFX.
  - **Fighter Card** displaying clean model name, dynamic per-turn `EFFORT`, and session `HEALTH`.
- **Broadcast Player & Deep Inspection:**
  - Locked `100dvh` tactical HUD with clustered Auto-Focus/zoom `MAP`, grouped `ACTION LOG` (`×N`), Smart Pacing + `FULL / HIGHLIGHTS` toggle, and keyboard shortcuts.
  - **Play X-Ray Inspector** with **Before vs. After** recovery context for `CLUTCH` and `LOOP` moments.
  - **Post-Match Stats** modal with Top 5 File Hotspots, Top Tools & MCPs, Action Breakdown, and clickable Most Expensive Turn jump.
  - Automatic esports match titles + inline rename and favorites persisted locally.
- **1v1 Battle Mode:**
  - Synchronized `100dvh` side-by-side split-screen arena with live Head-to-Head scoreboard, early-finisher badges, and objective `1V1 VERDICT`.
- **Export & Sharing:**
  - In-browser **16:9** and **9:16** video clip export with synced Web Audio SFX.
  - 1-click **1200×675 Share Card PNG** generator (Solo and 1v1) with `DOWNLOAD PNG` and `COPY IMAGE`.
- **Career Stats & Installable PWA:**
  - `CAREER` tab with Agent MVP, win rate, lifetime API cost/tokens, Agents Leaderboard, and clickable Hall of Fame.
  - Offline-shell PWA (`manifest.webmanifest`, pixel-art icons, network-first `sw.js` that never caches `/api/*`, `INSTALL APP` button).
- **Privacy Shield (`STREAMER MODE: ON` by default):**
  - Deterministic masking of OS paths, secrets, tokens, private URLs, emails, IPs, and raw code across the entire UI, Share Cards, and video exports.
- **Static Web Demo & GitHub Pages Workflow:**
  - Zero-backend static demo mode (`VITE_STATIC_DEMO=true`) with 5 built-in demo matches, client-side drag-and-drop parsing, and `.github/workflows/deploy-demo.yml`.
