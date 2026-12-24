# ClutchCast Agent Parsers

ClutchCast decouples raw log ingestion from the 2D Tactical Broadcast player through the `AgentParser` interface (`src/parsers/types.ts`).

## Currently Supported (v0.1)
- **Claude Code** (`src/parsers/claude-code.ts`) — parses `.jsonl` session transcripts from `~/.claude/projects/` or manual browser uploads.

## Adding a New Parser (Codex CLI, Gemini CLI, Cursor, etc.)

1. Create a new file in `src/parsers/<agent-name>.ts` implementing `AgentParser`:
   ```ts
   import type { AgentParser, ParseOptions } from './types.js';
   import { detectHighlights, type MatchReplay } from '../core/index.js';

   export class MyAgentParser implements AgentParser {
     readonly id = 'my-agent';
     readonly displayName = 'My Agent';
     readonly supportedExtensions = ['.jsonl'] as const;

     canParse(rawContent: string, fileName?: string): boolean {
       // Fast heuristic check
       return false;
     }

     parse(rawContent: string, options?: ParseOptions): MatchReplay {
       // 1. Convert raw records into chronological AgentEvent[]
       // 2. Compute MatchStats + cost via calculateTokenCostUsd()
       // 3. Run detectHighlights({ events, stats, outcome, durationMs })
       // 4. Return normalized MatchReplay
     }
   }
   ```
2. Register your parser instance in `src/parsers/registry.ts` inside `REGISTERED_PARSERS`.
3. Add unit tests under `tests/` covering normal logs, malformed lines, and optional fields.

No changes to the Privacy Shield, Highlight Detector, Hono server, or React 2D Player are required.
