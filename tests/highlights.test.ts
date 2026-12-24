import { describe, expect, it } from 'vitest';
import {
  detectHighlights,
  formatHighlightLabel,
  type AgentEvent,
  type MatchStats,
} from '../src/core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../src/demos/index.js';

function emptyStats(overrides: Partial<MatchStats> = {}): MatchStats {
  return {
    totalTokens: 10_000,
    inputTokens: 8_000,
    outputTokens: 2_000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalCostUsd: 0.08,
    turns: 3,
    filesTouched: 2,
    fileReads: 2,
    fileEdits: 1,
    fileCreates: 0,
    fileDeletes: 0,
    commandsRun: 1,
    testsPassed: 1,
    testsFailed: 0,
    errors: 0,
    retries: 0,
    ...overrides,
  };
}

describe('Highlight Detector & 5 Built-in Demo Matches', () => {
  it('formats clean highlight labels without HIGHLIGHT // prefix', () => {
    expect(formatHighlightLabel('CLUTCH')).toBe('CLUTCH SAVE!');
    expect(formatHighlightLabel('TOKEN BURN')).toBe('TOKEN BURN!');
    expect(formatHighlightLabel('LOOP DETECTED')).toBe('LOOP DETECTED!');
    expect(formatHighlightLabel('ONE-SHOT')).toBe('ONE-SHOT!');
  });

  it('detects ONE-SHOT on clean fast victories with 0 failures', () => {
    const events: AgentEvent[] = [
      { id: '1', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Match started' },
      { id: '2', type: 'FILE_EDIT', timestamp: 2000, offsetMs: 2000, turn: 1, filePath: 'src/a.ts', summary: 'Writing code (+12)' },
      { id: '3', type: 'TEST_PASS', timestamp: 4000, offsetMs: 4000, turn: 2, summary: 'Tests passed!' },
      { id: '4', type: 'SESSION_END', timestamp: 5000, offsetMs: 5000, turn: 2, summary: 'Victory!' },
    ];
    const res = detectHighlights({
      events,
      stats: emptyStats({ turns: 2, testsFailed: 0, errors: 0 }),
      outcome: 'VICTORY',
      durationMs: 5000,
    });
    expect(res.badges).toEqual(['ONE-SHOT']);
  });

  it('detects LOOP DETECTED when editing the same file 3+ times consecutively', () => {
    const events: AgentEvent[] = [
      { id: '1', type: 'FILE_EDIT', timestamp: 1000, offsetMs: 1000, turn: 1, filePath: 'src/bug.ts', summary: 'Writing code' },
      { id: '2', type: 'FILE_EDIT', timestamp: 2000, offsetMs: 2000, turn: 2, filePath: 'src/bug.ts', summary: 'Writing code' },
      { id: '3', type: 'FILE_EDIT', timestamp: 3000, offsetMs: 3000, turn: 3, filePath: 'src/bug.ts', summary: 'Writing code' },
    ];
    const res = detectHighlights({
      events,
      stats: emptyStats({ fileEdits: 3, testsFailed: 2, turns: 4 }),
      outcome: 'DEFEAT',
      durationMs: 4000,
    });
    expect(res.badges).toContain('LOOP DETECTED');
  });

  it('detects TOKEN BURN on high session cost or rapid token burst', () => {
    const events: AgentEvent[] = [
      {
        id: '1',
        type: 'TOKEN_UPDATE',
        timestamp: 1000,
        offsetMs: 1000,
        turn: 1,
        summary: 'Using tokens',
        tokens: { input: 60_000, output: 10_000 },
        costUsd: 0.45,
      },
      {
        id: '2',
        type: 'TOKEN_UPDATE',
        timestamp: 5000,
        offsetMs: 5000,
        turn: 2,
        summary: 'Using tokens',
        tokens: { input: 60_000, output: 12_000 },
        costUsd: 0.55,
      },
    ];
    const res = detectHighlights({
      events,
      stats: emptyStats({ totalTokens: 142_000, totalCostUsd: 1.0, testsFailed: 1 }),
      outcome: 'DEFEAT',
      durationMs: 6000,
    });
    expect(res.badges).toContain('TOKEN BURN');
    const burnHl = res.highlights.find((h) => h.badge === 'TOKEN BURN');
    expect(burnHl?.costUsd).toBeGreaterThanOrEqual(0.05);
    expect(burnHl?.description).not.toContain('$0.00');
  });

  it('never triggers TOKEN BURN when real USD cost is $0.00 or below $0.05 even with high token count', () => {
    const events: AgentEvent[] = [
      {
        id: '1',
        type: 'TOKEN_UPDATE',
        timestamp: 1000,
        offsetMs: 1000,
        turn: 1,
        summary: 'Using tokens',
        tokens: { input: 100_000, output: 10_000 },
        costUsd: 0.004,
      },
      {
        id: '2',
        type: 'TOKEN_UPDATE',
        timestamp: 2000,
        offsetMs: 2000,
        turn: 1,
        summary: 'Using tokens',
        tokens: { input: 90_000, output: 5_000 },
        costUsd: 0,
      },
    ];
    const res = detectHighlights({
      events,
      stats: emptyStats({ totalTokens: 205_000, totalCostUsd: 0.004, testsFailed: 1 }),
      outcome: 'DEFEAT',
      durationMs: 3000,
    });
    expect(res.badges).not.toContain('TOKEN BURN');
  });

  it('detects CLUTCH on recovery victory after multiple consecutive failures', () => {
    const events: AgentEvent[] = [
      { id: '1', type: 'TEST_FAIL', timestamp: 1000, offsetMs: 1000, turn: 1, summary: 'Code broke' },
      { id: '2', type: 'TEST_FAIL', timestamp: 2000, offsetMs: 2000, turn: 2, summary: 'Code broke' },
      { id: '3', type: 'ERROR', timestamp: 3000, offsetMs: 3000, turn: 3, summary: 'Hit an error' },
      { id: '4', type: 'TEST_PASS', timestamp: 5000, offsetMs: 5000, turn: 4, summary: 'Tests passed!' },
      { id: '5', type: 'SESSION_END', timestamp: 6000, offsetMs: 6000, turn: 4, summary: 'Victory!' },
    ];
    const res = detectHighlights({
      events,
      stats: emptyStats({ testsFailed: 2, errors: 1, testsPassed: 1, turns: 4 }),
      outcome: 'VICTORY',
      durationMs: 6000,
    });
    expect(res.badges).toContain('CLUTCH');
    expect(res.badges).not.toContain('ONE-SHOT');
  });

  it('ships 5 rich demo matches with distinct mascots, clean models, new event types, and clean highlights', () => {
    expect(DEMO_MATCHES).toHaveLength(5);

    for (const demo of DEMO_MATCHES) {
      expect(demo.source).toBe('demo');
      for (const ev of demo.events) {
        if (ev.type === 'HIGHLIGHT') {
          expect(ev.summary).not.toContain('HIGHLIGHT //');
        }
      }
    }

    // Demo 1: Claude Clutch
    const d1 = getDemoMatchById('demo-claude-clutch');
    expect(d1?.mascotId).toBe('claude');
    expect(d1?.agentLabel).toBe('CLAUDE CODE');
    expect(d1?.cleanModelName).toBe('CLAUDE SONNET 4');
    expect(d1?.badges).toContain('CLUTCH');
    expect(d1?.badges).toContain('TOKEN BURN');
    expect(d1?.events.some((e) => e.type === 'PANIC_DELETE')).toBe(true);
    expect(d1?.events.some((e) => e.type === 'BIG_BUILD_WIN')).toBe(true);
    expect(d1?.events.filter((e) => e.type === 'SUBAGENT_SPAWN')).toHaveLength(2);
    expect(d1?.events.some((e) => e.reasoningEffort === 'max')).toBe(true);

    // Demo 2: Antigravity One-Shot
    const d2 = getDemoMatchById('demo-antigravity-oneshot');
    expect(d2?.mascotId).toBe('antigravity');
    expect(d2?.agentLabel).toBe('ANTIGRAVITY');
    expect(d2?.cleanModelName).toBe('GEMINI PRO');
    expect(d2?.badges).toContain('ONE-SHOT');
    expect(d2?.events.some((e) => e.type === 'WEB_SEARCH')).toBe(true);
    expect(d2?.events.some((e) => e.type === 'MCP_CALL')).toBe(true);
    expect(d2?.events.some((e) => e.type === 'SUBAGENT_SPAWN' && e.subagentRole === 'EXPLORE')).toBe(true);

    // Demo 3: DeepSeek Overheat
    const d3 = getDemoMatchById('demo-deepseek-overheat');
    expect(d3?.mascotId).toBe('deepseek');
    expect(d3?.agentLabel).toBe('DEEPSEEK');
    expect(d3?.cleanModelName).toBe('DEEPSEEK R1');
    expect(d3?.badges).toContain('LOOP DETECTED');
    expect(d3?.events.some((e) => e.type === 'OVERHEAT')).toBe(true);
    expect(d3?.events.some((e) => e.type === 'BIG_BUILD_WIN')).toBe(true);
    expect(d3?.outcome).toBe('VICTORY');

    // Demo 4: Codex Speedrun
    const d4 = getDemoMatchById('demo-codex-speedrun');
    expect(d4?.mascotId).toBe('codex');
    expect(d4?.agentLabel).toBe('CODEX');
    expect(d4?.cleanModelName).toBe('CODEX');
    expect(d4?.events.some((e) => e.type === 'SUBAGENT_SPAWN' && e.subagentRole === 'TEST')).toBe(true);
    expect(d4?.events.some((e) => e.type === 'MCP_CALL')).toBe(true);
    expect(d4?.events.some((e) => e.type === 'BIG_BUILD_WIN')).toBe(true);

    // Demo 5: Muse Creative
    const d5 = getDemoMatchById('demo-muse-creative');
    expect(d5?.mascotId).toBe('muse');
    expect(d5?.agentLabel).toBe('MUSE');
    expect(d5?.cleanModelName).toBe('MUSE');
    expect(d5?.events.some((e) => e.type === 'WEB_SEARCH')).toBe(true);
    expect(d5?.events.some((e) => e.type === 'MCP_CALL')).toBe(true);
    expect(d5?.events.some((e) => e.type === 'PANIC_DELETE')).toBe(true);
    expect(d5?.outcome).toBe('VICTORY');
  });
});
