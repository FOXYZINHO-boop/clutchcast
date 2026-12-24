import type { MatchReplay, MatchSource } from '../core/types.js';

export interface ParseOptions {
  /** Stable identifier for this replay (e.g. filename stem or session UUID) */
  id?: string;
  /** Optional display title override */
  title?: string;
  /** Optional project name derived from directory metadata */
  projectName?: string;
  /** Origin of the log */
  source?: MatchSource;
}

/**
 * Extensible parser contract for AI coding agent session logs.
 * Future parsers (Codex CLI, Gemini CLI, Cursor) implement this interface
 * without modifying the 2D broadcast player or highlight engine.
 */
export interface AgentParser {
  /** Machine-readable identifier (e.g., 'claude-code') */
  readonly id: string;
  /** Human-readable display name shown in the HUD (e.g., 'Claude Code') */
  readonly displayName: string;
  /** File extensions handled by this parser (e.g., ['.jsonl']) */
  readonly supportedExtensions: readonly string[];
  /** Fast heuristic check to determine if raw file content belongs to this parser */
  canParse(rawContent: string, fileName?: string): boolean;
  /** Parses raw log content into a normalized MatchReplay */
  parse(rawContent: string, options?: ParseOptions): MatchReplay;
}
