import type {
  AgentEvent,
  HighlightBadgeType,
  HighlightMoment,
  MatchOutcome,
  MatchStats,
} from './types.js';

export interface HighlightConfig {
  /** Max turns allowed for ONE-SHOT badge */
  oneShotMaxTurns: number;
  /** Session total cost threshold (USD) for TOKEN BURN */
  tokenBurnSessionUsd: number;
  /** Rolling window duration (ms) for sudden token spikes */
  tokenBurnWindowMs: number;
  /** Token spend inside rolling window that triggers TOKEN BURN */
  tokenBurnWindowTokens: number;
  /** Cost spend inside rolling window that triggers TOKEN BURN */
  tokenBurnWindowUsd: number;
  /** Strict minimum real USD floor required before TOKEN BURN can ever trigger (default 0.05) */
  tokenBurnMinUsd: number;
  /** Minimum events between repeated TOKEN BURN checks */
  tokenBurnCooldownEvents: number;
  /** Minimum additional USD spend before another burn trigger */
  tokenBurnCooldownUsd: number;
  /** Minimum consecutive same-file edits or repeated errors for LOOP DETECTED */
  loopRepeatThreshold: number;
  /** Minimum consecutive failures before recovery to trigger CLUTCH */
  clutchMinFailStreak: number;
  /** Padding before a highlight moment for auto-clip (ms) */
  clipPreRollMs: number;
  /** Padding after a highlight moment for auto-clip (ms) */
  clipPostRollMs: number;
}

export const DEFAULT_HIGHLIGHT_CONFIG: HighlightConfig = {
  oneShotMaxTurns: 8,
  tokenBurnSessionUsd: 1.5,
  tokenBurnWindowMs: 90_000,
  tokenBurnWindowTokens: 80_000,
  tokenBurnWindowUsd: 0.75,
  tokenBurnMinUsd: 0.05,
  tokenBurnCooldownEvents: 12,
  tokenBurnCooldownUsd: 0.5,
  loopRepeatThreshold: 3,
  clutchMinFailStreak: 2,
  clipPreRollMs: 4_000,
  clipPostRollMs: 5_000,
};

export interface HighlightDetectionInput {
  events: AgentEvent[];
  stats: MatchStats;
  outcome: MatchOutcome;
  durationMs: number;
}

export interface DetectedHighlightMoment extends HighlightMoment {
  /** Positive USD spike cost recorded for TOKEN BURN highlights (>= tokenBurnMinUsd) */
  costUsd?: number;
}

export interface HighlightDetectionResult {
  badges: HighlightBadgeType[];
  highlights: DetectedHighlightMoment[];
}

export function formatHighlightLabel(badge: HighlightBadgeType): string {
  switch (badge) {
    case 'CLUTCH':
      return 'CLUTCH SAVE!';
    case 'TOKEN BURN':
      return 'TOKEN BURN!';
    case 'LOOP DETECTED':
      return 'LOOP DETECTED!';
    case 'ONE-SHOT':
      return 'ONE-SHOT!';
  }
}

function clampClipWindow(
  offsetMs: number,
  durationMs: number,
  preRollMs: number,
  postRollMs: number,
): { clipStartMs: number; clipEndMs: number } {
  const safeDuration = Math.max(durationMs, offsetMs + 1_000);
  const clipStartMs = Math.max(0, offsetMs - preRollMs);
  const clipEndMs = Math.min(safeDuration, offsetMs + postRollMs);
  return { clipStartMs, clipEndMs };
}

function normalizeErrorKey(event: AgentEvent): string {
  const base = (event.rawError ?? event.detail ?? event.summary)
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  return base.slice(0, 64) || event.type;
}

/**
 * Deterministic highlight detector for ClutchCast:
 * - ONE-SHOT
 * - TOKEN BURN (strict positive USD floor + cooldown)
 * - LOOP DETECTED
 * - CLUTCH
 */
export function detectHighlights(
  input: HighlightDetectionInput,
  partialConfig: Partial<HighlightConfig> = {},
): HighlightDetectionResult {
  const cfg: HighlightConfig = { ...DEFAULT_HIGHLIGHT_CONFIG, ...partialConfig };
  const { events, stats, outcome, durationMs } = input;

  const highlights: DetectedHighlightMoment[] = [];
  const badges = new Set<HighlightBadgeType>();

  const addHighlight = (
    badge: HighlightBadgeType,
    event: AgentEvent,
    title: string,
    description: string,
    costUsd?: number,
  ): void => {
    if (badges.has(badge)) return;
    badges.add(badge);
    const { clipStartMs, clipEndMs } = clampClipWindow(
      event.offsetMs,
      durationMs,
      cfg.clipPreRollMs,
      cfg.clipPostRollMs,
    );
    highlights.push({
      id: `hl-${badge.toLowerCase().replace(/\s+/g, '-')}-${event.id}`,
      badge,
      offsetMs: event.offsetMs,
      eventId: event.id,
      title,
      description,
      clipStartMs,
      clipEndMs,
      ...(costUsd !== undefined ? { costUsd } : {}),
    });
  };

  // 1. ONE-SHOT: victory in few turns with zero test failures and zero errors
  const hasAction = stats.fileEdits + stats.fileCreates + stats.testsPassed > 0;
  if (
    outcome === 'VICTORY' &&
    hasAction &&
    stats.turns <= cfg.oneShotMaxTurns &&
    stats.testsFailed === 0 &&
    stats.errors === 0
  ) {
    const anchor =
      [...events]
        .reverse()
        .find(
          (e) =>
            e.type === 'BIG_BUILD_WIN' || e.type === 'TEST_PASS' || e.type === 'SESSION_END',
        ) ?? events[events.length - 1];
    if (anchor) {
      addHighlight(
        'ONE-SHOT',
        anchor,
        'ONE-SHOT!',
        `Clean victory in ${stats.turns} turn${stats.turns === 1 ? '' : 's'} with zero failures.`,
      );
    }
  }

  // 2. LOOP DETECTED: editing same file >= N times consecutively OR repeating same error >= N times
  let lastEditedFile: string | null = null;
  let sameFileStreak = 0;
  let lastErrorKey: string | null = null;
  let sameErrorStreak = 0;

  for (const event of events) {
    if (event.type === 'FILE_EDIT' && event.filePath) {
      if (event.filePath === lastEditedFile) {
        sameFileStreak += 1;
      } else {
        lastEditedFile = event.filePath;
        sameFileStreak = 1;
      }
      if (sameFileStreak >= cfg.loopRepeatThreshold) {
        const shortName = event.filePath.split('/').pop() ?? event.filePath;
        addHighlight(
          'LOOP DETECTED',
          event,
          'LOOP DETECTED!',
          `Repeated edits on ${shortName} (${sameFileStreak}x in a row).`,
        );
        break;
      }
    } else if (event.type === 'FILE_CREATE' || event.type === 'FILE_DELETE') {
      lastEditedFile = null;
      sameFileStreak = 0;
    }

    if (event.type === 'ERROR' || event.type === 'TEST_FAIL') {
      const key = normalizeErrorKey(event);
      if (key === lastErrorKey) {
        sameErrorStreak += 1;
      } else {
        lastErrorKey = key;
        sameErrorStreak = 1;
      }
      if (sameErrorStreak >= cfg.loopRepeatThreshold) {
        addHighlight(
          'LOOP DETECTED',
          event,
          'LOOP DETECTED!',
          `Same failure hit ${sameErrorStreak}x in a row.`,
        );
        break;
      }
    } else if (event.type === 'TEST_PASS' || event.type === 'BIG_BUILD_WIN') {
      lastErrorKey = null;
      sameErrorStreak = 0;
    }
  }

  // 3. TOKEN BURN: burst inside rolling window OR total session cost above threshold.
  // Strict USD floor: NEVER emit TOKEN BURN if real USD cost is < tokenBurnMinUsd (default $0.05).
  const minBurnUsd = Math.max(0.05, cfg.tokenBurnMinUsd);
  const spendEvents = events.filter(
    (e) =>
      (e.costUsd !== undefined && e.costUsd > 0) ||
      (e.tokens !== undefined &&
        e.tokens.input + e.tokens.output + (e.tokens.cacheRead ?? 0) + (e.tokens.cacheWrite ?? 0) >
          0),
  );

  let burnAnchor: AgentEvent | undefined;
  let burnReason = '';
  let burnCostUsd = 0;
  let lastBurnIdx = -cfg.tokenBurnCooldownEvents - 1;
  let lastBurnTotalUsd = 0;
  let runningUsd = 0;

  for (let i = 0; i < spendEvents.length; i += 1) {
    const current = spendEvents[i];
    if (!current) continue;
    runningUsd += current.costUsd ?? 0;

    if (
      i - lastBurnIdx < cfg.tokenBurnCooldownEvents &&
      runningUsd - lastBurnTotalUsd < cfg.tokenBurnCooldownUsd
    ) {
      continue;
    }

    let windowTokens = 0;
    let windowUsd = 0;
    for (let j = i; j >= 0; j -= 1) {
      const prev = spendEvents[j];
      if (!prev) continue;
      if (current.offsetMs - prev.offsetMs > cfg.tokenBurnWindowMs) {
        break;
      }
      if (prev.tokens) {
        windowTokens +=
          prev.tokens.input +
          prev.tokens.output +
          (prev.tokens.cacheRead ?? 0) +
          (prev.tokens.cacheWrite ?? 0);
      }
      windowUsd += prev.costUsd ?? 0;
    }

    if (
      windowUsd >= minBurnUsd &&
      (windowTokens >= cfg.tokenBurnWindowTokens || windowUsd >= cfg.tokenBurnWindowUsd)
    ) {
      burnAnchor = current;
      burnCostUsd = Math.round(windowUsd * 100) / 100;
      burnReason = `Spike of ${Math.round(windowTokens / 1000)}k tokens ($${burnCostUsd.toFixed(2)}) in rapid succession.`;
      lastBurnIdx = i;
      lastBurnTotalUsd = runningUsd;
      break;
    }
  }

  if (!burnAnchor && stats.totalCostUsd >= Math.max(cfg.tokenBurnSessionUsd, minBurnUsd)) {
    const bestSpend = spendEvents.reduce<AgentEvent | undefined>((best, ev) => {
      if (!best) return ev;
      return (ev.costUsd ?? 0) > (best.costUsd ?? 0) ? ev : best;
    }, undefined);
    burnAnchor = bestSpend ?? events[events.length - 1];
    const reportedUsd =
      bestSpend?.costUsd !== undefined && bestSpend.costUsd >= minBurnUsd
        ? bestSpend.costUsd
        : stats.totalCostUsd;
    burnCostUsd = Math.round(reportedUsd * 100) / 100;
    burnReason = `Session spend reached $${stats.totalCostUsd.toFixed(2)} across ${Math.round(stats.totalTokens / 1000)}k tokens.`;
  }

  if (burnAnchor && burnCostUsd >= minBurnUsd) {
    addHighlight('TOKEN BURN', burnAnchor, 'TOKEN BURN!', burnReason, burnCostUsd);
  }

  // 4. CLUTCH: victory / green build after a multi-failure streak
  if (outcome === 'VICTORY') {
    let failStreak = 0;
    let maxFailStreak = 0;
    let clutchAnchor: AgentEvent | undefined;

    for (const event of events) {
      if (event.type === 'TEST_FAIL' || event.type === 'ERROR') {
        failStreak += 1;
        if (failStreak > maxFailStreak) {
          maxFailStreak = failStreak;
        }
      } else if (event.type === 'TEST_PASS' || event.type === 'BIG_BUILD_WIN') {
        if (failStreak >= cfg.clutchMinFailStreak) {
          clutchAnchor = event;
        }
        failStreak = 0;
      }
    }

    if (!clutchAnchor && maxFailStreak >= cfg.clutchMinFailStreak) {
      clutchAnchor =
        [...events]
          .reverse()
          .find(
            (e) =>
              e.type === 'BIG_BUILD_WIN' || e.type === 'TEST_PASS' || e.type === 'SESSION_END',
          ) ?? events[events.length - 1];
    }

    if (clutchAnchor) {
      addHighlight(
        'CLUTCH',
        clutchAnchor,
        'CLUTCH SAVE!',
        `Recovered to a passing build after ${maxFailStreak} straight failures.`,
      );
    }
  }

  highlights.sort((a, b) => a.offsetMs - b.offsetMs);

  return {
    badges: highlights.map((h) => h.badge),
    highlights,
  };
}
