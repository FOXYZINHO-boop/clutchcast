import { formatActionLogLabel } from './actionLog.js';
import type {
  AgentEvent,
  MatchReplay,
  MatchSummary,
  ReasoningEffort,
} from './types.js';

export interface FileHotspot {
  filePath: string;
  shortName: string;
  touches: number;
  edits: number;
  reads: number;
  sharePct: number;
}

export interface ToolRankItem {
  name: string;
  count: number;
  kind: 'mcp' | 'command' | 'web' | 'subagent';
}

export interface ActionBreakdownSlice {
  key: 'reading' | 'writing' | 'tools' | 'thinking' | 'fixing';
  label: string;
  count: number;
  pct: number;
  color: string;
}

export interface MostExpensiveTurn {
  turn: number;
  costUsd: number;
  tokens: number;
  offsetMs: number;
  eventId: string;
}

export interface PostMatchStats {
  /** Top 5 touched files */
  hotspots: FileHotspot[];
  /** Top tools, commands, MCPs, web lookups, and subagents */
  topTools: ToolRankItem[];
  /** Reading, Writing Code, Tools & Commands, Thinking, Fixing Errors */
  breakdown: ActionBreakdownSlice[];
  subagentsSummoned: number;
  errorsRecovered: number;
  peakEffort: ReasoningEffort;
  totalCostUsd: number;
  totalTokens: number;
  totalPrompts: number;
  isOneShotPrompt: boolean;
  mostExpensiveTurn: MostExpensiveTurn | null;
}

export interface BeforeAfterComparison {
  kind: 'CLUTCH' | 'LOOP';
  beforeTitle: string;
  beforeDetail: string;
  beforeEventId?: string;
  afterTitle: string;
  afterDetail: string;
  afterEventId?: string;
}

const EFFORT_RANK: Record<ReasoningEffort, number> = {
  low: 0,
  medium: 1,
  high: 2,
  max: 3,
};

function shortNameFromPath(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function titleCaseWord(word?: string): string {
  if (!word) return 'Helper';
  const clean = word.trim();
  if (!clean) return 'Helper';
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function cleanCommandLabel(command?: string): string {
  if (!command) return 'Terminal';
  const trimmed = command.trim();
  if (!trimmed) return 'Terminal';
  const tokens = trimmed.split(/\s+/);
  const first = tokens[0]?.replace(/^.*\//, '') ?? 'Terminal';
  const second = tokens[1];
  if (
    /^(?:npm(?:\.cmd)?|npx(?:\.cmd)?|pnpm|yarn|bun|git|cargo|go|python|pytest|node)$/i.test(
      first,
    ) &&
    second &&
    !second.startsWith('-') &&
    !second.includes('[REDACTED')
  ) {
    return `${first.replace(/\.cmd$/i, '')} ${second}`;
  }
  return first.replace(/\.cmd$/i, '') || 'Terminal';
}

function eventTokenSum(ev: AgentEvent): number {
  if (!ev.tokens) return 0;
  return (
    ev.tokens.input +
    ev.tokens.output +
    (ev.tokens.cacheRead ?? 0) +
    (ev.tokens.cacheWrite ?? 0)
  );
}

/**
 * Shared predicate for Match History's "Hide tiny chats" toggle.
 */
export function isTinyChat(match: MatchSummary): boolean {
  return (
    match.stats.turns <= 1 &&
    match.stats.fileEdits === 0 &&
    match.stats.fileCreates === 0 &&
    match.stats.commandsRun === 0 &&
    match.eventCount <= 5
  );
}

/**
 * Computes end-of-match esports scoreboard statistics for the Post-Match Stats modal.
 */
export function computePostMatchStats(replay: MatchReplay): PostMatchStats {
  const fileMap = new Map<string, { touches: number; edits: number; reads: number }>();
  const toolMap = new Map<string, ToolRankItem>();
  const turnMap = new Map<
    number,
    { costUsd: number; tokens: number; offsetMs: number; eventId: string }
  >();

  let readingCount = 0;
  let writingCount = 0;
  let toolsCount = 0;
  let thinkingCount = 0;
  let fixingCount = 0;

  let subagentsSummoned = 0;
  let pendingErrors = 0;
  let errorsRecovered = 0;
  let peakEffort: ReasoningEffort = 'low';

  const bumpTool = (name: string, kind: ToolRankItem['kind']): void => {
    const key = `${kind}:${name}`;
    const existing = toolMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      toolMap.set(key, { name, count: 1, kind });
    }
  };

  for (const ev of replay.events) {
    // Peak effort tracking
    if (ev.reasoningEffort && EFFORT_RANK[ev.reasoningEffort] > EFFORT_RANK[peakEffort]) {
      peakEffort = ev.reasoningEffort;
    }

    // File hotspots
    if (
      ev.filePath &&
      (ev.type === 'FILE_READ' ||
        ev.type === 'FILE_EDIT' ||
        ev.type === 'FILE_CREATE' ||
        ev.type === 'FILE_DELETE' ||
        ev.type === 'PANIC_DELETE' ||
        ev.type === 'SUBAGENT_WORK')
    ) {
      const entry = fileMap.get(ev.filePath) ?? { touches: 0, edits: 0, reads: 0 };
      entry.touches += 1;
      if (
        ev.type === 'FILE_EDIT' ||
        ev.type === 'FILE_CREATE' ||
        ev.type === 'FILE_DELETE' ||
        ev.type === 'PANIC_DELETE'
      ) {
        entry.edits += 1;
      } else {
        entry.reads += 1;
      }
      fileMap.set(ev.filePath, entry);
    }

    // Action breakdown & tool ranking
    switch (ev.type) {
      case 'FILE_READ':
        readingCount += 1;
        break;
      case 'WEB_SEARCH':
        readingCount += 1;
        bumpTool(ev.toolName || 'Web Search', 'web');
        break;
      case 'FILE_EDIT':
      case 'FILE_CREATE':
      case 'FILE_DELETE':
        writingCount += 1;
        break;
      case 'COMMAND_RUN':
        toolsCount += 1;
        bumpTool(cleanCommandLabel(ev.command), 'command');
        break;
      case 'MCP_CALL':
        toolsCount += 1;
        bumpTool(ev.toolName || 'MCP Tool', 'mcp');
        break;
      case 'SUBAGENT_SPAWN':
        subagentsSummoned += 1;
        toolsCount += 1;
        bumpTool(`Helper (${titleCaseWord(ev.subagentRole)})`, 'subagent');
        break;
      case 'SUBAGENT_WORK':
      case 'SUBAGENT_RETURN':
        toolsCount += 1;
        break;
      case 'THINKING':
      case 'OVERHEAT':
        thinkingCount += 1;
        break;
      case 'TEST_FAIL':
      case 'ERROR':
        fixingCount += 1;
        pendingErrors += 1;
        break;
      case 'PANIC_DELETE':
        fixingCount += 1;
        break;
      case 'TEST_PASS':
      case 'BIG_BUILD_WIN':
        fixingCount += 1;
        if (pendingErrors > 0) {
          errorsRecovered += pendingErrors;
          pendingErrors = 0;
        }
        break;
      default:
        break;
    }

    // Per-turn cost & token attribution (exclude synthetic HIGHLIGHT markers to avoid double-count)
    if (ev.type !== 'HIGHLIGHT') {
      const evCost = ev.costUsd ?? 0;
      const evTokens = eventTokenSum(ev);
      if (evCost > 0 || evTokens > 0) {
        const turnNum = Math.max(1, ev.turn);
        const existing = turnMap.get(turnNum);
        if (existing) {
          existing.costUsd = Math.round((existing.costUsd + evCost) * 1_000_000) / 1_000_000;
          existing.tokens += evTokens;
        } else {
          turnMap.set(turnNum, {
            costUsd: evCost,
            tokens: evTokens,
            offsetMs: ev.offsetMs,
            eventId: ev.id,
          });
        }
      }
    }
  }

  // If the match ended in a clean VICTORY, count recovered mid-match errors
  if (replay.outcome === 'VICTORY' && pendingErrors > 0) {
    errorsRecovered += pendingErrors;
  }

  // Hotspots top 5
  const totalFileTouches = Array.from(fileMap.values()).reduce((sum, v) => sum + v.touches, 0);
  const hotspots: FileHotspot[] = Array.from(fileMap.entries())
    .sort((a, b) => {
      if (b[1].touches !== a[1].touches) return b[1].touches - a[1].touches;
      if (b[1].edits !== a[1].edits) return b[1].edits - a[1].edits;
      return a[0].localeCompare(b[0]);
    })
    .slice(0, 5)
    .map(([filePath, counts]) => ({
      filePath,
      shortName: shortNameFromPath(filePath),
      touches: counts.touches,
      edits: counts.edits,
      reads: counts.reads,
      sharePct:
        totalFileTouches > 0 ? Math.round((counts.touches / totalFileTouches) * 100) : 0,
    }));

  // Top tools (up to 6)
  const topTools = Array.from(toolMap.values())
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 6);

  // Action breakdown
  const rawBreakdown: Array<Omit<ActionBreakdownSlice, 'pct'>> = [
    { key: 'reading', label: 'Reading', count: readingCount, color: '#00F0FF' },
    { key: 'writing', label: 'Writing Code', count: writingCount, color: '#10B981' },
    { key: 'tools', label: 'Tools & Commands', count: toolsCount, color: '#A78BFA' },
    { key: 'thinking', label: 'Thinking', count: thinkingCount, color: '#F59E0B' },
    { key: 'fixing', label: 'Fixing Errors', count: fixingCount, color: '#FF3B5C' },
  ];
  const totalActions = rawBreakdown.reduce((sum, s) => sum + s.count, 0);
  const breakdown: ActionBreakdownSlice[] = rawBreakdown.map((slice) => ({
    ...slice,
    pct: totalActions > 0 ? Math.round((slice.count / totalActions) * 100) : 0,
  }));

  // Most expensive turn
  let mostExpensiveTurn: MostExpensiveTurn | null = null;
  for (const [turn, info] of turnMap.entries()) {
    if (
      !mostExpensiveTurn ||
      info.costUsd > mostExpensiveTurn.costUsd ||
      (info.costUsd === mostExpensiveTurn.costUsd && info.tokens > mostExpensiveTurn.tokens)
    ) {
      mostExpensiveTurn = {
        turn,
        costUsd: info.costUsd,
        tokens: info.tokens,
        offsetMs: info.offsetMs,
        eventId: info.eventId,
      };
    }
  }

  const promptEventsCount = replay.events.filter((e) => e.type === 'USER_PROMPT').length;
  const totalPrompts =
    replay.totalPrompts ?? replay.stats.totalPrompts ?? promptEventsCount;
  const isOneShotPrompt = replay.outcome === 'VICTORY' && totalPrompts === 1;

  return {
    hotspots,
    topTools,
    breakdown,
    subagentsSummoned,
    errorsRecovered,
    peakEffort,
    totalCostUsd: replay.stats.totalCostUsd,
    totalTokens: replay.stats.totalTokens,
    totalPrompts,
    isOneShotPrompt,
    mostExpensiveTurn,
  };
}

function describeEventForInspector(ev: AgentEvent, sanitized?: boolean): string {
  const label = formatActionLogLabel(ev);
  const filePart = ev.filePath ? ` (${shortNameFromPath(ev.filePath)})` : '';
  if (ev.type === 'FILE_EDIT' && ev.diff) {
    return `${label}${filePart}: +${ev.diff.added} / -${ev.diff.removed} lines`;
  }
  if (ev.type === 'FILE_CREATE' && ev.diff) {
    return `${label}${filePart}: +${ev.diff.added} lines`;
  }
  if (ev.decision && !sanitized) {
    return ev.decision;
  }
  if (ev.detail) {
    return ev.detail;
  }
  return `${label}${filePart}`;
}

/**
 * Extracts a BEFORE vs. AFTER narrative comparison for CLUTCH and LOOP plays
 * in the Play Inspector ("Play X-Ray") drawer.
 */
export function extractBeforeAfterContext(
  replay: MatchReplay,
  targetEvent: AgentEvent,
): BeforeAfterComparison | null {
  const events = replay.events;
  const targetIdx = events.findIndex((e) => e.id === targetEvent.id);
  const pivotIdx =
    targetIdx >= 0
      ? targetIdx
      : events.findIndex((e) => e.offsetMs >= targetEvent.offsetMs);
  const idx = pivotIdx >= 0 ? pivotIdx : events.length - 1;

  const isLoopTarget =
    (targetEvent.type === 'HIGHLIGHT' && targetEvent.highlight === 'LOOP DETECTED') ||
    targetEvent.type === 'OVERHEAT';

  if (isLoopTarget) {
    // BEFORE: find the repeated failure or repeated edit leading into the loop
    let loopEvent: AgentEvent | undefined;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (!ev) continue;
      if (ev.type === 'TEST_FAIL' || ev.type === 'ERROR' || ev.type === 'FILE_EDIT') {
        loopEvent = ev;
        break;
      }
    }

    // AFTER: find the breakthrough edit on a new file or passing verification after the loop
    const loopFile = loopEvent?.filePath;
    let breakthrough: AgentEvent | undefined;
    for (let i = idx + 1; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev) continue;
      if (
        ev.type === 'BIG_BUILD_WIN' ||
        ev.type === 'TEST_PASS' ||
        ev.type === 'FILE_CREATE' ||
        (ev.type === 'FILE_EDIT' && ev.filePath && ev.filePath !== loopFile)
      ) {
        breakthrough = ev;
        break;
      }
    }

    const beforeEv = loopEvent ?? targetEvent;
    return {
      kind: 'LOOP',
      beforeTitle: 'Stuck in a loop',
      beforeDetail: describeEventForInspector(beforeEv, replay.sanitized),
      beforeEventId: beforeEv.id,
      afterTitle: breakthrough ? 'How the loop was broken' : 'Loop stayed unresolved',
      afterDetail: breakthrough
        ? describeEventForInspector(breakthrough, replay.sanitized)
        : 'Session ended without breaking out of the repeated failure cycle.',
      afterEventId: breakthrough?.id,
    };
  }

  const isClutchTarget =
    (targetEvent.type === 'HIGHLIGHT' && targetEvent.highlight === 'CLUTCH') ||
    targetEvent.type === 'BIG_BUILD_WIN' ||
    targetEvent.type === 'TEST_PASS';

  if (isClutchTarget) {
    // Find most recent failure / panic before target
    let lastFailureIdx = -1;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const ev = events[i];
      if (!ev) continue;
      if (ev.type === 'TEST_FAIL' || ev.type === 'ERROR' || ev.type === 'PANIC_DELETE') {
        lastFailureIdx = i;
        break;
      }
    }

    // If there was no prior failure, this wasn't a clutch recovery (e.g. a clean one-shot TEST_PASS)
    if (lastFailureIdx < 0) {
      if (targetEvent.type !== 'HIGHLIGHT') {
        return null;
      }
    }

    const beforeEv = lastFailureIdx >= 0 ? events[lastFailureIdx] : undefined;

    // Find the decisive fix edit between failure and recovery (or target event itself)
    let fixEv: AgentEvent | undefined;
    const searchStart = Math.max(0, lastFailureIdx + 1);
    for (let i = idx; i >= searchStart; i -= 1) {
      const ev = events[i];
      if (!ev) continue;
      if (ev.type === 'FILE_EDIT' || ev.type === 'FILE_CREATE') {
        fixEv = ev;
        break;
      }
    }

    const afterEv =
      fixEv ??
      (targetEvent.type === 'HIGHLIGHT'
        ? events.slice(0, idx).reverse().find((e) => e.type === 'BIG_BUILD_WIN' || e.type === 'TEST_PASS') ??
          targetEvent
        : targetEvent);

    return {
      kind: 'CLUTCH',
      beforeTitle: 'What broke before the save',
      beforeDetail: beforeEv
        ? describeEventForInspector(beforeEv, replay.sanitized)
        : 'Hit consecutive errors before turning the match around.',
      beforeEventId: beforeEv?.id,
      afterTitle: 'The clutch fix',
      afterDetail: describeEventForInspector(afterEv, replay.sanitized),
      afterEventId: afterEv.id,
    };
  }

  return null;
}
