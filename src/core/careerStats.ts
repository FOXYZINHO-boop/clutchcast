import { formatCompactDuration } from './pacing.js';
import type { AgentMascotId, HighlightBadgeType, MatchSummary } from './types.js';

export interface AgentCareerRow {
  agentKey: string;
  displayName: string;
  mascotId: AgentMascotId;
  matches: number;
  wins: number;
  defeats: number;
  aborted: number;
  winRatePct: number;
  totalCostUsd: number;
  avgCostUsd: number;
  topModel: string;
  score: number;
}

export interface HallOfFameEntry {
  label: string;
  metric: string;
  matchId: string;
  title: string;
  mascotId: AgentMascotId;
  model: string;
}

export interface CareerStats {
  totalMatches: number;
  wins: number;
  defeats: number;
  aborted: number;
  winRatePct: number;
  totalCostUsd: number;
  totalTokens: number;
  totalSubagents: number;
  badgeCounts: Record<HighlightBadgeType, number>;
  mvpAgent: AgentCareerRow | null;
  leaderboard: AgentCareerRow[];
  hallOfFame: {
    mostExpensive: HallOfFameEntry | null;
    biggestClutch: HallOfFameEntry | null;
    longestGrind: HallOfFameEntry | null;
    cleanestOneShot: HallOfFameEntry | null;
  };
}

export interface CareerStatsOptions {
  /** Include built-in demo matches in career aggregates (default: false when local/uploaded matches exist) */
  includeDemos?: boolean;
  /** User-renamed custom titles keyed by matchId */
  customTitles?: Record<string, string>;
}

function resolveTitle(match: MatchSummary, customTitles?: Record<string, string>): string {
  const custom = customTitles?.[match.id]?.trim();
  return custom || match.title;
}

function normalizeAgentKey(match: MatchSummary): { key: string; displayName: string } {
  const label = (match.agentLabel || match.agent || 'AI AGENT').trim().toUpperCase();
  if (label.includes('CLAUDE')) return { key: 'claude-code', displayName: 'CLAUDE CODE' };
  if (label.includes('CODEX')) return { key: 'codex', displayName: 'CODEX' };
  if (label.includes('ANTIGRAVITY')) return { key: 'antigravity', displayName: 'ANTIGRAVITY' };
  if (label.includes('GEMINI')) return { key: 'gemini-cli', displayName: 'GEMINI CLI' };
  if (label.includes('CURSOR')) return { key: 'cursor', displayName: 'CURSOR' };
  if (label.includes('DEEPSEEK')) return { key: 'deepseek', displayName: 'DEEPSEEK' };
  if (label.includes('MUSE')) return { key: 'muse', displayName: 'MUSE' };
  return { key: label.toLowerCase().replace(/\s+/g, '-'), displayName: label };
}

/**
 * Computes lifetime esports career totals, Agent MVP, Agents Leaderboard, and Hall of Fame records.
 */
export function computeCareerStats(
  matches: readonly MatchSummary[],
  options: CareerStatsOptions = {},
): CareerStats {
  const hasRealMatches = matches.some((m) => m.source !== 'demo');
  const includeDemos = options.includeDemos ?? !hasRealMatches;
  const pool = includeDemos ? [...matches] : matches.filter((m) => m.source !== 'demo');

  const badgeCounts: Record<HighlightBadgeType, number> = {
    'ONE-SHOT': 0,
    'TOKEN BURN': 0,
    'LOOP DETECTED': 0,
    CLUTCH: 0,
  };

  let wins = 0;
  let defeats = 0;
  let aborted = 0;
  let totalCostUsd = 0;
  let totalTokens = 0;
  let totalSubagents = 0;

  interface AgentAccumulator {
    agentKey: string;
    displayName: string;
    mascotId: AgentMascotId;
    matches: number;
    wins: number;
    defeats: number;
    aborted: number;
    totalCostUsd: number;
    modelCounts: Map<string, number>;
  }

  const agentMap = new Map<string, AgentAccumulator>();

  let mostExpensiveMatch: MatchSummary | null = null;
  let biggestClutchMatch: MatchSummary | null = null;
  let biggestClutchChaos = -1;
  let longestGrindMatch: MatchSummary | null = null;
  let cleanestOneShotMatch: MatchSummary | null = null;

  for (const match of pool) {
    if (match.outcome === 'VICTORY') wins += 1;
    else if (match.outcome === 'DEFEAT') defeats += 1;
    else aborted += 1;

    totalCostUsd += match.stats.totalCostUsd;
    totalTokens += match.stats.totalTokens;
    totalSubagents += match.totalSubagents ?? 0;

    for (const badge of match.badges) {
      if (badge in badgeCounts) {
        badgeCounts[badge] += 1;
      }
    }

    const { key, displayName } = normalizeAgentKey(match);
    let acc = agentMap.get(key);
    if (!acc) {
      acc = {
        agentKey: key,
        displayName,
        mascotId: match.mascotId,
        matches: 0,
        wins: 0,
        defeats: 0,
        aborted: 0,
        totalCostUsd: 0,
        modelCounts: new Map<string, number>(),
      };
      agentMap.set(key, acc);
    }

    acc.matches += 1;
    if (match.outcome === 'VICTORY') acc.wins += 1;
    else if (match.outcome === 'DEFEAT') acc.defeats += 1;
    else acc.aborted += 1;
    acc.totalCostUsd += match.stats.totalCostUsd;

    const modelLabel = match.cleanModelName || match.model || 'AI MODEL';
    acc.modelCounts.set(modelLabel, (acc.modelCounts.get(modelLabel) ?? 0) + 1);

    // Hall of Fame: Most Expensive
    if (
      !mostExpensiveMatch ||
      match.stats.totalCostUsd > mostExpensiveMatch.stats.totalCostUsd
    ) {
      mostExpensiveMatch = match;
    }

    // Hall of Fame: Biggest Clutch
    if (match.badges.includes('CLUTCH')) {
      const chaos =
        match.stats.testsFailed + match.stats.errors + match.stats.retries;
      if (
        !biggestClutchMatch ||
        chaos > biggestClutchChaos ||
        (chaos === biggestClutchChaos &&
          match.stats.totalCostUsd > biggestClutchMatch.stats.totalCostUsd)
      ) {
        biggestClutchMatch = match;
        biggestClutchChaos = chaos;
      }
    }

    // Hall of Fame: Longest Grind
    if (
      !longestGrindMatch ||
      match.stats.turns > longestGrindMatch.stats.turns ||
      (match.stats.turns === longestGrindMatch.stats.turns &&
        match.durationMs > longestGrindMatch.durationMs)
    ) {
      longestGrindMatch = match;
    }

    // Hall of Fame: Cleanest One-Shot
    if (match.badges.includes('ONE-SHOT')) {
      if (
        !cleanestOneShotMatch ||
        match.stats.totalCostUsd < cleanestOneShotMatch.stats.totalCostUsd ||
        (match.stats.totalCostUsd === cleanestOneShotMatch.stats.totalCostUsd &&
          match.stats.turns < cleanestOneShotMatch.stats.turns)
      ) {
        cleanestOneShotMatch = match;
      }
    }
  }

  const totalMatches = pool.length;
  const winRatePct = totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0;
  totalCostUsd = Math.round(totalCostUsd * 1_000_000) / 1_000_000;

  const leaderboard: AgentCareerRow[] = Array.from(agentMap.values())
    .map((acc) => {
      const rowWinRate = acc.matches > 0 ? Math.round((acc.wins / acc.matches) * 100) : 0;
      const rowTotalCost = Math.round(acc.totalCostUsd * 1_000_000) / 1_000_000;
      const avgCostUsd =
        acc.matches > 0 ? Math.round((acc.totalCostUsd / acc.matches) * 1_000_000) / 1_000_000 : 0;

      let topModel = 'AI MODEL';
      let topModelCount = -1;
      for (const [modelName, count] of acc.modelCounts.entries()) {
        if (count > topModelCount) {
          topModel = modelName;
          topModelCount = count;
        }
      }

      const score = Math.round(
        acc.wins * 25 +
          rowWinRate * 0.6 +
          Math.min(acc.matches, 25) * 2 -
          Math.min(15, avgCostUsd * 4),
      );

      return {
        agentKey: acc.agentKey,
        displayName: acc.displayName,
        mascotId: acc.mascotId,
        matches: acc.matches,
        wins: acc.wins,
        defeats: acc.defeats,
        aborted: acc.aborted,
        winRatePct: rowWinRate,
        totalCostUsd: rowTotalCost,
        avgCostUsd,
        topModel,
        score,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.wins !== a.wins) return b.wins - a.wins;
      return b.matches - a.matches;
    });

  const makeHof = (
    label: string,
    metric: string,
    match: MatchSummary | null,
  ): HallOfFameEntry | null => {
    if (!match) return null;
    return {
      label,
      metric,
      matchId: match.id,
      title: resolveTitle(match, options.customTitles),
      mascotId: match.mascotId,
      model: match.cleanModelName || match.model,
    };
  };

  return {
    totalMatches,
    wins,
    defeats,
    aborted,
    winRatePct,
    totalCostUsd,
    totalTokens,
    totalSubagents,
    badgeCounts,
    mvpAgent: leaderboard[0] ?? null,
    leaderboard,
    hallOfFame: {
      mostExpensive: makeHof(
        'Most Expensive Match',
        mostExpensiveMatch ? `$${mostExpensiveMatch.stats.totalCostUsd.toFixed(2)}` : '$0.00',
        mostExpensiveMatch,
      ),
      biggestClutch: makeHof(
        'Biggest Clutch',
        biggestClutchMatch
          ? `${Math.max(1, biggestClutchMatch.stats.testsFailed + biggestClutchMatch.stats.errors)} errors recovered`
          : '',
        biggestClutchMatch,
      ),
      longestGrind: makeHof(
        'Longest Grind',
        longestGrindMatch
          ? `${longestGrindMatch.stats.turns} rounds • ${formatCompactDuration(longestGrindMatch.durationMs)}`
          : '',
        longestGrindMatch,
      ),
      cleanestOneShot: makeHof(
        'Cleanest One-Shot',
        cleanestOneShotMatch
          ? `${cleanestOneShotMatch.stats.turns} rounds • $${cleanestOneShotMatch.stats.totalCostUsd.toFixed(2)}`
          : '',
        cleanestOneShotMatch,
      ),
    },
  };
}
