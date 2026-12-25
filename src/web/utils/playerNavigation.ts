import { formatActionLogLabel, type AgentEvent } from '../../core/index.js';

export type ReplayJump = 'error' | 'clutch' | 'subagent' | 'prompt';

const ERROR_TYPES = new Set(['ERROR', 'TEST_FAIL']);
const SUBAGENT_TYPES = new Set(['SUBAGENT_SPAWN', 'SUBAGENT_WORK', 'SUBAGENT_RETURN']);

export function timelineBadge(event: AgentEvent): string | undefined {
  if (event.highlight) return event.highlight;
  if (event.type === 'USER_PROMPT') {
    const idx = event.promptIndex;
    if (idx !== undefined && idx >= 2) return `FOLLOW-UP #${idx}`;
    if (idx === 1) return 'PROMPT #1';
    return 'PROMPT';
  }
  if (ERROR_TYPES.has(event.type)) return 'ERROR';
  if (SUBAGENT_TYPES.has(event.type)) return 'SUBAGENT';
  return undefined;
}

export function findNextReplayEvent(
  events: readonly AgentEvent[],
  offsetMs: number,
  kind: ReplayJump,
): AgentEvent | undefined {
  let first: AgentEvent | undefined;
  for (const event of events) {
    const matches =
      kind === 'error'
        ? ERROR_TYPES.has(event.type)
        : kind === 'subagent'
          ? SUBAGENT_TYPES.has(event.type)
          : kind === 'prompt'
            ? event.type === 'USER_PROMPT'
            : event.highlight === 'CLUTCH';
    if (!matches) continue;
    if (event.offsetMs > offsetMs) return event;
    first ??= event;
  }
  return first;
}

function normalizeSearch(text: string): string {
  return text.toLowerCase().replace(/\\/g, '/').replace(/[_-]+/g, ' ');
}

export function searchReplayEvents(events: readonly AgentEvent[], query: string): AgentEvent[] {
  const terms = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return events.filter((event) => {
    const haystack = normalizeSearch(
      [
        event.filePath,
        event.toolName,
        event.type,
        event.subagentRole,
        timelineBadge(event),
        formatActionLogLabel(event),
      ].join(' '),
    );
    return terms.every((term) => haystack.includes(term));
  });
}

/** Index of the last event at or before the given point on a sorted timeline. */
export function eventIndexAt(events: readonly AgentEvent[], offsetMs: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (events[middle]!.offsetMs <= offsetMs) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function liveEdgeOffset(events: readonly AgentEvent[]): number {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if (event.type !== 'SESSION_END') return event.offsetMs;
  }
  return 0;
}

/**
 * Keep the same moment when smart pacing shifts offsets after a live update.
 * Ignore the provisional end marker, which may have moved as new events arrive.
 */
export function remapReplayOffset(
  previous: readonly AgentEvent[],
  next: readonly AgentEvent[],
  currentMs: number,
  durationMs: number,
): number {
  let fallbackMs = currentMs;
  let index = eventIndexAt(previous, currentMs);
  while (index >= 0) {
    const anchor = previous[index]!;
    if (anchor.type !== 'SESSION_END') {
      const remapped = next.find((event) => event.id === anchor.id);
      if (remapped) fallbackMs = remapped.offsetMs + currentMs - anchor.offsetMs;
      break;
    }
    index -= 1;
  }
  return Math.min(durationMs, Math.max(0, fallbackMs));
}

const MAJOR_SFX_TYPES = new Set<AgentEvent['type']>([
  'TEST_PASS',
  'BIG_BUILD_WIN',
  'TEST_FAIL',
  'ERROR',
  'PANIC_DELETE',
  'OVERHEAT',
  'SUBAGENT_SPAWN',
  'HIGHLIGHT',
  'SESSION_END',
]);


/** Each lane has its own cursor because event IDs are local to a replay. */
export function battleSoundSince(
  events: readonly AgentEvent[],
  previousMs: number,
  currentMs: number,
): AgentEvent | undefined {
  for (let i = eventIndexAt(events, currentMs); i >= 0; i -= 1) {
    const event = events[i]!;
    if (event.offsetMs <= previousMs) break;
    if (MAJOR_SFX_TYPES.has(event.type)) return event;
  }
  return undefined;
}
