import { describe, expect, it } from 'vitest';
import {
  buildPlaybackTimeline,
  formatActionLogLabel,
  formatCompactDuration,
  groupActionLogEvents,
  type AgentEvent,
  type MatchReplay,
} from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';

function makeReplay(
  events: AgentEvent[],
  durationMs: number,
  highlights: MatchReplay['highlights'] = [],
): MatchReplay {
  return {
    id: 'test-replay-01',
    title: 'Long Session Test',
    agent: 'Claude Code',
    model: 'claude-sonnet-4-20250514',
    mascotId: 'claude',
    agentLabel: 'CLAUDE CODE',
    cleanModelName: 'CLAUDE SONNET 4',
    projectName: 'sample-app',
    source: 'local',
    startedAt: '2026-12-23T00:00:00.000Z',
    durationMs,
    outcome: 'VICTORY',
    badges: highlights.map((h) => h.badge),
    highlights,
    stats: {
      totalTokens: 20_000,
      inputTokens: 15_000,
      outputTokens: 5_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalCostUsd: 0.12,
      turns: 4,
      filesTouched: 2,
      fileReads: 2,
      fileEdits: 2,
      fileCreates: 0,
      fileDeletes: 0,
      commandsRun: 1,
      testsPassed: 1,
      testsFailed: 1,
      errors: 0,
      retries: 1,
    },
    files: ['src/a.ts', 'src/b.ts'],
    events,
  };
}

describe('Smart Pacing & Highlight Mode (src/core/pacing.ts)', () => {
  it('formats compact durations cleanly across seconds, minutes, and hours', () => {
    expect(formatCompactDuration(0)).toBe('0s');
    expect(formatCompactDuration(42_000)).toBe('42s');
    expect(formatCompactDuration(14 * 60_000)).toBe('14m');
    expect(formatCompactDuration(2 * 60_000 + 30_000)).toBe('2m 30s');
    expect(formatCompactDuration(2 * 3_600_000 + 15 * 60_000)).toBe('2h 15m');
    expect(formatCompactDuration(45 * 3_600_000)).toBe('45h');
    expect(formatCompactDuration(45 * 3_600_000 + 12 * 60_000)).toBe('45h');
  });

  it('compresses a 12-hour idle-gap session without mutating the original replay and remaps highlights', () => {
    const H = 3_600_000;
    const events: AgentEvent[] = [
      { id: 'e0', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Match started' },
      { id: 'e1', type: 'FILE_READ', timestamp: 1_000, offsetMs: 1_000, turn: 1, filePath: 'src/a.ts', summary: 'Reading a.ts' },
      // 5 hour idle gap
      { id: 'e2', type: 'TEST_FAIL', timestamp: 5 * H, offsetMs: 5 * H, turn: 2, summary: 'Code broke (2 failed)' },
      // 4 hour idle gap
      { id: 'e3', type: 'FILE_EDIT', timestamp: 9 * H, offsetMs: 9 * H, turn: 3, filePath: 'src/a.ts', summary: 'Writing code (+20)' },
      { id: 'e4', type: 'TEST_PASS', timestamp: 9 * H + 1_000, offsetMs: 9 * H + 1_000, turn: 3, summary: 'Tests passed!' },
      { id: 'hl-1', type: 'HIGHLIGHT', timestamp: 9 * H + 1_010, offsetMs: 9 * H + 1_010, turn: 3, summary: 'CLUTCH SAVE!', highlight: 'CLUTCH' },
      // 3 hour idle gap to end
      { id: 'e5', type: 'SESSION_END', timestamp: 12 * H, offsetMs: 12 * H, turn: 3, summary: 'Victory!' },
    ];
    const originalHighlights: MatchReplay['highlights'] = [
      {
        id: 'hl-1',
        badge: 'CLUTCH',
        offsetMs: 9 * H + 1_000,
        eventId: 'e4',
        title: 'CLUTCH SAVE!',
        description: 'Recovered after failures.',
        clipStartMs: 9 * H - 3_000,
        clipEndMs: 9 * H + 6_000,
      },
    ];
    const replay = makeReplay(events, 12 * H, originalHighlights);
    const snapshotBefore = JSON.stringify(replay);

    const paced = buildPlaybackTimeline(replay, { smartPacing: true, mode: 'full' });

    // Original replay must never be mutated
    expect(JSON.stringify(replay)).toBe(snapshotBefore);

    expect(paced.realDurationMs).toBe(12 * H);
    expect(paced.isCompressed).toBe(true);
    expect(paced.pacedDurationMs).toBeLessThan(15_000);
    expect(paced.keptEventCount).toBe(events.length);
    expect(paced.totalEventCount).toBe(events.length);

    // Every consecutive gap respects maxIdleGapMs (1300ms) and stays strictly increasing
    for (let i = 1; i < paced.replay.events.length; i += 1) {
      const prev = paced.replay.events[i - 1]!;
      const curr = paced.replay.events[i]!;
      expect(curr.offsetMs).toBeGreaterThan(prev.offsetMs);
      expect(curr.offsetMs - prev.offsetMs).toBeLessThanOrEqual(1_300);
    }

    // Remapped highlight matches remapped anchor event and stays inside paced bounds
    const remappedAnchor = paced.replay.events.find((e) => e.id === 'e4')!;
    const remappedHl = paced.replay.highlights[0]!;
    expect(remappedHl.offsetMs).toBe(remappedAnchor.offsetMs);
    expect(remappedHl.clipStartMs).toBeGreaterThanOrEqual(0);
    expect(remappedHl.clipEndMs).toBeLessThanOrEqual(paced.pacedDurationMs);
    expect(remappedHl.clipEndMs).toBeGreaterThan(remappedHl.clipStartMs);
  });

  it('dynamically scales dense 1000-event sessions to stay within target duration while staying monotonic', () => {
    const events: AgentEvent[] = [
      { id: 'start', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Start' },
    ];
    for (let i = 1; i <= 1000; i += 1) {
      events.push({
        id: `ev-${i}`,
        type: i % 5 === 0 ? 'FILE_EDIT' : 'FILE_READ',
        timestamp: i * 500,
        offsetMs: i * 500,
        turn: Math.ceil(i / 20),
        summary: 'Action',
      });
    }
    const durationMs = 1000 * 500;
    const replay = makeReplay(events, durationMs);
    const paced = buildPlaybackTimeline(replay, {
      smartPacing: true,
      mode: 'full',
      targetMaxDurationMs: 90_000,
    });

    expect(paced.isCompressed).toBe(true);
    expect(paced.pacedDurationMs).toBeLessThanOrEqual(92_000);
    expect(paced.pacedDurationMs).toBeGreaterThanOrEqual(30_000);

    for (let i = 1; i < paced.replay.events.length; i += 1) {
      expect(paced.replay.events[i]!.offsetMs).toBeGreaterThan(
        paced.replay.events[i - 1]!.offsetMs,
      );
    }
  });

  it('preserves natural pacing on short demo matches in full mode', () => {
    for (const demo of DEMO_MATCHES) {
      const paced = buildPlaybackTimeline(demo, { smartPacing: true, mode: 'full' });
      expect(paced.isCompressed).toBe(false);
      expect(paced.pacedDurationMs).toBe(demo.durationMs);
      expect(paced.keptEventCount).toBe(demo.events.length);
    }
  });

  it('filters to high-impact moments + 1 context event before/after in Highlight Mode', () => {
    const events: AgentEvent[] = [
      { id: 'e0', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Match started' },
      { id: 'e1', type: 'FILE_READ', timestamp: 1_000, offsetMs: 1_000, turn: 1, summary: 'Reading 1' },
      { id: 'e2', type: 'FILE_READ', timestamp: 2_000, offsetMs: 2_000, turn: 1, summary: 'Reading 2' },
      { id: 'e3', type: 'FILE_READ', timestamp: 3_000, offsetMs: 3_000, turn: 1, summary: 'Reading 3' },
      { id: 'e4', type: 'FILE_EDIT', timestamp: 4_000, offsetMs: 4_000, turn: 2, summary: 'Before fail' },
      { id: 'e5', type: 'TEST_FAIL', timestamp: 5_000, offsetMs: 5_000, turn: 2, summary: 'Code broke' },
      { id: 'e6', type: 'FILE_EDIT', timestamp: 6_000, offsetMs: 6_000, turn: 2, summary: 'After fail' },
      { id: 'e7', type: 'FILE_READ', timestamp: 7_000, offsetMs: 7_000, turn: 3, summary: 'Quiet read 1' },
      { id: 'e8', type: 'FILE_READ', timestamp: 8_000, offsetMs: 8_000, turn: 3, summary: 'Quiet read 2' },
      { id: 'e9', type: 'FILE_READ', timestamp: 9_000, offsetMs: 9_000, turn: 3, summary: 'Quiet read 3' },
      { id: 'e10', type: 'BIG_BUILD_WIN', timestamp: 10_000, offsetMs: 10_000, turn: 4, summary: 'Big build passed!' },
      { id: 'e11', type: 'SESSION_END', timestamp: 11_000, offsetMs: 11_000, turn: 4, summary: 'Victory!' },
    ];
    const replay = makeReplay(events, 60_000, [
      {
        id: 'hl-win',
        badge: 'CLUTCH',
        offsetMs: 10_000,
        eventId: 'e10',
        title: 'CLUTCH SAVE!',
        description: 'Recovered cleanly.',
        clipStartMs: 6_000,
        clipEndMs: 15_000,
      },
    ]);

    const hlPaced = buildPlaybackTimeline(replay, { smartPacing: true, mode: 'highlights' });
    const keptIds = hlPaced.replay.events.map((e) => e.id);

    expect(hlPaced.mode).toBe('highlights');
    expect(keptIds).toContain('e0'); // SESSION_START
    expect(keptIds).toContain('e4'); // 1 context before TEST_FAIL
    expect(keptIds).toContain('e5'); // TEST_FAIL
    expect(keptIds).toContain('e6'); // 1 context after TEST_FAIL
    expect(keptIds).toContain('e9'); // 1 context before BIG_BUILD_WIN
    expect(keptIds).toContain('e10'); // BIG_BUILD_WIN
    expect(keptIds).toContain('e11'); // SESSION_END
    // Quiet middle reads dropped
    expect(keptIds).not.toContain('e2');
    expect(keptIds).not.toContain('e7');
    expect(hlPaced.pacedDurationMs).toBeLessThanOrEqual(28_000);
    expect(hlPaced.replay.highlights[0]!.offsetMs).toBe(
      hlPaced.replay.events.find((e) => e.id === 'e10')!.offsetMs,
    );
  });

  it('keeps a representative sample in Highlight Mode when a session has no dramatic events', () => {
    const events: AgentEvent[] = [
      { id: 's', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Start' },
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `r-${i}`,
        type: 'FILE_READ' as const,
        timestamp: (i + 1) * 1_000,
        offsetMs: (i + 1) * 1_000,
        turn: 1,
        summary: 'Reading file',
      })),
      { id: 'end', type: 'SESSION_END', timestamp: 25_000, offsetMs: 25_000, turn: 1, summary: 'Done' },
    ];
    const replay = makeReplay(events, 25_000);
    const hlPaced = buildPlaybackTimeline(replay, { mode: 'highlights' });

    expect(hlPaced.keptEventCount).toBeGreaterThan(2);
    expect(hlPaced.keptEventCount).toBeLessThan(events.length);
  });
});

describe('Action Log formatting & grouping (src/core/actionLog.ts)', () => {
  it('groups consecutive identical non-dramatic actions (e.g. Using MCP tool ×6) while keeping dramatic events ungrouped', () => {
    const events: AgentEvent[] = [
      { id: 'start', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Start' },
      { id: 'th1', type: 'THINKING', timestamp: 100, offsetMs: 100, turn: 1, summary: 'Thinking' },
      { id: 'm1', type: 'MCP_CALL', timestamp: 1_000, offsetMs: 1_000, turn: 1, toolName: 'github:search', summary: 'Using MCP tool' },
      { id: 'm2', type: 'MCP_CALL', timestamp: 1_500, offsetMs: 1_500, turn: 1, toolName: 'github:search', summary: 'Using MCP tool' },
      { id: 'm3', type: 'MCP_CALL', timestamp: 2_000, offsetMs: 2_000, turn: 1, toolName: 'github:get', summary: 'Using MCP tool' },
      { id: 'm4', type: 'MCP_CALL', timestamp: 2_500, offsetMs: 2_500, turn: 1, toolName: 'github:list', summary: 'Using MCP tool' },
      { id: 'm5', type: 'MCP_CALL', timestamp: 3_000, offsetMs: 3_000, turn: 1, toolName: 'github:diff', summary: 'Using MCP tool' },
      { id: 'm6', type: 'MCP_CALL', timestamp: 3_500, offsetMs: 3_500, turn: 1, toolName: 'github:pr', summary: 'Using MCP tool' },
      { id: 'f1', type: 'TEST_FAIL', timestamp: 4_000, offsetMs: 4_000, turn: 2, summary: 'Code broke (2 failed)' },
      { id: 'f2', type: 'TEST_FAIL', timestamp: 5_000, offsetMs: 5_000, turn: 2, summary: 'Code broke (2 failed)' },
      { id: 'p1', type: 'PANIC_DELETE', timestamp: 6_000, offsetMs: 6_000, turn: 2, summary: 'Panic rollback!' },
      { id: 'p2', type: 'PANIC_DELETE', timestamp: 6_500, offsetMs: 6_500, turn: 2, summary: 'Panic rollback!' },
      { id: 'end', type: 'SESSION_END', timestamp: 7_000, offsetMs: 7_000, turn: 2, summary: 'Victory!' },
    ];

    const grouped = groupActionLogEvents(events);

    // THINKING is excluded
    expect(grouped.some((g) => g.event.type === 'THINKING')).toBe(false);

    // 6 consecutive MCP_CALL events collapse into 1 entry with count=6
    const mcpEntry = grouped.find((g) => g.event.type === 'MCP_CALL')!;
    expect(mcpEntry.label).toBe('Using MCP tool');
    expect(mcpEntry.count).toBe(6);
    expect(mcpEntry.offsetMs).toBe(3_500);
    expect(mcpEntry.eventIds).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);

    // Dramatic events NEVER collapse
    const failEntries = grouped.filter((g) => g.event.type === 'TEST_FAIL');
    expect(failEntries).toHaveLength(2);
    expect(failEntries[0]!.count).toBe(1);
    expect(failEntries[1]!.count).toBe(1);

    const panicEntries = grouped.filter((g) => g.event.type === 'PANIC_DELETE');
    expect(panicEntries).toHaveLength(2);
  });

  it('never formats Burning money ($0.00) and throttles repeated TOKEN_UPDATE burn spam', () => {
    const zeroHighlight: AgentEvent = {
      id: 'hl-zero',
      type: 'HIGHLIGHT',
      timestamp: 1_000,
      offsetMs: 1_000,
      turn: 1,
      summary: 'TOKEN BURN!',
      highlight: 'TOKEN BURN',
      costUsd: 0.003,
      cumulativeCostUsd: 0.004,
    };
    expect(formatActionLogLabel(zeroHighlight)).toBe('Burning money!');
    expect(formatActionLogLabel(zeroHighlight)).not.toContain('$0.00');

    const tinyTokenUpdate: AgentEvent = {
      id: 'tu-tiny',
      type: 'TOKEN_UPDATE',
      timestamp: 1_200,
      offsetMs: 1_200,
      turn: 1,
      summary: 'Using tokens',
      costUsd: 0.002,
    };
    expect(formatActionLogLabel(tinyTokenUpdate)).toBe('Spending tokens');
    expect(formatActionLogLabel(tinyTokenUpdate)).not.toContain('$0.00');

    const events: AgentEvent[] = [
      tinyTokenUpdate,
      { id: 'tu-1', type: 'TOKEN_UPDATE', timestamp: 2_000, offsetMs: 2_000, turn: 1, summary: 'Tokens', costUsd: 0.45 },
      { id: 'tu-2', type: 'TOKEN_UPDATE', timestamp: 2_500, offsetMs: 2_500, turn: 1, summary: 'Tokens', costUsd: 0.50 },
      { id: 'tu-3', type: 'TOKEN_UPDATE', timestamp: 3_000, offsetMs: 3_000, turn: 1, summary: 'Tokens', costUsd: 0.55 },
      { id: 'r1', type: 'FILE_READ', timestamp: 3_500, offsetMs: 3_500, turn: 2, summary: 'Reading' },
      { id: 'r2', type: 'FILE_READ', timestamp: 4_000, offsetMs: 4_000, turn: 2, summary: 'Reading' },
      { id: 'tu-4', type: 'TOKEN_UPDATE', timestamp: 9_000, offsetMs: 9_000, turn: 3, summary: 'Tokens', costUsd: 0.62 },
    ];

    const grouped = groupActionLogEvents(events);
    const burnRows = grouped.filter((g) => g.event.type === 'TOKEN_UPDATE');

    // tinyTokenUpdate filtered out; tu-2 & tu-3 throttled by cooldown; tu-1 & tu-4 kept
    expect(burnRows.map((b) => b.id)).toEqual(['tu-1', 'tu-4']);
    expect(burnRows[0]!.label).toBe('Burning money ($0.45)');
    expect(burnRows[1]!.label).toBe('Burning money ($0.62)');
  });

  it('deduplicates back-to-back TOKEN_UPDATE + TOKEN BURN HIGHLIGHT at the same moment into one highlight row', () => {
    const events: AgentEvent[] = [
      { id: 'r1', type: 'FILE_READ', timestamp: 1_000, offsetMs: 1_000, turn: 1, summary: 'Reading' },
      { id: 'tu-spike', type: 'TOKEN_UPDATE', timestamp: 5_000, offsetMs: 5_000, turn: 2, summary: 'Using tokens', costUsd: 0.43 },
      {
        id: 'hl-burn',
        type: 'HIGHLIGHT',
        timestamp: 5_010,
        offsetMs: 5_010,
        turn: 2,
        summary: 'TOKEN BURN!',
        highlight: 'TOKEN BURN',
        costUsd: 0.43,
      },
      { id: 'ed1', type: 'FILE_EDIT', timestamp: 6_000, offsetMs: 6_000, turn: 2, summary: 'Writing code (+10)', diff: { added: 10, removed: 0 } },
    ];

    const grouped = groupActionLogEvents(events);
    const burnRows = grouped.filter((g) => g.label.startsWith('Burning money'));

    expect(burnRows).toHaveLength(1);
    expect(burnRows[0]!.id).toBe('hl-burn');
    expect(burnRows[0]!.event.type).toBe('HIGHLIGHT');
    expect(burnRows[0]!.label).toBe('Burning money ($0.43)');
    expect(burnRows[0]!.count).toBe(1);
    expect(burnRows[0]!.eventIds).toEqual(['tu-spike', 'hl-burn']);
  });
});
