import { previewJsonl } from './preview.js';
import { initialTimestamp, parseTimestamp } from './timestamp.js';
import { isSyntheticMessage } from './message.js';
import {
  calculateTokenCostUsd,
  detectHighlights,
  estimateReasoningEffort,
  extractConversationTitle,
  formatHighlightLabel,
  generateMatchTitle,
  isRealHumanPromptText,
  resolveAgentIdentity,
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

interface RawContentBlock {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
  reasoning_effort?: string;
  reasoningEffort?: string;
}

interface RawUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

interface RawMessage {
  id?: string;
  role?: string;
  model?: string;
  content?: string | RawContentBlock[];
  usage?: RawUsage;
  reasoning_effort?: string;
  reasoningEffort?: string;
}

interface RawClaudeLine {
  type?: string;
  uuid?: string;
  requestId?: string;
  sessionId?: string;
  timestamp?: string | number;
  cwd?: string;
  summary?: string;
  customTitle?: string;
  model?: string;
  role?: string;
  content?: string | RawContentBlock[];
  usage?: RawUsage;
  message?: RawMessage;
  parentToolUseID?: string;
  parent_tool_use_id?: string;
  reasoning_effort?: string;
  reasoningEffort?: string;
  data?: Record<string, unknown>;
  toolUseResult?: {
    stdout?: string;
    stderr?: string;
    interrupted?: boolean;
    is_error?: boolean;
  };
}

type PendingToolKind = 'core' | 'subagent' | 'web_search' | 'mcp';

interface PendingToolCall {
  id: string;
  name: string;
  kind: PendingToolKind;
  command?: string;
  filePath?: string;
  isTestOrBuild: boolean;
  subagentId?: string;
  subagentRole?: string;
  subagentWorked?: boolean;
  cleanToolName?: string;
}

const SUBAGENT_TOOL_RE = /^(?:task|agent|subagent|dispatch_agent|invoke_subagent)$/i;

const WEB_SEARCH_TOOL_RE = /^(?:websearch|webfetch|search_web|fetch_url|web_search|web_fetch)$/i;

const CORE_META_TOOLS = new Set([
  'TodoWrite',
  'TodoRead',
  'ExitPlanMode',
  'EnterPlanMode',
  'AskUserQuestion',
]);

const TEST_OR_BUILD_COMMAND_RE =
  /\b(vitest|jest|pytest|mocha|ava|cargo\s+test|go\s+test|rspec|phpunit|dotnet\s+test|npm(?:\.cmd)?\s+(?:run\s+)?(?:test|build|lint|typecheck|check)|pnpm\s+(?:run\s+)?(?:test|build|lint|typecheck)|yarn\s+(?:test|build|lint|typecheck)|bun\s+test|tsc(?:\s|$)|vite\s+build|next\s+build|eslint|ruff|mypy|flake8)\b/i;

const ROLLBACK_COMMAND_RE =
  /\b(?:git\s+(?:checkout\s+--|reset\s+--hard|restore\b|clean\s+-[a-z]*f|revert\b)|rm\s+-[a-z]*r[a-z]*f\b)/i;

const FAILURE_OUTPUT_RE =
  /(?:\bFAIL\b|\bFAILED\b|\bAssertionError\b|\bTypeError\b|\bReferenceError\b|\bSyntaxError\b|error TS\d+|npm ERR!|Command failed|exit code [1-9]\d*|exited with [1-9]\d*|Tests:\s*[1-9]\d*\s*failed|\b[1-9]\d*\s+failed\b|Traceback \(most recent call last\))/i;

const PASS_OUTPUT_RE =
  /(?:\bPASS\b|\bPASSED\b|\bpassed\b|0 failed|built in \d|compiled successfully|Build succeeded|All tests passed|✓|\bok\b)/i;

const LARGE_PANIC_DELETE_LINES = 25;
const LONG_THINKING_OVERHEAT_CHARS = 1_800;
const PANIC_RECENT_FAIL_WINDOW_MS = 45_000;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function parseReasoningEffort(raw: unknown): ReasoningEffort | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === 'low' || lower === 'medium' || lower === 'high' || lower === 'max') {
    return lower;
  }
  if (lower === 'minimal') return 'low';
  if (lower === 'xhigh' || lower === 'ultra' || lower === 'extreme') return 'max';
  return undefined;
}

function stringifyToolResultContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        const rec = asRecord(item);
        return asString(rec?.text) ?? '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function countLines(text: string | undefined): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function shortBaseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function cleanDecisionSnippet(rawText: string, maxLen = 200): string | undefined {
  const stripped = rawText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length < 4) return undefined;
  return truncate(stripped, maxLen);
}

function titleCaseRole(role: string): string {
  const lower = role.trim().toLowerCase();
  return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : 'Helper';
}

function inferSubagentRole(input: Record<string, unknown>): 'SEARCH' | 'EXPLORE' | 'TEST' | 'CODE' {
  const hint = [
    asString(input.subagent_type),
    asString(input.role),
    asString(input.name),
    asString(input.description),
    asString(input.prompt),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (
    /\b(test|tests|testing|spec|verify|verifier|qa|lint|typecheck|check|vitest|jest|pytest)\b/.test(
      hint,
    )
  ) {
    return 'TEST';
  }
  if (/\b(search|web|lookup|docs|documentation|find|grep|query)\b/.test(hint)) {
    return 'SEARCH';
  }
  if (/\b(explore|explorer|inspect|read|scan|map|analy[sz]e|investigat|audit|review)\b/.test(hint)) {
    return 'EXPLORE';
  }
  return 'CODE';
}

function formatMcpToolName(rawName: string): string {
  let clean = rawName.trim();
  if (clean.toLowerCase().startsWith('mcp__')) {
    clean = clean.slice(5);
  } else if (clean.toLowerCase().startsWith('mcp_')) {
    clean = clean.slice(4);
  }
  clean = clean.replace(/__/g, ':').replace(/^:+|:+$/g, '');
  return clean || rawName;
}

function formatToolArgsPreview(cleanToolName: string, input: Record<string, unknown>): string {
  const entries = Object.entries(input).slice(0, 3);
  if (entries.length === 0) {
    return `Called ${cleanToolName}`;
  }
  const parts = entries.map(([k, v]) => {
    const valStr = typeof v === 'string' ? v : JSON.stringify(v);
    return `${k}=${truncate(valStr ?? '', 48)}`;
  });
  return truncate(`${cleanToolName} (${parts.join(', ')})`, 200);
}

function extractDiffInfo(
  toolName: string,
  input: Record<string, unknown>,
): { added: number; removed: number; snippet: string } {
  if (toolName === 'Write') {
    const content = asString(input.content) ?? '';
    const added = countLines(content);
    const previewLines = content
      .split(/\r?\n/)
      .slice(0, 6)
      .map((l) => `+ ${l}`);
    return {
      added,
      removed: 0,
      snippet: previewLines.join('\n'),
    };
  }

  if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
    let added = 0;
    let removed = 0;
    const snippetLines: string[] = [];
    for (const rawEdit of input.edits) {
      const rec = asRecord(rawEdit);
      const oldStr = asString(rec?.old_string) ?? '';
      const newStr = asString(rec?.new_string) ?? '';
      removed += oldStr ? countLines(oldStr) : 0;
      added += newStr ? countLines(newStr) : 0;
      if (snippetLines.length < 6 && oldStr) {
        snippetLines.push(`- ${oldStr.split(/\r?\n/)[0] ?? ''}`);
      }
      if (snippetLines.length < 8 && newStr) {
        snippetLines.push(`+ ${newStr.split(/\r?\n/)[0] ?? ''}`);
      }
    }
    return { added: Math.max(added, 1), removed, snippet: snippetLines.join('\n') };
  }

  const oldStr = asString(input.old_string) ?? '';
  const newStr = asString(input.new_string) ?? asString(input.new_source) ?? '';
  const removed = oldStr ? countLines(oldStr) : 0;
  const added = newStr ? countLines(newStr) : 1;
  const snippetLines: string[] = [];
  if (oldStr) {
    snippetLines.push(
      ...oldStr
        .split(/\r?\n/)
        .slice(0, 3)
        .map((l) => `- ${l}`),
    );
  }
  if (newStr) {
    snippetLines.push(
      ...newStr
        .split(/\r?\n/)
        .slice(0, 4)
        .map((l) => `+ ${l}`),
    );
  }
  return { added, removed, snippet: snippetLines.join('\n') };
}

function summarizeTestResult(output: string, passed: boolean): string {
  const failCountMatch = output.match(/(\d+)\s+failed/i);
  if (!passed && failCountMatch?.[1]) {
    const count = Number(failCountMatch[1]);
    return `Code broke (${count} failed)`;
  }
  const passCountMatch = output.match(/(\d+)\s+passed/i);
  if (passed && passCountMatch?.[1]) {
    const count = Number(passCountMatch[1]);
    return `Tests passed (${count} passed)`;
  }
  if (!passed && /error TS\d+/i.test(output)) {
    return 'Code broke (type error)';
  }
  return passed ? 'Build passed!' : 'Code broke';
}

function toPlainEnglishError(rawOutput: string): string {
  const text = rawOutput.trim();
  if (!text) return 'The command failed and needs a fix.';
  if (/error TS\d+/i.test(text)) {
    return 'TypeScript found a type mismatch in the code.';
  }
  if (/circular dependency/i.test(text)) {
    return 'Files are importing each other in a loop.';
  }
  if (/heap out of memory|ENOMEM|out of memory/i.test(text)) {
    return 'The build ran out of memory.';
  }
  if (/SyntaxError|Unexpected token/i.test(text)) {
    return 'A syntax mistake stopped the code from running.';
  }
  if (/Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/i.test(text)) {
    return 'A required file or package could not be found.';
  }
  if (/ENOENT|no such file or directory/i.test(text)) {
    return 'A file or folder path could not be found.';
  }
  if (/AssertionError|expected .+ to (?:be|equal|match|contain)|\b\d+\s+failed\b/i.test(text)) {
    return 'Automated tests failed their checks.';
  }
  if (/TypeError|ReferenceError|RangeError/i.test(text)) {
    return 'The code hit a runtime bug while executing.';
  }
  if (/ECONNREFUSED|ETIMEDOUT|network|fetch failed/i.test(text)) {
    return 'A network request failed or timed out.';
  }
  return 'The command returned an error and needs another pass.';
}

function toPlainEnglishPass(rawOutput: string): string {
  const passMatch = rawOutput.match(/(\d+)\s+passed/i);
  if (passMatch?.[1]) {
    return `All ${passMatch[1]} automated checks passed.`;
  }
  if (/built in|compiled successfully|build succeeded/i.test(rawOutput)) {
    return 'The project compiled cleanly with no errors.';
  }
  return 'Checks completed cleanly with zero errors.';
}

function extractProjectName(cwd?: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  if (!cwd) return 'claude-workspace';
  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean);
  return parts[parts.length - 1] ?? 'claude-workspace';
}

export class ClaudeCodeParser implements AgentParser {
  public readonly id = 'claude-code';
  public readonly displayName = 'Claude Code';
  public readonly supportedExtensions = ['.jsonl'] as const;

  public canParse(rawContent: string, fileName?: string): boolean {
    if (fileName && fileName.toLowerCase().endsWith('.jsonl')) {
      return true;
    }
    for (const entry of previewJsonl(rawContent, 25)) {
      const parsed = entry as RawClaudeLine;
      if (parsed.sessionId ||
          parsed.type === 'assistant' ||
          parsed.type === 'user' ||
          parsed.type === 'file-history-snapshot' ||
          parsed.type === 'queue-operation' ||
          parsed.type === 'custom-title' ||
          parsed.message?.role === 'assistant' ||
          parsed.message?.role === 'user') return true;
    }
    return false;
  }

  public parse(rawContent: string, options: ParseOptions = {}): MatchReplay {
    const lines = rawContent.split(/\r?\n/);
    const rawEvents: Omit<AgentEvent, 'offsetMs'>[] = [];
    const seenFiles = new Set<string>();
    const editedOrCreatedFiles = new Set<string>();
    const pendingTools = new Map<string, PendingToolCall>();
    // Deduplicate streaming/chunked usage snapshots that share the same message.id or requestId
    const seenUsageByMessageKey = new Map<string, TokenUsage>();

    let sessionId = options.id ?? '';
    const modelTracker = new SessionModelTracker();
    let cwd: string | undefined;
    let summaryTitle: string | undefined;
    let customTitle: string | undefined;
    let firstPrompt: string | undefined;
    let promptCount = 0;

    let currentTurn = 0;
    let eventCounter = 0;
    let subagentCounter = 0;
    let malformedLines = 0;
    let interrupted = false;
    let lastTimestampMs = Date.now();
    let hasExplicitStartTs = false;
    let startTimestampMs = lastTimestampMs;

    let consecutiveFails = 0;
    let lastFailTs = 0;
    let hadOverheatInStreak = false;
    let hadPanicInSession = false;
    let currentEffort: ReasoningEffort = 'low';
    let lastTokenUpdateEventIdx = -10;
    let substantiveAssistantTextCount = 0;
    let lastSubstantiveResponseStep = -1;
    let lastErrorStep = -1;
    let lastTestFailStep = -1;
    let lastTestPassStep = -1;
    let lastWriteStep = -1;
    let stepSequence = 0;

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

    const registerFile = (rawPath: string): string => {
      const normalized = rawPath.trim();
      if (normalized) {
        seenFiles.add(normalized);
      }
      return normalized;
    };

    const pushEvent = (event: Omit<AgentEvent, 'id' | 'offsetMs'>): void => {
      const activeModel = modelTracker.current();
      rawEvents.push({
        id: nextId(),
        ...(activeModel && event.model === undefined ? { model: activeModel } : {}),
        ...event,
      });
    };

    const isRecentFailure = (): boolean =>
      consecutiveFails > 0 ||
      (lastFailTs > 0 && lastTimestampMs - lastFailTs <= PANIC_RECENT_FAIL_WINDOW_MS);

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;

      let parsed: RawClaudeLine;
      try {
        const value: unknown = JSON.parse(trimmed);
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          malformedLines += 1;
          continue;
        }
        parsed = value as RawClaudeLine;
      } catch {
        malformedLines += 1;
        continue;
      }

      if (!sessionId && typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
        sessionId = parsed.sessionId.trim();
      }
      if (!cwd && typeof parsed.cwd === 'string' && parsed.cwd.trim()) {
        cwd = parsed.cwd.trim();
      }
      if (
        parsed.type === 'summary' &&
        typeof parsed.summary === 'string' &&
        parsed.summary.trim()
      ) {
        summaryTitle = summaryTitle ?? parsed.summary;
        continue;
      }
      if (
        parsed.type === 'custom-title' &&
        typeof parsed.customTitle === 'string' &&
        parsed.customTitle.trim()
      ) {
        customTitle = parsed.customTitle;
        continue;
      }

      const fallbackTs = hasExplicitStartTs ? lastTimestampMs + 1_200 : Date.now();
      const parsedTs = parseTimestamp(parsed.timestamp, NaN);
      const ts = Number.isFinite(parsedTs)
        ? parsedTs
        : hasExplicitStartTs
          ? fallbackTs
          : initialTimestamp(previewJsonl(rawContent, Infinity), (item) => item.type === 'summary' || item.type === 'custom-title' ? undefined : item.timestamp, fallbackTs);
      if (!hasExplicitStartTs) {
        startTimestampMs = ts;
        lastTimestampMs = ts;
        hasExplicitStartTs = true;
      } else {
        lastTimestampMs = Math.max(lastTimestampMs, ts);
      }

      // Handle subagent progress events linked by parentToolUseID
      const parentToolId = parsed.parentToolUseID ?? parsed.parent_tool_use_id;
      if (parentToolId) {
        const parentPending = pendingTools.get(parentToolId);
        if (parentPending?.kind === 'subagent' && !parentPending.subagentWorked) {
          parentPending.subagentWorked = true;
          const role = parentPending.subagentRole ?? 'CODE';
          pushEvent({
            type: 'SUBAGENT_WORK',
            timestamp: lastTimestampMs,
            turn: Math.max(1, currentTurn),
            subagentId: parentPending.subagentId,
            subagentRole: role,
            toolName: parentPending.name,
            reasoningEffort: currentEffort,
            summary: `Helper working (${titleCaseRole(role)})`,
            detail: `Helper agent is actively running its ${role.toLowerCase()} task.`,
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'info',
          });
          if (parsed.type === 'progress') {
            continue;
          }
        }
      }

      const message: RawMessage | undefined =
        parsed.message ??
        (parsed.role
          ? {
              role: parsed.role,
              model: parsed.model,
              content: parsed.content,
              usage: parsed.usage,
              reasoning_effort: parsed.reasoning_effort,
              reasoningEffort: parsed.reasoningEffort,
            }
          : undefined);

      if (message?.model && typeof message.model === 'string') {
        modelTracker.record(message.model);
      } else if (parsed.model && typeof parsed.model === 'string') {
        modelTracker.record(parsed.model);
      }

      const lineExplicitEffort =
        parseReasoningEffort(message?.reasoningEffort) ??
        parseReasoningEffort(message?.reasoning_effort) ??
        parseReasoningEffort(parsed.reasoningEffort) ??
        parseReasoningEffort(parsed.reasoning_effort);

      const entryType = parsed.type ?? message?.role;

      // Handle assistant messages (per-step effort, deduplicated usage, decision text, thinking, tool_use)
      if (entryType === 'assistant' && message) {
        stepSequence += 1;
        if (currentTurn === 0) {
          currentTurn = 1;
        }

        const blocks = Array.isArray(message.content) ? message.content : [];
        const stringContent = typeof message.content === 'string' ? message.content.trim() : '';

        // Pre-scan THIS isolated assistant step for thinking length, explicit effort, and decision text
        let stepThinkingChars = 0;
        let stepExplicitEffort: ReasoningEffort | undefined = lineExplicitEffort;
        const stepTextParts: string[] = [];
        const stepThinkingParts: string[] = [];

        if (stringContent) {
          stepTextParts.push(stringContent);
        }

        for (const block of blocks) {
          if (!block || typeof block !== 'object') continue;
          const blkEff =
            parseReasoningEffort(block.reasoningEffort) ??
            parseReasoningEffort(block.reasoning_effort);
          if (blkEff) {
            stepExplicitEffort = blkEff;
          }
          if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
            stepThinkingChars += block.thinking.length;
            stepThinkingParts.push(block.thinking.trim());
          } else if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            stepTextParts.push(block.text.trim());
          }
        }

        const joinedAssistantText = stepTextParts.join(' ').trim();
        if (joinedAssistantText.length >= 40) {
          substantiveAssistantTextCount += 1;
          lastSubstantiveResponseStep = stepSequence;
        }

        const stepDecision =
          cleanDecisionSnippet(joinedAssistantText, 200) ??
          cleanDecisionSnippet(stepThinkingParts.join(' '), 180);

        // Deduplicated token & cost accounting per message.id / requestId
        let stepOutputTokens = 0;
        if (message.usage) {
          const snapshot: TokenUsage = {
            input: Math.max(0, Number(message.usage.input_tokens ?? 0) || 0),
            output: Math.max(0, Number(message.usage.output_tokens ?? 0) || 0),
            cacheRead: Math.max(0, Number(message.usage.cache_read_input_tokens ?? 0) || 0),
            cacheWrite: Math.max(0, Number(message.usage.cache_creation_input_tokens ?? 0) || 0),
          };

          const usageKey =
            (typeof message.id === 'string' && message.id.trim()) ||
            (typeof parsed.requestId === 'string' && parsed.requestId.trim()) ||
            undefined;

          let delta: TokenUsage;
          if (usageKey) {
            const prev = seenUsageByMessageKey.get(usageKey);
            if (prev) {
              delta = {
                input: Math.max(0, snapshot.input - prev.input),
                output: Math.max(0, snapshot.output - prev.output),
                cacheRead: Math.max(0, (snapshot.cacheRead ?? 0) - (prev.cacheRead ?? 0)),
                cacheWrite: Math.max(0, (snapshot.cacheWrite ?? 0) - (prev.cacheWrite ?? 0)),
              };
              seenUsageByMessageKey.set(usageKey, {
                input: Math.max(prev.input, snapshot.input),
                output: Math.max(prev.output, snapshot.output),
                cacheRead: Math.max(prev.cacheRead ?? 0, snapshot.cacheRead ?? 0),
                cacheWrite: Math.max(prev.cacheWrite ?? 0, snapshot.cacheWrite ?? 0),
              });
            } else {
              delta = snapshot;
              seenUsageByMessageKey.set(usageKey, snapshot);
            }
          } else {
            delta = snapshot;
          }

          stepOutputTokens = delta.output;
          const eventTotalTokens =
            delta.input + delta.output + (delta.cacheRead ?? 0) + (delta.cacheWrite ?? 0);

          // Per-step effort computed strictly from THIS isolated step (never cumulative across session)
          currentEffort =
            stepExplicitEffort ??
            estimateReasoningEffort(stepThinkingChars, stepOutputTokens, consecutiveFails);

          if (eventTotalTokens > 0) {
            const costUsd = calculateTokenCostUsd(delta, modelTracker.current());
            stats.inputTokens += delta.input;
            stats.outputTokens += delta.output;
            stats.cacheReadTokens += delta.cacheRead ?? 0;
            stats.cacheWriteTokens += delta.cacheWrite ?? 0;
            stats.totalTokens += eventTotalTokens;
            stats.totalCostUsd =
              Math.round((stats.totalCostUsd + costUsd) * 1_000_000) / 1_000_000;

            const isSignificantTokenEvent =
              costUsd >= 0.05 ||
              eventTotalTokens >= 10_000 ||
              lastTokenUpdateEventIdx < 0 ||
              rawEvents.length - lastTokenUpdateEventIdx >= 6;

            if (isSignificantTokenEvent) {
              lastTokenUpdateEventIdx = rawEvents.length;
              pushEvent({
                type: 'TOKEN_UPDATE',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                summary: `Using tokens (+${Math.round(eventTotalTokens / 100) / 10}k)`,
                tokens: delta,
                costUsd,
                reasoningEffort: currentEffort,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: costUsd >= 0.35 ? 'warning' : 'info',
              });
            }
          }
        } else {
          currentEffort =
            stepExplicitEffort ??
            estimateReasoningEffort(stepThinkingChars, 0, consecutiveFails);
        }

        for (const block of blocks) {
          if (!block || typeof block !== 'object') continue;

          const blockEffort =
            parseReasoningEffort(block.reasoningEffort) ??
            parseReasoningEffort(block.reasoning_effort) ??
            stepExplicitEffort;

          if (
            block.type === 'thinking' &&
            typeof block.thinking === 'string' &&
            block.thinking.trim()
          ) {
            const effort =
              blockEffort ??
              estimateReasoningEffort(block.thinking.length, stepOutputTokens, consecutiveFails);
            currentEffort = effort;
            pushEvent({
              type: 'THINKING',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              summary:
                effort === 'high' || effort === 'max' ? 'Deep thinking' : 'Thinking it through',
              detail: truncate(block.thinking, 220),
              decision: cleanDecisionSnippet(block.thinking, 200),
              reasoningEffort: effort,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'info',
            });

            if (
              block.thinking.length >= LONG_THINKING_OVERHEAT_CHARS &&
              !hadOverheatInStreak
            ) {
              hadOverheatInStreak = true;
              currentEffort = 'max';
              pushEvent({
                type: 'OVERHEAT',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                summary: 'Overheating...',
                detail: 'Working through a very long reasoning chain.',
                decision: cleanDecisionSnippet(block.thinking, 200),
                reasoningEffort: 'max',
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'warning',
              });
            }
            continue;
          }

          if (block.type === 'tool_use' && typeof block.name === 'string') {
            const input = asRecord(block.input) ?? {};
            const toolName = block.name;
            const toolId = block.id ?? nextId();
            const rawFilePath =
              asString(input.file_path) ?? asString(input.path) ?? asString(input.notebook_path);
            const effort = blockEffort ?? currentEffort;

            // 1. Subagent delegation tools
            if (SUBAGENT_TOOL_RE.test(toolName)) {
              subagentCounter += 1;
              const subagentId = `sub-${subagentCounter}`;
              const subagentRole = inferSubagentRole(input);
              const desc =
                asString(input.description) ??
                asString(input.prompt) ??
                `Delegating ${subagentRole.toLowerCase()} subtask`;

              pushEvent({
                type: 'SUBAGENT_SPAWN',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                subagentId,
                subagentRole,
                toolName,
                reasoningEffort: effort,
                decision: stepDecision,
                summary: `Summoned helper (${titleCaseRole(subagentRole)})`,
                detail: truncate(desc, 180),
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'info',
              });
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'subagent',
                isTestOrBuild: false,
                subagentId,
                subagentRole,
                subagentWorked: false,
              });
              continue;
            }

            // 2. Web search / web fetch tools
            if (WEB_SEARCH_TOOL_RE.test(toolName)) {
              const query =
                asString(input.query) ?? asString(input.search_term) ?? asString(input.q);
              const url = asString(input.url);
              const detail = url
                ? truncate(`Fetching ${url}`, 200)
                : query
                  ? truncate(`Searching: ${query}`, 200)
                  : 'Looking up web information';

              pushEvent({
                type: 'WEB_SEARCH',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                toolName,
                reasoningEffort: effort,
                decision: stepDecision,
                summary: 'Searching web',
                detail,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'info',
              });
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'web_search',
                isTestOrBuild: false,
              });
              continue;
            }

            // 3. Core file reading / searching
            if (toolName === 'Read' || toolName === 'View' || toolName === 'LS') {
              const filePath = rawFilePath ? registerFile(rawFilePath) : undefined;
              stats.fileReads += 1;
              pushEvent({
                type: 'FILE_READ',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                filePath,
                reasoningEffort: effort,
                decision: stepDecision,
                summary: filePath ? `Reading ${shortBaseName(filePath)}` : 'Reading file',
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'info',
              });
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'core',
                filePath,
                isTestOrBuild: false,
              });
            } else if (toolName === 'Grep' || toolName === 'Glob') {
              const filePath = rawFilePath ? registerFile(rawFilePath) : undefined;
              const pattern = asString(input.pattern) ?? '';
              stats.fileReads += 1;
              pushEvent({
                type: 'FILE_READ',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                filePath,
                reasoningEffort: effort,
                decision: stepDecision,
                summary: 'Searching project',
                detail: pattern ? `Looking for: ${truncate(pattern, 80)}` : undefined,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'info',
              });
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'core',
                filePath,
                isTestOrBuild: false,
              });
            } else if (
              toolName === 'Edit' ||
              toolName === 'MultiEdit' ||
              toolName === 'StrReplace' ||
              toolName === 'NotebookEdit'
            ) {
              const filePath = rawFilePath ? registerFile(rawFilePath) : undefined;
              if (filePath) editedOrCreatedFiles.add(filePath);
              const diff = extractDiffInfo(toolName, input);
              stats.fileEdits += 1;
              lastWriteStep = stepSequence;
              pushEvent({
                type: 'FILE_EDIT',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                filePath,
                diff,
                reasoningEffort: effort,
                decision: stepDecision,
                summary:
                  diff.removed > 0
                    ? `Writing code (+${diff.added}/-${diff.removed})`
                    : `Writing code (+${diff.added})`,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'success',
              });

              if (
                isRecentFailure() &&
                diff.removed >= LARGE_PANIC_DELETE_LINES &&
                diff.removed > diff.added * 1.5
              ) {
                hadPanicInSession = true;
                pushEvent({
                  type: 'PANIC_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath,
                  diff,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: 'Panic rollback!',
                  detail: `Tore out ${diff.removed} lines after recent failures.`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              }

              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'core',
                filePath,
                isTestOrBuild: false,
              });
            } else if (toolName === 'Write') {
              const alreadySeen = rawFilePath ? seenFiles.has(rawFilePath.trim()) : false;
              const filePath = rawFilePath ? registerFile(rawFilePath) : undefined;
              if (filePath) editedOrCreatedFiles.add(filePath);
              const diff = extractDiffInfo(toolName, input);
              lastWriteStep = stepSequence;
              if (alreadySeen) {
                stats.fileEdits += 1;
                pushEvent({
                  type: 'FILE_EDIT',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath,
                  diff,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: `Writing code (+${diff.added})`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'success',
                });
              } else {
                stats.fileCreates += 1;
                pushEvent({
                  type: 'FILE_CREATE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath,
                  diff,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: `Creating file (+${diff.added})`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'success',
                });
              }
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'core',
                filePath,
                isTestOrBuild: false,
              });
            } else if (toolName === 'Delete' || toolName === 'RemoveFile') {
              const filePath = rawFilePath ? registerFile(rawFilePath) : undefined;
              stats.fileDeletes += 1;
              if (isRecentFailure()) {
                hadPanicInSession = true;
                pushEvent({
                  type: 'PANIC_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: 'Panic rollback!',
                  detail: `Deleted ${filePath ? shortBaseName(filePath) : 'a file'} after hitting errors.`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              } else {
                pushEvent({
                  type: 'FILE_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: filePath ? `Removing ${shortBaseName(filePath)}` : 'Removing file',
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              }
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'core',
                filePath,
                isTestOrBuild: false,
              });
            } else if (toolName === 'Bash' || toolName === 'Terminal' || toolName === 'Execute') {
              const command = asString(input.command) ?? '';
              const isRollback = ROLLBACK_COMMAND_RE.test(command);
              const rmMatch = command.match(/(?:^|[;&|]\s*)rm\s+(?:-[a-zA-Z]+\s+)*([^\s;&|]+)/);

              if (isRollback && isRecentFailure()) {
                stats.commandsRun += 1;
                hadPanicInSession = true;
                const targetPath = rmMatch?.[1] ? registerFile(rmMatch[1]) : undefined;
                pushEvent({
                  type: 'PANIC_DELETE',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  filePath: targetPath,
                  command,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: 'Panic rollback!',
                  detail: 'Rolled back recent changes after hitting errors.',
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
                pendingTools.set(toolId, {
                  id: toolId,
                  name: toolName,
                  kind: 'core',
                  command,
                  filePath: targetPath,
                  isTestOrBuild: false,
                });
              } else if (rmMatch?.[1]) {
                const deletedPath = registerFile(rmMatch[1]);
                stats.fileDeletes += 1;
                if (isRecentFailure()) {
                  hadPanicInSession = true;
                  pushEvent({
                    type: 'PANIC_DELETE',
                    timestamp: lastTimestampMs,
                    turn: currentTurn,
                    filePath: deletedPath,
                    command,
                    reasoningEffort: effort,
                    decision: stepDecision,
                    summary: 'Panic rollback!',
                    detail: `Deleted ${shortBaseName(deletedPath)} after recent failures.`,
                    cumulativeCostUsd: stats.totalCostUsd,
                    cumulativeTokens: stats.totalTokens,
                    severity: 'warning',
                  });
                } else {
                  pushEvent({
                    type: 'FILE_DELETE',
                    timestamp: lastTimestampMs,
                    turn: currentTurn,
                    filePath: deletedPath,
                    command,
                    reasoningEffort: effort,
                    decision: stepDecision,
                    summary: `Removing ${shortBaseName(deletedPath)}`,
                    cumulativeCostUsd: stats.totalCostUsd,
                    cumulativeTokens: stats.totalTokens,
                    severity: 'warning',
                  });
                }
                pendingTools.set(toolId, {
                  id: toolId,
                  name: toolName,
                  kind: 'core',
                  command,
                  filePath: deletedPath,
                  isTestOrBuild: false,
                });
              } else {
                stats.commandsRun += 1;
                const isTestOrBuild = TEST_OR_BUILD_COMMAND_RE.test(command);
                pushEvent({
                  type: 'COMMAND_RUN',
                  timestamp: lastTimestampMs,
                  turn: currentTurn,
                  command,
                  reasoningEffort: effort,
                  decision: stepDecision,
                  summary: isTestOrBuild ? 'Running tests' : 'Running command',
                  detail: asString(input.description) ?? command,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'info',
                });
                pendingTools.set(toolId, {
                  id: toolId,
                  name: toolName,
                  kind: 'core',
                  command,
                  isTestOrBuild,
                });
              }
            } else if (CORE_META_TOOLS.has(toolName)) {
              pushEvent({
                type: 'THINKING',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                toolName,
                reasoningEffort: effort,
                decision: stepDecision,
                summary: 'Planning next steps',
                detail: 'Updating task plan.',
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'info',
              });
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'core',
                isTestOrBuild: false,
              });
            } else {
              // MCP (`mcp__*`) or non-core external tool
              const cleanToolName = formatMcpToolName(toolName);
              stats.commandsRun += 1;
              pushEvent({
                type: 'MCP_CALL',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                toolName: cleanToolName,
                reasoningEffort: effort,
                decision: stepDecision,
                summary: 'Using MCP tool',
                detail: formatToolArgsPreview(cleanToolName, input),
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'info',
              });
              pendingTools.set(toolId, {
                id: toolId,
                name: toolName,
                kind: 'mcp',
                cleanToolName,
                isTestOrBuild: false,
              });
            }
          }
        }
        continue;
      }

      // Handle user messages (new turn prompt OR tool_result blocks)
      if (entryType === 'user' && message) {
        if (parsed.toolUseResult?.interrupted) {
          interrupted = true;
        }

        const recordHumanPrompt = (rawText: string): void => {
          if (
            isSyntheticMessage(parsed as Record<string, unknown>) ||
            isSyntheticMessage(message as Record<string, unknown>) ||
            !isRealHumanPromptText(rawText)
          ) return;
          promptCount += 1;
          currentTurn += 1;
          const cleanedPrompt = truncate(rawText, 220);
          if (!firstPrompt) {
            firstPrompt = rawText.trim().slice(0, 4_000);
          }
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

        if (typeof message.content === 'string') {
          recordHumanPrompt(message.content);
          continue;
        }

        const blocks = Array.isArray(message.content) ? message.content : [];
        const hasToolResultBlock = blocks.some(
          (b) => b && typeof b === 'object' && b.type === 'tool_result',
        );
        const userTextParts: string[] = [];

        for (const block of blocks) {
          if (!block || typeof block !== 'object') continue;

          if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
            if (!hasToolResultBlock) {
              userTextParts.push(block.text.trim());
            }
            continue;
          }

          if (block.type === 'tool_result') {
            stepSequence += 1;
            const pending = block.tool_use_id ? pendingTools.get(block.tool_use_id) : undefined;
            const outputText =
              stringifyToolResultContent(block.content) ||
              [parsed.toolUseResult?.stdout, parsed.toolUseResult?.stderr]
                .filter(Boolean)
                .join('\n');
            const explicitError = Boolean(block.is_error || parsed.toolUseResult?.is_error);

            if (pending?.kind === 'subagent') {
              const role = pending.subagentRole ?? 'CODE';
              if (!pending.subagentWorked) {
                pending.subagentWorked = true;
                pushEvent({
                  type: 'SUBAGENT_WORK',
                  timestamp: lastTimestampMs,
                  turn: Math.max(1, currentTurn),
                  subagentId: pending.subagentId,
                  subagentRole: role,
                  toolName: pending.name,
                  reasoningEffort: currentEffort,
                  summary: `Helper working (${titleCaseRole(role)})`,
                  detail: `Helper scanned and processed its ${role.toLowerCase()} task.`,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'info',
                });
              }

              pushEvent({
                type: 'SUBAGENT_RETURN',
                timestamp: lastTimestampMs,
                turn: Math.max(1, currentTurn),
                subagentId: pending.subagentId,
                subagentRole: role,
                toolName: pending.name,
                reasoningEffort: currentEffort,
                summary: explicitError
                  ? `Helper hit a snag (${titleCaseRole(role)})`
                  : `Helper finished (${titleCaseRole(role)})`,
                detail: explicitError
                  ? toPlainEnglishError(outputText)
                  : truncate(outputText || 'Returned findings to main agent.', 180),
                rawError: explicitError ? truncate(outputText, 600) : undefined,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: explicitError ? 'warning' : 'success',
              });
              continue;
            }

            if (pending?.isTestOrBuild) {
              const failed =
                explicitError ||
                (FAILURE_OUTPUT_RE.test(outputText) && !/0 failed/i.test(outputText));
              if (failed) {
                stats.testsFailed += 1;
                stats.retries += 1;
                consecutiveFails += 1;
                lastFailTs = lastTimestampMs;
                lastTestFailStep = stepSequence;
                const effort = estimateReasoningEffort(0, 0, consecutiveFails);
                currentEffort = effort;

                pushEvent({
                  type: 'TEST_FAIL',
                  timestamp: lastTimestampMs,
                  turn: Math.max(1, currentTurn),
                  command: pending.command,
                  exitCode: 1,
                  summary: summarizeTestResult(outputText, false),
                  detail: toPlainEnglishError(outputText),
                  rawError: truncate(outputText || 'Test/build command exited with error', 600),
                  reasoningEffort: effort,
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
                    detail: `Hit ${Math.max(consecutiveFails, stats.retries)} failed attempts — pushing hard to recover.`,
                    reasoningEffort: 'max',
                    cumulativeCostUsd: stats.totalCostUsd,
                    cumulativeTokens: stats.totalTokens,
                    severity: 'warning',
                  });
                }
              } else if (PASS_OUTPUT_RE.test(outputText) || !explicitError) {
                const prevFails = consecutiveFails;
                const hadHeavyRecovery =
                  prevFails >= 2 || hadOverheatInStreak || hadPanicInSession;
                stats.testsPassed += 1;
                consecutiveFails = 0;
                hadOverheatInStreak = false;
                lastTestPassStep = stepSequence;

                pushEvent({
                  type: 'TEST_PASS',
                  timestamp: lastTimestampMs,
                  turn: Math.max(1, currentTurn),
                  command: pending.command,
                  exitCode: 0,
                  summary: summarizeTestResult(outputText, true),
                  detail: toPlainEnglishPass(outputText),
                  reasoningEffort: currentEffort,
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'success',
                });

                const touchedChanges = Math.max(
                  editedOrCreatedFiles.size,
                  stats.fileEdits + stats.fileCreates,
                );
                if (editedOrCreatedFiles.size >= 3 || hadHeavyRecovery) {
                  pushEvent({
                    type: 'BIG_BUILD_WIN',
                    timestamp: lastTimestampMs,
                    turn: Math.max(1, currentTurn),
                    command: pending.command,
                    exitCode: 0,
                    summary: 'Big build passed!',
                    detail: hadHeavyRecovery
                      ? 'Recovered from heavy failures and nailed a passing build!'
                      : `All checks passed across ${touchedChanges} updated files!`,
                    reasoningEffort: currentEffort,
                    cumulativeCostUsd: stats.totalCostUsd,
                    cumulativeTokens: stats.totalTokens,
                    severity: 'success',
                  });
                }
              }
            } else if (explicitError) {
              stats.errors += 1;
              stats.retries += 1;
              consecutiveFails += 1;
              lastFailTs = lastTimestampMs;
              lastErrorStep = stepSequence;
              const effort = estimateReasoningEffort(0, 0, consecutiveFails);
              currentEffort = effort;

              pushEvent({
                type: 'ERROR',
                timestamp: lastTimestampMs,
                turn: Math.max(1, currentTurn),
                filePath: pending?.filePath,
                command: pending?.command,
                toolName: pending?.cleanToolName ?? pending?.name,
                exitCode: 1,
                summary: 'Hit an error',
                detail: toPlainEnglishError(outputText),
                rawError: truncate(outputText || 'Tool execution returned an error', 600),
                reasoningEffort: effort,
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
                  detail: `Hit ${Math.max(consecutiveFails, stats.retries)} repeated errors — working overtime to fix it.`,
                  reasoningEffort: 'max',
                  cumulativeCostUsd: stats.totalCostUsd,
                  cumulativeTokens: stats.totalTokens,
                  severity: 'warning',
                });
              }
            }
          }
        }

        if (userTextParts.length > 0) {
          recordHumanPrompt(userTextParts.join('\n'));
        }
      }
    }

    stats.turns = Math.max(currentTurn, rawEvents.length > 0 ? 1 : 0);
    stats.filesTouched = seenFiles.size;
    stats.totalPrompts = promptCount;
    stats.followUps = Math.max(0, promptCount - 1);

    const finalTimestampMs = Math.max(startTimestampMs + 1_000, lastTimestampMs + 1_000);

    // Fair match outcome determination:
    // - ABORTED: interrupted mid-session OR trivial 1-turn chat with no meaningful work/response
    // - DEFEAT: ONLY unresolved trailing test/build failure or unresolved trailing error
    // - VICTORY: completed edits/creates OR substantive final assistant response without trailing errors
    const hasMeaningfulWork =
      stats.fileEdits + stats.fileCreates > 0 ||
      stats.testsPassed > 0 ||
      substantiveAssistantTextCount > 0;
    const isTrivialChat =
      stats.turns <= 1 &&
      stats.fileEdits === 0 &&
      stats.fileCreates === 0 &&
      stats.commandsRun === 0 &&
      stats.testsPassed === 0 &&
      stats.testsFailed === 0 &&
      stats.errors === 0 &&
      substantiveAssistantTextCount === 0;

    const unresolvedTestFail = lastTestFailStep >= 0 && lastTestPassStep < lastTestFailStep;
    const unresolvedTrailingError =
      lastErrorStep >= 0 &&
      lastTestPassStep < lastErrorStep &&
      lastWriteStep < lastErrorStep &&
      lastSubstantiveResponseStep < lastErrorStep;

    let outcome: MatchOutcome = 'ABORTED';
    if (interrupted || isTrivialChat) {
      outcome = 'ABORTED';
    } else if (unresolvedTestFail || unresolvedTrailingError) {
      outcome = 'DEFEAT';
    } else if (hasMeaningfulWork) {
      outcome = 'VICTORY';
    } else {
      outcome = 'ABORTED';
    }

    // Wrap with SESSION_START and SESSION_END and compute offsetMs
    const startEvent: AgentEvent = {
      id: 'ev-start',
      type: 'SESSION_START',
      timestamp: startTimestampMs,
      offsetMs: 0,
      turn: 1,
      summary: 'Match started',
      detail: malformedLines > 0 ? `Skipped ${malformedLines} malformed JSONL line(s).` : undefined,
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
      if (offsetMs <= prevOffset) {
        offsetMs = prevOffset + 250;
      }
      prevOffset = offsetMs;
      timedEvents.push({
        ...ev,
        offsetMs,
      });
    }

    const endOffsetMs = Math.max(prevOffset + 800, finalTimestampMs - startTimestampMs);
    const endEvent: AgentEvent = {
      id: 'ev-end',
      type: 'SESSION_END',
      timestamp: startTimestampMs + endOffsetMs,
      offsetMs: endOffsetMs,
      turn: Math.max(1, stats.turns),
      summary:
        outcome === 'VICTORY'
          ? 'Victory!'
          : outcome === 'DEFEAT'
            ? 'Match lost'
            : 'Session ended',
      reasoningEffort: currentEffort,
      cumulativeCostUsd: stats.totalCostUsd,
      cumulativeTokens: stats.totalTokens,
      severity: outcome === 'VICTORY' ? 'success' : outcome === 'DEFEAT' ? 'danger' : 'warning',
    };
    timedEvents.push(endEvent);

    const { badges, highlights } = detectHighlights({
      events: timedEvents,
      stats,
      outcome,
      durationMs: endOffsetMs,
    });

    // Inject synthetic HIGHLIGHT marker events aligned with each highlight moment
    const withHighlights: AgentEvent[] = [...timedEvents];
    const eventById = new Map<string, AgentEvent>(timedEvents.map((e) => [e.id, e]));
    for (const hl of highlights) {
      const anchor = eventById.get(hl.eventId);
      const spikeCostUsd =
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
        ...(spikeCostUsd !== undefined ? { costUsd: spikeCostUsd } : {}),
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

    const resolvedId = sessionId || `claude-${startTimestampMs}`;
    const resolvedProject = extractProjectName(cwd, options.projectName);
    const titleInput = {
      id: resolvedId,
      outcome,
      badges,
      stats,
      events: withHighlights,
      firstPrompt,
    };
    const explicitTitle = options.title ?? customTitle ?? summaryTitle;
    const resolvedTitle =
      (explicitTitle && truncate(explicitTitle, 64)) || generateMatchTitle(titleInput, { streamerMode: false });
    const conversationTitle = extractConversationTitle(explicitTitle, firstPrompt, titleInput);

    const files = Array.from(seenFiles).map((f) => stripAbsolutePrefix(f) || f);
    const { primaryModel, modelsUsed } = modelTracker.resolve('Unknown model');
    const identity = resolveAgentIdentity(this.displayName, primaryModel);

    return {
      id: resolvedId,
      title: resolvedTitle,
      conversationTitle,
      agent: this.displayName,
      model: primaryModel,
      modelsUsed,
      mascotId: identity.mascotId,
      agentLabel: identity.agentLabel,
      cleanModelName: identity.cleanModelName,
      projectName: resolvedProject,
      source: options.source ?? 'local',
      startedAt: new Date(startTimestampMs).toISOString(),
      durationMs: endOffsetMs,
      outcome,
      badges,
      highlights,
      stats,
      files: Array.from(new Set(files)),
      firstPrompt: firstPrompt && truncate(firstPrompt, 220),
      totalPrompts: promptCount,
      events: withHighlights.map((ev) => ({
        ...ev,
        filePath: ev.filePath ? stripAbsolutePrefix(ev.filePath) || ev.filePath : undefined,
      })),
    };
  }
}

export const claudeCodeParser = new ClaudeCodeParser();
