import type { AgentEvent, MatchOutcome, MatchReplay } from '../../core/index.js';

/** A delayed response may belong to the previous privacy setting. */
export function matchesPrivacyMode(
  match: Pick<MatchReplay, 'sanitized' | 'conversationTitle'>,
  streamerMode: boolean,
): boolean {
  return streamerMode
    ? match.sanitized === true && match.conversationTitle === undefined
    : !match.sanitized;
}

export interface TitleSource {
  title: string;
  conversationTitle?: string;
}

export interface ModelSource {
  model?: string;
  cleanModelName?: string;
  modelsUsed?: readonly string[];
}

export interface PromptSource {
  outcome?: MatchOutcome;
  totalPrompts?: number;
  stats?: { totalPrompts?: number };
  events?: readonly AgentEvent[];
}

/**
 * Resolve the display title for a match while strictly upholding Streamer Mode privacy:
 * 1. User custom renamed title only with Streamer Mode off
 * 2. Real conversationTitle ONLY when streamerMode === false
 * 3. Safe event-generated title (match.title)
 */
export function resolveDisplayTitle(
  match: TitleSource,
  streamerMode: boolean,
  customTitle?: string,
): string {
  const trimmedCustom = customTitle?.trim();
  if (!streamerMode && trimmedCustom) return trimmedCustom;
  if (!streamerMode && match.conversationTitle?.trim()) {
    return match.conversationTitle.trim();
  }
  return match.title;
}

/**
 * Exact model ID for display (stays visible even when STREAMER MODE: ON).
 */
export function resolveExactModel(match: ModelSource): string {
  const exact = match.model?.trim();
  return exact && exact.length > 0 ? exact : 'Unknown model';
}

/**
 * Deduplicated list of exact model IDs seen in the session (primary model first).
 */
export function resolveModelsUsed(match: ModelSource): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const push = (value?: string) => {
    const trimmed = value?.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unknown model') return;
    if (seen.has(trimmed)) return;
    seen.add(trimmed);
    ordered.push(trimmed);
  };

  push(match.model);
  if (match.modelsUsed && match.modelsUsed.length > 0) {
    for (const model of match.modelsUsed) {
      push(model);
    }
  }

  if (ordered.length === 0) {
    ordered.push('Unknown model');
  }
  return ordered;
}

/**
 * Resolve the active exact model at the current playback cursor,
 * updating live when a session switches models mid-replay.
 */
export function resolveActiveModel(
  replay: MatchReplay,
  visibleEvents: readonly AgentEvent[],
): string {
  for (let i = visibleEvents.length - 1; i >= 0; i -= 1) {
    const model = visibleEvents[i]?.model?.trim();
    if (model) return model;
  }
  // The session primary can be a later model. Start on the first recorded turn.
  return replay.events.find((event) => event.model?.trim())?.model?.trim() || resolveExactModel(replay);
}

/**
 * Format the subtle "+N model(s)" badge when multiple models were used in a session.
 */
export function formatExtraModelsBadge(
  modelsUsed: readonly string[],
): { label: string; tooltip: string } | null {
  if (modelsUsed.length <= 1) return null;
  const extra = modelsUsed.length - 1;
  return {
    label: `+${extra} ${extra === 1 ? 'model' : 'models'}`,
    tooltip: `Models used: ${modelsUsed.join(' → ')}`,
  };
}

/**
 * Total real human prompts recorded in a match.
 */
export function resolveTotalPrompts(match: PromptSource): number {
  if (typeof match.totalPrompts === 'number' && Number.isFinite(match.totalPrompts)) {
    return Math.max(0, Math.floor(match.totalPrompts));
  }
  if (
    typeof match.stats?.totalPrompts === 'number' &&
    Number.isFinite(match.stats.totalPrompts)
  ) {
    return Math.max(0, Math.floor(match.stats.totalPrompts));
  }
  if (match.events) {
    let count = 0;
    for (const ev of match.events) {
      if (ev.type === 'USER_PROMPT') count += 1;
    }
    return count;
  }
  return 0;
}

/**
 * Live prompt progress (`PROMPT X/Y`) as playback advances across `USER_PROMPT` events.
 */
export function resolveLivePromptProgress(
  replay: MatchReplay,
  visibleEvents: readonly AgentEvent[],
): { current: number; total: number } {
  const total = resolveTotalPrompts(replay);
  if (total === 0) return { current: 0, total: 0 };

  let seenPrompts = 0;
  let highestIndex = 0;
  for (const ev of visibleEvents) {
    if (ev.type === 'USER_PROMPT') {
      seenPrompts += 1;
      if (typeof ev.promptIndex === 'number' && ev.promptIndex > highestIndex) {
        highestIndex = ev.promptIndex;
      }
    }
  }

  const current = Math.min(total, Math.max(seenPrompts, highestIndex));
  return { current, total };
}

/**
 * True when the agent won the match in a single human prompt (`1-SHOT`).
 */
export function isOneShotMatch(match: PromptSource): boolean {
  return match.outcome === 'VICTORY' && resolveTotalPrompts(match) === 1;
}
