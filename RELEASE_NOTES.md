# ClutchCast v1.1.0

**ClutchCast v1.1.0** brings Live Spectator & Compact/PiP viewing, polished 3-tone pixel art with 7 dedicated tool animations, exact model tracking, human prompt & follow-up telemetry, privacy-safe real conversation titles, and a major QoL and performance upgrade.

### Live Spectator & Compact Mode
- **Live Auto-Watch:** Follow active local agent sessions in real time with the `LIVE` badge, `FOLLOW LIVE` mode, and configurable audio/desktop alerts.
- **Compact & Picture-in-Picture:** Pop out the `COMPACT` mini-arena (with native Document Picture-in-Picture support) to keep an eye on your agent while coding.

### Polished Pixel Art & Expanded Sprite Pool
- **3-Tone Mascot Upgrade:** All 6 procedural Canvas 2D mascots (`Claude`, `Antigravity/Gemini`, `Codex`, `DeepSeek`, `Muse`, `Cursor`) now feature 3-tone directional shading, crisp 1px dark outlines, dynamic ground contact shadows, idle breathing, and squash & stretch.
- **7 Dedicated Tool/Action Animations:** `read_search` (magnifying glass + radar sweep), `edit_create` (wrench/code hammer + sparks), `terminal_build` (retro scrolling mini-terminal), `test_validation` (shield/flask pass pulse & failure static), `web_mcp` (satellite dish + data packets), `reasoning` (effort-scaled gears & aura), and `follow_up_prompt` (descending command packet + `FOLLOW-UP #N` banner) across Solo Replay, `1V1 BATTLE`, and 16:9 / 9:16 video exports.

### Exact Model IDs & Prompt Autonomy Tracking
- **Exact Models Everywhere:** Displays exact model IDs (e.g. `claude-sonnet-4-5`, `gpt-5-codex`, `gemini-2.5-pro`), live mid-session model switches, and `+N models` badges across Match History, ReplayPlayer, FighterCard, Post-Match Stats, 1v1 Battle, Share Cards PNG, and exported clips — even in `STREAMER MODE: ON`.
- **Prompt Counter & Follow-Ups:** Tracks real human prompts (excluding tool results and system wrappers) with live `PROMPT X/Y` HUD, clickable `P1`/`P2`/`P3` timeline markers, `FOLLOW-UP #N` arena banners, and a **`1-SHOT`** badge for single-prompt victories.

### Real Conversation Titles (Privacy-Safe)
- Extracts real conversation titles from log metadata or the first human prompt, displayed when `STREAMER MODE: OFF` and strictly hidden across the UI, local API, Share Cards, and video exports when `STREAMER MODE: ON`.

### Quality of Life, Performance & Hardening
- **Faster Navigation & Clipping:** Project/Date filters in Match History, `ACTION LOG` search, `E`/`C`/`U`/`P` quick jumps, interactive timeline hover preview, `Trim In/Out` (`[`/`]`) clip export with accurate trimmed audio, and persistent `SETTINGS`.
- **Lean & Audited:** Vite code splitting keeps the main bundle at ~159 kB (zero >500 kB chunk warnings), with **175/175 tests passing** and **0 `npm audit` vulnerabilities**.

[Launch Live Web Demo](https://foxyzinho-boop.github.io/clutchcast/)
