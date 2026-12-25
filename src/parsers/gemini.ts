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

const TEST_OR_BUILD_RE =
  /\b(vitest|jest|pytest|mocha|ava|cargo\s+test|go\s+test|rspec|phpunit|dotnet\s+test|npm(?:\.cmd)?\s+(?:run\s+)?(?:test|build|lint|typecheck|check)|pnpm\s+(?:run\s+)?(?:test|build|lint|typecheck)|yarn\s+(?:test|build|lint|typecheck)|bun\s+test|tsc(?:\s|$)|vite\s+build|next\s+build|eslint|ruff|mypy|flake8)\b/i;

const ROLLBACK_RE =
  /\b(?:git\s+(?:checkout\s+--|reset\s+--hard|restore\b|clean\s+-[a-z]*f|revert\b)|rm\s+-[a-z]*r[a-z]*f\b)/i;

const FAILURE_RE =
  /(?:\bFAIL\b|\bFAILED\b|\bAssertionError\b|\bTypeError\b|\bReferenceError\b|\bSyntaxError\b|error TS\d+|npm ERR!|Command failed|exit code [1-9]\d*|exited with [1-9]\d*|Tests:\s*[1-9]\d*\s*failed|\b[1-9]\d*\s+failed\b|Traceback \(most recent call last\))/i;

const PASS_RE =
  /(?:\bPASS\b|\bPASSED\b|\bpassed\b|0 failed|built in \d|compiled successfully|Build succeeded|All tests passed|✓|\bok\b)/i;

const SUBAGENT_RE = /^(?:invoke_subagent|subagent|task|agent|dispatch_agent)$/i;
const WEB_SEARCH_RE = /^(?:google_web_search|web_search|search_web|web_fetch|fetch_url|read_url_content)$/i;
const READ_TOOL_RE = /^(?:read_file|read_many_files|list_directory|list_dir|glob|grep|grep_search|search_file_content|find_by_name|view_file|view_file_outline|view_code_item)$/i;
const WRITE_TOOL_RE = /^(?:write_file|write_to_file|replace|replace_file_content|multi_replace_file_content|edit_file|patch_file)$/i;
const DELETE_TOOL_RE = /^(?:delete_file|remove_file)$/i;
const SHELL_TOOL_RE = /^(?:run_shell_command|run_command|shell|bash|terminal|execute)$/i;
const INTERNAL_META_TOOL_RE = /^(?:update_focus|read_board|post_message|swarm_wait|manage_task|schedule|send_message|command_status|send_command_input|list_plugin_accounts)$/i;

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

function titleCase(word: string): string {
  const low = word.trim().toLowerCase();
  return low ? low.charAt(0).toUpperCase() + low.slice(1) : 'Helper';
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

function formatMcpName(raw: string): string {
  let clean = raw.trim();
  if (clean.toLowerCase().startsWith('mcp__')) clean = clean.slice(5);
  else if (clean.toLowerCase().startsWith('mcp_')) clean = clean.slice(4);
  return clean.replace(/__/g, ':').replace(/^:+|:+$/g, '') || raw;
}

function stringifyResult(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'string') return item;
        const r = asRecord(item);
        const fr = asRecord(r?.functionResponse);
        const resp = asRecord(fr?.response);
        return (
          asString(resp?.output) ??
          asString(resp?.error) ??
          asString(r?.text) ??
          asString(r?.output) ??
          ''
        );
      })
      .filter(Boolean)
      .join('\n');
  }
  const r = asRecord(raw);
  if (r) {
    return (
      asString(r.output) ??
      asString(r.stdout) ??
      asString(r.stderr) ??
      asString(r.error) ??
      asString(r.text) ??
      ''
    );
  }
  return '';
}

function toPlainError(raw: string): string {
  if (/error TS\d+/i.test(raw)) return 'TypeScript found a type mismatch in the code.';
  if (/AssertionError|\b\d+\s+failed\b/i.test(raw)) return 'Automated tests failed their checks.';
  if (/SyntaxError|Unexpected token/i.test(raw)) return 'A syntax mistake stopped the code from running.';
  if (/ENOENT|no such file/i.test(raw)) return 'A file or folder path could not be found.';
  return 'The command returned an error and needs another pass.';
}

function extractThoughtsText(thoughts: unknown): string {
  if (typeof thoughts === 'string') return thoughts;
  if (!Array.isArray(thoughts)) return '';
  return thoughts
    .map((item) => {
      if (typeof item === 'string') return item;
      const r = asRecord(item);
      return [asString(r?.subject), asString(r?.description), asString(r?.text)]
        .filter(Boolean)
        .join(': ');
    })
    .filter(Boolean)
    .join('\n');
}

function extractMessageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        const r = asRecord(item);
        return asString(r?.text) ?? '';
      })
      .filter(Boolean)
      .join(' ');
  }
  return '';
}

function isGeminiChatObject(obj: Record<string, unknown>): boolean {
  const agent = (asString(obj.agent) ?? asString(obj.source) ?? asString(obj.client) ?? '').toLowerCase();
  const model = (asString(obj.model) ?? '').toLowerCase();
  if (agent.includes('gemini') || agent.includes('antigravity') || model.includes('gemini')) {
    return true;
  }
  if (Array.isArray(obj.messages)) {
    return obj.messages.slice(0, 10).some((m) => {
      const r = asRecord(m);
      if (!r) return false;
      const mt = asString(r.type);
      const mm = (asString(r.model) ?? '').toLowerCase();
      return (
        mt === 'gemini' ||
        mm.includes('gemini') ||
        Array.isArray(r.thoughts) ||
        Array.isArray(r.toolCalls)
      );
    });
  }
  return false;
}

function isAntigravityTranscriptRecord(obj: Record<string, unknown>): boolean {
  const t = asString(obj.type);
  return (
    typeof obj.step_index === 'number' &&
    (t === 'PLANNER_RESPONSE' ||
      t === 'SYSTEM_MESSAGE' ||
      t === 'USER_INPUT' ||
      t === 'GENERIC' ||
      t === 'USER_MESSAGE')
  );
}

function isGeminiJsonlRecord(obj: Record<string, unknown>): boolean {
  if (isAntigravityTranscriptRecord(obj)) {
    return true;
  }
  const t = asString(obj.type);
  const agent = (asString(obj.agent) ?? asString(obj.source) ?? '').toLowerCase();
  const model = (asString(obj.model) ?? asString(asRecord(obj.message)?.model) ?? '').toLowerCase();
  if (t === 'gemini' || agent.includes('antigravity') || agent.includes('gemini') || model.includes('gemini')) {
    return true;
  }
  if (Array.isArray(obj.thoughts) || Array.isArray(obj.toolCalls)) {
    return true;
  }
  return false;
}

export class GeminiParser implements AgentParser {
  public readonly id = 'gemini';
  public readonly displayName = 'Gemini CLI';
  public readonly supportedExtensions = ['.json', '.jsonl'] as const;

  public canParse(rawContent: string): boolean {
    const trimmed = rawContent.trim();
    if (!trimmed) return false;

    if (trimmed.startsWith('{')) {
      try {
        const rec = asRecord(JSON.parse(trimmed));
        if (rec && isGeminiChatObject(rec)) return true;
      } catch {
        // Fall through to JSONL check
      }
    }

    for (const rec of previewJsonl(trimmed, 25)) {
      if (isGeminiJsonlRecord(rec)) return true;
    }
    return false;
  }

  public parse(rawContent: string, options: ParseOptions = {}): MatchReplay {
    const trimmed = rawContent.trim();
    let sessionId = options.id ?? '';
    const modelTracker = new SessionModelTracker();
    let cwd: string | undefined;
    let metaTitle: string | undefined = options.title;
    let isAntigravity = false;
    let malformedLines = 0;

    const messages: Record<string, unknown>[] = [];
    let parsedWhole = false;

    if (trimmed.startsWith('{')) {
      try {
        const root = asRecord(JSON.parse(trimmed));
        if (root && Array.isArray(root.messages)) {
          if (!sessionId && asString(root.sessionId)) sessionId = asString(root.sessionId)!;
          if (!metaTitle && (asString(root.title) || asString(root.summary))) {
            metaTitle = asString(root.title) || asString(root.summary);
          }
          if (asString(root.model)) modelTracker.record(asString(root.model));
          if (asString(root.cwd)) cwd = asString(root.cwd);
          const metaHint = [
            asString(root.agent),
            asString(root.client),
            asString(root.source),
            asString(root.platform),
            options.projectName,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (metaHint.includes('antigravity')) isAntigravity = true;
          for (const m of root.messages) {
            const rec = asRecord(m);
            if (rec) messages.push(rec);
          }
          parsedWhole = true;
        } else if (root && trimmed.includes('\n')) {
          // A formatted single record cannot be read one line at a time.
          if (!sessionId && asString(root.sessionId)) sessionId = asString(root.sessionId)!;
          cwd = asString(root.cwd);
          if (isAntigravityTranscriptRecord(root)) isAntigravity = true;
          messages.push(root);
          parsedWhole = true;
        }
      } catch {
        // Fall through to JSONL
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
          if (!sessionId && asString(rec.sessionId)) sessionId = asString(rec.sessionId)!;
          if (!cwd && asString(rec.cwd)) cwd = asString(rec.cwd);
          if (!metaTitle && rec.role === undefined && (rec.type === undefined || rec.type === 'session_meta')) {
            metaTitle = asString(rec.title) || asString(rec.summary);
          }
          if (isAntigravityTranscriptRecord(rec)) isAntigravity = true;
          const hint = `${asString(rec.agent) ?? ''} ${asString(rec.source) ?? ''} ${asString(rec.client) ?? ''}`.toLowerCase();
          if (hint.includes('antigravity')) isAntigravity = true;
          messages.push(rec);
        } catch {
          malformedLines += 1;
        }
      }
    }

    const rawEvents: Omit<AgentEvent, 'offsetMs'>[] = [];
    const seenFiles = new Set<string>();
    const editedOrCreatedFiles = new Set<string>();
    const seenUsageByMsgId = new Map<string, TokenUsage>();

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
    let pendingAgyTestCommand: string | undefined;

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

    let previousAntigravityPrompt: { text: string; fromSystem: boolean } | undefined;

    const recordHumanPrompt = (rawText: string, fromSystem = false): void => {
      if (!rawText) return;
      if (isAntigravity) {
        const text = rawText.trim().replace(/\s+/g, ' ');
        if (previousAntigravityPrompt?.text === text && previousAntigravityPrompt.fromSystem !== fromSystem) {
          previousAntigravityPrompt = undefined;
          return;
        }
        previousAntigravityPrompt = { text, fromSystem };
      }
      promptCount += 1;
      currentTurn += 1;
      const cleanedPrompt = truncate(rawText, 220);
      if (!firstPrompt) firstPrompt = rawText.trim().slice(0, 4_000);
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

    const isRecentFail = (): boolean =>
      consecutiveFails > 0 || (lastFailTs > 0 && lastTimestampMs - lastFailTs <= 45_000);

    for (const msg of messages) {
      const fallbackTs = hasExplicitStartTs ? lastTimestampMs + 1_200 : Date.now();
      const parsedTs = parseTimestamp(msg.timestamp ?? msg.created_at, NaN);
      const ts = Number.isFinite(parsedTs)
        ? parsedTs
        : hasExplicitStartTs
          ? fallbackTs
          : initialTimestamp(messages, (item) => item.timestamp ?? item.created_at, fallbackTs);
      if (!hasExplicitStartTs) {
        startTimestampMs = ts;
        lastTimestampMs = ts;
        hasExplicitStartTs = true;
      } else {
        lastTimestampMs = Math.max(lastTimestampMs, ts);
      }

      const msgModel = asString(msg.model);
      if (msgModel) modelTracker.record(msgModel);

      const msgType = asString(msg.type) ?? asString(msg.role) ?? '';

      // Handle Antigravity transcript.jsonl step types
      if (msgType === 'USER_INPUT' || msgType === 'USER_MESSAGE' || msgType === 'user') {
        if (!isSyntheticMessage(msg)) recordHumanPrompt(readHumanMessage(msg.content ?? msg.parts ?? msg.text));
        continue;
      }

      if (msgType === 'SYSTEM_MESSAGE') {
        const text = extractMessageText(msg.content ?? msg.text ?? msg.parts);
        const userReqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
        if (isAntigravity && userReqMatch?.[1]) recordHumanPrompt(readHumanMessage(userReqMatch[1]), true);
        continue;
      }

      if (msgType === 'GENERIC') {
        const status = (asString(msg.status) ?? '').toUpperCase();
        const content = extractMessageText(msg.content);
        if (pendingAgyTestCommand && content) {
          const cmd = pendingAgyTestCommand;
          pendingAgyTestCommand = undefined;
          stepSequence += 1;
          const failed =
            status === 'ERROR' ||
            (FAILURE_RE.test(content) && !/0 failed/i.test(content));
          if (failed) {
            stats.testsFailed += 1;
            stats.retries += 1;
            consecutiveFails += 1;
            lastFailTs = lastTimestampMs;
            lastTestFailStep = stepSequence;
            currentEffort = estimateReasoningEffort(0, 0, consecutiveFails);
            const failMatch = content.match(/(\d+)\s+failed/i);
            pushEvent({
              type: 'TEST_FAIL',
              timestamp: lastTimestampMs,
              turn: Math.max(1, currentTurn),
              command: cmd,
              exitCode: 1,
              summary: failMatch?.[1] ? `Code broke (${failMatch[1]} failed)` : 'Code broke',
              detail: toPlainError(content),
              rawError: truncate(content, 600),
              reasoningEffort: currentEffort,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'danger',
            });
          } else if (PASS_RE.test(content) || status === 'DONE') {
            const heavyRecovery = consecutiveFails >= 2 || hadOverheatInStreak || hadPanicInSession;
            stats.testsPassed += 1;
            consecutiveFails = 0;
            hadOverheatInStreak = false;
            lastTestPassStep = stepSequence;
            const passMatch = content.match(/(\d+)\s+passed/i);
            pushEvent({
              type: 'TEST_PASS',
              timestamp: lastTimestampMs,
              turn: Math.max(1, currentTurn),
              command: cmd,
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
                timestamp: lastTimestampMs + 50,
                turn: Math.max(1, currentTurn),
                command: cmd,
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
        } else if (status === 'ERROR' && content) {
          stepSequence += 1;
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
            exitCode: 1,
            summary: 'Hit an error',
            detail: toPlainError(content),
            rawError: truncate(content, 600),
            reasoningEffort: currentEffort,
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'danger',
          });
        }
        continue;
      }

      if (msgType === 'info' && /cancel|interrupt|abort/i.test(extractMessageText(msg.content ?? msg.text))) {
        interrupted = true;
        continue;
      }

      if (
        msgType === 'gemini' ||
        msgType === 'model' ||
        msgType === 'assistant' ||
        msgType === 'PLANNER_RESPONSE'
      ) {
        previousAntigravityPrompt = undefined;
        stepSequence += 1;
        if (currentTurn === 0) currentTurn = 1;

        const thoughtsText =
          extractThoughtsText(msg.thoughts) || asString(msg.thinking) || '';
        const bodyText = extractMessageText(msg.content ?? msg.text ?? msg.parts);
        if (bodyText.trim().length >= 40) {
          substantiveTextCount += 1;
          lastSubstantiveStep = stepSequence;
        }
        const stepDecision = cleanDecision(bodyText) ?? cleanDecision(thoughtsText);

        // Deduplicated token accounting (supports both Gemini nested `tokens` and Antigravity flat `*_tokens`)
        const rawTokens =
          asRecord(msg.tokens) ??
          asRecord(msg.usage) ??
          (typeof msg.input_tokens === 'number' || typeof msg.output_tokens === 'number'
            ? {
                input: msg.input_tokens,
                output: msg.output_tokens,
                cached: msg.cache_read_tokens,
              }
            : undefined);
        let stepOutputTokens = 0;
        if (rawTokens) {
          const snap: TokenUsage = {
            input: asNumber(rawTokens.input ?? rawTokens.promptTokenCount ?? rawTokens.input_tokens),
            output:
              asNumber(rawTokens.output ?? rawTokens.candidatesTokenCount ?? rawTokens.output_tokens) +
              asNumber(rawTokens.thoughts ?? rawTokens.thoughtsTokenCount),
            cacheRead: asNumber(
              rawTokens.cached ?? rawTokens.cachedContentTokenCount ?? rawTokens.cache_read_input_tokens,
            ),
            cacheWrite: 0,
          };
          const msgKey =
            asString(msg.id) ??
            (typeof msg.step_index === 'number' ? `step-${msg.step_index}` : undefined);
          let delta = snap;
          if (msgKey) {
            const prev = seenUsageByMsgId.get(msgKey);
            if (prev) {
              delta = {
                input: Math.max(0, snap.input - prev.input),
                output: Math.max(0, snap.output - prev.output),
                cacheRead: Math.max(0, (snap.cacheRead ?? 0) - (prev.cacheRead ?? 0)),
                cacheWrite: 0,
              };
              seenUsageByMsgId.set(msgKey, {
                input: Math.max(prev.input, snap.input),
                output: Math.max(prev.output, snap.output),
                cacheRead: Math.max(prev.cacheRead ?? 0, snap.cacheRead ?? 0),
                cacheWrite: 0,
              });
            } else {
              seenUsageByMsgId.set(msgKey, snap);
            }
          }

          stepOutputTokens = delta.output;
          const total = delta.input + delta.output + (delta.cacheRead ?? 0);
          currentEffort = estimateReasoningEffort(
            thoughtsText.length,
            stepOutputTokens,
            consecutiveFails,
          );

          if (total > 0) {
            const costUsd = calculateTokenCostUsd(delta, modelTracker.current());
            stats.inputTokens += delta.input;
            stats.outputTokens += delta.output;
            stats.cacheReadTokens += delta.cacheRead ?? 0;
            stats.totalTokens += total;
            stats.totalCostUsd =
              Math.round((stats.totalCostUsd + costUsd) * 1_000_000) / 1_000_000;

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
          currentEffort = estimateReasoningEffort(thoughtsText.length, 0, consecutiveFails);
        }

        if (thoughtsText.trim()) {
          pushEvent({
            type: 'THINKING',
            timestamp: lastTimestampMs,
            turn: currentTurn,
            summary:
              currentEffort === 'high' || currentEffort === 'max'
                ? 'Deep thinking'
                : 'Thinking it through',
            detail: truncate(thoughtsText, 220),
            decision: cleanDecision(thoughtsText),
            reasoningEffort: currentEffort,
            cumulativeCostUsd: stats.totalCostUsd,
            cumulativeTokens: stats.totalTokens,
            severity: 'info',
          });
          if (thoughtsText.length >= 1_800 && !hadOverheatInStreak) {
            hadOverheatInStreak = true;
            currentEffort = 'max';
            pushEvent({
              type: 'OVERHEAT',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              summary: 'Overheating...',
              detail: 'Working through a very long reasoning chain.',
              reasoningEffort: 'max',
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'warning',
            });
          }
        }

        const toolCalls = Array.isArray(msg.toolCalls)
          ? msg.toolCalls
          : Array.isArray(msg.tool_calls)
            ? msg.tool_calls
            : [];
        for (const rawTc of toolCalls) {
          const tc = asRecord(rawTc);
          if (!tc) continue;
          const toolName = asString(tc.name) ?? 'tool';
          const args = asRecord(tc.args) ?? asRecord(tc.input) ?? {};
          if (INTERNAL_META_TOOL_RE.test(toolName)) {
            continue;
          }
          if (toolName === 'swarm' && asString(args.action) !== 'add') {
            continue;
          }
          const rawPath =
            asString(args.file_path) ??
            asString(args.path) ??
            asString(args.absolute_path) ??
            asString(args.TargetFile) ??
            asString(args.Path) ??
            asString(args.AbsolutePath) ??
            asString(args.DirectoryPath);
          const status = (asString(tc.status) ?? '').toLowerCase();
          const resultText = stringifyResult(tc.result);
          const isToolError = status === 'error' || status === 'failed' || Boolean(tc.is_error);

          if (SUBAGENT_RE.test(toolName) || (toolName === 'swarm' && asString(args.action) === 'add')) {
            subagentCounter += 1;
            const subagentId = `sub-${subagentCounter}`;
            const role = inferRole(args);
            pushEvent({
              type: 'SUBAGENT_SPAWN',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              subagentId,
              subagentRole: role,
              toolName,
              reasoningEffort: currentEffort,
              decision: stepDecision,
              summary: `Summoned helper (${titleCase(role)})`,
              detail: truncate(asString(args.description) ?? asString(args.prompt) ?? 'Helper dispatched', 180),
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'info',
            });
            pushEvent({
              type: 'SUBAGENT_WORK',
              timestamp: lastTimestampMs + 300,
              turn: currentTurn,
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
              timestamp: lastTimestampMs + 600,
              turn: currentTurn,
              subagentId,
              subagentRole: role,
              toolName,
              reasoningEffort: currentEffort,
              summary: isToolError
                ? `Helper hit a snag (${titleCase(role)})`
                : `Helper finished (${titleCase(role)})`,
              detail: truncate(resultText || 'Returned findings to main agent.', 180),
              rawError: isToolError ? truncate(resultText, 600) : undefined,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: isToolError ? 'warning' : 'success',
            });
            continue;
          }

          if (WEB_SEARCH_RE.test(toolName)) {
            const query = asString(args.query) ?? asString(args.q);
            const url = asString(args.url) ?? asString(args.Url);
            pushEvent({
              type: 'WEB_SEARCH',
              timestamp: lastTimestampMs,
              turn: currentTurn,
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
            continue;
          }

          if (READ_TOOL_RE.test(toolName)) {
            const fp = rawPath ? registerFile(rawPath) : undefined;
            stats.fileReads += 1;
            pushEvent({
              type: 'FILE_READ',
              timestamp: lastTimestampMs,
              turn: currentTurn,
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
            const newStr =
              asString(args.content) ??
              asString(args.Content) ??
              asString(args.new_string) ??
              asString(args.Replacement) ??
              asString(args.ReplacementContent) ??
              asString(args.CodeContent) ??
              '';
            const oldStr =
              asString(args.old_string) ??
              asString(args.Target) ??
              asString(args.TargetContent) ??
              '';
            const added = newStr ? newStr.split(/\r?\n/).length : 1;
            const removed = oldStr ? oldStr.split(/\r?\n/).length : 0;
            const isCreate = toolName.startsWith('write') && !alreadySeen;
            if (isCreate) stats.fileCreates += 1;
            else stats.fileEdits += 1;
            pushEvent({
              type: isCreate ? 'FILE_CREATE' : 'FILE_EDIT',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              filePath: fp,
              diff: {
                added,
                removed,
                snippet: newStr ? `+ ${newStr.split(/\r?\n/)[0] ?? ''}` : undefined,
              },
              reasoningEffort: currentEffort,
              decision: stepDecision,
              summary: isCreate
                ? `Creating file (+${added})`
                : removed > 0
                  ? `Writing code (+${added}/-${removed})`
                  : `Writing code (+${added})`,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'success',
            });
            if (!isCreate && isRecentFail() && removed >= 25 && removed > added * 1.5) {
              hadPanicInSession = true;
              pushEvent({
                type: 'PANIC_DELETE',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                filePath: fp,
                diff: { added, removed },
                reasoningEffort: currentEffort,
                decision: stepDecision,
                summary: 'Panic rollback!',
                detail: `Removed ${removed} lines after recent failures.`,
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'warning',
              });
            }
          } else if (DELETE_TOOL_RE.test(toolName)) {
            const fp = rawPath ? registerFile(rawPath) : undefined;
            stats.fileDeletes += 1;
            const panic = isRecentFail();
            if (panic) hadPanicInSession = true;
            pushEvent({
              type: panic ? 'PANIC_DELETE' : 'FILE_DELETE',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              filePath: fp,
              reasoningEffort: currentEffort,
              decision: stepDecision,
              summary: panic ? 'Panic rollback!' : fp ? `Removing ${shortBaseName(fp)}` : 'Removing file',
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'warning',
            });
          } else if (SHELL_TOOL_RE.test(toolName)) {
            const command = asString(args.command) ?? asString(args.CommandLine) ?? '';
            if (ROLLBACK_RE.test(command) && isRecentFail()) {
              stats.commandsRun += 1;
              hadPanicInSession = true;
              pushEvent({
                type: 'PANIC_DELETE',
                timestamp: lastTimestampMs,
                turn: currentTurn,
                command,
                reasoningEffort: currentEffort,
                decision: stepDecision,
                summary: 'Panic rollback!',
                detail: 'Rolled back recent changes after hitting errors.',
                cumulativeCostUsd: stats.totalCostUsd,
                cumulativeTokens: stats.totalTokens,
                severity: 'warning',
              });
              continue;
            }
            stats.commandsRun += 1;
            const isTestOrBuild = TEST_OR_BUILD_RE.test(command);
            pushEvent({
              type: 'COMMAND_RUN',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              command,
              reasoningEffort: currentEffort,
              decision: stepDecision,
              summary: isTestOrBuild ? 'Running tests' : 'Running command',
              detail: truncate(command || 'Shell command', 180),
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'info',
            });

            if (isTestOrBuild && (resultText || status || isToolError)) {
              const failed = isToolError || (FAILURE_RE.test(resultText) && !/0 failed/i.test(resultText));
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
                  turn: currentTurn,
                  command,
                  exitCode: 1,
                  summary: failMatch?.[1] ? `Code broke (${failMatch[1]} failed)` : 'Code broke',
                  detail: toPlainError(resultText),
                  rawError: truncate(resultText || 'Test command failed', 600),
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
                    turn: currentTurn,
                    summary: 'Overheating...',
                    detail: `Hit ${consecutiveFails} failures in a row — pushing hard to recover.`,
                    reasoningEffort: 'max',
                    cumulativeCostUsd: stats.totalCostUsd,
                    cumulativeTokens: stats.totalTokens,
                    severity: 'warning',
                  });
                }
              } else if (PASS_RE.test(resultText) || status === 'success' || !isToolError) {
                const heavyRecovery = consecutiveFails >= 2 || hadOverheatInStreak || hadPanicInSession;
                stats.testsPassed += 1;
                consecutiveFails = 0;
                hadOverheatInStreak = false;
                lastTestPassStep = stepSequence;
                const passMatch = resultText.match(/(\d+)\s+passed/i);
                pushEvent({
                  type: 'TEST_PASS',
                  timestamp: lastTimestampMs + 250,
                  turn: currentTurn,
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
                    turn: currentTurn,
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
              continue;
            }
            if (isTestOrBuild && msgType === 'PLANNER_RESPONSE') {
              pendingAgyTestCommand = command;
              continue;
            }
          } else {
            const mcpExplicitName =
              toolName === 'call_mcp_tool'
                ? [asString(args.ServerName), asString(args.ToolName)].filter(Boolean).join(':') ||
                  'mcp'
                : formatMcpName(toolName);
            stats.commandsRun += 1;
            pushEvent({
              type: 'MCP_CALL',
              timestamp: lastTimestampMs,
              turn: currentTurn,
              toolName: mcpExplicitName,
              reasoningEffort: currentEffort,
              decision: stepDecision,
              summary: 'Using MCP tool',
              detail: `Called ${mcpExplicitName}`,
              cumulativeCostUsd: stats.totalCostUsd,
              cumulativeTokens: stats.totalTokens,
              severity: 'info',
            });
          }

          if (isToolError) {
            stats.errors += 1;
            stats.retries += 1;
            consecutiveFails += 1;
            lastFailTs = lastTimestampMs;
            lastErrorStep = stepSequence;
            currentEffort = estimateReasoningEffort(0, 0, consecutiveFails);
            pushEvent({
              type: 'ERROR',
              timestamp: lastTimestampMs + 250,
              turn: currentTurn,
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
        }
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

    const resolvedId = sessionId || `gemini-${startTimestampMs}`;
    const resolvedProject = options.projectName?.trim() || (cwd ? shortBaseName(cwd) : 'gemini-workspace');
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
      agent: isAntigravity ? 'Antigravity' : this.displayName,
      model: primaryModel,
      modelsUsed,
      mascotId: 'antigravity',
      agentLabel: isAntigravity ? 'ANTIGRAVITY' : 'GEMINI CLI',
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

export const geminiParser = new GeminiParser();
