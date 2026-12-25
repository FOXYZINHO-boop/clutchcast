import { describe, expect, it } from 'vitest';
import type { AgentEvent, MatchReplay } from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import {
  formatExtraModelsBadge,
  isOneShotMatch,
  resolveActiveModel,
  resolveDisplayTitle,
  resolveExactModel,
  resolveLivePromptProgress,
  resolveModelsUsed,
  resolveTotalPrompts,
} from '../src/web/utils/displayHelpers.js';

describe('displayHelpers (v1.1.0 exact models, prompts, 1-SHOT, and title privacy)', () => {
  it('resolveDisplayTitle hides conversationTitle in Streamer Mode and shows it when OFF', () => {
    const match = {
      title: '1V4 CLUTCH RECOVERY',
      conversationTitle: 'Fix billing webhook secret validation',
    };

    expect(resolveDisplayTitle(match, true)).toBe('1V4 CLUTCH RECOVERY');
    expect(resolveDisplayTitle(match, false)).toBe('Fix billing webhook secret validation');
    expect(resolveDisplayTitle(match, false, 'Grand Finals')).toBe('Grand Finals');
    expect(resolveDisplayTitle({ title: 'SAFE TITLE' }, false)).toBe('SAFE TITLE');
  });

  it('resolveExactModel and resolveActiveModel track mid-session model switches', () => {
    const base = DEMO_MATCHES[0]!;
    const replay: MatchReplay = {
      ...base,
      model: 'claude-sonnet-4-5',
      modelsUsed: ['claude-sonnet-4-5', 'claude-opus-4-1'],
      events: [
        {
          id: 'e1',
          type: 'USER_PROMPT',
          timestamp: 1,
          offsetMs: 100,
          turn: 1,
          summary: 'Prompt #1',
          promptIndex: 1,
          model: 'claude-sonnet-4-5',
        },
        {
          id: 'e2',
          type: 'FILE_EDIT',
          timestamp: 2,
          offsetMs: 200,
          turn: 2,
          summary: 'Writing code',
          model: 'claude-opus-4-1',
        },
      ],
    };

    expect(resolveExactModel(replay)).toBe('claude-sonnet-4-5');
    expect(resolveExactModel({ model: '' })).toBe('Unknown model');
    expect(resolveActiveModel(replay, replay.events.slice(0, 1))).toBe('claude-sonnet-4-5');
    expect(resolveActiveModel(replay, replay.events)).toBe('claude-opus-4-1');
    expect(resolveModelsUsed(replay)).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1']);
    expect(formatExtraModelsBadge(['claude-sonnet-4-5', 'claude-opus-4-1'])).toEqual({
      label: '+1 model',
      tooltip: 'Models used: claude-sonnet-4-5 → claude-opus-4-1',
    });
    expect(formatExtraModelsBadge(['gpt-5-codex'])).toBeNull();
  });

  it('tracks live PROMPT X/Y progress and 1-SHOT victory badge accurately', () => {
    const events: AgentEvent[] = [
      { id: 's', type: 'SESSION_START', timestamp: 0, offsetMs: 0, turn: 1, summary: 'Start' },
      {
        id: 'p1',
        type: 'USER_PROMPT',
        timestamp: 100,
        offsetMs: 100,
        turn: 1,
        summary: 'Prompt #1',
        promptIndex: 1,
      },
      {
        id: 'p2',
        type: 'USER_PROMPT',
        timestamp: 200,
        offsetMs: 200,
        turn: 2,
        summary: 'Follow-up #2',
        promptIndex: 2,
        isFollowUp: true,
      },
    ];
    const replay: MatchReplay = {
      ...DEMO_MATCHES[0]!,
      totalPrompts: 2,
      events,
    };

    expect(resolveTotalPrompts(replay)).toBe(2);
    expect(resolveLivePromptProgress(replay, events.slice(0, 1))).toEqual({ current: 0, total: 2 });
    expect(resolveLivePromptProgress(replay, events.slice(0, 2))).toEqual({ current: 1, total: 2 });
    expect(resolveLivePromptProgress(replay, events)).toEqual({ current: 2, total: 2 });

    expect(isOneShotMatch({ outcome: 'VICTORY', totalPrompts: 1 })).toBe(true);
    expect(isOneShotMatch({ outcome: 'VICTORY', totalPrompts: 2 })).toBe(false);
    expect(isOneShotMatch({ outcome: 'DEFEAT', totalPrompts: 1 })).toBe(false);
  });
});
