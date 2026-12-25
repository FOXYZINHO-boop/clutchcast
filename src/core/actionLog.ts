import type { AgentEvent, AgentEventType } from './types.js';

export interface ActionLogEntry {
  id: string;
  /** Latest event in the consecutive run */
  event: AgentEvent;
  /** Plain English label (without ×N suffix) */
  label: string;
  /** Number of consecutive identical actions grouped (>= 1) */
  count: number;
  /** Latest event's offsetMs (clicking seeks here) */
  offsetMs: number;
  /** All grouped event ids (for active highlight matching) */
  eventIds: string[];
}

const MIN_DISPLAYABLE_BURN_USD = 0.05;
const MIN_TOKEN_UPDATE_CALLOUT_USD = 0.2;
const BURN_COOLDOWN_NON_TOKEN_EVENTS = 6;
const BURN_COOLDOWN_MS = 5_000;

/** Dramatic events that must NEVER be collapsed/grouped in the Action Log */
const NON_GROUPABLE_TYPES = new Set<AgentEventType>([
  'ERROR',
  'TEST_FAIL',
  'TEST_PASS',
  'BIG_BUILD_WIN',
  'PANIC_DELETE',
  'OVERHEAT',
  'SUBAGENT_SPAWN',
  'SUBAGENT_RETURN',
  'HIGHLIGHT',
  'SESSION_START',
  'SESSION_END',
  'TOKEN_UPDATE',
  'USER_PROMPT',
]);

function titleCaseRole(role?: string): string {
  if (!role) return 'Helper';
  const cleaned = role.replace(/[^a-zA-Z0-9 ]/g, '').trim();
  if (!cleaned) return 'Helper';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

function hasTechnicalErrorNoise(text: string): boolean {
  return (
    /\bTS\d{3,5}\b/i.test(text) ||
    /\b(TypeError|SyntaxError|ReferenceError|RangeError|ENOENT|EACCES)\b/i.test(text) ||
    /at\s+\S+\s*\([^)]+:\d+:\d+\)/.test(text) ||
    /^HIGHLIGHT\s*\/\//i.test(text) ||
    /error\s+TS/i.test(text)
  );
}

/**
 * Guarantee plain, jargon-free English labels in the Action Log & Video Export.
 * Never outputs raw compiler errors (e.g. TS2345...) or `Burning money ($0.00)`.
 */
export function formatActionLogLabel(ev: AgentEvent): string {
  const raw = (ev.summary ?? '').trim();

  switch (ev.type) {
    case 'SESSION_START':
      return 'Match started';
    case 'FILE_READ':
      return 'Reading file';
    case 'FILE_EDIT':
      if (ev.diff && ev.diff.added > 0) {
        return `Writing code (+${ev.diff.added})`;
      }
      return 'Writing code';
    case 'FILE_CREATE':
      if (ev.diff && ev.diff.added > 0) {
        return `Created file (+${ev.diff.added})`;
      }
      return 'Created file';
    case 'FILE_DELETE':
      return 'Removed file';
    case 'PANIC_DELETE':
      return 'Panic rollback!';
    case 'WEB_SEARCH':
      return 'Searching web';
    case 'MCP_CALL':
      return 'Using MCP tool';
    case 'SUBAGENT_SPAWN':
      return `Summoned helper (${titleCaseRole(ev.subagentRole)})`;
    case 'SUBAGENT_WORK':
      return `Helper working (${titleCaseRole(ev.subagentRole)})`;
    case 'SUBAGENT_RETURN':
      return `Helper finished (${titleCaseRole(ev.subagentRole)})`;
    case 'OVERHEAT':
      return 'Overheating...';
    case 'COMMAND_RUN':
      if (/test|vitest|jest|pytest|check|lint|build/i.test(`${ev.command ?? ''} ${raw}`)) {
        return 'Running tests';
      }
      return 'Running command';
    case 'TEST_PASS':
      return 'Tests passed!';
    case 'BIG_BUILD_WIN':
      return 'Big build passed!';
    case 'TEST_FAIL': {
      const failMatch =
        raw.match(/(\d+)\s+(?:tests?\s+)?fail/i) ??
        ev.detail?.match(/(\d+)\s+(?:tests?\s+)?fail/i);
      if (failMatch?.[1]) {
        return `Code broke (${failMatch[1]} failed)`;
      }
      return 'Code broke (tests failed)';
    }
    case 'ERROR':
      return 'Hit an error';
    case 'USER_PROMPT': {
      const idx = ev.promptIndex ?? (ev.isFollowUp ? 2 : 1);
      return idx <= 1 ? 'Prompt #1' : `Follow-up #${idx}`;
    }
    case 'TOKEN_UPDATE':
      if (ev.costUsd !== undefined && ev.costUsd >= MIN_DISPLAYABLE_BURN_USD) {
        return `Burning money ($${ev.costUsd.toFixed(2)})`;
      }
      return 'Spending tokens';
    case 'HIGHLIGHT':
      switch (ev.highlight) {
        case 'CLUTCH':
          return 'Clutch save!';
        case 'ONE-SHOT':
          return 'One-shot!';
        case 'LOOP DETECTED':
          return 'Stuck in a loop!';
        case 'TOKEN BURN': {
          const usd =
            ev.costUsd !== undefined && ev.costUsd >= MIN_DISPLAYABLE_BURN_USD
              ? ev.costUsd
              : ev.cumulativeCostUsd !== undefined &&
                  ev.cumulativeCostUsd >= MIN_DISPLAYABLE_BURN_USD
                ? ev.cumulativeCostUsd
                : undefined;
          if (usd !== undefined) {
            return `Burning money ($${usd.toFixed(2)})`;
          }
          return 'Burning money!';
        }
        default:
          return 'Big play!';
      }
    case 'SESSION_END':
      return raw && !hasTechnicalErrorNoise(raw) ? raw : 'Match finished';
    default:
      if (raw && !hasTechnicalErrorNoise(raw)) {
        return raw;
      }
      return 'Agent action';
  }
}

/**
 * Filters micro-noise (THINKING, sub-$0.20 or cooldown-throttled TOKEN_UPDATEs) and
 * groups consecutive repetitive non-dramatic events of the same type + label.
 */
export function groupActionLogEvents(events: AgentEvent[]): ActionLogEntry[] {
  const entries: ActionLogEntry[] = [];
  let nonTokenEventsSinceLastBurn = BURN_COOLDOWN_NON_TOKEN_EVENTS;
  let lastBurnOffsetMs = -Infinity;

  for (const ev of events) {
    // Hide micro-noise THINKING rows from Action Log
    if (ev.type === 'THINKING') {
      continue;
    }

    if (ev.type === 'TOKEN_UPDATE') {
      const usd = ev.costUsd;
      if (usd === undefined || usd < MIN_TOKEN_UPDATE_CALLOUT_USD) {
        continue;
      }
      const timeSinceBurn = ev.offsetMs - lastBurnOffsetMs;
      const cooldownMet =
        lastBurnOffsetMs === -Infinity ||
        nonTokenEventsSinceLastBurn >= BURN_COOLDOWN_NON_TOKEN_EVENTS ||
        (nonTokenEventsSinceLastBurn >= 2 && timeSinceBurn >= BURN_COOLDOWN_MS);

      if (!cooldownMet) {
        continue;
      }

      lastBurnOffsetMs = ev.offsetMs;
      nonTokenEventsSinceLastBurn = 0;
    } else if (ev.type === 'HIGHLIGHT' && ev.highlight === 'TOKEN BURN') {
      lastBurnOffsetMs = ev.offsetMs;
      nonTokenEventsSinceLastBurn = 0;
    } else {
      nonTokenEventsSinceLastBurn += 1;
    }

    const label = formatActionLogLabel(ev);
    const prev = entries[entries.length - 1];

    // Deduplicate back-to-back TOKEN_UPDATE burn + synthetic TOKEN BURN HIGHLIGHT at the same moment
    if (
      prev &&
      prev.event.type === 'TOKEN_UPDATE' &&
      ev.type === 'HIGHLIGHT' &&
      ev.highlight === 'TOKEN BURN' &&
      Math.abs(ev.offsetMs - prev.offsetMs) <= 2_000
    ) {
      entries[entries.length - 1] = {
        id: ev.id,
        event: ev,
        label,
        count: 1,
        offsetMs: ev.offsetMs,
        eventIds: [...prev.eventIds, ev.id],
      };
      continue;
    }

    if (
      prev &&
      !NON_GROUPABLE_TYPES.has(ev.type) &&
      prev.event.type === ev.type &&
      prev.label === label
    ) {
      prev.event = ev;
      prev.offsetMs = ev.offsetMs;
      prev.count += 1;
      prev.eventIds.push(ev.id);
    } else {
      entries.push({
        id: ev.id,
        event: ev,
        label,
        count: 1,
        offsetMs: ev.offsetMs,
        eventIds: [ev.id],
      });
    }
  }

  return entries;
}
