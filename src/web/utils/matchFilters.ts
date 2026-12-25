import { isLiveMatch } from '../../core/liveActivity.js';
import { isTinyChat, type MatchSummary } from '../../core/index.js';

export type SourceFilter = 'all' | 'local' | 'demo' | 'upload';
export type AgentFilterKey =
  | 'all'
  | 'claude'
  | 'codex'
  | 'antigravity'
  | 'cursor'
  | 'deepseek'
  | 'muse';
export type TagFilterKey =
  | 'victory'
  | 'defeat'
  | 'clutch'
  | 'loop'
  | 'token-burn'
  | 'one-shot'
  | 'favorites';
export type MatchPeriod = 'all' | 'today' | 'last-7-days';

export type SortOption = 'newest' | 'expensive' | 'longest' | 'chaotic';

export interface MatchFilterState {
  sourceFilter: SourceFilter;
  agentFilter: AgentFilterKey;
  modelFilter: string;
  projectFilter?: string;
  periodFilter?: MatchPeriod;
  minimumTurns?: number;
  activeTags: ReadonlySet<TagFilterKey>;
  searchQuery: string;
  hideTinyChats: boolean;
  sortBy: SortOption;
}

export interface MatchFilterContext {
  customTitles: Readonly<Record<string, string>>;
  favorites: ReadonlySet<string>;
  streamerMode?: boolean;
  now?: number;
}

export const SOURCE_FILTER_KEYS: readonly SourceFilter[] = ['all', 'local', 'demo', 'upload'];

export const AGENT_FILTER_KEYS: readonly AgentFilterKey[] = [
  'all',
  'claude',
  'codex',
  'antigravity',
  'cursor',
  'deepseek',
  'muse',
];

export const TAG_FILTER_KEYS: readonly TagFilterKey[] = [
  'victory',
  'defeat',
  'clutch',
  'loop',
  'token-burn',
  'one-shot',
  'favorites',
];

export function normalizeModelKey(model: string): string {
  return model.trim().toUpperCase();
}

/**
 * Resolve a MatchSummary into a single canonical agent bucket.
 * Guarantees a match belongs to at most ONE specific agent category
 * (so a Claude match can NEVER leak into Antigravity, Codex, Cursor, DeepSeek, or Muse).
 */
export function resolveMatchAgentKey(
  match: MatchSummary,
): Exclude<AgentFilterKey, 'all'> | 'other' {
  switch (match.mascotId) {
    case 'claude':
    case 'codex':
    case 'antigravity':
    case 'cursor':
    case 'deepseek':
    case 'muse':
      return match.mascotId;
    default:
      break;
  }

  const label = `${match.agentLabel ?? ''} ${match.agent ?? ''} ${match.cleanModelName ?? ''}`
    .trim()
    .toLowerCase();

  if (label.includes('antigravity') || label.includes('gemini')) return 'antigravity';
  if (label.includes('codex')) return 'codex';
  if (label.includes('cursor')) return 'cursor';
  if (label.includes('deepseek')) return 'deepseek';
  if (label.includes('muse')) return 'muse';
  if (label.includes('claude')) return 'claude';
  return 'other';
}

export function matchesAgentFilter(match: MatchSummary, filter: AgentFilterKey): boolean {
  if (filter === 'all') return true;
  return resolveMatchAgentKey(match) === filter;
}

export function matchesTagFilter(
  match: MatchSummary,
  tag: TagFilterKey,
  favorites: ReadonlySet<string>,
): boolean {
  switch (tag) {
    case 'victory':
      return match.outcome === 'VICTORY';
    case 'defeat':
      return match.outcome === 'DEFEAT';
    case 'clutch':
      return match.badges.includes('CLUTCH');
    case 'loop':
      return match.badges.includes('LOOP DETECTED');
    case 'token-burn':
      return match.badges.includes('TOKEN BURN');
    case 'one-shot':
      return match.badges.includes('ONE-SHOT') ||
        (match.outcome === 'VICTORY' && (match.totalPrompts ?? match.stats.totalPrompts) === 1);
    case 'favorites':
      return favorites.has(match.id);
  }
}

export function matchesSearchQuery(
  match: MatchSummary,
  rawQuery: string,
  customTitles: Readonly<Record<string, string>>,
  streamerMode = true,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const effectiveTitle = (
    customTitles[match.id] ||
    (!streamerMode && match.conversationTitle ? match.conversationTitle : match.title)
  ).toLowerCase();
  const haystack = [
    effectiveTitle,
    match.title.toLowerCase(),
    !streamerMode ? (match.conversationTitle ?? '').toLowerCase() : '',
    (match.agentLabel ?? '').toLowerCase(),
    (match.agent ?? '').toLowerCase(),
    (match.cleanModelName ?? '').toLowerCase(),
    (match.model ?? '').toLowerCase(),
    ...(match.modelsUsed ?? []).map((m) => m.toLowerCase()),
    match.projectName.toLowerCase(),
    ...match.badges.map((b) => b.toLowerCase()),
  ].join(' ');

  return haystack.includes(q);
}

export function matchesPeriod(startedAt: string, period: MatchPeriod = 'all', now = Date.now()): boolean {
  if (period === 'all') return true;
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start) || start > now) return false;
  const boundary = new Date(now);
  boundary.setHours(0, 0, 0, 0);
  if (period === 'last-7-days') boundary.setDate(boundary.getDate() - 6);
  return start >= boundary.getTime();
}

export function isTinyHistoryMatch(match: MatchSummary, minimumTurns = 1, now = Date.now()): boolean {
  // Surface a new live session before it has accumulated normal replay activity.
  return !isLiveMatch(match, now) && (isTinyChat(match) || match.stats.turns < minimumTurns);
}

export function computeAvailableProjects(matches: readonly MatchSummary[]): string[] {
  const projects = new Set(matches.map((match) => match.projectName).filter(Boolean));
  return [...projects].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export function matchesFilters(
  match: MatchSummary,
  state: MatchFilterState,
  ctx: MatchFilterContext,
): boolean {
  if (state.hideTinyChats && isTinyHistoryMatch(match, state.minimumTurns, ctx.now)) return false;
  if (state.projectFilter && match.projectName !== state.projectFilter) return false;
  if (!matchesPeriod(match.startedAt, state.periodFilter, ctx.now)) return false;
  if (state.sourceFilter !== 'all' && match.source !== state.sourceFilter) return false;
  if (!matchesAgentFilter(match, state.agentFilter)) return false;

  if (state.modelFilter !== 'all') {
    const targetModel = normalizeModelKey(state.modelFilter);
    const exactModel = normalizeModelKey(match.model || 'Unknown model');
    const cleanModel = normalizeModelKey(match.cleanModelName || '');
    const usedModels = (match.modelsUsed ?? []).map(normalizeModelKey);
    if (
      exactModel !== targetModel &&
      cleanModel !== targetModel &&
      !usedModels.includes(targetModel)
    ) {
      return false;
    }
  }

  for (const tag of state.activeTags) {
    if (!matchesTagFilter(match, tag, ctx.favorites)) return false;
  }

  if (!matchesSearchQuery(match, state.searchQuery, ctx.customTitles, ctx.streamerMode ?? true)) {
    return false;
  }

  return true;
}

export function chaosScore(match: MatchSummary): number {
  return (
    match.stats.errors * 3 +
    match.stats.testsFailed * 2 +
    match.stats.retries * 2 +
    match.badges.length * 4
  );
}

export function filterAndSortMatches(
  matches: readonly MatchSummary[],
  state: MatchFilterState,
  ctx: MatchFilterContext,
): MatchSummary[] {
  const list = matches.filter((m) => matchesFilters(m, state, ctx));

  return list.sort((a, b) => {
    switch (state.sortBy) {
      case 'expensive':
        return b.stats.totalCostUsd - a.stats.totalCostUsd;
      case 'longest':
        return b.durationMs - a.durationMs;
      case 'chaotic':
        return chaosScore(b) - chaosScore(a);
      case 'newest':
      default:
        return Date.parse(b.startedAt) - Date.parse(a.startedAt);
    }
  });
}

/**
 * Faceted counts for Source tabs: each count equals the EXACT number of cards
 * displayed when that Source tab is clicked (respecting all other active filters).
 */
export function computeSourceCounts(
  matches: readonly MatchSummary[],
  state: MatchFilterState,
  ctx: MatchFilterContext,
): Record<SourceFilter, number> {
  const counts: Record<SourceFilter, number> = {
    all: 0,
    local: 0,
    demo: 0,
    upload: 0,
  };
  const baseState: MatchFilterState = { ...state, sourceFilter: 'all' };

  for (const m of matches) {
    if (!matchesFilters(m, baseState, ctx)) continue;
    counts.all += 1;
    if (m.source === 'local') counts.local += 1;
    else if (m.source === 'demo') counts.demo += 1;
    else if (m.source === 'upload') counts.upload += 1;
  }

  return counts;
}

/**
 * Faceted counts for Agent pills: each count equals the EXACT number of cards
 * displayed when that Agent pill is clicked (respecting all other active filters).
 */
export function computeAgentCounts(
  matches: readonly MatchSummary[],
  state: MatchFilterState,
  ctx: MatchFilterContext,
): Record<AgentFilterKey, number> {
  const counts: Record<AgentFilterKey, number> = {
    all: 0,
    claude: 0,
    codex: 0,
    antigravity: 0,
    cursor: 0,
    deepseek: 0,
    muse: 0,
  };
  const baseState: MatchFilterState = { ...state, agentFilter: 'all' };

  for (const m of matches) {
    if (!matchesFilters(m, baseState, ctx)) continue;
    counts.all += 1;
    const key = resolveMatchAgentKey(m);
    if (key !== 'other') {
      counts[key] += 1;
    }
  }

  return counts;
}

/**
 * Faceted counts for Outcome / Highlight / Favorites tag pills:
 * each count equals the EXACT number of cards displayed after toggling that tag
 * while preserving the other active filters.
 */
export function computeTagCounts(
  matches: readonly MatchSummary[],
  state: MatchFilterState,
  ctx: MatchFilterContext,
): Record<TagFilterKey, number> {
  const counts: Record<TagFilterKey, number> = {
    victory: 0,
    defeat: 0,
    clutch: 0,
    loop: 0,
    'token-burn': 0,
    'one-shot': 0,
    favorites: 0,
  };

  for (const tag of TAG_FILTER_KEYS) {
    const nextTags = new Set(state.activeTags);
    if (!nextTags.delete(tag)) nextTags.add(tag);
    const probeState: MatchFilterState = { ...state, activeTags: nextTags };
    let n = 0;
    for (const m of matches) {
      if (matchesFilters(m, probeState, ctx)) n += 1;
    }
    counts[tag] = n;
  }

  return counts;
}

export function computeAvailableModels(
  matches: readonly MatchSummary[],
  hideTinyChats: boolean,
  minimumTurns = 1,
  now = Date.now(),
): string[] {
  const unique = new Set<string>();
  for (const m of matches) {
    if (hideTinyChats && isTinyHistoryMatch(m, minimumTurns, now)) continue;
    const exactList =
      m.modelsUsed && m.modelsUsed.length > 0
        ? m.modelsUsed
        : [m.model?.trim() || 'Unknown model'];
    for (const entry of exactList) {
      const label = entry.trim() || 'Unknown model';
      unique.add(label);
    }
  }
  return Array.from(unique).sort((a, b) => a.localeCompare(b));
}
