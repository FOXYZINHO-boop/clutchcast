# ClutchCast

**Turn AI coding agent logs into 60 FPS pixel-art esports replays.**

[![License: MIT](https://img.shields.io/badge/License-MIT-10B981.svg?style=flat-square)](./LICENSE)
[![TypeScript Strict](https://img.shields.io/badge/TypeScript-Strict-00F0FF.svg?style=flat-square)](./tsconfig.json)
[![100% Local](https://img.shields.io/badge/Privacy-100%25%20Local-F59E0B.svg?style=flat-square)](#privacy-first)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-FF3B5C.svg?style=flat-square)](https://FOXYZINHO-boop.github.io/clutchcast/)

> **Try it in 1 click (no install required):** [**Launch Live Web Demo**](https://FOXYZINHO-boop.github.io/clutchcast/) — includes 5 built-in demo matches, 1v1 Battle Mode, and 100% client-side drag-and-drop for your own logs.

<!--
  HERO VIDEO SLOT (optional):
  After pushing to GitHub, edit this README on github.com and drag-and-drop your 15-20s MP4/GIF
  clip right here to replace or sit above the static Arena screenshot below.
-->

![ClutchCast Pixel Art Arena Preview](./docs/media/arena-preview.png)

---

## Why ClutchCast?

AI coding sessions are full of clutch saves, infinite loops, parallel subagent swarms, and dramatic token burns — buried inside thousands of lines of raw `.jsonl` and `.json` logs. **ClutchCast** turns those logs into an instant, watchable 2D tactical broadcast:

- **Live Spectator & Compact / PiP Mode:** Auto-watch active local sessions in real time (`LIVE` badge, `FOLLOW LIVE`, configurable audio/desktop alerts) or pop out a `COMPACT` mini-arena with native Document Picture-in-Picture.
- **Polished 60 FPS Pixel Art Arena & 6 Mascots:** Procedural Canvas 2D pixel art sprites with 3-tone shading, crisp outlines, oval ground contact shadows, and squash & stretch for **Claude Code (Clawd)**, **Antigravity / Gemini**, **Codex**, **DeepSeek (Blue Whale)**, **Muse**, and **Cursor**.
- **Expanded Tool & Action Sprite Pool:** 7 dedicated tool animations (`read_search`, `edit_create`, `terminal_build`, `test_validation`, `web_mcp`, `reasoning`, `follow_up_prompt`) plus parallel **subagent portals**, panic rollbacks, overheat steam, and massive build fireworks — synced across Solo Replay, `1V1 BATTLE`, and 16:9 / 9:16 exports.
- **Exact Model IDs & Prompt Autonomy Tracking:** Displays exact model IDs (`modelsUsed`, live model-switch updates, `+N models` badge), human prompt counter (`PROMPT X/Y`), clickable `P1`/`P2`/`P3` timeline markers, `FOLLOW-UP #N` arena banners, and the **`1-SHOT`** victory badge.
- **Real Conversation Titles (Privacy-Safe):** Extracts real session titles from logs for `STREAMER MODE: OFF` while strictly hiding them (and all user prompt text) whenever `STREAMER MODE: ON`.
- **Smart Pacing, Search & Quick Navigation:** Compresses multi-hour idle gaps into watchable 30–120s replays (`FULL / HIGHLIGHTS`), with Project/Date filters, `ACTION LOG` search, `E`/`C`/`U`/`P` quick jumps, interactive timeline hover preview, `Play X-Ray Inspector`, and persistent `SETTINGS`.
- **1v1 Battle Mode:** Pit any two replays head-to-head in a locked `100dvh` split-screen arena with synced timelines, live leader tracking, and an objective `1V1 VERDICT`.
- **Instant Video & PNG Exports:** Export **16:9** (YouTube/X) and **9:16** (Shorts/Reels/TikTok) video clips with `Trim In/Out` (`[`/`]`) and synced Web Audio SFX, or download/copy crisp **1200×675 Share Cards PNG** in 1 click.
- **Career Stats & Installable PWA:** Track your Agent MVP, win rate, total API spend, and clickable Hall of Fame — and install ClutchCast as a standalone desktop app on Windows/macOS/Linux.

---

## 1v1 Battle Mode & 1-Click Share Cards

![ClutchCast 1v1 Split-Screen Battle Arena](./docs/media/battle-1v1.png)

![ClutchCast Solo Share Card PNG](./docs/media/share-card-demo.png)

---

## Supported Agents & Auto-Discovery

When run locally, ClutchCast automatically scans default log locations across Windows, macOS, and Linux — plus any custom folders you add via **`ADD FOLDER`** in the UI:

| Agent | Mascot | Formats | Auto-Discovered Default Folders |
| :--- | :--- | :--- | :--- |
| **Claude Code** | Clawd | `.jsonl` | `~/.claude/projects` |
| **Codex CLI** | Codex Bot | `.jsonl`, `.json` | `~/.codex/sessions` |
| **Antigravity / Gemini CLI** | Antigravity Spark | `.jsonl`, `.json` | `~/.gemini/antigravity/brain`, `~/.gemini/tmp` |
| **Cursor** | Cursor Bot | `.json`, `.jsonl` | `%APPDATA%/Cursor/User/workspaceStorage` (Win), `~/Library/Application Support/Cursor/User/workspaceStorage` (macOS), `~/.config/Cursor/User/workspaceStorage` (Linux), `~/.cursor/chats`, `~/.cursor/projects` |

You can also **drag and drop** any `.jsonl` or `.json` log directly onto the browser window — ClutchCast auto-detects the agent format with zero configuration.

---

## Privacy First

- **100% Local & Zero Cloud:** No accounts, no backend telemetry, no external API keys. Even in the static GitHub Pages Web Demo, uploaded logs are parsed exclusively inside your browser's memory.
- **`STREAMER MODE: ON` by Default:** Deterministically masks OS paths (`C:\Users\...`, `/Users/...`, `/home/...`), project/file names, API keys (`sk-...`, `ghp_...`, JWTs), `.env` secrets, private URLs, emails, IPs, and raw code snippets — across the HUD, Play Inspector, Career Hall of Fame, Share Card PNGs, and exported videos.

---

## Quick Start

Requires **Node.js >= 20**.

```bash
git clone https://github.com/FOXYZINHO-boop/clutchcast.git
cd clutchcast
npm install
npm run build
npm start
```

ClutchCast starts a lightweight local Hono server on `http://127.0.0.1:4317` and opens your browser automatically.

### Useful CLI Options

```bash
node dist/cli/index.js --port 4317      # Custom port
node dist/cli/index.js --dir ./my-logs  # Scan a specific folder
node dist/cli/index.js --demo           # Launch with built-in demo matches only
node dist/cli/index.js --no-open        # Start server without opening the browser
```

### Static Web Demo Build (No Backend)

```bash
npm run build:demo
npm run preview
```

---

## Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `ArrowLeft` / `ArrowRight` | Step backward / forward 1 event |
| `E` / `C` / `U` / `P` | Jump to next Error / Clutch / Highlight / Prompt |
| `[` / `]` | Set clip export `Trim In` / `Trim Out` |
| `M` | Mute / Unmute Web Audio SFX |
| `H` | Toggle `FULL` / `HIGHLIGHTS` mode |
| `S` | Open / close `POST-MATCH STATS` |
| `Esc` | Close active overlay (Play Inspector, Stats, Modals) |

---

## Contributing & License

Want to add a parser for another AI coding agent or design a new pixel-art mascot? Check out [CONTRIBUTING.md](./CONTRIBUTING.md).

Released under the [MIT License](./LICENSE).
