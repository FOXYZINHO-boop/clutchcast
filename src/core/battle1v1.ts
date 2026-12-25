import { isPublicModelId, sanitizeMatchReplay } from './privacy.js';
import { buildPlaybackTimeline } from './pacing.js';
import type { AgentMascotId, MatchOutcome, MatchReplay } from './types.js';

export interface Battle1v1SideStats {
  matchId: string;
  title: string;
  privateTitle: string;
  privateModel: string;
  agent: string;
  agentLabel: string;
  mascotId: AgentMascotId;
  model: string;
  modelsUsed?: string[];
  privateModelsUsed?: string[];
  outcome: MatchOutcome;
  totalCostUsd: number;
  totalErrors: number;
  unresolvedErrors: number;
  totalRounds: number;
  totalSubagents: number;
  totalPrompts: number;
  isOneShotPrompt: boolean;
  durationMs: number;
  pacedDurationMs: number;
  badges: string[];
}

export interface Battle1v1Verdict {
  winner: 'p1' | 'p2' | 'draw';
  reason: string;
  p1: Battle1v1SideStats;
  p2: Battle1v1SideStats;
  costDiffUsd: number;
  timeDiffMs: number;
}

export interface Battle1v1Options {
  p1Title?: string;
  p2Title?: string;
  p1PacedMs?: number;
  p2PacedMs?: number;
}

function countUnresolvedErrors(replay: MatchReplay): number {
  if (replay.outcome === 'VICTORY') {
    return 0;
  }

  let trailingFails = 0;
  for (let i = replay.events.length - 1; i >= 0; i -= 1) {
    const ev = replay.events[i];
    if (!ev) continue;
    if (ev.type === 'TEST_PASS' || ev.type === 'BIG_BUILD_WIN') {
      break;
    }
    if (ev.type === 'TEST_FAIL' || ev.type === 'ERROR') {
      trailingFails += 1;
    }
  }

  if (replay.outcome === 'DEFEAT' && trailingFails === 0) {
    return Math.max(1, replay.stats.errors + replay.stats.testsFailed);
  }
  return trailingFails;
}

function buildSideStats(
  replay: MatchReplay,
  titleOverride?: string,
  pacedMsOverride?: number,
): Battle1v1SideStats {
  const totalErrors = replay.stats.errors + replay.stats.testsFailed;
  const unresolvedErrors = countUnresolvedErrors(replay);
  const totalSubagents = replay.events.filter((e) => e.type === 'SUBAGENT_SPAWN').length;
  const promptEventsCount = replay.events.filter((e) => e.type === 'USER_PROMPT').length;
  const totalPrompts =
    replay.totalPrompts ?? replay.stats.totalPrompts ?? promptEventsCount;
  const isOneShotPrompt = replay.outcome === 'VICTORY' && totalPrompts === 1;
  const pacedDurationMs =
    pacedMsOverride ?? buildPlaybackTimeline(replay, { smartPacing: true, mode: 'full' }).pacedDurationMs;

  const privateReplay = sanitizeMatchReplay(replay);
  const exactModel = replay.model?.trim() || 'Unknown model';
  const resolvedPrivateModel = isPublicModelId(privateReplay.model)
    ? privateReplay.model
    : privateReplay.cleanModelName;
  const rawModelsUsed =
    replay.modelsUsed && replay.modelsUsed.length > 0
      ? replay.modelsUsed
      : exactModel !== 'Unknown model'
        ? [exactModel]
        : [];
  const privateModelsUsed = (
    privateReplay.modelsUsed && privateReplay.modelsUsed.length > 0
      ? privateReplay.modelsUsed
      : [privateReplay.model]
  ).filter((m) => isPublicModelId(m));

  return {
    privateTitle: privateReplay.title,
    privateModel: resolvedPrivateModel,
    matchId: replay.id,
    title: titleOverride?.trim() || replay.title,
    agent: replay.agent,
    agentLabel: replay.agentLabel,
    mascotId: replay.mascotId,
    model: exactModel,
    modelsUsed: rawModelsUsed,
    privateModelsUsed,
    outcome: replay.outcome,
    totalCostUsd: Math.round(replay.stats.totalCostUsd * 1_000_000) / 1_000_000,
    totalErrors,
    unresolvedErrors,
    totalRounds: Math.max(1, replay.stats.turns),
    totalSubagents,
    totalPrompts,
    isOneShotPrompt,
    durationMs: replay.durationMs,
    pacedDurationMs,
    badges: [],
  };
}

function outcomeRank(outcome: MatchOutcome): number {
  if (outcome === 'VICTORY') return 2;
  if (outcome === 'ABORTED') return 1;
  return 0;
}

/**
 * Evaluates a head-to-head 1v1 Agent Battle using transparent, deterministic esports criteria:
 * 1. VICTORY > ABORTED / DEFEAT
 * 2. Fewer unresolved errors (then fewer total errors)
 * 3. Lower API cost (USD)
 * 4. Faster completion time
 */
export function evaluateBattle1v1(
  p1Replay: MatchReplay,
  p2Replay: MatchReplay,
  options: Battle1v1Options = {},
): Battle1v1Verdict {
  const p1 = buildSideStats(p1Replay, options.p1Title, options.p1PacedMs);
  const p2 = buildSideStats(p2Replay, options.p2Title, options.p2PacedMs);

  const costDiffUsd = Math.round(Math.abs(p1.totalCostUsd - p2.totalCostUsd) * 1_000_000) / 1_000_000;
  const timeDiffMs = Math.abs(p1.durationMs - p2.durationMs);

  // Assign comparative head-to-head badges
  if (p1.totalCostUsd + 0.005 < p2.totalCostUsd) {
    p1.badges.push('CHEAPER');
  } else if (p2.totalCostUsd + 0.005 < p1.totalCostUsd) {
    p2.badges.push('CHEAPER');
  }

  if (p1.durationMs + 500 < p2.durationMs) {
    p1.badges.push('FASTER');
  } else if (p2.durationMs + 500 < p1.durationMs) {
    p2.badges.push('FASTER');
  }

  if (p1.unresolvedErrors < p2.unresolvedErrors) {
    p1.badges.push('CLEANER');
  } else if (p2.unresolvedErrors < p1.unresolvedErrors) {
    p2.badges.push('CLEANER');
  } else if (p1.totalErrors === 0 && p2.totalErrors > 0) {
    p1.badges.push('CLEANER');
  } else if (p2.totalErrors === 0 && p1.totalErrors > 0) {
    p2.badges.push('CLEANER');
  }

  if (p1.totalErrors < p2.totalErrors) {
    p1.badges.push('FEWER ERRORS');
  } else if (p2.totalErrors < p1.totalErrors) {
    p2.badges.push('FEWER ERRORS');
  }

  // Decide winner by transparent ranked criteria
  let winner: 'p1' | 'p2' | 'draw' = 'draw';
  let reason = 'Dead even across outcome, errors, cost, and speed.';

  const r1 = outcomeRank(p1.outcome);
  const r2 = outcomeRank(p2.outcome);

  if (r1 !== r2) {
    winner = r1 > r2 ? 'p1' : 'p2';
    const winSide = winner === 'p1' ? p1 : p2;
    const loseSide = winner === 'p1' ? p2 : p1;
    reason =
      winSide.outcome === 'VICTORY'
        ? `${winSide.agentLabel} secured VICTORY while ${loseSide.agentLabel} ended in ${loseSide.outcome}.`
        : `${winSide.agentLabel} avoided DEFEAT while ${loseSide.agentLabel} crashed out.`;
  } else if (p1.unresolvedErrors !== p2.unresolvedErrors) {
    winner = p1.unresolvedErrors < p2.unresolvedErrors ? 'p1' : 'p2';
    const winSide = winner === 'p1' ? p1 : p2;
    const loseSide = winner === 'p1' ? p2 : p1;
    reason = `${winSide.agentLabel} finished cleaner (${winSide.unresolvedErrors} vs ${loseSide.unresolvedErrors} unresolved errors).`;
  } else if (p1.totalErrors !== p2.totalErrors) {
    winner = p1.totalErrors < p2.totalErrors ? 'p1' : 'p2';
    const winSide = winner === 'p1' ? p1 : p2;
    const loseSide = winner === 'p1' ? p2 : p1;
    reason = `${winSide.agentLabel} ran cleaner with fewer errors (${winSide.totalErrors} vs ${loseSide.totalErrors}).`;
  } else if (costDiffUsd >= 0.005) {
    winner = p1.totalCostUsd < p2.totalCostUsd ? 'p1' : 'p2';
    const winSide = winner === 'p1' ? p1 : p2;
    reason = `${winSide.agentLabel} won on efficiency — saved $${costDiffUsd.toFixed(2)} in API spend.`;
  } else if (timeDiffMs >= 500) {
    winner = p1.durationMs < p2.durationMs ? 'p1' : 'p2';
    const winSide = winner === 'p1' ? p1 : p2;
    reason = `${winSide.agentLabel} finished faster by ${(timeDiffMs / 1000).toFixed(1)}s.`;
  }

  return {
    winner,
    reason,
    p1,
    p2,
    costDiffUsd,
    timeDiffMs,
  };
}
