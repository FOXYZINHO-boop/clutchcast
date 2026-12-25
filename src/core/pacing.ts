import type { AgentEvent, AgentEventType, HighlightMoment, MatchReplay } from './types.js';

export type TimelineMode = 'full' | 'highlights';

export interface PacingOptions {
  /** Compress long idle gaps and dynamically scale dense sessions (default true) */
  smartPacing?: boolean;
  /** Full session or curated high-impact highlight cut (default 'full') */
  mode?: TimelineMode;
  /** Maximum idle gap between consecutive events when smart pacing is active (default 1300ms) */
  maxIdleGapMs?: number;
  /** Minimum breathing gap between normal consecutive events (default 250ms) */
  minGapMs?: number;
  /** Target max duration for dense full sessions (default 90_000ms) */
  targetMaxDurationMs?: number;
  /** Target max duration for Highlight Mode (default 28_000ms) */
  highlightTargetMaxMs?: number;
}

export interface PacedTimeline {
  /** Shallow copy of MatchReplay with remapped event/highlight timestamps and durationMs */
  replay: MatchReplay;
  /** Original replay.durationMs */
  realDurationMs: number;
  /** New replay.durationMs after pacing/filtering */
  pacedDurationMs: number;
  smartPacing: boolean;
  mode: TimelineMode;
  /** True when pacedDurationMs < realDurationMs - 500 */
  isCompressed: boolean;
  keptEventCount: number;
  totalEventCount: number;
}

const DEFAULT_MAX_IDLE_GAP_MS = 1_300;
const DEFAULT_MIN_GAP_MS = 250;
const DEFAULT_TARGET_MAX_DURATION_MS = 90_000;
const DEFAULT_HIGHLIGHT_TARGET_MAX_MS = 28_000;
const NATURAL_SHORT_SPAN_MS = 45_000;
const NATURAL_SHORT_MAX_GAP_MS = 3_000;
const CLIP_PRE_ROLL_MS = 4_000;
const CLIP_POST_ROLL_MS = 5_000;

const HIGH_IMPACT_TYPES = new Set<AgentEventType>([
  'ERROR',
  'TEST_FAIL',
  'PANIC_DELETE',
  'OVERHEAT',
  'SUBAGENT_SPAWN',
  'SUBAGENT_RETURN',
  'BIG_BUILD_WIN',
  'USER_PROMPT',
  'SESSION_END',
  'HIGHLIGHT',
]);

/**
 * Formats a duration in milliseconds into a compact human-readable label
 * (e.g. "45h", "2h 15m", "14m", "42s").
 */
export function formatCompactDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0s';
  const totalSec = Math.max(1, Math.round(ms / 1_000));

  if (totalSec < 60) {
    return `${totalSec}s`;
  }

  if (totalSec < 3_600) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins >= 10 || secs === 0) {
      return `${mins}m`;
    }
    return `${mins}m ${secs}s`;
  }

  const hours = Math.floor(totalSec / 3_600);
  const mins = Math.floor((totalSec % 3_600) / 60);
  if (hours >= 10 || mins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${mins}m`;
}

function selectHighlightEvents(sortedEvents: AgentEvent[]): AgentEvent[] {
  if (sortedEvents.length <= 4) {
    return sortedEvents;
  }

  const keptIndices = new Set<number>();
  let hasDramaticMoment = false;

  if (sortedEvents[0]?.type === 'SESSION_START') {
    keptIndices.add(0);
  }

  for (let i = 0; i < sortedEvents.length; i += 1) {
    const ev = sortedEvents[i];
    if (!ev) continue;
    if (HIGH_IMPACT_TYPES.has(ev.type)) {
      if (ev.type !== 'SESSION_END' && ev.type !== 'USER_PROMPT') {
        hasDramaticMoment = true;
      }
      keptIndices.add(i);
      if (i > 0) keptIndices.add(i - 1);
      if (i + 1 < sortedEvents.length) keptIndices.add(i + 1);
    }
  }

  // Fallback for quiet sessions with no dramatic events other than SESSION_END:
  // keep a compact representative sample so Highlight Mode is never empty.
  if (!hasDramaticMoment) {
    const nonMicroIndices: number[] = [];
    for (let i = 0; i < sortedEvents.length; i += 1) {
      const ev = sortedEvents[i];
      if (!ev) continue;
      if (
        ev.type === 'SESSION_START' ||
        ev.type === 'SESSION_END' ||
        ev.type === 'TEST_PASS'
      ) {
        keptIndices.add(i);
      } else if (ev.type !== 'TOKEN_UPDATE' && ev.type !== 'THINKING') {
        nonMicroIndices.push(i);
      }
    }

    const samplePool =
      nonMicroIndices.length > 0
        ? nonMicroIndices
        : sortedEvents.map((_, idx) => idx);
    const maxSamples = 12;
    if (samplePool.length <= maxSamples) {
      for (const idx of samplePool) keptIndices.add(idx);
    } else {
      const step = (samplePool.length - 1) / (maxSamples - 1);
      for (let s = 0; s < maxSamples; s += 1) {
        const idx = samplePool[Math.round(s * step)];
        if (idx !== undefined) keptIndices.add(idx);
      }
    }
  }

  return sortedEvents.filter((_, idx) => keptIndices.has(idx));
}

function interpolateOffset(
  realOffsetMs: number,
  anchors: Array<{ real: number; paced: number }>,
  pacedDurationMs: number,
): number {
  if (anchors.length === 0) {
    return Math.max(0, Math.min(pacedDurationMs, realOffsetMs));
  }
  const first = anchors[0]!;
  const last = anchors[anchors.length - 1]!;
  if (realOffsetMs <= first.real) return first.paced;
  if (realOffsetMs >= last.real) return last.paced;

  let lo = 0;
  let hi = anchors.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid]!.real <= realOffsetMs) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = anchors[lo]!;
  const b = anchors[hi]!;
  const span = b.real - a.real;
  if (span <= 0) return a.paced;
  const ratio = (realOffsetMs - a.real) / span;
  return Math.round(a.paced + (b.paced - a.paced) * ratio);
}

/**
 * Pure, deterministic playback timeline normalizer.
 * Never mutates the original MatchReplay, its events, or its highlights.
 */
export function buildPlaybackTimeline(
  replay: MatchReplay,
  options: PacingOptions = {},
): PacedTimeline {
  const smartPacing = options.smartPacing ?? true;
  const mode: TimelineMode = options.mode ?? 'full';
  const maxIdleGapMs = Math.max(100, options.maxIdleGapMs ?? DEFAULT_MAX_IDLE_GAP_MS);
  const minGapMs = Math.max(10, Math.min(maxIdleGapMs, options.minGapMs ?? DEFAULT_MIN_GAP_MS));
  const targetMaxDurationMs = Math.max(
    5_000,
    options.targetMaxDurationMs ?? DEFAULT_TARGET_MAX_DURATION_MS,
  );
  const highlightTargetMaxMs = Math.max(
    5_000,
    options.highlightTargetMaxMs ?? DEFAULT_HIGHLIGHT_TARGET_MAX_MS,
  );

  const realDurationMs = Math.max(0, replay.durationMs);
  const sortedEvents = [...replay.events].sort((a, b) => a.offsetMs - b.offsetMs);
  const totalEventCount = sortedEvents.length;

  const keptSourceEvents =
    mode === 'highlights' ? selectHighlightEvents(sortedEvents) : sortedEvents;
  const keptEventCount = keptSourceEvents.length;

  if (keptEventCount === 0) {
    return {
      replay: {
        ...replay,
        events: [],
        highlights: replay.highlights.map((h) => ({ ...h })),
      },
      realDurationMs,
      pacedDurationMs: realDurationMs,
      smartPacing,
      mode,
      isCompressed: false,
      keptEventCount: 0,
      totalEventCount,
    };
  }

  // Raw passthrough when smartPacing is explicitly disabled in full mode
  if (mode === 'full' && !smartPacing) {
    return {
      replay: {
        ...replay,
        events: keptSourceEvents.map((ev) => ({ ...ev })),
        highlights: replay.highlights.map((h) => ({ ...h })),
      },
      realDurationMs,
      pacedDurationMs: realDurationMs,
      smartPacing,
      mode,
      isCompressed: false,
      keptEventCount,
      totalEventCount,
    };
  }

  // Compute raw deltas and check if this is already a naturally paced short session (e.g. demos)
  const rawDeltas: number[] = [];
  let maxRawGap = 0;
  for (let i = 1; i < keptSourceEvents.length; i += 1) {
    const delta = Math.max(
      0,
      keptSourceEvents[i]!.offsetMs - keptSourceEvents[i - 1]!.offsetMs,
    );
    rawDeltas.push(delta);
    if (delta > maxRawGap) maxRawGap = delta;
  }

  const lastSourceOffset = keptSourceEvents[keptSourceEvents.length - 1]!.offsetMs;
  const rawTail = Math.max(0, realDurationMs - lastSourceOffset);
  if (rawTail > maxRawGap) maxRawGap = rawTail;

  const isNaturallyPacedShortDemo =
    mode === 'full' &&
    options.maxIdleGapMs === undefined &&
    realDurationMs <= Math.min(NATURAL_SHORT_SPAN_MS, targetMaxDurationMs) &&
    maxRawGap <= Math.max(maxIdleGapMs, NATURAL_SHORT_MAX_GAP_MS);

  if (isNaturallyPacedShortDemo) {
    return {
      replay: {
        ...replay,
        events: keptSourceEvents.map((ev) => ({ ...ev })),
        highlights: replay.highlights.map((h) => ({ ...h })),
      },
      realDurationMs,
      pacedDurationMs: realDurationMs,
      smartPacing,
      mode,
      isCompressed: false,
      keptEventCount,
      totalEventCount,
    };
  }

  // First pass: compress idle gaps above maxIdleGapMs while preserving breathing room
  const cappedDeltas: number[] = [];
  let cappedSum = 0;

  for (let i = 1; i < keptSourceEvents.length; i += 1) {
    const rawDelta = rawDeltas[i - 1] ?? 0;
    const ev = keptSourceEvents[i]!;
    let delta: number;

    if (ev.type === 'HIGHLIGHT' && rawDelta <= 50) {
      // Keep synthetic highlight markers pinned right next to their anchor event
      delta = Math.max(10, rawDelta);
    } else if (rawDelta > maxIdleGapMs) {
      delta = maxIdleGapMs;
    } else if (rawDelta < minGapMs) {
      delta = minGapMs;
    } else {
      delta = rawDelta;
    }

    cappedDeltas.push(delta);
    cappedSum += delta;
  }

  const lastIsEnd = keptSourceEvents[keptSourceEvents.length - 1]?.type === 'SESSION_END';
  const cappedTail = lastIsEnd ? 0 : Math.min(maxIdleGapMs, Math.max(600, Math.min(rawTail, 1_500)));
  const cappedTotal = cappedSum + cappedTail;

  const capTarget = mode === 'highlights' ? highlightTargetMaxMs : targetMaxDurationMs;
  const scale = cappedTotal > capTarget && cappedTotal > 0 ? capTarget / cappedTotal : 1;

  // Second pass: assign strictly monotonic paced offsets
  const remappedEvents: AgentEvent[] = [];
  const anchors: Array<{ real: number; paced: number }> = [];
  const eventIdToOffset = new Map<string, number>();

  const firstSource = keptSourceEvents[0]!;
  const firstOffset = firstSource.type === 'SESSION_START' ? 0 : Math.min(firstSource.offsetMs, minGapMs);
  remappedEvents.push({
    ...firstSource,
    offsetMs: firstOffset,
  });
  anchors.push({ real: firstSource.offsetMs, paced: firstOffset });
  eventIdToOffset.set(firstSource.id, firstOffset);

  let accMs = firstOffset;
  let prevOffset = firstOffset;

  for (let i = 1; i < keptSourceEvents.length; i += 1) {
    const ev = keptSourceEvents[i]!;
    const scaledDelta = (cappedDeltas[i - 1] ?? minGapMs) * scale;
    accMs += scaledDelta;
    const nextOffset = Math.max(prevOffset + 1, Math.round(accMs));
    prevOffset = nextOffset;

    remappedEvents.push({
      ...ev,
      offsetMs: nextOffset,
    });
    anchors.push({ real: ev.offsetMs, paced: nextOffset });
    eventIdToOffset.set(ev.id, nextOffset);
  }

  const scaledTail = Math.round(cappedTail * scale);
  const pacedDurationMs = Math.max(prevOffset + scaledTail, prevOffset > 0 ? prevOffset : 1_000);

  // Remap highlights and clip windows onto the paced timeline
  const remappedHighlights: HighlightMoment[] = replay.highlights.map((hl) => {
    const mappedOffset =
      eventIdToOffset.get(hl.eventId) ??
      eventIdToOffset.get(hl.id) ??
      interpolateOffset(hl.offsetMs, anchors, pacedDurationMs);

    const clipStartMs = Math.max(0, mappedOffset - CLIP_PRE_ROLL_MS);
    const clipEndMs = Math.min(
      pacedDurationMs,
      Math.max(mappedOffset + Math.min(1_000, pacedDurationMs - mappedOffset), mappedOffset + CLIP_POST_ROLL_MS),
    );

    return {
      ...hl,
      offsetMs: mappedOffset,
      clipStartMs,
      clipEndMs: Math.max(clipStartMs, clipEndMs),
    };
  });

  const pacedReplay: MatchReplay = {
    ...replay,
    durationMs: pacedDurationMs,
    events: remappedEvents,
    highlights: remappedHighlights,
  };

  return {
    replay: pacedReplay,
    realDurationMs,
    pacedDurationMs,
    smartPacing,
    mode,
    isCompressed: pacedDurationMs < realDurationMs - 500,
    keptEventCount,
    totalEventCount,
  };
}
