import { describe, expect, it } from 'vitest';
import type { MatchSummary } from '../src/core/index.js';
import {
  computeAgentCounts,
  computeAvailableModels,
  computeSourceCounts,
  computeTagCounts,
  filterAndSortMatches,
  resolveMatchAgentKey,
  type MatchFilterContext,
  type MatchFilterState,
} from '../src/web/utils/matchFilters.js';

function makeSummary(overrides: Partial<MatchSummary> = {}): MatchSummary {
  return {
    id: overrides.id ?? 'match-1',
    title: overrides.title ?? 'CLUTCH RECOVERY',
    agent: overrides.agent ?? 'claude-code',
    model: overrides.model ?? 'claude-sonnet-4-20250514',
    mascotId: overrides.mascotId ?? 'claude',
    agentLabel: overrides.agentLabel ?? 'CLAUDE CODE',
    cleanModelName: overrides.cleanModelName ?? 'CLAUDE SONNET 4',
    projectName: overrides.projectName ?? 'repo-alpha',
    source: overrides.source ?? 'local',
    startedAt: overrides.startedAt ?? '2026-12-23T12:00:00Z',
    durationMs: overrides.durationMs ?? 42_000,
    outcome: overrides.outcome ?? 'VICTORY',
    badges: overrides.badges ?? [],
    stats: {
      totalTokens: 12_000,
      inputTokens: 8_000,
      outputTokens: 4_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalCostUsd: 0.25,
      turns: 6,
      filesTouched: 3,
      fileReads: 4,
      fileEdits: 3,
      fileCreates: 1,
      fileDeletes: 0,
      commandsRun: 2,
      testsPassed: 1,
      testsFailed: 0,
      errors: 0,
      retries: 0,
      ...(overrides.stats ?? {}),
    },
    eventCount: overrides.eventCount ?? 18,
    sanitized: overrides.sanitized ?? true,
    modelsUsed: overrides.modelsUsed,
    totalPrompts: overrides.totalPrompts,
    conversationTitle: overrides.conversationTitle,
  };
}

function defaultState(overrides: Partial<MatchFilterState> = {}): MatchFilterState {
  return {
    sourceFilter: 'all',
    agentFilter: 'all',
    modelFilter: 'all',
    activeTags: new Set(),
    searchQuery: '',
    hideTinyChats: true,
    sortBy: 'newest',
    ...overrides,
  };
}

const emptyCtx: MatchFilterContext = {
  customTitles: {},
  favorites: new Set(),
};

describe('MatchHistory pure filters & faceted counts', () => {
  const sampleMatches: MatchSummary[] = [
    makeSummary({
      id: 'local-claude-1',
      source: 'local',
      mascotId: 'claude',
      agent: 'claude-code',
      agentLabel: 'CLAUDE CODE',
      cleanModelName: 'CLAUDE SONNET 4',
      outcome: 'VICTORY',
      badges: ['CLUTCH'],
      startedAt: '2026-12-23T15:00:00Z',
      stats: { totalCostUsd: 1.4, errors: 3, retries: 2 } as MatchSummary['stats'],
    }),
    makeSummary({
      id: 'local-claude-tiny',
      source: 'local',
      mascotId: 'claude',
      agent: 'claude-code',
      agentLabel: 'CLAUDE CODE',
      cleanModelName: 'CLAUDE SONNET 4',
      outcome: 'ABORTED',
      eventCount: 2,
      stats: {
        turns: 1,
        fileEdits: 0,
        fileCreates: 0,
        commandsRun: 0,
        totalCostUsd: 0.01,
      } as MatchSummary['stats'],
    }),
    makeSummary({
      id: 'local-antigravity-1',
      source: 'local',
      mascotId: 'antigravity',
      agent: 'antigravity',
      agentLabel: 'ANTIGRAVITY',
      model: 'gemini-2.5-pro',
      cleanModelName: 'GEMINI PRO',
      outcome: 'VICTORY',
      badges: ['ONE-SHOT'],
      startedAt: '2026-12-23T14:00:00Z',
      stats: { totalCostUsd: 0.12 } as MatchSummary['stats'],
    }),
    makeSummary({
      id: 'demo-codex-1',
      source: 'demo',
      mascotId: 'codex',
      agent: 'codex',
      agentLabel: 'CODEX',
      model: 'gpt-5-codex',
      cleanModelName: 'CODEX',
      outcome: 'VICTORY',
      badges: ['TOKEN BURN'],
      startedAt: '2026-12-23T13:00:00Z',
      stats: { totalCostUsd: 2.1 } as MatchSummary['stats'],
    }),
    makeSummary({
      id: 'demo-deepseek-1',
      source: 'demo',
      mascotId: 'deepseek',
      agent: 'deepseek',
      agentLabel: 'DEEPSEEK',
      model: 'deepseek-r1',
      cleanModelName: 'DEEPSEEK R1',
      outcome: 'DEFEAT',
      badges: ['LOOP DETECTED'],
      startedAt: '2026-12-23T12:00:00Z',
      stats: { totalCostUsd: 0.85, errors: 5, retries: 4 } as MatchSummary['stats'],
    }),
    makeSummary({
      id: 'upload-cursor-1',
      source: 'upload',
      mascotId: 'cursor',
      agent: 'cursor',
      agentLabel: 'CURSOR',
      model: 'claude-opus-4-1',
      cleanModelName: 'CLAUDE OPUS 4',
      outcome: 'VICTORY',
      badges: [],
      startedAt: '2026-12-23T11:00:00Z',
      stats: { totalCostUsd: 0.45 } as MatchSummary['stats'],
    }),
  ];

  it('never leaks Claude cards into non-Claude agent filters', () => {
    for (const agent of ['antigravity', 'codex', 'cursor', 'deepseek', 'muse'] as const) {
      const results = filterAndSortMatches(
        sampleMatches,
        defaultState({ agentFilter: agent }),
        emptyCtx,
      );
      expect(results.every((m) => m.mascotId !== 'claude')).toBe(true);
      expect(results.every((m) => resolveMatchAgentKey(m) === agent)).toBe(true);
    }
  });

  it('guarantees every agent button count matches the EXACT number of cards shown when clicked', () => {
    const baseState = defaultState({ sourceFilter: 'local', hideTinyChats: true });
    const agentCounts = computeAgentCounts(sampleMatches, baseState, emptyCtx);

    for (const agent of [
      'all',
      'claude',
      'codex',
      'antigravity',
      'cursor',
      'deepseek',
      'muse',
    ] as const) {
      const cards = filterAndSortMatches(
        sampleMatches,
        { ...baseState, agentFilter: agent },
        emptyCtx,
      );
      expect(cards.length).toBe(agentCounts[agent]);
    }

    // Specifically: local has 1 non-tiny Claude + 1 Antigravity, 0 Codex/Cursor/DeepSeek/Muse
    expect(agentCounts.all).toBe(2);
    expect(agentCounts.claude).toBe(1);
    expect(agentCounts.antigravity).toBe(1);
    expect(agentCounts.codex).toBe(0);
    expect(agentCounts.muse).toBe(0);
  });

  it('guarantees every source tab count matches the EXACT number of cards shown when clicked', () => {
    const baseState = defaultState({ agentFilter: 'claude', hideTinyChats: true });
    const sourceCounts = computeSourceCounts(sampleMatches, baseState, emptyCtx);

    for (const src of ['all', 'local', 'demo', 'upload'] as const) {
      const cards = filterAndSortMatches(
        sampleMatches,
        { ...baseState, sourceFilter: src },
        emptyCtx,
      );
      expect(cards.length).toBe(sourceCounts[src]);
    }

    expect(sourceCounts.local).toBe(1);
    expect(sourceCounts.demo).toBe(0);
  });

  it('guarantees every outcome/highlight/favorites tag count matches displayed cards', () => {
    const ctx: MatchFilterContext = {
      customTitles: { 'local-antigravity-1': 'MY CUSTOM STARRED RUN' },
      favorites: new Set(['local-antigravity-1']),
    };
    const baseState = defaultState({ hideTinyChats: true });
    const tagCounts = computeTagCounts(sampleMatches, baseState, ctx);

    for (const tag of [
      'victory',
      'defeat',
      'clutch',
      'loop',
      'token-burn',
      'one-shot',
      'favorites',
    ] as const) {
      const cards = filterAndSortMatches(
        sampleMatches,
        { ...baseState, activeTags: new Set([tag]) },
        ctx,
      );
      expect(cards.length).toBe(tagCounts[tag]);
    }

    expect(tagCounts.favorites).toBe(1);
    expect(tagCounts.defeat).toBe(1);
    expect(tagCounts['one-shot']).toBe(1);
  });

  it('handles empty categories, model filter, search on custom titles, and hideTinyChats toggle', () => {
    // Muse has 0 matches -> empty list (zero Claude leakage)
    const museCards = filterAndSortMatches(
      sampleMatches,
      defaultState({ agentFilter: 'muse' }),
      emptyCtx,
    );
    expect(museCards).toHaveLength(0);

    // Model filter strictly isolates GEMINI PRO
    const geminiCards = filterAndSortMatches(
      sampleMatches,
      defaultState({ modelFilter: 'GEMINI PRO' }),
      emptyCtx,
    );
    expect(geminiCards.map((m) => m.id)).toEqual(['local-antigravity-1']);

    // Search finds custom renamed title
    const searchCards = filterAndSortMatches(
      sampleMatches,
      defaultState({ searchQuery: 'starred run' }),
      {
        customTitles: { 'local-antigravity-1': 'MY CUSTOM STARRED RUN' },
        favorites: new Set(),
      },
    );
    expect(searchCards.map((m) => m.id)).toEqual(['local-antigravity-1']);

    // Turning hideTinyChats OFF reveals tiny Claude chat
    const withTiny = filterAndSortMatches(
      sampleMatches,
      defaultState({ hideTinyChats: false, agentFilter: 'claude' }),
      emptyCtx,
    );
    expect(withTiny.map((m) => m.id)).toEqual(['local-claude-1', 'local-claude-tiny']);

    // Available models lists unique exact model IDs
    expect(computeAvailableModels(sampleMatches, true)).toEqual([
      'claude-opus-4-1',
      'claude-sonnet-4-20250514',
      'deepseek-r1',
      'gemini-2.5-pro',
      'gpt-5-codex',
    ]);
  });

  it('supports Unknown model fallback and hides conversationTitle from search in Streamer Mode', () => {
    const matchesWithPrivateTitle = [
      makeSummary({
        id: 'priv-1',
        title: '1V4 CLUTCH RECOVERY',
        conversationTitle: 'Migrate secret payroll ledger',
        model: '',
        cleanModelName: 'AI MODEL',
      }),
    ];

    expect(computeAvailableModels(matchesWithPrivateTitle, true)).toEqual(['Unknown model']);
    expect(
      filterAndSortMatches(
        matchesWithPrivateTitle,
        defaultState({ modelFilter: 'Unknown model' }),
        emptyCtx,
      ).map((m) => m.id),
    ).toEqual(['priv-1']);

    // Hidden in Streamer Mode ON
    expect(
      filterAndSortMatches(
        matchesWithPrivateTitle,
        defaultState({ searchQuery: 'payroll ledger' }),
        { customTitles: {}, favorites: new Set(), streamerMode: true },
      ),
    ).toHaveLength(0);

    // Searchable when Streamer Mode OFF
    expect(
      filterAndSortMatches(
        matchesWithPrivateTitle,
        defaultState({ searchQuery: 'payroll ledger' }),
        { customTitles: {}, favorites: new Set(), streamerMode: false },
      ).map((m) => m.id),
    ).toEqual(['priv-1']);
  });

  it('sorts cleanly by expensive and chaotic', () => {
    const byCost = filterAndSortMatches(
      sampleMatches,
      defaultState({ sortBy: 'expensive' }),
      emptyCtx,
    );
    expect(byCost[0]?.id).toBe('demo-codex-1');

    const byChaos = filterAndSortMatches(
      sampleMatches,
      defaultState({ sortBy: 'chaotic' }),
      emptyCtx,
    );
    expect(byChaos[0]?.id).toBe('demo-deepseek-1');
  });
});
