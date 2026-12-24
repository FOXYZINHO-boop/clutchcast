import { describe, expect, it } from 'vitest';
import {
  computePostMatchStats,
  extractBeforeAfterContext,
  generateMatchTitle,
  isTinyChat,
  sanitizeMatchReplay,
  toMatchSummary,
  type MatchReplay,
  type MatchSummary,
} from '../src/core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../src/demos/index.js';
import { claudeCodeParser } from '../src/parsers/claude-code.js';

describe('Automatic Esports Title Generator (src/core/titleGenerator.ts)', () => {
  it('generates distinct deterministic esports titles with zero private prompt leakage in streamerMode', () => {
    const baseDemo = getDemoMatchById('demo-claude-clutch')!;
    const t1 = generateMatchTitle(
      {
        id: 'sess-alpha-001',
        outcome: 'VICTORY',
        badges: ['CLUTCH'],
        stats: baseDemo.stats,
        events: baseDemo.events,
        firstPrompt: 'Fix AcmeFintech secret Stripe billing vault on C:\\Users\\Alice\\app',
      },
      { streamerMode: true },
    );
    const t2 = generateMatchTitle(
      {
        id: 'sess-beta-002',
        outcome: 'VICTORY',
        badges: ['CLUTCH'],
        stats: baseDemo.stats,
        events: baseDemo.events,
        firstPrompt: 'Fix AcmeFintech secret Stripe billing vault on C:\\Users\\Alice\\app',
      },
      { streamerMode: true },
    );

    expect(t1).not.toBe(t2);
    expect(t1).not.toContain('AcmeFintech');
    expect(t1).not.toContain('Stripe');
    expect(t1).not.toContain('Alice');
    expect(t1).toMatch(/PANIC ROLLBACK SAVE|CLUTCH/);

    // Deterministic for the same ID
    const t1Repeat = generateMatchTitle(
      {
        id: 'sess-alpha-001',
        outcome: 'VICTORY',
        badges: ['CLUTCH'],
        stats: baseDemo.stats,
        events: baseDemo.events,
      },
      { streamerMode: true },
    );
    expect(t1Repeat).toBe(t1);
  });

  it('combines clean firstPrompt summary with archetype when streamerMode is false', () => {
    const baseDemo = getDemoMatchById('demo-antigravity-oneshot')!;
    const title = generateMatchTitle(
      {
        id: 'sess-prompt-01',
        outcome: 'VICTORY',
        badges: ['ONE-SHOT'],
        stats: baseDemo.stats,
        events: baseDemo.events,
        firstPrompt: 'Please fix login flow token refresh bug in auth router.',
      },
      { streamerMode: false },
    );
    expect(title).toContain('Fix login flow');
    expect(title).toContain('One-Shot');
  });

  it('sanitizes local MatchReplay title to esports title, clears firstPrompt, and redacts decision in Streamer Mode', () => {
    const jsonl = [
      JSON.stringify({
        type: 'user',
        sessionId: 'priv-sess-77',
        cwd: 'C:\\Users\\Alice\\stealth-payroll',
        timestamp: '2026-12-23T10:00:00.000Z',
        message: { role: 'user', content: 'Update AcmePayroll secret tax calculation' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'priv-sess-77',
        timestamp: '2026-12-23T10:00:02.000Z',
        message: {
          id: 'm1',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          content: [
            {
              type: 'text',
              text: 'Updating AcmePayroll secret tax calculation using `const key = "sk-live-secret1234567890";`.',
            },
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: {
                file_path: 'C:\\Users\\Alice\\stealth-payroll\\src\\tax\\payroll.ts',
                old_string: 'return 0;',
                new_string: 'return computeTax(gross);',
              },
            },
          ],
        },
      }),
    ].join('\n');

    const raw = claudeCodeParser.parse(jsonl, { source: 'local' });
    expect(raw.firstPrompt).toContain('AcmePayroll');
    expect(raw.title).toContain('Update AcmePayroll');

    const sanitized = sanitizeMatchReplay(raw);
    const serialized = JSON.stringify(sanitized);

    expect(sanitized.firstPrompt).toBeUndefined();
    expect(sanitized.title).not.toMatch(/^MATCH /);
    expect(serialized).not.toContain('AcmePayroll');
    expect(serialized).not.toContain('stealth-payroll');
    expect(serialized).not.toContain('sk-live-secret1234567890');
    const editEv = sanitized.events.find((e) => e.type === 'FILE_EDIT');
    expect(editEv?.decision).toBe('Modified code block (+1/-1)');

    // Demo titles remain intact under Streamer Mode
    const demoSanitized = sanitizeMatchReplay(getDemoMatchById('demo-claude-clutch')!);
    expect(demoSanitized.title).toBe(getDemoMatchById('demo-claude-clutch')!.title);
  });
});

describe('Post-Match Stats, Before/After Inspector, and isTinyChat (src/core/postMatchStats.ts)', () => {
  it('computes hotspots, top tools, action breakdown, errorsRecovered, peakEffort, and mostExpensiveTurn', () => {
    const clutchDemo = getDemoMatchById('demo-claude-clutch')!;
    const stats = computePostMatchStats(clutchDemo);

    expect(stats.hotspots.length).toBeGreaterThan(0);
    expect(stats.hotspots.length).toBeLessThanOrEqual(5);
    expect(stats.hotspots[0]!.touches).toBeGreaterThanOrEqual(
      stats.hotspots[stats.hotspots.length - 1]!.touches,
    );
    expect(stats.topTools.length).toBeGreaterThan(0);
    expect(stats.breakdown).toHaveLength(5);
    expect(stats.subagentsSummoned).toBe(2);
    expect(stats.errorsRecovered).toBe(2);
    expect(stats.peakEffort).toBe('max');
    expect(stats.totalCostUsd).toBe(clutchDemo.stats.totalCostUsd);
    expect(stats.mostExpensiveTurn).not.toBeNull();
    expect(stats.mostExpensiveTurn!.costUsd).toBeGreaterThan(0);
  });

  it('extracts BEFORE vs AFTER context for CLUTCH and LOOP plays, and returns null for clean one-shot passes', () => {
    const clutchDemo = getDemoMatchById('demo-claude-clutch')!;
    const clutchHl = clutchDemo.events.find(
      (e) => e.type === 'HIGHLIGHT' && e.highlight === 'CLUTCH',
    )!;
    const clutchCtx = extractBeforeAfterContext(clutchDemo, clutchHl);
    expect(clutchCtx).not.toBeNull();
    expect(clutchCtx?.kind).toBe('CLUTCH');
    expect(clutchCtx?.beforeEventId).toBeDefined();
    expect(clutchCtx?.afterEventId).toBeDefined();

    const loopDemo = getDemoMatchById('demo-deepseek-overheat')!;
    const loopHl = loopDemo.events.find(
      (e) => e.type === 'HIGHLIGHT' && e.highlight === 'LOOP DETECTED',
    )!;
    const loopCtx = extractBeforeAfterContext(loopDemo, loopHl);
    expect(loopCtx).not.toBeNull();
    expect(loopCtx?.kind).toBe('LOOP');
    expect(loopCtx?.beforeTitle).toContain('loop');
    expect(loopCtx?.afterEventId).toBeDefined();

    const oneShotDemo = getDemoMatchById('demo-antigravity-oneshot')!;
    const cleanPass = oneShotDemo.events.find((e) => e.type === 'TEST_PASS')!;
    expect(extractBeforeAfterContext(oneShotDemo, cleanPass)).toBeNull();
  });

  it('classifies tiny 1-turn chats accurately with isTinyChat while keeping all demos and real runs visible', () => {
    for (const demo of DEMO_MATCHES) {
      expect(isTinyChat(toMatchSummary(demo))).toBe(false);
    }

    const tinySummary: MatchSummary = {
      ...toMatchSummary(DEMO_MATCHES[0] as MatchReplay),
      eventCount: 3,
      stats: {
        ...DEMO_MATCHES[0]!.stats,
        turns: 1,
        fileEdits: 0,
        fileCreates: 0,
        commandsRun: 0,
      },
    };
    expect(isTinyChat(tinySummary)).toBe(true);

    const editedSummary: MatchSummary = {
      ...tinySummary,
      stats: { ...tinySummary.stats, fileEdits: 1 },
    };
    expect(isTinyChat(editedSummary)).toBe(false);
  });
});
