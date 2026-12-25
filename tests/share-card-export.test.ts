import { describe, expect, it, vi } from 'vitest';
import { evaluateBattle1v1, type MatchReplay } from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import {
  computeExportMapLayout,
  prepareExportReplay,
  renderExportFrame,
  resolveExportFrameMeta,
} from '../src/web/export/clipExporter.js';
import {
  renderBattle1v1ShareCard,
  renderSoloShareCard,
  resolveBattle1v1SideMeta,
  resolveSoloShareCardMeta,
} from '../src/web/export/shareCard.js';

function createMockCanvasContext() {
  const drawnTexts: string[] = [];
  let hasNaNCoord = false;

  const checkNums = (...nums: number[]) => {
    for (const n of nums) {
      if (typeof n === 'number' && Number.isNaN(n)) {
        hasNaNCoord = true;
      }
    }
  };

  const gradient = {
    addColorStop: vi.fn(),
  };

  const ctx = {
    imageSmoothingEnabled: true,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    font: '700 16px sans-serif',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn((x: number, y: number) => checkNums(x, y)),
    lineTo: vi.fn((x: number, y: number) => checkNums(x, y)),
    quadraticCurveTo: vi.fn((cx: number, cy: number, x: number, y: number) =>
      checkNums(cx, cy, x, y),
    ),
    arc: vi.fn((x: number, y: number, r: number) => checkNums(x, y, r)),
    ellipse: vi.fn((x: number, y: number, rx: number, ry: number) => checkNums(x, y, rx, ry)),
    rotate: vi.fn((angle: number) => checkNums(angle)),
    rect: vi.fn((x: number, y: number, w: number, h: number) => checkNums(x, y, w, h)),
    clip: vi.fn(),
    translate: vi.fn((x: number, y: number) => checkNums(x, y)),
    scale: vi.fn((x: number, y: number) => checkNums(x, y)),
    setLineDash: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => checkNums(x, y, w, h)),
    strokeRect: vi.fn((x: number, y: number, w: number, h: number) => checkNums(x, y, w, h)),
    clearRect: vi.fn((x: number, y: number, w: number, h: number) => checkNums(x, y, w, h)),
    fillText: vi.fn((text: string, x: number, y: number) => {
      checkNums(x, y);
      drawnTexts.push(String(text));
    }),
    measureText: vi.fn((text: string) => ({ width: Array.from(String(text)).length * 8 })),
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    drawnTexts,
    hasNaN: () => hasNaNCoord,
  };
}

function makeLocalReplay(overrides: Partial<MatchReplay> = {}): MatchReplay {
  const base = DEMO_MATCHES[0]!;
  return {
    ...base,
    id: 'local-secret-match-01',
    source: 'local',
    sanitized: false,
    title: 'FALLBACK MATCH TITLE',
    conversationTitle: 'Fix secret OAuth billing webhook for AcmeCorp',
    firstPrompt: 'Fix secret OAuth billing webhook for AcmeCorp using C:\\Users\\Alice\\repo',
    model: 'claude-sonnet-4-5',
    modelsUsed: ['claude-sonnet-4-5', 'claude-opus-4-1'],
    cleanModelName: 'CLAUDE SONNET 4',
    totalPrompts: 2,
    stats: {
      ...base.stats,
      totalPrompts: 2,
      followUps: 1,
    },
    events: [
      {
        id: 'ev-start',
        type: 'SESSION_START',
        timestamp: 1_000,
        offsetMs: 0,
        turn: 1,
        summary: 'Match started',
        model: 'claude-sonnet-4-5',
      },
      {
        id: 'ev-p1',
        type: 'USER_PROMPT',
        timestamp: 1_100,
        offsetMs: 100,
        turn: 1,
        promptIndex: 1,
        isFollowUp: false,
        summary: 'Prompt #1',
        detail: 'Fix secret OAuth billing webhook for AcmeCorp',
        model: 'claude-sonnet-4-5',
      },
      {
        id: 'ev-edit',
        type: 'FILE_EDIT',
        timestamp: 2_500,
        offsetMs: 1_500,
        turn: 1,
        summary: 'Writing code (+24)',
        filePath: 'C:\\Users\\Alice\\repo\\src\\billing.ts',
        model: 'claude-sonnet-4-5',
        cumulativeCostUsd: 0.14,
      },
      {
        id: 'ev-p2',
        type: 'USER_PROMPT',
        timestamp: 4_000,
        offsetMs: 3_000,
        turn: 2,
        promptIndex: 2,
        isFollowUp: true,
        summary: 'Follow-up #2',
        detail: 'Also rotate the private Stripe token please',
        model: 'claude-opus-4-1',
      },
      {
        id: 'ev-pass',
        type: 'TEST_PASS',
        timestamp: 5_500,
        offsetMs: 4_500,
        turn: 2,
        summary: 'Tests passed!',
        model: 'claude-opus-4-1',
        cumulativeCostUsd: 0.31,
      },
      {
        id: 'ev-end',
        type: 'SESSION_END',
        timestamp: 6_000,
        offsetMs: 5_000,
        turn: 2,
        summary: 'Match finished',
        model: 'claude-opus-4-1',
        cumulativeCostUsd: 0.31,
      },
    ],
    durationMs: 5_000,
    ...overrides,
  };
}

describe('Share Card metadata & privacy rules', () => {
  it('never leaks conversationTitle, customTitle, or prompt text in Streamer Mode while keeping exact model & +N models', () => {
    const replay = makeLocalReplay();
    const meta = resolveSoloShareCardMeta({
      match: replay,
      customTitle: 'My Private Rename for AcmeCorp',
      streamerMode: true,
    });

    expect(meta.displayTitle).not.toContain('AcmeCorp');
    expect(meta.displayTitle).not.toContain('OAuth');
    expect(meta.displayTitle).not.toContain('Private Rename');
    expect(meta.exactModel).toBe('claude-sonnet-4-5');
    expect(meta.extraModelsCount).toBe(1);
    expect(meta.extraModelsLabel).toBe('+1 MODEL');
    expect(meta.totalPrompts).toBe(2);
    expect(meta.isOneShotPrompt).toBe(false);
  });

  it('sanitizes non-public private model strings to Unknown model in Streamer Mode', () => {
    const replay = makeLocalReplay({
      model: 'internal-secret-corp-llm-v9',
      modelsUsed: ['internal-secret-corp-llm-v9'],
    });
    const meta = resolveSoloShareCardMeta({
      match: replay,
      streamerMode: true,
    });

    expect(meta.exactModel).toBe('Unknown model');
    expect(meta.extraModelsCount).toBe(0);
    expect(meta.extraModelsLabel).toBeNull();
  });

  it('displays conversationTitle in non-streamer mode with customTitle precedence and safe fallback', () => {
    const replay = makeLocalReplay();

    const withConv = resolveSoloShareCardMeta({ match: replay, streamerMode: false });
    expect(withConv.displayTitle).toBe('Fix secret OAuth billing webhook for AcmeCorp');

    const withCustom = resolveSoloShareCardMeta({
      match: replay,
      customTitle: 'Custom Broadcast Title',
      streamerMode: false,
    });
    expect(withCustom.displayTitle).toBe('Custom Broadcast Title');

    const withFallback = resolveSoloShareCardMeta({
      match: makeLocalReplay({ conversationTitle: undefined }),
      streamerMode: false,
    });
    expect(withFallback.displayTitle).toBe('FALLBACK MATCH TITLE');
  });

  it('awards 1-SHOT badge when outcome is VICTORY and totalPrompts === 1', () => {
    const oneShotReplay = makeLocalReplay({
      outcome: 'VICTORY',
      totalPrompts: 1,
      stats: { ...makeLocalReplay().stats, totalPrompts: 1, followUps: 0 },
      badges: ['ONE-SHOT'],
    });
    const meta = resolveSoloShareCardMeta({ match: oneShotReplay, streamerMode: true });
    expect(meta.isOneShotPrompt).toBe(true);
    expect(meta.badges).toContain('1-SHOT');
    expect(meta.totalPrompts).toBe(1);
  });
});

describe('Share Card Canvas 2D rendering (Solo & 1v1)', () => {
  it('renders Solo Share Card cleanly in Streamer Mode without leaking conversationTitle', () => {
    const replay = makeLocalReplay();
    const { ctx, drawnTexts, hasNaN } = createMockCanvasContext();

    renderSoloShareCard(ctx, { match: replay, streamerMode: true });

    expect(hasNaN()).toBe(false);
    const joined = drawnTexts.join(' | ');
    expect(joined).toContain('claude-sonnet-4-5');
    expect(joined).toContain('+1 MODEL');
    expect(joined).toContain('PROMPTS: 2');
    expect(joined).toContain('PRIVATE');
    expect(joined).not.toContain('ACMECORP');
    expect(joined).not.toContain('AcmeCorp');
    expect(joined).not.toContain('Stripe token');
  });

  it('renders Solo Share Card with conversationTitle and 1-SHOT when Streamer Mode is OFF', () => {
    const replay = makeLocalReplay({
      outcome: 'VICTORY',
      totalPrompts: 1,
      stats: { ...makeLocalReplay().stats, totalPrompts: 1, followUps: 0 },
    });
    const { ctx, drawnTexts, hasNaN } = createMockCanvasContext();

    renderSoloShareCard(ctx, { match: replay, streamerMode: false });

    expect(hasNaN()).toBe(false);
    const joined = drawnTexts.join(' | ');
    expect(joined).toContain('FIX SECRET OAUTH BILLING WEBHOOK');
    expect(joined).toContain('1-SHOT');
    expect(joined).toContain('PROMPTS: 1');
    expect(joined).not.toContain('PRIVATE');
  });

  it('renders 1v1 Share Card cleanly with PROMPTS comparison, 1-SHOT badge, and Streamer privacy', () => {
    const p1 = makeLocalReplay({
      outcome: 'VICTORY',
      totalPrompts: 2,
      stats: { ...makeLocalReplay().stats, totalPrompts: 2, followUps: 1 },
    });
    const p2 = DEMO_MATCHES[1]!; // Antigravity ONE-SHOT (1 prompt)
    const verdict = evaluateBattle1v1(p1, p2, {
      p1Title: 'Secret AcmeCorp Migration',
      p2Title: p2.conversationTitle ?? p2.title,
    });

    const p1SafeMeta = resolveBattle1v1SideMeta(verdict.p1, true);
    const p2SafeMeta = resolveBattle1v1SideMeta(verdict.p2, true);
    expect(p1SafeMeta.displayTitle).not.toContain('AcmeCorp');
    expect(p1SafeMeta.exactModel).toBe('claude-sonnet-4-5');
    expect(p1SafeMeta.extraModelsLabel).toBe('+1 MODEL');
    expect(p2SafeMeta.exactModel).toBe('gemini-2.5-pro');
    expect(p2SafeMeta.isOneShotPrompt).toBe(true);
    expect(p2SafeMeta.badges).toContain('1-SHOT');

    const { ctx, drawnTexts, hasNaN } = createMockCanvasContext();
    renderBattle1v1ShareCard(ctx, { verdict, streamerMode: true });

    expect(hasNaN()).toBe(false);
    const joined = drawnTexts.join(' | ');
    expect(joined).toContain('CLUTCHCAST 1V1');
    expect(joined).toContain('claude-sonnet-4-5');
    expect(joined).toContain('+1 MODEL');
    expect(joined).toContain('gemini-2.5-pro');
    expect(joined).toContain('PROMPTS');
    expect(joined).toContain('1 · 1-SHOT');
    expect(joined).toContain('PRIVATE');
    expect(joined).not.toContain('AcmeCorp');
  });
});

describe('16:9 & 9:16 Video Exporter metadata & frame rendering', () => {
  it('tracks live model switches, PROMPT X/Y counter, and title privacy accurately', () => {
    const replay = makeLocalReplay();

    const safePrepared = prepareExportReplay(replay, true, 'Private Custom Title');
    expect(safePrepared.conversationTitle).toBeUndefined();
    expect(safePrepared.title).not.toContain('AcmeCorp');
    expect(safePrepared.title).not.toContain('Private Custom Title');

    const rawPrepared = prepareExportReplay(replay, false);
    expect(rawPrepared.title).toBe('Fix secret OAuth billing webhook for AcmeCorp');

    const customPrepared = prepareExportReplay(replay, false, 'Final Boss Clip');
    expect(customPrepared.title).toBe('Final Boss Clip');

    // Early in match: Prompt #1 + claude-sonnet-4-5
    const earlyEvents = safePrepared.events.filter((e) => e.offsetMs <= 1_500);
    const earlyMeta = resolveExportFrameMeta(safePrepared, earlyEvents, true);
    expect(earlyMeta.activeModel).toBe('claude-sonnet-4-5');
    expect(earlyMeta.extraModelsCount).toBe(1);
    expect(earlyMeta.promptCounterLabel).toBe('PROMPT 1/2');
    expect(earlyMeta.isOneShotPrompt).toBe(false);

    // After follow-up #2: switched to claude-opus-4-1 + PROMPT 2/2
    const lateEvents = safePrepared.events.filter((e) => e.offsetMs <= 4_500);
    const lateMeta = resolveExportFrameMeta(safePrepared, lateEvents, true);
    expect(lateMeta.activeModel).toBe('claude-opus-4-1');
    expect(lateMeta.promptCounterLabel).toBe('PROMPT 2/2');
  });

  it('renders 16:9 and 9:16 export frames cleanly with FOLLOW-UP #2, live model, and zero prompt leakage', () => {
    const safeReplay = prepareExportReplay(makeLocalReplay(), true);

    // 16:9 frame right at Follow-up #2
    const m16 = createMockCanvasContext();
    const mapLayout = computeExportMapLayout(safeReplay.files, 244, 480, true);
    renderExportFrame({
      ctx: m16.ctx,
      width: 1280,
      height: 720,
      aspect: '16:9',
      replay: safeReplay,
      mapLayout,
      currentTimeMs: 3_100,
      nowMs: 3_100,
      streamerMode: true,
    });
    expect(m16.hasNaN()).toBe(false);
    const text16 = m16.drawnTexts.join(' | ');
    expect(text16).toContain('claude-opus-4-1');
    expect(text16).toContain('PROMPT 2/2');
    expect(text16).toContain('FOLLOW-UP #2');
    expect(text16).not.toContain('AcmeCorp');
    expect(text16).not.toContain('Stripe token');

    // 9:16 frame on 1-SHOT Antigravity demo
    const oneShotDemo = prepareExportReplay(DEMO_MATCHES[1]!, true);
    const m9 = createMockCanvasContext();
    renderExportFrame({
      ctx: m9.ctx,
      width: 720,
      height: 1280,
      aspect: '9:16',
      replay: oneShotDemo,
      mapLayout: null,
      currentTimeMs: oneShotDemo.durationMs,
      nowMs: 1_500,
      streamerMode: true,
    });
    expect(m9.hasNaN()).toBe(false);
    const text9 = m9.drawnTexts.join(' | ');
    expect(text9).toContain(oneShotDemo.model);
    expect(text9).toContain('PROMPT 1/1');
    expect(text9).toContain('1-SHOT');
    expect(text9).toContain('PRIVATE');
  });
});
