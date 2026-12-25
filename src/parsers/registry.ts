import type { MatchReplay } from '../core/types.js';
import { claudeCodeParser } from './claude-code.js';
import { codexParser } from './codex.js';
import { cursorParser } from './cursor.js';
import { geminiParser } from './gemini.js';
import type { AgentParser, ParseOptions } from './types.js';

export class UnrecognizedLogError extends Error {
  public readonly fileName?: string;

  constructor(message?: string, fileName?: string) {
    super(
      message ??
        'Unrecognized session log format. Drop a Claude Code, Codex CLI, Gemini CLI / Antigravity, or Cursor log (.jsonl or .json).',
    );
    this.name = 'UnrecognizedLogError';
    this.fileName = fileName;
  }
}

/**
 * Central registry of installed agent parsers.
 * Ordered from most specific structural signatures to Claude Code fallback.
 */
const REGISTERED_PARSERS: AgentParser[] = [
  codexParser,
  cursorParser,
  geminiParser,
  claudeCodeParser,
];

export function listParsers(): readonly AgentParser[] {
  return REGISTERED_PARSERS;
}

export function getParserById(id: string): AgentParser | undefined {
  return REGISTERED_PARSERS.find((p) => p.id === id);
}

/**
 * Content-aware auto-detection across all supported coding agents.
 * Intentionally verifies actual content signatures so non-log JSON/JSONL files
 * (e.g. package.json, settings.json, arbitrary JSON) return undefined.
 */
export function detectParser(rawContent: string, _fileName?: string): AgentParser | undefined {
  if (!rawContent || !rawContent.trim()) return undefined;
  void _fileName;

  // Check specific structural parsers first
  if (codexParser.canParse(rawContent)) return codexParser;
  if (cursorParser.canParse(rawContent)) return cursorParser;
  if (geminiParser.canParse(rawContent)) return geminiParser;

  // Check Claude Code by content signature (omit fileName so arbitrary .jsonl isn't misclassified)
  if (claudeCodeParser.canParse(rawContent)) return claudeCodeParser;

  return undefined;
}

/**
 * Auto-detects the agent log format and parses it into a normalized MatchReplay.
 * Throws UnrecognizedLogError with a friendly message if the file is not a supported log.
 */
export function detectAndParse(
  rawContent: string,
  options?: ParseOptions & { parserId?: string; fileName?: string },
): MatchReplay {
  if (!rawContent || !rawContent.trim()) {
    throw new UnrecognizedLogError('Uploaded log file is empty.', options?.fileName);
  }

  const parser = options?.parserId
    ? getParserById(options.parserId)
    : detectParser(rawContent, options?.fileName);

  if (!parser) {
    throw new UnrecognizedLogError(undefined, options?.fileName);
  }

  return parser.parse(rawContent, options);
}

/**
 * Backwards-compatible parser entrypoint (falls back to Claude Code when parserId is omitted
 * and content is a partial/minimal JSONL test snippet).
 */
export function parseAgentLog(
  rawContent: string,
  options?: ParseOptions & { parserId?: string; fileName?: string },
): MatchReplay {
  const parser = options?.parserId
    ? getParserById(options.parserId)
    : detectParser(rawContent, options?.fileName) ?? claudeCodeParser;

  if (!parser) {
    throw new Error(`No parser registered for id "${options?.parserId ?? 'unknown'}".`);
  }

  return parser.parse(rawContent, options);
}
