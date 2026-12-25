import { describe, expect, it } from 'vitest';
import { sanitizeMatchReplay, type AgentEvent } from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import {
  eventIndexAt,
  findNextReplayEvent,
  liveEdgeOffset,
  remapReplayOffset,
  searchReplayEvents,
  timelineBadge,
} from '../src/web/utils/playerNavigation.js';

function event(
  id: string,
  type: AgentEvent['type'],
  offsetMs: number,
  extra: Partial<AgentEvent> = {},
): AgentEvent {
  return { id, type, offsetMs, timestamp: offsetMs, turn: 1, summary: '', ...extra };
}

describe('replay navigation', () => {
  const events = [
    event('first-error', 'ERROR', 1_000, { highlight: 'LOOP DETECTED' }),
    event('first-helper', 'SUBAGENT_SPAWN', 2_000),
    event('clutch', 'HIGHLIGHT', 3_000, { highlight: 'CLUTCH' }),
    event('test-failed', 'TEST_FAIL', 4_000),
    event('helper-work', 'SUBAGENT_WORK', 5_000, { highlight: 'TOKEN BURN' }),
  ];

  it('jumps strictly past the playhead and wraps to the first match', () => {
    expect(findNextReplayEvent(events, 1_000, 'error')?.id).toBe('test-failed');
    expect(findNextReplayEvent(events, 5_000, 'error')?.id).toBe('first-error');
    expect(findNextReplayEvent(events, 3_000, 'clutch')?.id).toBe('clutch');
    expect(findNextReplayEvent(events, 2_000, 'subagent')?.id).toBe('helper-work');
    expect(findNextReplayEvent(events, 8_000, 'subagent')?.id).toBe('first-helper');
    expect(findNextReplayEvent([], 0, 'clutch')).toBeUndefined();
  });

  it('jumps between USER_PROMPT events and labels PROMPT #1 / FOLLOW-UP #N cleanly', () => {
    const promptEvents = [
      event('p1', 'USER_PROMPT', 500, { promptIndex: 1, isFollowUp: false }),
      event('edit', 'FILE_EDIT', 1_200),
      event('p2', 'USER_PROMPT', 2_500, { promptIndex: 2, isFollowUp: true }),
    ];
    expect(findNextReplayEvent(promptEvents, 0, 'prompt')?.id).toBe('p1');
    expect(findNextReplayEvent(promptEvents, 500, 'prompt')?.id).toBe('p2');
    expect(findNextReplayEvent(promptEvents, 2_500, 'prompt')?.id).toBe('p1');
    expect(timelineBadge(promptEvents[0]!)).toBe('PROMPT #1');
    expect(timelineBadge(promptEvents[2]!)).toBe('FOLLOW-UP #2');
  });

  it('previews the event at or before the cursor and labels significant events', () => {
    expect(eventIndexAt(events, 999)).toBe(-1);
    expect(eventIndexAt(events, 2_999)).toBe(1);
    expect(eventIndexAt(events, 3_000)).toBe(2);
    expect(timelineBadge(events[1]!)).toBe('SUBAGENT');
    expect(timelineBadge(events[3]!)).toBe('ERROR');
    expect(timelineBadge(events[4]!)).toBe('TOKEN BURN');
  });

  it('searches actions, filenames, tool names, and badges anywhere in the timeline', () => {
    const log = [
      event('edit', 'FILE_EDIT', 1_000, { filePath: 'src\\utils\\date-range.ts' }),
      event('tool', 'MCP_CALL', 9_000, { toolName: 'calendar_tools' }),
      ...events,
    ];
    expect(searchReplayEvents(log, 'writing src/utils/date-range').map((item) => item.id)).toEqual([
      'edit',
    ]);
    expect(searchReplayEvents(log, 'calendar tools MCP').map((item) => item.id)).toEqual(['tool']);
    expect(searchReplayEvents(log, 'loop detected').map((item) => item.id)).toEqual([
      'first-error',
    ]);
    expect(searchReplayEvents(log, 'TOKEN BURN').map((item) => item.id)).toEqual(['helper-work']);
    expect(searchReplayEvents(log, 'no matching event')).toEqual([]);
  });

  it('searches only aliased paths and generic tool names in private replays', () => {
    const demo = DEMO_MATCHES[0]!;
    const log = sanitizeMatchReplay({
      ...demo,
      source: 'local',
      files: [],
      events: [
        event('read', 'FILE_READ', 1_000, {
          filePath: 'C:\\Users\\PrivateName\\replay\\src\\confidential.ts',
        }),
        event('tool', 'MCP_CALL', 2_000, {
          toolName: 'Confidential CRM',
          rawError: 'Secret error detail',
          detail: 'Private code',
        }),
      ],
    });
    const alias = log.events[0]!.filePath!;
    expect(searchReplayEvents(log.events, alias).map((item) => item.id)).toEqual(['read']);
    expect(searchReplayEvents(log.events, 'MCP Tool').map((item) => item.id)).toEqual(['tool']);
    for (const query of ['PrivateName', 'confidential', 'Secret error detail', 'Private code']) {
      expect(searchReplayEvents(log.events, query)).toEqual([]);
    }
  });
});

describe('live playhead', () => {
  it('follows the latest real action and keeps a reviewed moment across pacing changes', () => {
    const previous = [
      event('start', 'SESSION_START', 0),
      event('first', 'FILE_READ', 1_000),
      event('last', 'FILE_EDIT', 3_000),
      event('end', 'SESSION_END', 5_000),
    ];
    const next = [
      event('start', 'SESSION_START', 0),
      event('first', 'FILE_READ', 800),
      event('last', 'FILE_EDIT', 2_500),
      event('new', 'TEST_PASS', 4_200),
      event('end', 'SESSION_END', 5_800),
    ];
    expect(liveEdgeOffset(previous)).toBe(3_000);
    expect(liveEdgeOffset(next)).toBe(4_200);
    expect(remapReplayOffset(previous, next, 1_200, 5_800)).toBe(1_000);
    expect(remapReplayOffset(previous, next, 5_000, 5_800)).toBe(4_500);
  });
});
