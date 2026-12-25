import { createElement } from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  buildPlaybackTimeline, detectHighlights, sanitizeMatchReplay, SessionModelTracker, toMatchSummary,
  type AgentEvent, type MatchReplay,
} from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import { App } from '../src/web/App.js';
import { ReplayPlayer } from '../src/web/components/ReplayPlayer.js';
import { Battle1v1View } from '../src/web/components/Battle1v1View.js';
import { PlayInspector } from '../src/web/components/PlayInspector.js';
import {
  matchesPrivacyMode, resolveActiveModel, resolveDisplayTitle, resolveModelsUsed,
} from '../src/web/utils/displayHelpers.js';
import { matchesTagFilter } from '../src/web/utils/matchFilters.js';
import { battleSoundSince } from '../src/web/utils/playerNavigation.js';

const raw: MatchReplay = {
  ...DEMO_MATCHES[0]!,
  source: 'upload',
  conversationTitle: 'Private fixture title',
  firstPrompt: 'Private fixture prompt',
};
const safe = sanitizeMatchReplay(raw);
const close = () => {};

describe('Replay and battle regression checks', () => {
  it('rejects delayed raw uploads and summaries after switching back to private mode', () => {
    expect(matchesPrivacyMode(raw, false)).toBe(true);
    expect(matchesPrivacyMode(raw, true)).toBe(false);
    expect(matchesPrivacyMode(toMatchSummary(raw), true)).toBe(false);
    expect(matchesPrivacyMode(safe, false)).toBe(false);
    expect(matchesPrivacyMode(safe, true)).toBe(true);
    expect(matchesPrivacyMode(toMatchSummary(safe), true)).toBe(true);
    expect(matchesPrivacyMode({ ...safe, conversationTitle: raw.conversationTitle }, true)).toBe(false);
    expect(resolveDisplayTitle(safe, true, 'Private custom title')).toBe(safe.title);
  });

  it('keeps an arena row with a minimum height in both stacked layouts and hides private titles', () => {
    const solo = renderToStaticMarkup(createElement(ReplayPlayer, {
      replay: safe, streamerMode: true, onBack: close, onRenameMatch: close, onShareCard: close,
      customTitle: 'Private custom title',
    }));
    const battle = renderToStaticMarkup(createElement(Battle1v1View, {
      p1Replay: safe, p2Replay: sanitizeMatchReplay(DEMO_MATCHES[1]!),
      streamerMode: true, onBack: close, onOpenShareCard: close, p1Title: 'Private custom title',
    }));
    expect(solo).toMatch(/grid-rows-\[minmax\(\d+px,1fr\)/);
    expect(battle).toMatch(/grid-rows-\[repeat\(2,minmax\(\d+px,1fr\)/);
    for (const html of [solo, battle]) {
      expect(html).toContain('overflow-y-auto');
      expect(html).toContain(safe.model);
      expect(html).not.toMatch(/Private (fixture|custom)/);
    }
    expect(solo).toContain('Prompt #2 · Follow-up');
  });

  it('isolates lazy dialogs from the main view so loading a card cannot restart playback', () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    try {
      const shell = renderToString(createElement(App));
      // React emits adjacent Suspense boundaries for the view and dialog layer.
      expect(shell).toContain('<!--/$--><!--$-->');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not count the private model placeholder as an extra model', () => {
    expect(resolveModelsUsed({ model: 'gpt-5', modelsUsed: ['Unknown model', 'gpt-5'] }))
      .toEqual(['gpt-5']);
    expect(resolveModelsUsed({ model: 'Unknown model' })).toEqual(['Unknown model']);
  });

  it('starts on the first recorded model, including in the inspector before the first reply', () => {
    const start = { ...safe.events[0]!, model: undefined };
    const reply = { ...safe.events[1]!, model: 'claude-sonnet-4-5' };
    const later = { ...safe.events[2]!, model: 'claude-opus-4-1' };
    const replay = { ...safe, model: later.model, events: [start, reply, later] };
    expect(resolveActiveModel(replay, [start])).toBe(reply.model);
    expect(resolveActiveModel(replay, replay.events)).toBe(later.model);
    const inspector = renderToStaticMarkup(createElement(PlayInspector, {
      replay, event: start, streamerMode: true, onClose: close, onResumePlay: close,
    }));
    expect(inspector).toContain(reply.model);
  });

  it('breaks a tie by last use among the leaders even if a third model finishes', () => {
    const tracker = new SessionModelTracker();
    for (const model of ['gpt-5', 'gpt-5', 'gpt-4o', 'gpt-4o', 'o3']) tracker.record(model);
    expect(tracker.resolve().primaryModel).toBe('gpt-4o');
  });

  it('keeps quiet work and passing tests in highlights alongside the new prompt markers', () => {
    const types = ['SESSION_START', 'USER_PROMPT', 'FILE_READ', 'FILE_EDIT', 'TEST_PASS',
      'FILE_READ', 'THINKING', 'SESSION_END'] as const;
    const events = types.map((type, i) => ({
      ...safe.events[0]!, type, id: String(i), offsetMs: i * 500,
    }));
    const cut = buildPlaybackTimeline({ ...safe, events, highlights: [] }, { mode: 'highlights' });
    expect(cut.replay.events.map((e) => e.type)).toEqual(
      expect.arrayContaining(['USER_PROMPT', 'FILE_EDIT', 'TEST_PASS']),
    );
  });

  it.each([0, 1, 2])('checks the one-shot highlight for %i known human prompts', (totalPrompts) => {
    const stats = { ...safe.stats, totalPrompts, turns: 2, testsFailed: 0, errors: 0, fileEdits: 1 };
    const events = [{ ...safe.events[0]!, type: 'SESSION_END' as const }];
    const result = detectHighlights({ events, stats, outcome: 'VICTORY', durationMs: 500 });
    expect(result.badges.includes('ONE-SHOT')).toBe(totalPrompts === 1);
    const summary = { ...toMatchSummary(safe), stats, badges: [], totalPrompts, outcome: 'VICTORY' as const };
    expect(matchesTagFilter(summary, 'one-shot', new Set())).toBe(totalPrompts === 1);
  });

  it('uses independent sound windows even when the two replays reuse the same event ID', () => {
    const left: AgentEvent = { ...safe.events[0]!, type: 'TEST_PASS', offsetMs: 100 };
    const right: AgentEvent = { ...left, type: 'ERROR', offsetMs: 300 };
    expect(battleSoundSince([left], 0, 150)).toBe(left);
    expect(battleSoundSince([right], 150, 350)).toBe(right);
    expect(battleSoundSince([right], 300, 400)).toBeUndefined();
    expect(battleSoundSince([right], 0, 299)).toBeUndefined();
  });
});
