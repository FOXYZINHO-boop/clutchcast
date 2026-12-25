import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LocalSessionStore } from '../src/cli/discover.js';
import {
  getLiveMatchRevision,
  LIVE_SCAN_INTERVAL_MS,
  liveUntilForMtime,
} from '../src/cli/liveSessions.js';
import { isLiveMatch } from '../src/core/liveActivity.js';
import { sanitizeMatchReplay, toMatchSummary, type MatchSummary } from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import { collectLiveAlerts } from '../src/web/utils/liveAlerts.js';
import {
  computeAgentCounts,
  computeAvailableProjects,
  computeSourceCounts,
  computeTagCounts,
  filterAndSortMatches,
  isTinyHistoryMatch,
  matchesPeriod,
  type MatchFilterState,
} from '../src/web/utils/matchFilters.js';

const sample = DEMO_MATCHES[0]!;
const now = new Date(2026, 11, 28, 12).getTime();
const date = (day: number, hour = 0) => new Date(2026, 11, day, hour).toISOString();

function match(partial: Partial<MatchSummary> = {}): MatchSummary {
  return { ...toMatchSummary(sample), source: 'local', startedAt: date(28, 8), ...partial };
}

const state: MatchFilterState = {
  sourceFilter: 'all',
  agentFilter: 'all',
  modelFilter: 'all',
  activeTags: new Set(),
  searchQuery: '',
  hideTinyChats: false,
  sortBy: 'newest',
};
const context = { customTitles: {}, favorites: new Set<string>(), now };

describe('workspace privacy and history filtering', () => {
  it('groups private labels by project across IDs and hides folder and session text', () => {
    const first = sanitizeMatchReplay({
      ...sample,
      id: 'match-synthetic-first',
      source: 'local',
      projectName: 'Synthetic Workspace A',
    });
    const second = sanitizeMatchReplay({
      ...sample,
      id: 'match-synthetic-second',
      source: 'local',
      projectName: '  synthetic workspace A ',
    });
    const different = sanitizeMatchReplay({
      ...sample,
      id: 'match-synthetic-third',
      source: 'local',
      projectName: 'Synthetic Workspace B',
    });
    expect(first.projectName).toMatch(/^PROJECT-[0-9A-Z]+$/);
    expect(second.projectName).toBe(first.projectName);
    expect(different.projectName).not.toBe(first.projectName);
    expect(JSON.stringify([first, second, different])).not.toMatch(/synthetic workspace [AB]/i);
    expect(computeAvailableProjects([first, second, different].map(toMatchSummary))).toHaveLength(
      2,
    );
    expect(
      [different, second, first].map((entry) => sanitizeMatchReplay(entry).projectName),
    ).toEqual([different.projectName, first.projectName, first.projectName]);
  });

  it('matches calendar dates in local time and keeps all-time tolerant of missing dates', () => {
    expect(matchesPeriod(date(28), 'today', now)).toBe(true);
    expect(matchesPeriod(date(27, 23), 'today', now)).toBe(false);
    expect(matchesPeriod(date(22), 'last-7-days', now)).toBe(true);
    expect(matchesPeriod(date(21, 23), 'last-7-days', now)).toBe(false);
    expect(matchesPeriod(date(28, 13), 'last-7-days', now)).toBe(false);
    expect(matchesPeriod('bad date', 'today', now)).toBe(false);
    expect(matchesPeriod('bad date', 'all', now)).toBe(true);
  });

  it('filters projects and dates together and ties category counts to the filtered results', () => {
    const matches = [
      match({ id: 'today', projectName: 'PROJECT-01', badges: ['CLUTCH'] }),
      match({ id: 'other', projectName: 'PROJECT-02' }),
      match({ id: 'older', projectName: 'PROJECT-01', startedAt: date(26) }),
      match({
        id: 'today-demo',
        projectName: 'PROJECT-01',
        source: 'demo',
        mascotId: 'codex',
        badges: [],
      }),
    ];
    const filter = { ...state, projectFilter: 'PROJECT-01', periodFilter: 'today' as const };
    expect(filterAndSortMatches(matches, filter, context).map((m) => m.id)).toEqual([
      'today',
      'today-demo',
    ]);
    expect(computeSourceCounts(matches, filter, context)).toMatchObject({
      local: 1,
      demo: 1,
      all: 2,
    });
    expect(computeAgentCounts(matches, filter, context)).toMatchObject({
      claude: 1,
      codex: 1,
      all: 2,
    });
    const withTag = { ...filter, activeTags: new Set(['clutch' as const]) };
    expect(computeTagCounts(matches, withTag, context).clutch).toBe(2);
  });

  it('uses the minimum turns for historical sessions and keeps a fresh live replay visible', () => {
    const twoTurns = match({ stats: { ...sample.stats, turns: 2 } });
    expect(isTinyHistoryMatch(twoTurns, 2, now)).toBe(false);
    expect(isTinyHistoryMatch(twoTurns, 3, now)).toBe(true);
    expect(
      isTinyHistoryMatch({ ...twoTurns, liveRevision: 'next', liveUntil: now + 1_000 }, 3, now),
    ).toBe(false);
  });
});

describe('live activity and alerts', () => {
  it('changes the polling revision on write, removal, or expiration', () => {
    const until = liveUntilForMtime(now, now);
    const live = match({ liveRevision: '1', liveUntil: until });
    expect(isLiveMatch(live, now)).toBe(true);
    expect(isLiveMatch(live, until)).toBe(false);
    expect(isLiveMatch({ ...live, source: 'upload' }, now)).toBe(false);
    expect(liveUntilForMtime(now + 20_000, now)).toBe(0);
    const initial = getLiveMatchRevision([live], now);
    expect(getLiveMatchRevision([live], now + 1)).toBe(initial);
    expect(getLiveMatchRevision([live], until)).not.toBe(initial);
    expect(getLiveMatchRevision([{ ...live, liveRevision: '2' }], now)).not.toBe(initial);
    expect(getLiveMatchRevision([], now)).not.toBe(initial);
  });

  it('raises only new victory and badges and never includes a raw project or title', () => {
    const before = match({
      outcome: 'ABORTED',
      badges: [],
      liveRevision: 'prior',
      liveUntil: now + 1000,
    });
    const after = {
      ...before,
      title: 'Synthetic Custom Title',
      projectName: 'Synthetic Private Project',
      outcome: 'VICTORY' as const,
      badges: ['LOOP DETECTED', 'TOKEN BURN'] satisfies MatchSummary['badges'],
      liveRevision: 'changed',
    };
    const alerts = collectLiveAlerts([before], [after], now);
    expect(alerts.map((entry) => entry.kind)).toEqual(['VICTORY', 'LOOP DETECTED', 'TOKEN BURN']);
    expect(JSON.stringify(alerts)).not.toMatch(/Synthetic/);
    expect(collectLiveAlerts([after], [{ ...after, liveRevision: 'later' }], now)).toEqual([]);
    expect(collectLiveAlerts([before], [after], now + 1000)).toEqual([]);
  });

  it('throttles live polling, carries project metadata, and refreshes immediately on manual rescan', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'clutchcast-live-test-'));
    let clock = now;
    const restoreDate = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    vi.stubEnv('CLUTCHCAST_CONFIG_PATH', path.join(root, 'absent.json'));
    try {
      const logPath = path.join(root, 'synthetic.jsonl');
      const event = (id: string) => ({
        timestamp: date(28, 11),
        cwd: 'C:\\Users\\SyntheticFixture\\Demo Workspace',
        type: 'assistant',
        message: {
          role: 'assistant',
          id,
          content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'npm test' } }],
        },
      });
      const write = async (count: number) => {
        const rows = Array.from({ length: count }, (_, idx) => JSON.stringify(event(String(idx))));
        await fs.writeFile(logPath, rows.join('\n') + '\n');
        await fs.utimes(logPath, clock / 1000, clock / 1000);
      };
      const store = new LocalSessionStore(root);
      await write(1);
      const first = await store.loadLiveReplays();
      expect(first).toHaveLength(1);
      expect(first[0]?.projectName).toBe('Demo Workspace');
      expect(first[0]?.liveUntil).toBe(clock + 60_000);
      clock += 1000;
      await write(2);
      expect(await store.loadLiveReplays()).toBe(first);
      clock += LIVE_SCAN_INTERVAL_MS;
      const second = await store.loadLiveReplays();
      expect(second[0]?.liveRevision).not.toBe(first[0]?.liveRevision);
      expect(second[0]?.stats.commandsRun).toBe(2);
      clock += LIVE_SCAN_INTERVAL_MS;
      await fs.writeFile(logPath, '{');
      await fs.utimes(logPath, clock / 1000, clock / 1000);
      expect((await store.loadLiveReplays())[0]?.liveRevision).toBe(second[0]?.liveRevision);
      clock += 500;
      await write(3);
      await store.clearCache();
      const third = await store.loadLiveReplays();
      expect(third[0]?.stats.commandsRun).toBe(3);
      expect((await store.findReplayById(third[0]!.id))?.liveRevision).toBe(third[0]?.liveRevision);
      expect(await new LocalSessionStore(root, true).loadLiveReplays()).toEqual([]);
    } finally {
      restoreDate.mockRestore();
      vi.unstubAllEnvs();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
