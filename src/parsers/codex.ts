import { previewJsonl } from './preview.js';
import { initialTimestamp, parseTimestamp } from './timestamp.js';
import { isSyntheticMessage, readHumanMessage } from './message.js';
import {
  calculateTokenCostUsd,
  detectHighlights,
  estimateReasoningEffort,
  extractConversationTitle,
  formatCleanModelName,
  formatHighlightLabel,
  generateMatchTitle,
  SessionModelTracker,
  stripAbsolutePrefix,
  type AgentEvent,
  type MatchOutcome,
  type MatchReplay,
  type MatchStats,
  type ReasoningEffort,
  type TokenUsage,
} from '../core/index.js';
import type { AgentParser, ParseOptions } from './types.js';

interface PendingCodexCall {
  id: string;
  name: string;
  kind: 'core' | 'subagent' | 'web_search' | 'mcp';
  command?: string;
  filePath?: string;
  isTestOrBuild: boolean;
  subagentId?: string;
  subagentRole?: string;
  cleanToolName?: string;
}

const TEST_OR_BUILD_RE =
  /\b(vitest|jest|pytest|mocha|ava|cargo\s+test|go\s+test|rspec|phpunit|dotnet\s+test|npm(?:\.cmd)?\s+(?:run\s+)?(?:test|build|lint|typecheck|check)|pnpm\s+(?:run\s+)?(?:test|build|lint|typecheck)|yarn\s+(?:test|build|lint|typecheck)|bun\s+test|tsc(?:\s|$)|vite\s+build|next\s+build|eslint|ruff|mypy|flake8)\b/i;

const ROLLBACK_RE =
  /\b(?:git\s+(?:checkout\s+--|reset\s+--hard|restore\b|clean\s+-[a-z]*f|revert\b)|rm\s+-[a-z]*r[a-z]*f\b)/i;

const FAILURE_RE =
  /(?:\bFAIL\b|\bFAILED\b|\bAssertionError\b|\bTypeError\b|\bReferenceError\b|\bSyntaxError\b|error TS\d+|npm ERR!|Command failed|exit code [1-9]\d*|exited with [1-9]\d*|Tests:\s*[1-9]\d*\s*failed|\b[1-9]\d*\s+failed\b|Traceback \(most recent call last\))/i;

const PASS_RE =
  /(?:\bPASS\b|\bPASSED\b|\bpassed\b|0 failed|built in \d|compiled successfully|Build succeeded|All tests passed|✓|\bok\b)/i;

const SUBAGENT_RE = /^(?:task|agent|subagent|spawn_agent|dispatch_agent|invoke_subagent)$/i;
const WEB_SEARCH_RE = /^(?:web_search|websearch|search_web|web_fetch|webfetch|fetch_url)$/i;
const READ_TOOL_RE = /^(?:read_file|view_file|read|view|list_dir|ls|glob|grep|grep_files|rg|find_files)$/i;
const WRITE_TOOL_RE = /^(?:apply_patch|write_file|edit_file|edit|write|str_replace|patch_file)$/i;
const DELETE_TOOL_RE = /^(?:delete_file|remove_file|rm_file)$/i;
const SHELL_TOOL_RE = /^(?:shell|shell_command|exec_command|exec|local_shell_call|bash|terminal|run_command)$/i;
const CODEX_META_TOOL_RE = /^(?:wait|request_user_input_async|update_plan)$/i;

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function asNumber(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

function cleanDecision(text: string): string | undefined {
  const clean = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length >= 4 ? truncate(clean, 200) : undefined;
}

function shortBaseName(filePath: string): string {
  const norm = filePath.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function parseEffort(raw: unknown): ReasoningEffort | undefined {
  if (typeof raw !== 'string') return undefined;
  const low = raw.trim().toLowerCase();
  if (low === 'low' || low === 'medium' || low === 'high' || low === 'max') return low;
  if (low === 'minimal') return 'low';
  if (low === 'xhigh' || low === 'ultra') return 'max';
  return undefined;
}

function parseJsonArgs(raw: unknown): Record<string, unknown> {
  if (asRecord(raw)) return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return asRecord(parsed) ?? { raw };
    } catch {
      return { raw };
    }
  }
  return {};
}

function inferRole(input: Record<string, unknown>): 'SEARCH' | 'EXPLORE' | 'TEST' | 'CODE' {
  const hint = [
    asString(input.role),
    asString(input.subagent_type),
    asString(input.name),
    asString(input.description),
    asString(input.prompt),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/\b(test|spec|verify|qa|lint|check)\b/.test(hint)) return 'TEST';
  if (/\b(search|web|docs|lookup|find)\b/.test(hint)) return 'SEARCH';
  if (/\b(explore|inspect|read|scan|audit|review)\b/.test(hint)) return 'EXPLORE';
  return 'CODE';
}

function titleCase(word: string): string {
  const low = word.trim().toLowerCase();
  return low ? low.charAt(0).toUpperCase() + low.slice(1) : 'Helper';
}

function formatMcpName(raw: string): string {
  let clean = raw.trim();
  if (clean.toLowerCase().startsWith('mcp__')) clean = clean.slice(5);
  else if (clean.toLowerCase().startsWith('mcp_')) clean = clean.slice(4);
  return clean.replace(/__/g, ':').replace(/^:+|:+$/g, '') || raw;
}

function parseApplyPatch(patchText: string): Array<{
  op: 'edit' | 'create' | 'delete';
  filePath: string;
  added: number;
  removed: number;
  snippet: string;
}> {
  const results: Array<{
    op: 'edit' | 'create' | 'delete';
    filePath: string;
    added: number;
    removed: number;
    snippet: string;
  }> = [];
  const lines = patchText.split(/\r?\n/);
  let current: {
    op: 'edit' | 'create' | 'delete';
    filePath: string;
    added: number;
    removed: number;
    snippetLines: string[];
  } | null = null;

  const flush = (): void => {
    if (!current) return;
    results.push({
      op: current.op,
      filePath: current.filePath,
      added: current.op === 'delete' ? 0 : Math.max(current.added, 1),
      removed: current.removed,
      snippet: current.snippetLines.slice(0, 7).join('\n'),
    });
    current = null;
  };

  for (const line of lines) {
    const updateMatch = line.match(/^\*\*\*\s+Update File:\s*(.+)$/i);
    const addMatch = line.match(/^\*\*\*\s+Add File:\s*(.+)$/i);
    const delMatch = line.match(/^\*\*\*\s+Delete File:\s*(.+)$/i);
    if (updateMatch?.[1]) {
      flush();
      current = { op: 'edit', filePath: updateMatch[1].trim(), added: 0, removed: 0, snippetLines: [] };
    } else if (addMatch?.[1]) {
      flush();
      current = { op: 'create', filePath: addMatch[1].trim(), added: 0, removed: 0, snippetLines: [] };
    } else if (delMatch?.[1]) {
      flush();
      current = { op: 'delete', filePath: delMatch[1].trim(), added: 0, removed: 0, snippetLines: [] };
    } else if (current) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        current.added += 1;
        if (current.snippetLines.length < 7) current.snippetLines.push(line);
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        current.removed += 1;
        if (current.snippetLines.length < 7) current.snippetLines.push(line);
      }
    }
  }
  flush();
  return results;
}

function extractCommandText(input: Record<string, unknown>): string {
  const cmd = input.command ?? input.cmd;
  if (typeof cmd === 'string') return cmd;
  if (Array.isArray(cmd)) {
    const parts = cmd.map((c) => String(c));
    // Unwrap ["bash", "-lc", "..."]
    if (parts.length >= 3 && /^(?:bash|sh|zsh|cmd|powershell)$/i.test(parts[0] ?? '')) {
      return parts.slice(2).join(' ');
    }
    return parts.join(' ');
  }
  return asString(input.raw) ?? '';
}

function extractProjectName(cwd?: string, fallback?: string): string {
  if (fallback?.trim()) return fallback.trim();
  if (!cwd) return 'codex-workspace';
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? 'codex-workspace';
}

function toPlainError(raw: string): string {
  if (/error TS\d+/i.test(raw)) return 'TypeScript found a type mismatch in the code.';
  if (/AssertionError|\b\d+\s+failed\b/i.test(raw)) return 'Automated tests failed their checks.';
  if (/SyntaxError|Unexpected token/i.test(raw)) return 'A syntax mistake stopped the code from running.';
  if (/ENOENT|no such file/i.test(raw)) return 'A file or folder path could not be found.';
  return 'The command returned an error and needs another pass.';
}

function isCodexObject(obj: Record<string, unknown>): boolean {
  const t = asString(obj.type);
  if (
    t === 'session_meta' ||
    t === 'response_item' ||
    t === 'event_msg' ||
    t === 'turn_context'
  ) {
    return true;
  }
  const originator = asString(obj.originator)?.toLowerCase() ?? '';
  const agent = asString(obj.agent)?.toLowerCase() ?? '';
  if (originator.includes('codex') || agent.includes('codex')) {
    return true;
  }
  const payload = asRecord(obj.payload);
  const pt = asString(payload?.type);
  if (
    pt === 'function_call' ||
    pt === 'local_shell_call' ||
    pt === 'custom_tool_call' ||
    pt === 'token_count' ||
    pt === 'agent_reasoning' ||
    pt === 'agent_message'
  ) {
    return true;
  }
  if (asRecord(obj.session_meta) || Array.isArray(obj.rollout)) {
    return true;
  }
  return false;
}

export class CodexParser implements AgentParser {
  public readonly id = 'codex';
  public readonly displayName = 'Codex';
  public readonly supportedExtensions = ['.jsonl', '.json'] as const;

  public canParse(rawContent: string): boolean {
    const trimmed = rawContent.trim();
    if (!trimmed) return false;

    // Check single JSON object/array export
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.slice(0, 8).some((item) => {
            const rec = asRecord(item);
            return rec ? isCodexObject(rec) : false;
          });
        }
        const rec = asRecord(parsed);
        if (rec) {
          if (isCodexObject(rec)) return true;
          const items = Array.isArray(rec.items)
            ? rec.items
            : Array.isArray(rec.events)
              ? rec.events
              : undefined;
          if (items?.slice(0, 8).some((i) => {
            const r = asRecord(i);
            return r ? isCodexObject(r) : false;
          })) {
            return true;
          }
        }
      } catch {
        // Fall through to JSONL inspection
      }
    }

    for (const rec of previewJsonl(trimmed, 25)) {
      if (isCodexObject(rec)) return true;
    }
    return false;
  }

  public parse(rawContent: string, options: ParseOptions = {}): MatchReplay {
    const entries: Record<string, unknown>[] = [];
    let malformedLines = 0;
    const trimmed = rawContent.trim();

    let parsedWholeJson = false;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const whole: unknown = JSON.parse(trimmed);
        if (Array.isArray(whole)) {
          for (const item of whole) {
            const rec = asRecord(item);
            if (rec) entries.push(rec);
          }
          parsedWholeJson = true;
        } else {
          const rec = asRecord(whole);
          if (rec) {
            if (asRecord(rec.session_meta)) {
              entries.push({ type: 'session_meta', payload: rec.session_meta });
            }
            const list =
              (Array.isArray(rec.items) && rec.items) ||
              (Array.isArray(rec.events) && rec.events) ||
              (Array.isArray(rec.rollout) && rec.rollout);
            if (list) {
              for (const item of list) {
                const r = asRecord(item);
                if (r) entries.push(r);
              }
            } else if (!asRecord(rec.session_meta)) {
              entries.push(rec);
            }
            parsedWholeJson = true;
          }
        }
      } catch {
        // Parse as JSONL below
      }
    }

    if (!parsedWholeJson) {
      for (const rawLine of rawContent.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const rec = asRecord(JSON.parse(line));
          if (!rec) {
            malformedLines += 1;
            continue;
          }
          entries.push(rec);
        } catch {
          malformedLines += 1;
        }
      }
    }

    const rawEvents: Omit<AgentEvent, 'offsetMs'>[] = [];
    const seenFiles = new Set<string>();
    const editedOrCreatedFiles = new Set<string>();
    const pendingCalls = new Map<string, PendingCodexCall>();

    let sessionId = options.id ?? '';
    const modelTracker = new SessionModelTracker();
    let cwd: string | undefined;
    let metaTitle: string | undefined = options.title;
    let firstPrompt: string | undefined;
    let promptCount = 0;

    let currentTurn = 0;
    let eventCounter = 0;
    let subagentCounter = 0;
    let lastTimestampMs = Date.now();
    let hasExplicitStartTs = false;
    let startTimestampMs = lastTimestampMs;

    let consecutiveFails = 0;
    let lastFailTs = 0;
    let hadOverheatInStreak = false;
    let hadPanicInSession = false;
    let explicitTurnEffort: ReasoningEffort | undefined;
    let hasTurnContext = false;
    let currentEffort: ReasoningEffort = 'low';
    let latestDecision: string | undefined;

    // Deduplicate cumulative total_token_usage snapshots
    let maxSeenUsage: TokenUsage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const seenTokenKeys = new Set<string>();
    let lastTokenEventIdx = -10;

    let stepSequence = 0;
    let substantiveTextCount = 0;
    let lastSubstantiveStep = -1;
    let lastErrorStep = -1;
    let lastTestFailStep = -1;
    let lastTestPassStep = -1;
    let lastWriteStep = -1;
    let interrupted = false;

    const stats: MatchStats = {
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalCostUsd: 0,
      turns: 0,
      filesTouched: 0,
      fileReads: 0,
      fileEdits: 0,
      fileCreates: 0,
      fileDeletes: 0,
      commandsRun: 0,
      testsPassed: 0,
      testsFailed: 0,
      errors: 0,
      retries: 0,
    };

    const nextId = (): string => {
      eventCounter += 1;
      return `ev-${String(eventCounter).padStart(4, '0')}`;
    };

    const registerFile = (fp: string): string => {
      const clean = fp.trim();
      if (clean) seenFiles.add(clean);
      return clean;
    };

    const pushEvent = (ev: Omit<AgentEvent, 'id' | 'offsetMs'>): void => {
      const activeModel = modelTracker.current();
      rawEvents.push({
        id: nextId(),
        ...(activeModel && ev.model === undefined ? { model: activeModel } : {}),
        ...ev,
      });
    };

    const isRecentFail = (): boolean =>
      consecutiveFails > 0 || (lastFailTs > 0 && lastTimestampMs - lastFailTs <= 45_000);

    let previousPrompt: { source: 'event' | 'item'; text: string; timestamp: number } | undefined;

    const beginTurn = (text: string, source: 'event' | 'item', timestamp: number) => {
      if (!text) return;
      const comparableText = text.trim().replace(/\s+/g, ' ');
      if (
        previousPrompt &&
        previousPrompt.source !== source &&
        previousPrompt.text === comparableText &&
        (!Number.isFinite(timestamp) || !Number.isFinite(previousPrompt.timestamp) ||
          Math.abs(timestamp - previousPrompt.timestamp) <= 2_000)
      ) {
        previousPrompt = undefined;
        return;
      }
      previousPrompt = { source, text: comparableText, timestamp };
      promptCount += 1;
      currentTurn += 1;
      if (!hasTurnContext) explicitTurnEffort = undefined;
      hasTurnContext = false;
      currentEffort = explicitTurnEffort ?? 'low';
      latestDecision = undefined;
      const cleanedPrompt = truncate(text, 220);
      if (!firstPrompt) firstPrompt = text.trim().slice(0, 4_000);
      pushEvent({
        type: 'USER_PROMPT',
        timestamp: lastTimestampMs,
        turn: currentTurn,
        promptIndex: promptCount,
        isFollowUp: promptCount >= 2,
        summary: promptCount === 1 ? 'Prompt #1' : `Follow-up #${promptCount}`,
        detail: cleanedPrompt,
        reasoningEffort: 'low',
        cumulativeCostUsd: stats.totalCostUsd,
        cumulativeTokens: stats.totalTokens,
        severity: 'info',
      });
    };

    const recordUsageDelta = (delta: TokenUsage, thinkingCharsForStep = 0): void => {
      const cacheRead = Math.min(delta.input, delta.cacheRead ?? 0);
      const cacheWrite = Math.min(delta.input - cacheRead, delta.cacheWrite ?? 0);
      const total = delta.input + delta.output;
      if (total <= 0) return;
      const billed = { ...delta, input: delta.input - cacheRead - cacheWrite, cacheRead, cacheWrite };
      const costUsd = calculateTokenCostUsd(billed, modelTracker.current());
      stats.inputTokens += delta.input;
      stats.outputTokens += delta.output;
      stats.cacheReadTokens += delta.cacheRead ?? 0;
      stats.cacheWriteTokens += delta.cacheWrite ?? 0;
      stats.totalTokens += total;
      stats.totalCostUsd = Math.round((stats.totalCostUsd + costUsd) * 1_000_000) / 1_000_000;

      currentEffort =
        explicitTurnEffort ??
        estimateReasoningEffort(thinkingCharsForStep, delta.output, consecutiveFails);

      if (
        costUsd >= 0.05 ||
        total >= 10_000 ||
        lastTokenEventIdx < 0 ||
        rawEvents.length - lastTokenEventIdx >= 6
      ) {
        lastTokenEventIdx = rawEvents.length;
        pushEvent({
          type: 'TOKEN_UPDATE',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          summary: `Using tokens (+${Math.round(total / 100) / 10}k)`,
          tokens: billed,
          costUsd,
          reasoningEffort: currentEffort,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: costUsd >= 0.35 ? 'warning' : 'info',
        });
      }
    };

    const readUsage = (usage: Record<string, unknown>, legacySeparateReasoning = false): TokenUsage => {
      const input = asNumber(usage.input_tokens);
      const output = asNumber(usage.output_tokens);
      const reasoning = asNumber(usage.reasoning_output_tokens);
      const separate = typeof usage.total_tokens === 'number'
        ? reasoning > 0 && usage.total_tokens === input + output + reasoning
        : legacySeparateReasoning;
      return {
        input,
        output: output + (separate ? reasoning : 0),
        cacheRead: asNumber(usage.cached_input_tokens),
        cacheWrite: asNumber(usage.cache_write_input_tokens),
      };
    };

    const recordSnapshot = (snap: TokenUsage) => {
      const delta: TokenUsage = {
        input: Math.max(0, snap.input - maxSeenUsage.input),
        output: Math.max(0, snap.output - maxSeenUsage.output),
        cacheRead: Math.max(0, (snap.cacheRead ?? 0) - (maxSeenUsage.cacheRead ?? 0)),
        cacheWrite: Math.max(0, (snap.cacheWrite ?? 0) - (maxSeenUsage.cacheWrite ?? 0)),
      };
      maxSeenUsage = {
        input: Math.max(maxSeenUsage.input, snap.input),
        output: Math.max(maxSeenUsage.output, snap.output),
        cacheRead: Math.max(maxSeenUsage.cacheRead ?? 0, snap.cacheRead ?? 0),
        cacheWrite: Math.max(maxSeenUsage.cacheWrite ?? 0, snap.cacheWrite ?? 0),
      };
      recordUsageDelta(delta);
    };

    const handleToolCall = (callId: string, toolName: string, input: Record<string, unknown>): void => {
      stepSequence += 1;
      if (currentTurn === 0) currentTurn = 1;
      const effort = explicitTurnEffort ?? currentEffort;
      const rawPath =
        asString(input.file_path) ??
        asString(input.path) ??
        asString(input.target_file) ??
        asString(input.filename);

      if (CODEX_META_TOOL_RE.test(toolName)) {
        return;
      }

      if (SUBAGENT_RE.test(toolName)) {
        subagentCounter += 1;
        const subagentId = `sub-${subagentCounter}`;
        const subagentRole = inferRole(input);
        pushEvent({
          type: 'SUBAGENT_SPAWN',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          subagentId,
          subagentRole,
          toolName,
          reasoningEffort: effort,
          decision: latestDecision,
          summary: `Summoned helper (${titleCase(subagentRole)})`,
          detail: truncate(
            asString(input.description) ?? asString(input.prompt) ?? 'Delegating subtask to helper',
            180,
          ),
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pendingCalls.set(callId, {
          id: callId,
          name: toolName,
          kind: 'subagent',
          isTestOrBuild: false,
          subagentId,
          subagentRole,
        });
        return;
      }

      if (WEB_SEARCH_RE.test(toolName)) {
        const query = asString(input.query) ?? asString(input.q);
        const url = asString(input.url);
        pushEvent({
          type: 'WEB_SEARCH',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          toolName,
          reasoningEffort: effort,
          decision: latestDecision,
          summary: 'Searching web',
          detail: url
            ? truncate(`Fetching ${url}`, 200)
            : query
              ? truncate(`Searching: ${query}`, 200)
              : 'Looking up web documentation',
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pendingCalls.set(callId, { id: callId, name: toolName, kind: 'web_search', isTestOrBuild: false });
        return;
      }

      if (toolName === 'apply_patch') {
        const patchStr = asString(input.input) ?? asString(input.patch) ?? asString(input.raw) ?? '';
        const patchOps = parseApplyPatch(patchStr);
        if (patchOps.length > 0) {
          for (const op of patchOps) {
            const fp = registerFile(op.filePath);
            if (op.op === 'delete') {
              stats.fileDeletes += 1;
              if (isRecentFail()) {
                hadPanicInSession = true;
                pushEvent({
                  type: 'PANIC_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath: fp,
                  reasoningEffort: effort,
                  decision: latestDecision,
                  summary: 'Panic rollback!',
                  detail: `Deleted ${shortBaseName(fp)} after recent errors.`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              } else {
                pushEvent({
                  type: 'FILE_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath: fp,
                  reasoningEffort: effort,
                  decision: latestDecision,
                  summary: `Removing ${shortBaseName(fp)}`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              }
            } else {
              editedOrCreatedFiles.add(fp);
              lastWriteStep = stepSequence;
              const isCreate = op.op === 'create';
              if (isCreate) stats.fileCreates += 1;
              else stats.fileEdits += 1;
              pushEvent({
                type: isCreate ? 'FILE_CREATE' : 'FILE_EDIT',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                filePath: fp,
                diff: { added: op.added, removed: op.removed, snippet: op.snippet },
                reasoningEffort: effort,
                decision: latestDecision,
                summary: isCreate
                  ? `Creating file (+${op.added})`
                  : op.removed > 0
                    ? `Writing code (+${op.added}/-${op.removed})`
                    : `Writing code (+${op.added})`,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'success',
              });
              if (!isCreate && isRecentFail() && op.removed >= 25 && op.removed > op.added * 1.5) {
                hadPanicInSession = true;
                pushEvent({
                  type: 'PANIC_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath: fp,
                  diff: { added: op.added, removed: op.removed, snippet: op.snippet },
                  reasoningEffort: effort,
                  decision: latestDecision,
                  summary: 'Panic rollback!',
                  detail: `Removed ${op.removed} lines after recent failures.`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              }
            }
          }
          pendingCalls.set(callId, { id: callId, name: toolName, kind: 'core', isTestOrBuild: false });
          return;
        }
      }

      if (READ_TOOL_RE.test(toolName)) {
        const fp = rawPath ? registerFile(rawPath) : undefined;
        stats.fileReads += 1;
        pushEvent({
          type: 'FILE_READ',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          filePath: fp,
          reasoningEffort: effort,
          decision: latestDecision,
          summary: fp ? `Reading ${shortBaseName(fp)}` : 'Reading file',
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pendingCalls.set(callId, { id: callId, name: toolName, kind: 'core', filePath: fp, isTestOrBuild: false });
        return;
      }

      if (WRITE_TOOL_RE.test(toolName)) {
        const alreadySeen = rawPath ? seenFiles.has(rawPath.trim()) : false;
        const fp = rawPath ? registerFile(rawPath) : undefined;
        if (fp) editedOrCreatedFiles.add(fp);
        lastWriteStep = stepSequence;
        const content = asString(input.content) ?? asString(input.new_string) ?? '';
        const oldStr = asString(input.old_string) ?? '';
        const added = content ? content.split(/\r?\n/).length : 1;
        const removed = oldStr ? oldStr.split(/\r?\n/).length : 0;
        const isCreate = toolName.includes('write') && !alreadySeen;
        if (isCreate) stats.fileCreates += 1;
        else stats.fileEdits += 1;
        pushEvent({
          type: isCreate ? 'FILE_CREATE' : 'FILE_EDIT',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          filePath: fp,
          diff: { added, removed, snippet: content ? `+ ${content.split(/\r?\n/)[0] ?? ''}` : undefined },
          reasoningEffort: effort,
          decision: latestDecision,
          summary: isCreate ? `Creating file (+${added})` : `Writing code (+${added})`,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'success',
        });
        pendingCalls.set(callId, { id: callId, name: toolName, kind: 'core', filePath: fp, isTestOrBuild: false });
        return;
      }

      if (DELETE_TOOL_RE.test(toolName)) {
        const fp = rawPath ? registerFile(rawPath) : undefined;
        stats.fileDeletes += 1;
        const panic = isRecentFail();
        if (panic) hadPanicInSession = true;
        pushEvent({
          type: panic ? 'PANIC_DELETE' : 'FILE_DELETE',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          filePath: fp,
          reasoningEffort: effort,
          decision: latestDecision,
          summary: panic ? 'Panic rollback!' : fp ? `Removing ${shortBaseName(fp)}` : 'Removing file',
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'warning',
        });
        pendingCalls.set(callId, { id: callId, name: toolName, kind: 'core', filePath: fp, isTestOrBuild: false });
        return;
      }

      if (SHELL_TOOL_RE.test(toolName)) {
        const command = extractCommandText(input);
        const isRollback = ROLLBACK_RE.test(command);
        if (isRollback && isRecentFail()) {
          stats.commandsRun += 1;
          hadPanicInSession = true;
          pushEvent({
            type: 'PANIC_DELETE',
            timestamp: lastTimestampMs,
            turn: currentTurn,
            command,
            reasoningEffort: effort,
            decision: latestDecision,
            summary: 'Panic rollback!',
            detail: 'Rolled back recent changes after hitting errors.',
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'warning',
          });
          pendingCalls.set(callId, { id: callId, name: toolName, kind: 'core', command, isTestOrBuild: false });
          return;
        }
        stats.commandsRun += 1;
        const isTestOrBuild = TEST_OR_BUILD_RE.test(command);
        pushEvent({
          type: 'COMMAND_RUN',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          command,
          reasoningEffort: effort,
          decision: latestDecision,
          summary: isTestOrBuild ? 'Running tests' : 'Running command',
          detail: truncate(command || 'Shell command', 180),
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pendingCalls.set(callId, { id: callId, name: toolName, kind: 'core', command, isTestOrBuild });
        return;
      }

      // MCP or external tool
      const cleanName = formatMcpName(toolName);
      stats.commandsRun += 1;
      pushEvent({
        type: 'MCP_CALL',
        timestamp: lastTimestampMs,
        turn: currentTurn,
        toolName: cleanName,
        reasoningEffort: effort,
        decision: latestDecision,
        summary: 'Using MCP tool',
        detail: `Called ${cleanName}`,
        cumulativeCostUsd: stats.totalCostUsd,
        cumulativeTokens: stats.totalTokens,
        severity: 'info',
      });
      pendingCalls.set(callId, {
        id: callId,
        name: toolName,
        kind: 'mcp',
        cleanToolName: cleanName,
        isTestOrBuild: false,
      });
    };

    const handleToolOutput = (callId: string, rawOutput: string, explicitErr = false): void => {
      stepSequence += 1;
      const pending = pendingCalls.get(callId);
      const exitMatch = rawOutput.match(/Exit code:\s*(\d+)/i);
      const exitCode = exitMatch?.[1] ? Number(exitMatch[1]) : explicitErr ? 1 : 0;
      const isErr = explicitErr || exitCode > 0;

      if (pending?.kind === 'subagent') {
        const role = pending.subagentRole ?? 'CODE';
        pushEvent({
          type: 'SUBAGENT_WORK',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          subagentId: pending.subagentId,
          subagentRole: role,
          toolName: pending.name,
          reasoningEffort: currentEffort,
          summary: `Helper working (${titleCase(role)})`,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pushEvent({
          type: 'SUBAGENT_RETURN',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          subagentId: pending.subagentId,
          subagentRole: role,
          toolName: pending.name,
          reasoningEffort: currentEffort,
          summary: isErr ? `Helper hit a snag (${titleCase(role)})` : `Helper finished (${titleCase(role)})`,
          detail: truncate(rawOutput || 'Returned results to main agent.', 180),
          rawError: isErr ? truncate(rawOutput, 600) : undefined,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: isErr ? 'warning' : 'success',
        });
        return;
      }

      if (pending?.isTestOrBuild) {
        const failed = isErr || (FAILURE_RE.test(rawOutput) && !/0 failed/i.test(rawOutput));
        if (failed) {
          stats.testsFailed += 1;
          stats.retries += 1;
          consecutiveFails += 1;
          lastFailTs = lastTimestampMs;
          lastTestFailStep = stepSequence;
          currentEffort = estimateReasoningEffort(0, 0, consecutiveFails);
          const failMatch = rawOutput.match(/(\d+)\s+failed/i);
          pushEvent({
            type: 'TEST_FAIL',
            timestamp: lastTimestampMs,
            turn: Math.max(1, currentTurn),
            command: pending.command,
            exitCode: exitCode || 1,
            summary: failMatch?.[1] ? `Code broke (${failMatch[1]} failed)` : 'Code broke',
            detail: toPlainError(rawOutput),
            rawError: truncate(rawOutput, 600),
            reasoningEffort: currentEffort,
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'danger',
          });
          if ((consecutiveFails >= 2 || stats.retries >= 3) && !hadOverheatInStreak) {
            hadOverheatInStreak = true;
            currentEffort = 'max';
            pushEvent({
              type: 'OVERHEAT',
              timestamp: lastTimestampMs,
              turn: Math.max(1, currentTurn),
              summary: 'Overheating...',
              detail: `Hit ${consecutiveFails} failures in a row — pushing hard to recover.`,
              reasoningEffort: 'max',
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'warning',
            });
          }
        } else if (PASS_RE.test(rawOutput) || !isErr) {
          const heavyRecovery = consecutiveFails >= 2 || hadOverheatInStreak || hadPanicInSession;
          stats.testsPassed += 1;
          consecutiveFails = 0;
          hadOverheatInStreak = false;
          lastTestPassStep = stepSequence;
          const passMatch = rawOutput.match(/(\d+)\s+passed/i);
          pushEvent({
            type: 'TEST_PASS',
            timestamp: lastTimestampMs,
            turn: Math.max(1, currentTurn),
            command: pending.command,
            exitCode: 0,
            summary: passMatch?.[1] ? `Tests passed (${passMatch[1]} passed)` : 'Tests passed!',
            detail: 'Checks completed cleanly with zero errors.',
            reasoningEffort: currentEffort,
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'success',
          });
          if (editedOrCreatedFiles.size >= 3 || heavyRecovery) {
            pushEvent({
              type: 'BIG_BUILD_WIN',
              timestamp: lastTimestampMs,
              turn: Math.max(1, currentTurn),
              command: pending.command,
              exitCode: 0,
              summary: 'Big build passed!',
              detail: heavyRecovery
                ? 'Recovered from failures and nailed a passing build!'
                : `All checks passed across ${editedOrCreatedFiles.size} updated files!`,
              reasoningEffort: currentEffort,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'success',
            });
          }
        }
        return;
      }

      if (isErr) {
        stats.errors += 1;
        stats.retries += 1;
        consecutiveFails += 1;
        lastFailTs = lastTimestampMs;
        lastErrorStep = stepSequence;
        currentEffort = estimateReasoningEffort(0, 0, consecutiveFails);
        pushEvent({
          type: 'ERROR',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          filePath: pending?.filePath,
          command: pending?.command,
          toolName: pending?.cleanToolName ?? pending?.name,
          exitCode: exitCode || 1,
          summary: 'Hit an error',
          detail: toPlainError(rawOutput),
          rawError: truncate(rawOutput || 'Tool execution failed', 600),
          reasoningEffort: currentEffort,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'danger',
        });
      }
    };

    for (const entry of entries) {
      const fallbackTs = hasExplicitStartTs ? lastTimestampMs + 1_100 : Date.now();
      const parsedTs = parseTimestamp(entry.timestamp, NaN);
      const ts = Number.isFinite(parsedTs)
        ? parsedTs
        : hasExplicitStartTs
          ? fallbackTs
          : initialTimestamp(entries, (item) => item.timestamp, fallbackTs);
      if (!hasExplicitStartTs) {
        startTimestampMs = ts;
        lastTimestampMs = ts;
        hasExplicitStartTs = true;
      } else {
        lastTimestampMs = Math.max(lastTimestampMs, ts);
      }

      const outerType = asString(entry.type) ?? '';
      const payload = asRecord(entry.payload) ?? entry;

      if (outerType === 'session_meta') {
        if (!sessionId && (asString(payload.id) || asString(payload.session_id))) {
          sessionId = (asString(payload.id) ?? asString(payload.session_id))!;
        }
        if (!cwd && asString(payload.cwd)) cwd = asString(payload.cwd);
        if (!metaTitle) metaTitle = asString(payload.title)?.trim() || undefined;
        if (asString(payload.model)) modelTracker.record(asString(payload.model));
        continue;
      }

      if (outerType === 'token_usage_record') {
        if (asString(payload.model)) modelTracker.record(asString(payload.model));
        const threadUsage = asRecord(payload.thread_token_usage);
        const singleUsage = asRecord(payload.usage);
        if (threadUsage) {
          recordSnapshot(readUsage(threadUsage, true));
        } else if (singleUsage) {
          const respKey =
            asString(payload.response_id) ??
            `${ts}-${asNumber(singleUsage.input_tokens)}-${asNumber(singleUsage.output_tokens)}`;
          if (!seenTokenKeys.has(respKey)) {
            seenTokenKeys.add(respKey);
            recordUsageDelta(readUsage(singleUsage, true));
          }
        }
        continue;
      }

      if (outerType === 'turn_context') {
        hasTurnContext = true;
        if (asString(payload.model)) modelTracker.record(asString(payload.model));
        if (!cwd && asString(payload.cwd)) cwd = asString(payload.cwd);
        explicitTurnEffort =
          parseEffort(payload.effort) ??
          parseEffort(payload.reasoning_effort) ??
          parseEffort(asRecord(payload.collaboration_mode)?.effort);
        continue;
      }

      if (outerType === 'event_msg') {
        const pt = asString(payload.type) ?? '';
        if (pt === 'user_message') {
          if (!isSyntheticMessage(entry) && !isSyntheticMessage(payload)) {
            beginTurn(readHumanMessage(payload.content ?? payload.message ?? payload.text), 'event', parsedTs);
          }
          continue;
        }
        if (pt === 'turn_started' || pt === 'turn_completed') previousPrompt = undefined;
        if (pt === 'turn_aborted') {
          interrupted = true;
          continue;
        }
        if (pt === 'agent_reasoning') {
          previousPrompt = undefined;
          const text = asString(payload.text) ?? '';
          if (text.trim()) {
            latestDecision = cleanDecision(text);
            const eff =
              explicitTurnEffort ?? estimateReasoningEffort(text.length, 0, consecutiveFails);
            currentEffort = eff;
            pushEvent({
              type: 'THINKING',
              timestamp: lastTimestampMs,
              turn: Math.max(1, currentTurn),
              summary: eff === 'high' || eff === 'max' ? 'Deep thinking' : 'Thinking it through',
              detail: truncate(text, 220),
              decision: latestDecision,
              reasoningEffort: eff,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'info',
            });
            if (text.length >= 1_800 && !hadOverheatInStreak) {
              hadOverheatInStreak = true;
              currentEffort = 'max';
              pushEvent({
                type: 'OVERHEAT',
                timestamp: lastTimestampMs,
                turn: Math.max(1, currentTurn),
                summary: 'Overheating...',
                detail: 'Working through a deep reasoning chain.',
                reasoningEffort: 'max',
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'warning',
              });
            }
          }
          continue;
        }
        if (pt === 'agent_message') {
          previousPrompt = undefined;
          stepSequence += 1;
          const text = asString(payload.message) ?? asString(payload.text) ?? '';
          if (text.trim().length >= 40) {
            substantiveTextCount += 1;
            lastSubstantiveStep = stepSequence;
          }
          const dec = cleanDecision(text);
          if (dec) latestDecision = dec;
          continue;
        }
        if (pt === 'token_count') {
          const info = asRecord(payload.info);
          const totalUsage = asRecord(info?.total_token_usage);
          const lastUsage = asRecord(info?.last_token_usage);
          if (totalUsage) {
            recordSnapshot(readUsage(totalUsage));
          } else if (lastUsage) {
            const key = `${ts}-${asNumber(lastUsage.input_tokens)}-${asNumber(lastUsage.output_tokens)}`;
            if (!seenTokenKeys.has(key)) {
              seenTokenKeys.add(key);
              recordUsageDelta(readUsage(lastUsage));
            }
          }
          continue;
        }
      }

      // response_item or top-level item
      const itemType = asString(payload.type) ?? '';
      if (outerType === 'response_item' || outerType === itemType) {
        modelTracker.record(asString(payload.model) ?? asString(entry.model));
      }
      if (itemType !== 'message' || payload.role === 'assistant') previousPrompt = undefined;
      if (itemType === 'message') {
        const role = asString(payload.role);
        const content = payload.content;
        const text =
          typeof content === 'string'
            ? content
            : Array.isArray(content)
              ? content
                  .map((c) => {
                    const cr = asRecord(c);
                    return asString(cr?.text) ?? '';
                  })
                  .filter(Boolean)
                  .join(' ')
              : '';
        if (role === 'user') {
          if (!isSyntheticMessage(entry) && !isSyntheticMessage(payload)) {
            beginTurn(readHumanMessage(content), 'item', parsedTs);
          }
        } else if (role === 'assistant' && text.trim()) {
          stepSequence += 1;
          if (text.trim().length >= 40) {
            substantiveTextCount += 1;
            lastSubstantiveStep = stepSequence;
          }
          latestDecision = cleanDecision(text);
          currentEffort = explicitTurnEffort ?? estimateReasoningEffort(0, 0, consecutiveFails);
        }
      } else if (itemType === 'reasoning') {
        const summary = Array.isArray(payload.summary)
          ? payload.summary
              .map((s) => (typeof s === 'string' ? s : asString(asRecord(s)?.text) ?? ''))
              .filter(Boolean)
              .join(' ')
          : asString(payload.text) ?? '';
        if (summary.trim()) {
          latestDecision = cleanDecision(summary);
          const eff =
            explicitTurnEffort ?? estimateReasoningEffort(summary.length, 0, consecutiveFails);
          currentEffort = eff;
          pushEvent({
            type: 'THINKING',
            timestamp: lastTimestampMs,
            turn: Math.max(1, currentTurn),
            summary: eff === 'high' || eff === 'max' ? 'Deep thinking' : 'Thinking it through',
            detail: truncate(summary, 220),
            decision: latestDecision,
            reasoningEffort: eff,
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'info',
          });
        }
      } else if (itemType === 'function_call' || itemType === 'custom_tool_call') {
        const name = asString(payload.name) ?? 'tool';
        const callId = asString(payload.call_id) ?? asString(payload.id) ?? nextId();
        const args = parseJsonArgs(payload.arguments ?? payload.input);
        handleToolCall(callId, name, args);
      } else if (itemType === 'local_shell_call') {
        const callId = asString(payload.call_id) ?? asString(payload.id) ?? nextId();
        const action = asRecord(payload.action) ?? payload;
        handleToolCall(callId, 'local_shell_call', action);
      } else if (itemType === 'function_call_output' || itemType === 'custom_tool_call_output') {
        const callId = asString(payload.call_id) ?? '';
        const out =
          typeof payload.output === 'string'
            ? payload.output
            : JSON.stringify(payload.output ?? '');
        handleToolOutput(callId, out, Boolean(payload.is_error));
      } else if (itemType === 'web_search_call') {
        const callId = asString(payload.id) ?? nextId();
        const action = asRecord(payload.action) ?? payload;
        handleToolCall(callId, 'web_search', action);
      }
    }

    stats.turns = Math.max(currentTurn, rawEvents.length > 0 ? 1 : 0);
    stats.filesTouched = seenFiles.size;
    stats.totalPrompts = promptCount;
    stats.followUps = Math.max(0, promptCount - 1);

    const finalTimestampMs = Math.max(startTimestampMs + 1_000, lastTimestampMs + 1_000);

    const hasMeaningfulWork =
      stats.fileEdits + stats.fileCreates > 0 ||
      stats.testsPassed > 0 ||
      substantiveTextCount > 0;
    const isTrivialChat =
      stats.turns <= 1 &&
      stats.fileEdits === 0 &&
      stats.fileCreates === 0 &&
      stats.commandsRun === 0 &&
      stats.testsPassed === 0 &&
      stats.testsFailed === 0 &&
      stats.errors === 0 &&
      substantiveTextCount === 0;

    const unresolvedTestFail = lastTestFailStep >= 0 && lastTestPassStep < lastTestFailStep;
    const unresolvedError =
      lastErrorStep >= 0 &&
      lastTestPassStep < lastErrorStep &&
      lastWriteStep < lastErrorStep &&
      lastSubstantiveStep < lastErrorStep;

    let outcome: MatchOutcome = 'ABORTED';
    if (interrupted || isTrivialChat) outcome = 'ABORTED';
    else if (unresolvedTestFail || unresolvedError) outcome = 'DEFEAT';
    else if (hasMeaningfulWork) outcome = 'VICTORY';

    const startEvent: AgentEvent = {
      id: 'ev-start',
      type: 'SESSION_START',
      timestamp: startTimestampMs,
      offsetMs: 0,
      turn: 1,
      summary: 'Match started',
      detail: malformedLines > 0 ? `Skipped ${malformedLines} malformed line(s).` : undefined,
      reasoningEffort: 'low',
      cumulativeCostUsd: 0,
      cumulativeTokens: 0,
      severity: 'info',
      metadata: malformedLines > 0 ? { malformedLines } : undefined,
    };

    const timedEvents: AgentEvent[] = [startEvent];
    let prevOffset = 0;
    for (const ev of rawEvents) {
      let offsetMs = Math.max(0, ev.timestamp - startTimestampMs);
      if (offsetMs <= prevOffset) offsetMs = prevOffset + 250;
      prevOffset = offsetMs;
      timedEvents.push({ ...ev, offsetMs });
    }

    const endOffsetMs = Math.max(prevOffset + 800, finalTimestampMs - startTimestampMs);
    timedEvents.push({
      id: 'ev-end',
      type: 'SESSION_END',
      timestamp: startTimestampMs + endOffsetMs,
      offsetMs: endOffsetMs,
      turn: Math.max(1, stats.turns),
      summary: outcome === 'VICTORY' ? 'Victory!' : outcome === 'DEFEAT' ? 'Match lost' : 'Session ended',
      reasoningEffort: currentEffort,
      cumulativeCostUsd: stats.totalCostUsd,
      cumulativeTokens: stats.totalTokens,
      severity: outcome === 'VICTORY' ? 'success' : outcome === 'DEFEAT' ? 'danger' : 'warning',
    });

    const { badges, highlights } = detectHighlights({
      events: timedEvents,
      stats,
      outcome,
      durationMs: endOffsetMs,
    });

    const withHighlights: AgentEvent[] = [...timedEvents];
    const byId = new Map(timedEvents.map((e) => [e.id, e]));
    for (const hl of highlights) {
      const anchor = byId.get(hl.eventId);
      const spikeCost =
        hl.badge === 'TOKEN BURN' && hl.costUsd !== undefined && hl.costUsd >= 0.05
          ? hl.costUsd
          : undefined;
      withHighlights.push({
        id: hl.id,
        type: 'HIGHLIGHT',
        timestamp: startTimestampMs + hl.offsetMs,
        offsetMs: hl.offsetMs + 10,
        turn: anchor?.turn ?? Math.max(1, stats.turns),
        summary: formatHighlightLabel(hl.badge),
        detail: hl.description,
        highlight: hl.badge,
        ...(spikeCost !== undefined ? { costUsd: spikeCost } : {}),
        cumulativeCostUsd: anchor?.cumulativeCostUsd ?? stats.totalCostUsd,
        cumulativeTokens: anchor?.cumulativeTokens ?? stats.totalTokens,
        severity:
          hl.badge === 'ONE-SHOT' || hl.badge === 'CLUTCH'
            ? 'success'
            : hl.badge === 'TOKEN BURN'
              ? 'danger'
              : 'warning',
      });
    }
    withHighlights.sort((a, b) => a.offsetMs - b.offsetMs);

    const resolvedId = sessionId || `codex-${startTimestampMs}`;
    const resolvedProject = extractProjectName(cwd, options.projectName);
    const titleInput = {
      id: resolvedId,
      outcome,
      badges,
      stats,
      events: withHighlights,
      firstPrompt,
    };
    const resolvedTitle =
      (metaTitle && truncate(metaTitle, 64)) || generateMatchTitle(titleInput, { streamerMode: false });
    const conversationTitle = extractConversationTitle(metaTitle, firstPrompt, titleInput);
    const { primaryModel, modelsUsed } = modelTracker.resolve('Unknown model');

    return {
      id: resolvedId,
      title: resolvedTitle,
      conversationTitle,
      agent: this.displayName,
      model: primaryModel,
      modelsUsed,
      mascotId: 'codex',
      agentLabel: 'CODEX',
      cleanModelName: formatCleanModelName(primaryModel),
      projectName: resolvedProject,
      source: options.source ?? 'local',
      startedAt: new Date(startTimestampMs).toISOString(),
      durationMs: endOffsetMs,
      outcome,
      badges,
      highlights,
      stats,
      files: Array.from(new Set(Array.from(seenFiles).map((f) => stripAbsolutePrefix(f) || f))),
      firstPrompt: firstPrompt && truncate(firstPrompt, 220),
      totalPrompts: promptCount,
      events: withHighlights.map((ev) => ({
        ...ev,
        filePath: ev.filePath ? stripAbsolutePrefix(ev.filePath) || ev.filePath : undefined,
      })),
    };
  }
}

export const codexParser = new CodexParser();
