# Changelog

All notable changes to **ClutchCast** are documented in this file.

## [1.1.0] - 2026-12-25

### Live Spectator & Compact Mode
- Added live auto-watching for active local sessions (`LIVE` badge, `FOLLOW LIVE` mode) with configurable audio and desktop alerts.
- Added `COMPACT` mini-arena mode with native Document Picture-in-Picture support so you can watch your agent live while working.

### Polished Pixel Art & Expanded Sprite Pool
- Upgraded all 6 procedural Canvas 2D mascots (`claude`, `antigravity`, `codex`, `deepseek`, `muse`, `cursor`) with 3-tone directional shading, crisp 1px dark outlines, dynamic oval ground contact shadows, idle breathing, and squash & stretch.
- Expanded tool/action animations across Solo Replay, `1V1 BATTLE`, and 16:9 / 9:16 video exports with 7 dedicated categories: `read_search` (magnifying glass + radar sweep), `edit_create` (wrench/code hammer + sparks), `terminal_build` (retro scrolling mini-terminal), `test_validation` (shield/flask pass pulse & error static), `web_mcp` (satellite dish + data packets), `reasoning` (effort-scaled gears & aura), and `follow_up_prompt` (descending command packet + `FOLLOW-UP #N` banner + synthetic alert SFX).

### Exact Model IDs & Prompt Autonomy Tracking
- Extracted exact model identifiers (`model`, `modelsUsed`, per-turn `event.model`, fallback `Unknown model`) across Claude Code, Codex CLI, Antigravity/Gemini CLI, Cursor, and built-in demos, displaying live model switches and `+N models` badges across Match History, ReplayPlayer, FighterCard, Post-Match Stats, 1v1 Battle, Share Cards, and video exports.
- Added human prompt counting (ignoring tool results and system wrappers), sequential `USER_PROMPT` events, live `PROMPT X/Y` HUD counter, clickable `P1`/`P2`/`P3` timeline markers with privacy-safe hover previews, `FOLLOW-UP #N` arena banners, and the `1-SHOT` victory badge for single-prompt wins.

### Real Conversation Titles (Privacy-Safe)
- Added 3-tier `conversationTitle` extraction (log metadata title, cleaned first human prompt, or event-based fallback) displayed when `STREAMER MODE: OFF` and strictly stripped from the UI, API responses, Share Cards, and video exports when `STREAMER MODE: ON`.

### Quality of Life, Performance & Hardening
- Added Project and Date range filters in Match History, `ACTION LOG` search, `E`/`C`/`U`/`P` quick jumps, interactive timeline hover preview, `Trim In/Out` (`[`/`]`) clip export with accurate trimmed audio, and persistent `SETTINGS`.
- Added Vite code splitting (~159 kB main bundle, all chunks well under 500 kB) and completed independent privacy, parser, responsive layout, and export hardening (175/175 tests passing, 0 `npm audit` vulnerabilities).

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
