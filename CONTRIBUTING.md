# Contributing to ClutchCast

Contributions are welcome — especially new AI coding agent parsers, pixel-art mascots, and highlight heuristics!

## Development Setup

Requirements: **Node.js >= 20**.

```bash
npm install
npm run typecheck
npm run lint
npm run test
```

Run the frontend and local API server during development:

```bash
npm run dev:server   # Hono API server on http://127.0.0.1:4317
npm run dev          # Vite dev server on http://localhost:5173
```

Before opening a PR, make sure all checks pass:

```bash
npm run typecheck
npm run lint
npm run test
npm run build
```

> **ESM import note:** All relative imports inside `src/` and `tests/` use `.js` extensions so TypeScript, Vite, Vitest, and compiled Node ESM stay aligned.

---

## Adding a New Agent Parser

ClutchCast uses a modular `AgentParser` interface so new agents plug in without changing the 2D arena, HUD, or video exporter:

1. Create `src/parsers/<agent-name>.ts` implementing `AgentParser` from `src/parsers/types.ts`:
   - `canParse(rawContent, fileName)` — fast, specific structural check (avoid false positives on generic JSON).
   - `parse(rawContent, options)` — fault-tolerant parser returning a normalized `MatchReplay` (honor `options?.id`, skip malformed lines, compute per-turn `reasoningEffort`, run `detectHighlights` and `generateMatchTitle`).
2. Register the parser in `src/parsers/registry.ts` and export it in `src/parsers/index.ts`.
3. Optionally add default local folder discovery paths in `src/cli/discover.ts`.
4. Add unit tests in `tests/` using **100% synthetic anonymized fixtures** (never commit real personal logs or private paths).

---

## Adding a New Pixel-Art Mascot

All mascots are 100% procedural Canvas 2D pixel grids (no external PNG URLs):

1. Add the mascot ID to `AgentMascotId` in `src/core/types.ts`.
2. Define its color palette and multi-frame pixel matrices in `src/web/sprites/mascots.ts`.
3. Map agent/model keywords in `src/core/models.ts` (`resolveAgentIdentity`).
4. Verify crisp rendering (`imageSmoothingEnabled = false`) in both the Live Arena and Share Card PNG.

---

## Privacy Guidelines

- Never commit real `.jsonl` session logs, personal OS paths, API keys, or private repository names.
- Any new UI surface or export feature must respect `STREAMER MODE: ON` via `PrivacyShield` (`src/core/privacy.ts`).
