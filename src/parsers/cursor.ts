import {
  calculateTokenCostUsd,
  detectHighlights,
  estimateReasoningEffort,
  formatCleanModelName,
  formatHighlightLabel,
  generateMatchTitle,
  stripAbsolutePrefix,
  type AgentEvent,
  type MatchOutcome,
  type MatchReplay,
  type MatchStats,
  type ReasoningEffort,
  type TokenUsage,
} from '../core/index.js';
import type { AgentParser, ParseOptions } from './types.js';

const TEST_OR_BUILD_RE =
  /\b(vitest|jest|pytest|mocha|ava|cargo\s+test|go\s+test|rspec|phpunit|dotnet\s+test|npm(?:\.cmd)?\s+(?:run\s+)?(?:test|build|lint|typecheck|check)|pnpm\s+(?:run\s+)?(?:test|build|lint|typecheck)|yarn\s+(?:test|build|lint|typecheck)|bun\s+test|tsc(?:\s|$)|vite\s+build|next\s+build|eslint|ruff|mypy|flake8)\b/i;

const ROLLBACK_RE =
  /\b(?:git\s+(?:checkout\s+--|reset\s+--hard|restore\b|clean\s+-[a-z]*f|revert\b)|rm\s+-[a-z]*r[a-z]*f\b)/i;

const FAILURE_RE =
  /(?:\bFAIL\b|\bFAILED\b|\bAssertionError\b|\bTypeError\b|\bReferenceError\b|\bSyntaxError\b|error TS\d+|npm ERR!|Command failed|exit code [1-9]\d*|exited with [1-9]\d*|Tests:\s*[1-9]\d*\s*failed|\b[1-9]\d*\s+failed\b|Traceback \(most recent call last\))/i;

const PASS_RE =
  /(?:\bPASS\b|\bPASSED\b|\bpassed\b|0 failed|built in \d|compiled successfully|Build succeeded|All tests passed|✓|\bok\b)/i;

const SUBAGENT_RE = /^(?:task|agent|subagent|dispatch_agent|invoke_subagent)$/i;
const WEB_SEARCH_RE = /^(?:web_search|websearch|search_web|web_fetch|fetch_url)$/i;
const READ_TOOL_RE = /^(?:read_file|codebase_search|grep_search|file_search|list_dir|read|view|grep|glob)$/i;
const WRITE_TOOL_RE = /^(?:edit_file|search_replace|write_file|write|apply_edit|str_replace|edit_notebook)$/i;
const DELETE_TOOL_RE = /^(?:delete_file|remove_file)$/i;
const SHELL_TOOL_RE = /^(?:run_terminal_cmd|terminal|run_command|bash|shell|execute)$/i;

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

function parseTimestamp(raw: unknown, fallbackMs: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallbackMs;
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

function parseArgs(raw: unknown): Record<string, unknown> {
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

function toPlainError(raw: string): string {
  if (/error TS\d+/i.test(raw)) return 'TypeScript found a type mismatch in the code.';
  if (/AssertionError|\b\d+\s+failed\b/i.test(raw)) return 'Automated tests failed their checks.';
  if (/SyntaxError|Unexpected token/i.test(raw)) return 'A syntax mistake stopped the code from running.';
  if (/ENOENT|no such file/i.test(raw)) return 'A file or folder path could not be found.';
  return 'The command returned an error and needs another pass.';
}

function isCursorObject(obj: Record<string, unknown>): boolean {
  if (
    typeof obj.composerId === 'string' ||
    typeof obj.bubbleId === 'string' ||
    asRecord(obj.toolFormerData) !== undefined ||
    Array.isArray(obj.bubbles) ||
    Array.isArray(obj.tabs)
  ) {
    return true;
  }
  const agent = (asString(obj.agent) ?? asString(obj.editor) ?? asString(obj.source) ?? '').toLowerCase();
  if (agent.includes('cursor')) return true;
  if (Array.isArray(obj.conversation)) {
    return obj.conversation.slice(0, 8).some((item) => {
      const r = asRecord(item);
      return Boolean(
        r &&
          (typeof r.bubbleId === 'string' ||
            typeof r.type === 'number' ||
            asRecord(r.toolFormerData) !== undefined ||
            Array.isArray(r.tool_calls)),
      );
    });
  }
  return false;
}

export class CursorParser implements AgentParser {
  public readonly id = 'cursor';
  public readonly displayName = 'Cursor';
  public readonly supportedExtensions = ['.json', '.jsonl'] as const;

  public canParse(rawContent: string): boolean {
    const trimmed = rawContent.trim();
    if (!trimmed) return false;

    if (trimmed.startsWith('{')) {
      try {
        const rec = asRecord(JSON.parse(trimmed));
        if (rec && isCursorObject(rec)) return true;
      } catch {
        // Fall through to JSONL
      }
    }

    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines.slice(0, 12)) {
      try {
        const rec = asRecord(JSON.parse(line));
        if (rec && isCursorObject(rec)) return true;
      } catch {
        // Skip corrupt line
      }
    }
    return false;
  }

  public parse(rawContent: string, options: ParseOptions = {}): MatchReplay {
    const trimmed = rawContent.trim();
    let sessionId = options.id ?? '';
    let model = 'cursor-agent';
    let cwd: string | undefined;
    let customName: string | undefined = options.title;
    let malformedLines = 0;

    const bubbles: Record<string, unknown>[] = [];
    let parsedWhole = false;

    if (trimmed.startsWith('{')) {
      try {
        const root = asRecord(JSON.parse(trimmed));
        if (root) {
          if (!sessionId && asString(root.composerId)) sessionId = asString(root.composerId)!;
          if (!customName && asString(root.name)) customName = truncate(asString(root.name)!, 64);
          if (asString(root.workspacePath)) cwd = asString(root.workspacePath);
          const modelCfg = asRecord(root.modelConfig);
          const rootModel = asString(root.model) ?? asString(modelCfg?.modelName);
          if (rootModel) model = rootModel;

          if (Array.isArray(root.conversation)) {
            for (const b of root.conversation) {
              const r = asRecord(b);
              if (r) bubbles.push(r);
            }
            parsedWhole = true;
          } else if (Array.isArray(root.bubbles)) {
            for (const b of root.bubbles) {
              const r = asRecord(b);
              if (r) bubbles.push(r);
            }
            parsedWhole = true;
          } else if (Array.isArray(root.tabs)) {
            for (const tab of root.tabs) {
              const tr = asRecord(tab);
              if (tr && Array.isArray(tr.bubbles)) {
                for (const b of tr.bubbles) {
                  const r = asRecord(b);
                  if (r) bubbles.push(r);
                }
              }
            }
            parsedWhole = true;
          }
        }
      } catch {
        // Parse as JSONL below
      }
    }

    if (!parsedWhole) {
      for (const rawLine of rawContent.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const rec = asRecord(JSON.parse(line));
          if (!rec) {
            malformedLines += 1;
            continue;
          }
          if (!sessionId && asString(rec.composerId)) sessionId = asString(rec.composerId)!;
          if (asString(rec.model)) model = asString(rec.model)!;
          if (!cwd && asString(rec.workspacePath)) cwd = asString(rec.workspacePath);
          bubbles.push(rec);
        } catch {
          malformedLines += 1;
        }
      }
    }

    const rawEvents: Omit<AgentEvent, 'offsetMs'>[] = [];
    const seenFiles = new Set<string>();
    const editedOrCreatedFiles = new Set<string>();
    const seenUsageByBubbleId = new Map<string, TokenUsage>();

    let firstPrompt: string | undefined;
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
    let currentEffort: ReasoningEffort = 'low';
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
      rawEvents.push({ id: nextId(), ...ev });
    };

    const isRecentFail = (): boolean =>
      consecutiveFails > 0 || (lastFailTs > 0 && lastTimestampMs - lastFailTs <= 45_000);

    const processToolCall = (
      toolName: string,
      args: Record<string, unknown>,
      resultText: string,
      isErr: boolean,
      stepDecision?: string,
    ): void => {
      const rawPath =
        asString(args.file_path) ??
        asString(args.path) ??
        asString(args.target_file) ??
        asString(args.relativeWorkspacePath);

      if (SUBAGENT_RE.test(toolName)) {
        subagentCounter += 1;
        const subagentId = `sub-${subagentCounter}`;
        const role = /test|spec/i.test(JSON.stringify(args))
          ? 'TEST'
          : /search|web/i.test(JSON.stringify(args))
            ? 'SEARCH'
            : /explore|inspect/i.test(JSON.stringify(args))
              ? 'EXPLORE'
              : 'CODE';
        pushEvent({
          type: 'SUBAGENT_SPAWN',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          subagentId,
          subagentRole: role,
          toolName,
          reasoningEffort: currentEffort,
          decision: stepDecision,
          summary: `Summoned helper (${titleCase(role)})`,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pushEvent({
          type: 'SUBAGENT_WORK',
          timestamp: lastTimestampMs + 250,
          turn: Math.max(1, currentTurn),
          subagentId,
          subagentRole: role,
          toolName,
          reasoningEffort: currentEffort,
          summary: `Helper working (${titleCase(role)})`,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
        pushEvent({
          type: 'SUBAGENT_RETURN',
          timestamp: lastTimestampMs + 500,
          turn: Math.max(1, currentTurn),
          subagentId,
          subagentRole: role,
          toolName,
          reasoningEffort: currentEffort,
          summary: isErr ? `Helper hit a snag (${titleCase(role)})` : `Helper finished (${titleCase(role)})`,
          detail: truncate(resultText || 'Returned results to main agent.', 180),
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: isErr ? 'warning' : 'success',
        });
        return;
      }

      if (WEB_SEARCH_RE.test(toolName)) {
        const query = asString(args.query) ?? asString(args.search_term);
        const url = asString(args.url);
        pushEvent({
          type: 'WEB_SEARCH',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          toolName,
          reasoningEffort: currentEffort,
          decision: stepDecision,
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
        return;
      }

      if (READ_TOOL_RE.test(toolName)) {
        const fp = rawPath ? registerFile(rawPath) : undefined;
        stats.fileReads += 1;
        pushEvent({
          type: 'FILE_READ',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          filePath: fp,
          reasoningEffort: currentEffort,
          decision: stepDecision,
          summary: fp ? `Reading ${shortBaseName(fp)}` : 'Reading file',
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
      } else if (WRITE_TOOL_RE.test(toolName)) {
        const alreadySeen = rawPath ? seenFiles.has(rawPath.trim()) : false;
        const fp = rawPath ? registerFile(rawPath) : undefined;
        if (fp) editedOrCreatedFiles.add(fp);
        lastWriteStep = stepSequence;
        const newStr = asString(args.content) ?? asString(args.new_string) ?? asString(args.code_edit) ?? '';
        const oldStr = asString(args.old_string) ?? '';
        const added = newStr ? newStr.split(/\r?\n/).length : 1;
        const removed = oldStr ? oldStr.split(/\r?\n/).length : 0;
        const isCreate = toolName.startsWith('write') && !alreadySeen;
        if (isCreate) stats.fileCreates += 1;
        else stats.fileEdits += 1;
        pushEvent({
          type: isCreate ? 'FILE_CREATE' : 'FILE_EDIT',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          filePath: fp,
          diff: { added, removed, snippet: newStr ? `+ ${newStr.split(/\r?\n/)[0] ?? ''}` : undefined },
          reasoningEffort: currentEffort,
          decision: stepDecision,
          summary: isCreate ? `Creating file (+${added})` : `Writing code (+${added})`,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'success',
        });
      } else if (DELETE_TOOL_RE.test(toolName)) {
        const fp = rawPath ? registerFile(rawPath) : undefined;
        stats.fileDeletes += 1;
        const panic = isRecentFail();
        if (panic) hadPanicInSession = true;
        pushEvent({
          type: panic ? 'PANIC_DELETE' : 'FILE_DELETE',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          filePath: fp,
          reasoningEffort: currentEffort,
          decision: stepDecision,
          summary: panic ? 'Panic rollback!' : fp ? `Removing ${shortBaseName(fp)}` : 'Removing file',
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'warning',
        });
      } else if (SHELL_TOOL_RE.test(toolName)) {
        const command = asString(args.command) ?? asString(args.cmd) ?? '';
        if (ROLLBACK_RE.test(command) && isRecentFail()) {
          stats.commandsRun += 1;
          hadPanicInSession = true;
          pushEvent({
            type: 'PANIC_DELETE',
            timestamp: lastTimestampMs,
            turn: Math.max(1, currentTurn),
            command,
            reasoningEffort: currentEffort,
            decision: stepDecision,
            summary: 'Panic rollback!',
            detail: 'Rolled back recent changes after hitting errors.',
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'warning',
          });
          return;
        }
        stats.commandsRun += 1;
        const isTestOrBuild = TEST_OR_BUILD_RE.test(command);
        pushEvent({
          type: 'COMMAND_RUN',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          command,
          reasoningEffort: currentEffort,
          decision: stepDecision,
          summary: isTestOrBuild ? 'Running tests' : 'Running command',
          detail: truncate(command || 'Terminal command', 180),
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });

        if (isTestOrBuild) {
          const failed = isErr || (FAILURE_RE.test(resultText) && !/0 failed/i.test(resultText));
          if (failed) {
            stats.testsFailed += 1;
            stats.retries += 1;
            consecutiveFails += 1;
            lastFailTs = lastTimestampMs;
            lastTestFailStep = stepSequence;
            currentEffort = estimateReasoningEffort(0, 0, consecutiveFails);
            const failMatch = resultText.match(/(\d+)\s+failed/i);
            pushEvent({
              type: 'TEST_FAIL',
              timestamp: lastTimestampMs + 250,
              turn: Math.max(1, currentTurn),
              command,
              exitCode: 1,
              summary: failMatch?.[1] ? `Code broke (${failMatch[1]} failed)` : 'Code broke',
              detail: toPlainError(resultText),
              rawError: truncate(resultText || 'Command failed', 600),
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
                timestamp: lastTimestampMs + 300,
                turn: Math.max(1, currentTurn),
                summary: 'Overheating...',
                detail: `Hit ${consecutiveFails} failures in a row — pushing hard to recover.`,
                reasoningEffort: 'max',
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'warning',
              });
            }
          } else if (PASS_RE.test(resultText) || !isErr) {
            const heavyRecovery = consecutiveFails >= 2 || hadOverheatInStreak || hadPanicInSession;
            stats.testsPassed += 1;
            consecutiveFails = 0;
            hadOverheatInStreak = false;
            lastTestPassStep = stepSequence;
            const passMatch = resultText.match(/(\d+)\s+passed/i);
            pushEvent({
              type: 'TEST_PASS',
              timestamp: lastTimestampMs + 250,
              turn: Math.max(1, currentTurn),
              command,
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
                timestamp: lastTimestampMs + 300,
                turn: Math.max(1, currentTurn),
                command,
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
      } else {
        const cleanName = formatMcpName(toolName);
        stats.commandsRun += 1;
        pushEvent({
          type: 'MCP_CALL',
          timestamp: lastTimestampMs,
          turn: Math.max(1, currentTurn),
          toolName: cleanName,
          reasoningEffort: currentEffort,
          decision: stepDecision,
          summary: 'Using MCP tool',
          detail: `Called ${cleanName}`,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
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
          timestamp: lastTimestampMs + 250,
          turn: Math.max(1, currentTurn),
          filePath: rawPath ? registerFile(rawPath) : undefined,
          toolName: formatMcpName(toolName),
          exitCode: 1,
          summary: 'Hit an error',
          detail: toPlainError(resultText),
          rawError: truncate(resultText || 'Tool execution failed', 600),
          reasoningEffort: currentEffort,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'danger',
        });
      }
    };

    for (const bubble of bubbles) {
      const fallbackTs = hasExplicitStartTs ? lastTimestampMs + 1_100 : Date.now();
      const ts = parseTimestamp(bubble.timestamp ?? bubble.createdAt, fallbackTs);
      if (!hasExplicitStartTs) {
        startTimestampMs = ts;
        lastTimestampMs = ts;
        hasExplicitStartTs = true;
      } else {
        lastTimestampMs = Math.max(lastTimestampMs, ts);
      }

      if (asString(bubble.model)) model = asString(bubble.model)!;
      if (bubble.interrupted === true || bubble.aborted === true) interrupted = true;

      const isUser =
        bubble.type === 1 || asString(bubble.role) === 'user' || asString(bubble.type) === 'user';
      if (isUser) {
        const promptText = asString(bubble.text) ?? asString(bubble.content) ?? '';
        if (promptText.trim()) {
          currentTurn += 1;
          if (!firstPrompt) firstPrompt = truncate(promptText, 220);
        }
        continue;
      }

      stepSequence += 1;
      if (currentTurn === 0) currentTurn = 1;

      const text = asString(bubble.text) ?? asString(bubble.content) ?? '';
      const thinkingText =
        typeof bubble.thinking === 'string'
          ? bubble.thinking
          : asString(asRecord(bubble.thinking)?.text) ?? asString(bubble.reasoning) ?? '';
      if (text.trim().length >= 40) {
        substantiveTextCount += 1;
        lastSubstantiveStep = stepSequence;
      }
      const stepDecision = cleanDecision(text) ?? cleanDecision(thinkingText);

      // Deduplicated token accounting
      const rawUsage = asRecord(bubble.usage) ?? asRecord(bubble.tokenCount) ?? asRecord(bubble.tokens);
      let stepOutputTokens = 0;
      if (rawUsage) {
        const snap: TokenUsage = {
          input: asNumber(rawUsage.inputTokens ?? rawUsage.input_tokens ?? rawUsage.input),
          output: asNumber(rawUsage.outputTokens ?? rawUsage.output_tokens ?? rawUsage.output),
          cacheRead: asNumber(rawUsage.cacheReadTokens ?? rawUsage.cache_read_input_tokens ?? rawUsage.cached),
          cacheWrite: asNumber(rawUsage.cacheWriteTokens ?? rawUsage.cache_creation_input_tokens),
        };
        const bKey = asString(bubble.bubbleId) ?? asString(bubble.id);
        let delta = snap;
        if (bKey) {
          const prev = seenUsageByBubbleId.get(bKey);
          if (prev) {
            delta = {
              input: Math.max(0, snap.input - prev.input),
              output: Math.max(0, snap.output - prev.output),
              cacheRead: Math.max(0, (snap.cacheRead ?? 0) - (prev.cacheRead ?? 0)),
              cacheWrite: Math.max(0, (snap.cacheWrite ?? 0) - (prev.cacheWrite ?? 0)),
            };
            seenUsageByBubbleId.set(bKey, {
              input: Math.max(prev.input, snap.input),
              output: Math.max(prev.output, snap.output),
              cacheRead: Math.max(prev.cacheRead ?? 0, snap.cacheRead ?? 0),
              cacheWrite: Math.max(prev.cacheWrite ?? 0, snap.cacheWrite ?? 0),
            });
          } else {
            seenUsageByBubbleId.set(bKey, snap);
          }
        }
        stepOutputTokens = delta.output;
        const total =
          delta.input + delta.output + (delta.cacheRead ?? 0) + (delta.cacheWrite ?? 0);
        currentEffort = estimateReasoningEffort(
          thinkingText.length,
          stepOutputTokens,
          consecutiveFails,
        );
        if (total > 0) {
          const costUsd = calculateTokenCostUsd(delta, model);
          stats.inputTokens += delta.input;
          stats.outputTokens += delta.output;
          stats.cacheReadTokens += delta.cacheRead ?? 0;
          stats.cacheWriteTokens += delta.cacheWrite ?? 0;
          stats.totalTokens += total;
          stats.totalCostUsd = Math.round((stats.totalCostUsd + costUsd) * 1_000_000) / 1_000_000;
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
              turn: currentTurn,
              summary: `Using tokens (+${Math.round(total / 100) / 10}k)`,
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
        currentEffort = estimateReasoningEffort(thinkingText.length, 0, consecutiveFails);
      }

      if (thinkingText.trim()) {
        pushEvent({
          type: 'THINKING',
          timestamp: lastTimestampMs,
          turn: currentTurn,
          summary:
            currentEffort === 'high' || currentEffort === 'max'
              ? 'Deep thinking'
              : 'Thinking it through',
          detail: truncate(thinkingText, 220),
          decision: cleanDecision(thinkingText),
          reasoningEffort: currentEffort,
          cumulativeCostUsd: stats.totalCostUsd,
          cumulativeTokens: stats.totalTokens,
          severity: 'info',
        });
      }

      // Cursor toolFormerData format
      const tfd = asRecord(bubble.toolFormerData);
      if (tfd) {
        const name = asString(tfd.name) ?? 'tool';
        const args = parseArgs(tfd.rawArgs ?? tfd.params ?? tfd.args);
        const resultText =
          typeof tfd.result === 'string' ? tfd.result : JSON.stringify(tfd.result ?? '');
        const isErr =
          (asString(tfd.status) ?? '').toLowerCase() === 'error' || Boolean(tfd.error);
        processToolCall(name, args, resultText, isErr, stepDecision);
      }

      // Standard tool_calls / toolCalls arrays
      const tcList =
        (Array.isArray(bubble.tool_calls) && bubble.tool_calls) ||
        (Array.isArray(bubble.toolCalls) && bubble.toolCalls) ||
        [];
      for (const rawTc of tcList) {
        const tc = asRecord(rawTc);
        if (!tc) continue;
        const fn = asRecord(tc.function);
        const name = asString(tc.name) ?? asString(fn?.name) ?? 'tool';
        const args = parseArgs(tc.args ?? tc.input ?? tc.arguments ?? fn?.arguments);
        const resultText =
          typeof tc.result === 'string'
            ? tc.result
            : typeof tc.output === 'string'
              ? tc.output
              : '';
        const isErr = Boolean(tc.is_error || tc.error || (asString(tc.status) ?? '').toLowerCase() === 'error');
        processToolCall(name, args, resultText, isErr, stepDecision);
      }

      // Explicit edits[] / terminal[] arrays in Cursor transcripts
      if (Array.isArray(bubble.edits)) {
        for (const rawEdit of bubble.edits) {
          const ed = asRecord(rawEdit);
          if (!ed) continue;
          const fp = asString(ed.filePath) ?? asString(ed.path) ?? asString(ed.file);
          if (!fp) continue;
          processToolCall(
            'edit_file',
            {
              file_path: fp,
              old_string: asString(ed.oldText) ?? asString(ed.before) ?? '',
              new_string: asString(ed.newText) ?? asString(ed.after) ?? 'edit',
            },
            '',
            false,
            stepDecision,
          );
        }
      }

      if (Array.isArray(bubble.terminal)) {
        for (const rawTerm of bubble.terminal) {
          const term = asRecord(rawTerm);
          if (!term) continue;
          const cmd = asString(term.command) ?? '';
          const out = asString(term.output) ?? '';
          const exitCode = asNumber(term.exitCode);
          processToolCall('run_terminal_cmd', { command: cmd }, out, exitCode > 0, stepDecision);
        }
      }
    }

    stats.turns = Math.max(currentTurn, rawEvents.length > 0 ? 1 : 0);
    stats.filesTouched = seenFiles.size;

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

    const resolvedId = sessionId || `cursor-${startTimestampMs}`;
    const resolvedProject = options.projectName?.trim() || (cwd ? shortBaseName(cwd) : 'cursor-workspace');
    const resolvedTitle =
      customName ||
      generateMatchTitle(
        { id: resolvedId, outcome, badges, stats, events: withHighlights, firstPrompt },
        { streamerMode: false },
      );

    return {
      id: resolvedId,
      title: resolvedTitle,
      agent: this.displayName,
      model,
      mascotId: 'cursor',
      agentLabel: 'CURSOR',
      cleanModelName: formatCleanModelName(model),
      projectName: resolvedProject,
      source: options.source ?? 'local',
      startedAt: new Date(startTimestampMs).toISOString(),
      durationMs: endOffsetMs,
      outcome,
      badges,
      highlights,
      stats,
      files: Array.from(new Set(Array.from(seenFiles).map((f) => stripAbsolutePrefix(f) || f))),
      firstPrompt,
      events: withHighlights.map((ev) => ({
        ...ev,
        filePath: ev.filePath ? stripAbsolutePrefix(ev.filePath) || ev.filePath : undefined,
      })),
    };
  }
}

export const cursorParser = new CursorParser();
