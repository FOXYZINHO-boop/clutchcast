import { describe, expect, it } from 'vitest';
import { buildPlaybackTimeline, computePostMatchStats } from '../src/core/index.js';
import {
  claudeCodeParser,
  codexParser,
  cursorParser,
  detectAndParse,
  geminiParser,
  UnrecognizedLogError,
} from '../src/parsers/index.js';
import { resolveExportClipRange } from '../src/web/utils/clipTrim.js';

const start = '2025-01-01T10:00:00.000Z';
const later = '2025-01-01T10:00:04.000Z';

function jsonl(...records: object[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n');
}

function codexItem(payload: object, timestamp = start): object {
  return { type: 'response_item', payload, timestamp };
}

function codexUserEvent(message: string, timestamp = start): object {
  return { type: 'event_msg', payload: { type: 'user_message', message }, timestamp };
}

function codexUserItem(text: string, timestamp = start): object {
  return codexItem({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }, timestamp);
}

function claudeUser(content: unknown, metadata: object = {}): object {
  return { type: 'user', message: { role: 'user', content }, timestamp: start, ...metadata };
}

describe('Session parser audit', () => {
  it.each([claudeCodeParser, codexParser, cursorParser, geminiParser])(
    'handles empty and malformed input in $id',
    (parser) => {
      const empty = parser.parse(' \n\t');
      expect(empty.totalPrompts).toBe(0);
      expect(empty.stats.followUps).toBe(0);
      expect(empty.model).toBe('Unknown model');

      const corrupt = parser.parse('{broken\nnull\n[]');
      expect(corrupt.totalPrompts).toBe(0);
      expect(corrupt.events[0]?.metadata?.malformedLines).toBe(3);
      expect(corrupt.events.every((event) => Number.isFinite(event.offsetMs))).toBe(true);
      expect(() => detectAndParse(' \n\t', { parserId: parser.id })).toThrow(UnrecognizedLogError);
    },
  );

  it.each([
    {
      parser: claudeCodeParser,
      invalid: claudeUser('<system-reminder>Generated context</system-reminder>', { timestamp: 1e100 }),
      first: claudeUser('First human request'),
      second: claudeUser('Second human request', { timestamp: later }),
    },
    {
      parser: codexParser,
      invalid: { type: 'session_meta', payload: { id: 'one' }, timestamp: 1e100 },
      first: codexUserItem('First human request'),
      second: codexUserItem('Second human request', later),
    },
    {
      parser: cursorParser,
      invalid: { type: 1, text: 'Internal metadata', isMeta: true, timestamp: 1e100 },
      first: { type: 1, text: 'First human request', timestamp: start },
      second: { type: 1, text: 'Second human request', timestamp: later },
    },
    {
      parser: geminiParser,
      invalid: { type: 'user', text: 'Internal metadata', isMeta: true, timestamp: 1e100 },
      first: { type: 'user', text: 'First human request', timestamp: start },
      second: { type: 'user', text: 'Second human request', timestamp: later },
    },
  ])('recovers timestamps and keeps highlight and trim offsets valid in $parser.id', ({ parser, invalid, first, second }) => {
    const replay = parser.parse([JSON.stringify(invalid), '}invalid', jsonl(first, second)].join('\n'));
    expect(replay.startedAt).toBe(start);
    expect(replay.events[0]?.metadata?.malformedLines).toBe(1);
    const promptEvents = replay.events.filter((event) => event.type === 'USER_PROMPT');
    expect(promptEvents.map(({ promptIndex, offsetMs }) => [promptIndex, offsetMs])).toEqual([
      [1, 250],
      [2, 4000],
    ]);
    const timeline = buildPlaybackTimeline(replay, { mode: 'highlights' });
    expect(timeline.replay.events.filter((event) => event.type === 'USER_PROMPT')).toHaveLength(2);
    const range = { startMs: 100, endMs: timeline.replay.durationMs };
    expect(resolveExportClipRange(range, timeline.replay.durationMs, range)).toEqual(range);
  });

  it.each([
    {
      parser: claudeCodeParser,
      records: [
        claudeUser('Automated context', { isMeta: true }),
        claudeUser('Compaction notes', { isCompactSummary: true }),
        claudeUser('Tool output', { toolUseResult: { stdout: 'Production build complete' } }),
        claudeUser([
          { type: 'text', text: 'Automated output' },
          { type: 'tool_result', content: 'Tool output' },
        ]),
      ],
    },
    {
      parser: codexParser,
      records: [
        codexUserEvent('# AGENTS.md instructions\nRepository guidance'),
        codexUserItem('<environment_context>\nWorking folder\n</environment_context>'),
        codexItem({
          type: 'message',
          role: 'user',
          content: [{ type: 'tool_result', text: 'Tool output' }, { type: 'input_text', text: 'More tool output' }],
        }),
      ],
    },
    {
      parser: geminiParser,
      records: [
        { type: 'user', parts: [{ functionResponse: { name: 'check' } }, { text: 'Tool output' }] },
        { type: 'user', isMeta: true, text: 'Automated context' },
        { type: 'user', text: '<system-reminder>Generated context</system-reminder>' },
      ],
    },
    {
      parser: cursorParser,
      records: [
        { type: 1, tool_call_id: 'call', text: 'Tool output' },
        { type: 1, content: [{ type: 'tool_result', text: 'Tool output' }, { type: 'text', text: 'More output' }] },
        { type: 1, isMeta: true, text: 'Automated context' },
      ],
    },
  ])('excludes disguised tool output and automated messages in $parser.id', ({ parser, records }) => {
    const replay = parser.parse(jsonl(...records));
    expect(replay.events.some((event) => event.type === 'USER_PROMPT')).toBe(false);
    expect(replay.totalPrompts).toBe(0);
    expect(replay.stats.followUps).toBe(0);
    expect(replay.firstPrompt).toBeUndefined();
    expect(computePostMatchStats(replay).isOneShotPrompt).toBe(false);
  });

  it('matches mixed Codex prompt copies one-for-one in either order', () => {
    const replay = codexParser.parse(jsonl(
      codexUserItem('First human request'),
      codexUserEvent('First human request'),
      codexUserItem('Only an item', later),
      codexUserEvent('Only an event', later),
      codexUserEvent('Repeated request', later),
      codexUserItem('Repeated request', later),
      codexUserEvent('Repeated request', later),
      codexUserItem('Repeated request', later),
    ));

    const prompts = replay.events.filter((event) => event.type === 'USER_PROMPT');
    expect(prompts.map((event) => event.detail)).toEqual([
      'First human request',
      'Only an item',
      'Only an event',
      'Repeated request',
      'Repeated request',
    ]);
    expect(prompts.map((event) => event.promptIndex)).toEqual([1, 2, 3, 4, 5]);
    expect(replay.stats.followUps).toBe(4);
  });

  it('counts a mirrored Antigravity user request once', () => {
    const replay = geminiParser.parse(jsonl(
      { step_index: 0, type: 'SYSTEM_MESSAGE', content: '<USER_REQUEST>Fix the navigation</USER_REQUEST>' },
      { step_index: 1, type: 'USER_INPUT', content: 'Fix the navigation' },
      { step_index: 2, type: 'PLANNER_RESPONSE', content: 'Navigation fixed' },
      { step_index: 3, type: 'USER_INPUT', content: 'Fix the navigation' },
    ));
    expect(replay.totalPrompts).toBe(2);
    expect(replay.stats.followUps).toBe(1);
  });

  it('reads Codex model switches recorded on response items', () => {
    const replay = codexParser.parse(jsonl(
      codexUserItem('First human request'),
      codexItem({ type: 'function_call', name: 'read_file', model: 'gpt-5-codex', arguments: { path: 'a.ts' } }),
      codexItem({ type: 'function_call', name: 'read_file', model: 'gpt-5.3-codex', arguments: { path: 'b.ts' } }, later),
    ));
    expect(replay.events.find((event) => event.type === 'USER_PROMPT')?.model).toBeUndefined();
    expect(replay.events.filter((event) => event.type === 'FILE_READ').map((event) => event.model))
      .toEqual(['gpt-5-codex', 'gpt-5.3-codex']);
    expect(replay.modelsUsed).toEqual(['gpt-5.3-codex', 'gpt-5-codex']);
  });

  it.each([
    { parser: cursorParser, userType: 1, assistantType: 2, otherModel: 'claude-sonnet-4-5' },
    { parser: geminiParser, userType: 'user', assistantType: 'gemini', otherModel: 'gemini-2.5-flash' },
  ])('uses the model active at each JSONL entry in $parser.id', ({ parser, userType, assistantType, otherModel }) => {
    const replay = parser.parse(jsonl(
      { type: userType, text: 'First human request', timestamp: start },
      { type: assistantType, model: 'gemini-2.5-pro', timestamp: start },
      { type: userType, text: 'Second human request', timestamp: later },
      { type: assistantType, model: otherModel, timestamp: later },
    ));
    expect(replay.events.filter((event) => event.type === 'USER_PROMPT').map((event) => event.model))
      .toEqual([undefined, 'gemini-2.5-pro']);
    expect(replay.modelsUsed).toEqual([otherModel, 'gemini-2.5-pro']);
  });

  it('identifies a Cursor chat using a Gemini model in both JSON and JSONL', () => {
    const user = { type: 'user', text: 'Fix keyboard navigation' };
    const ai = { type: 'ai', model: 'gemini-2.5-pro' };
    const root = JSON.stringify({ composerId: 'cursor-chat', model: ai.model, bubbles: [user, ai] }, null, 2);
    for (const raw of [root, jsonl({ ...user, conversationId: 'cursor-chat' }, ai)]) {
      const replay = detectAndParse(raw);
      expect(replay.agent).toBe('Cursor');
      expect(replay.model).toBe(ai.model);
      expect(replay.totalPrompts).toBe(1);
    }
  });

  it.each([
    [codexParser, codexUserItem('First human request')],
    [cursorParser, { type: 'user', bubbleId: 'first', text: 'First human request' }],
    [geminiParser, { type: 'user', model: 'gemini-2.5-pro', text: 'First human request' }],
  ] as const)('reads a formatted single record in %s', (parser, record) => {
    const replay = parser.parse(JSON.stringify(record, null, 2));
    expect(replay.totalPrompts).toBe(1);
    expect(replay.events[0]?.metadata?.malformedLines).toBeUndefined();
  });

  it('gives the latest Claude custom title priority over an automatic summary', () => {
    const raw = jsonl(
      { type: 'summary', summary: 'Automatic summary' },
      { type: 'custom-title', customTitle: 'First custom title' },
      claudeUser('First request'),
      { type: 'custom-title', customTitle: 'Latest custom title' },
    );
    expect(claudeCodeParser.parse(raw).conversationTitle).toBe('Latest custom title');
    expect(claudeCodeParser.parse(raw, { title: 'Title override' }).conversationTitle).toBe('Title override');
  });

  it('extracts the first useful line and removes Windows paths with spaces', () => {
    const first = 'Fix "C:\\Users\\Dev Person\\Work Folder\\auth.ts" timeout';
    const second = 'Update C:\\Users\\Dev Person\\Work Folder\\auth config.ts retry logic';
    const fenced = ['~~~text', 'Build output', '~~~'].join('\n').replace(/~/g, String.fromCharCode(96));
    const folder = 'C:\\Users\\Dev Person\\Work Folder';
    const raw = claudeUser([fenced, folder, first, 'More private detail.'].join('\n'));
    expect(claudeCodeParser.parse(jsonl(raw)).conversationTitle).toBe('Fix timeout');
    expect(claudeCodeParser.parse(jsonl(claudeUser(second))).conversationTitle).toBe('Update retry logic');

    const long = 'Improve batch rendering ' + 'performance '.repeat(100);
    const replay = claudeCodeParser.parse(jsonl(claudeUser(long)));
    expect(replay.conversationTitle?.length).toBeLessThanOrEqual(62);
    expect(replay.conversationTitle?.endsWith('…')).toBe(true);
  });
});
