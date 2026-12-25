import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentMascotId, MatchReplay } from '../src/core/types.js';
import {
  computeArenaTelemetry,
  drawMascotGroundShadow,
  drawMascotMiniIcon,
  drawMascotPortrait,
  drawMascotSprite,
  MASCOT_PALETTES,
  renderArenaFrame,
  resolveToolSpriteCategory,
} from '../src/web/sprites/index.js';

function makeEvent(partial: Partial<AgentEvent> & Pick<AgentEvent, 'type'>): AgentEvent {
  return {
    id: `ev-${partial.type}`,
    timestamp: 1_000,
    offsetMs: 1_000,
    turn: 1,
    summary: partial.type,
    ...partial,
  };
}

function createMockCanvasContext(): {
  ctx: CanvasRenderingContext2D;
  drawnTexts: string[];
  rectCount: () => number;
  nanCount: () => number;
} {
  let rects = 0;
  let nans = 0;
  const drawnTexts: string[] = [];

  const mock = {
    imageSmoothingEnabled: true,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    translate() {},
    scale() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    ellipse() {},
    closePath() {},
    fill() {},
    stroke() {},
    strokeRect(x: number, y: number, w: number, h: number) {
      if ([x, y, w, h].some((v) => Number.isNaN(v))) nans += 1;
    },
    clearRect() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects += 1;
      if ([x, y, w, h].some((v) => Number.isNaN(v))) nans += 1;
    },
    fillText(text: string, x: number, y: number) {
      drawnTexts.push(String(text));
      if ([x, y].some((v) => Number.isNaN(v))) nans += 1;
    },
    measureText(text: string) {
      return { width: String(text).length * 7 };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
  };

  return {
    ctx: mock as unknown as CanvasRenderingContext2D,
    drawnTexts,
    rectCount: () => rects,
    nanCount: () => nans,
  };
}

describe('resolveToolSpriteCategory (v1.1.0 tool/action sprite pool)', () => {
  it('maps Read / Grep / Glob / Search actions to read_search', () => {
    expect(resolveToolSpriteCategory(makeEvent({ type: 'FILE_READ', toolName: 'Read' }))).toBe(
      'read_search',
    );
    expect(
      resolveToolSpriteCategory(makeEvent({ type: 'COMMAND_RUN', command: 'rg "token" src/' })),
    ).toBe('read_search');
    expect(
      resolveToolSpriteCategory(makeEvent({ type: 'COMMAND_RUN', command: 'grep -rn foo .' })),
    ).toBe('read_search');
    expect(resolveToolSpriteCategory({ type: 'SESSION_START', toolName: 'Glob' })).toBe(
      'read_search',
    );
    expect(resolveToolSpriteCategory({ type: 'SESSION_START', toolName: 'grep_search' })).toBe(
      'read_search',
    );
  });

  it('maps Edit / Write / ApplyPatch actions to edit_create', () => {
    expect(resolveToolSpriteCategory(makeEvent({ type: 'FILE_EDIT', toolName: 'Edit' }))).toBe(
      'edit_create',
    );
    expect(resolveToolSpriteCategory(makeEvent({ type: 'FILE_CREATE', toolName: 'Write' }))).toBe(
      'edit_create',
    );
    expect(resolveToolSpriteCategory({ type: 'SESSION_START', toolName: 'apply_patch' })).toBe(
      'edit_create',
    );
  });

  it('maps Bash / Shell / Build commands to terminal_build', () => {
    expect(
      resolveToolSpriteCategory(
        makeEvent({ type: 'COMMAND_RUN', toolName: 'Bash', command: 'npm run build' }),
      ),
    ).toBe('terminal_build');
    expect(
      resolveToolSpriteCategory(
        makeEvent({ type: 'COMMAND_RUN', toolName: 'local_shell_call', command: 'git status' }),
      ),
    ).toBe('terminal_build');
  });

  it('maps Test / Lint / Typecheck commands and test outcomes to test_validation', () => {
    expect(
      resolveToolSpriteCategory(
        makeEvent({ type: 'COMMAND_RUN', command: 'npm run test', toolName: 'Bash' }),
      ),
    ).toBe('test_validation');
    expect(
      resolveToolSpriteCategory(
        makeEvent({ type: 'COMMAND_RUN', command: 'npx eslint src tests' }),
      ),
    ).toBe('test_validation');
    expect(
      resolveToolSpriteCategory(
        makeEvent({ type: 'COMMAND_RUN', command: 'tsc --noEmit' }),
      ),
    ).toBe('test_validation');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'TEST_PASS' }))).toBe('test_validation');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'TEST_FAIL' }))).toBe('test_validation');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'BIG_BUILD_WIN' }))).toBe('test_validation');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'ERROR' }))).toBe('test_validation');
  });

  it('maps MCP / WebSearch / Fetch actions to web_mcp', () => {
    expect(
      resolveToolSpriteCategory(makeEvent({ type: 'MCP_CALL', toolName: 'mcp__github__issues' })),
    ).toBe('web_mcp');
    expect(
      resolveToolSpriteCategory(makeEvent({ type: 'WEB_SEARCH', toolName: 'WebSearch' })),
    ).toBe('web_mcp');
    expect(resolveToolSpriteCategory({ type: 'SESSION_START', toolName: 'WebFetch' })).toBe(
      'web_mcp',
    );
  });

  it('maps Thinking / Reasoning to reasoning and USER_PROMPT to follow_up_prompt', () => {
    expect(resolveToolSpriteCategory(makeEvent({ type: 'THINKING' }))).toBe('reasoning');
    expect(
      resolveToolSpriteCategory(
        makeEvent({ type: 'USER_PROMPT', promptIndex: 2, isFollowUp: true }),
      ),
    ).toBe('follow_up_prompt');
  });

  it('preserves special event categories (subagent, delete, panic_delete, overheat)', () => {
    expect(resolveToolSpriteCategory(makeEvent({ type: 'SUBAGENT_SPAWN' }))).toBe('subagent');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'FILE_DELETE' }))).toBe('delete');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'PANIC_DELETE' }))).toBe('panic_delete');
    expect(resolveToolSpriteCategory(makeEvent({ type: 'OVERHEAT' }))).toBe('overheat');
    expect(resolveToolSpriteCategory(undefined)).toBe('idle');
  });
});

describe('Arena telemetry & Canvas rendering for USER_PROMPT + 6 mascots', () => {
  const baseReplay: MatchReplay = {
    id: 'test-v11',
    title: 'Test Match',
    agent: 'Claude Code',
    model: 'claude-sonnet-4-5',
    mascotId: 'claude',
    agentLabel: 'CLAUDE CODE',
    cleanModelName: 'CLAUDE SONNET 4.5',
    projectName: 'demo',
    source: 'demo',
    startedAt: '2026-12-25T10:00:00.000Z',
    durationMs: 12_000,
    outcome: 'VICTORY',
    badges: ['CLUTCH'],
    highlights: [],
    stats: {
      totalTokens: 2000,
      inputTokens: 1200,
      outputTokens: 800,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      totalCostUsd: 0.08,
      turns: 4,
      filesTouched: 2,
      fileReads: 1,
      fileEdits: 1,
      fileCreates: 0,
      fileDeletes: 0,
      commandsRun: 2,
      testsPassed: 1,
      testsFailed: 0,
      errors: 0,
      retries: 0,
    },
    files: ['src/auth.ts', 'src/api.ts'],
    events: [],
  };

  it('shows FOLLOW-UP #2 banner on follow-up USER_PROMPT and NEVER leaks raw prompt text to Canvas', () => {
    const secretPromptText = 'Fix secret-internal-key-999 in /Users/alice/private-repo';
    const followUpEvent = makeEvent({
      id: 'ev-prompt-2',
      type: 'USER_PROMPT',
      offsetMs: 4_000,
      turn: 2,
      promptIndex: 2,
      isFollowUp: true,
      summary: 'Follow-up #2',
      detail: secretPromptText,
      decision: secretPromptText,
    });

    const telemetry = computeArenaTelemetry(baseReplay, [followUpEvent], 4_300);
    expect(telemetry.mascotState).toBe('USER_PROMPT');
    expect(telemetry.toolCategory).toBe('follow_up_prompt');
    expect(telemetry.bannerText).toBe('FOLLOW-UP #2');
    expect(telemetry.speechBubble).toBe('New order!');

    const { ctx, drawnTexts, nanCount } = createMockCanvasContext();
    renderArenaFrame({
      ctx,
      width: 720,
      height: 420,
      replay: baseReplay,
      visibleEvents: [followUpEvent],
      currentTimeMs: 4_300,
      nowMs: 4_300,
      streamerMode: true,
    });

    expect(nanCount()).toBe(0);
    expect(drawnTexts).toContain('FOLLOW-UP #2');
    expect(drawnTexts).toContain('New order!');
    expect(drawnTexts.join(' ')).not.toContain('secret-internal-key-999');
    expect(drawnTexts.join(' ')).not.toContain('/Users/alice');
  });

  it('renders all 6 procedural mascots with 3-tone palettes, shadows, and every tool sprite with zero NaN coords', () => {
    const mascots: AgentMascotId[] = [
      'claude',
      'antigravity',
      'codex',
      'deepseek',
      'muse',
      'cursor',
      'generic',
    ];
    const { ctx, rectCount, nanCount } = createMockCanvasContext();

    for (const mascotId of mascots) {
      const pal = MASCOT_PALETTES[mascotId];
      expect(pal.rimHighlight).toBeTruthy();
      expect(pal.deepShadow).toBeTruthy();
      expect(pal.outline).toBeTruthy();

      drawMascotGroundShadow(ctx, 100, 120, 4, 8, pal.floats);
      drawMascotSprite(ctx, mascotId, 'idle', 100, 100, 4, 0);
      drawMascotSprite(ctx, mascotId, 'work', 100, 100, 4, 1);
      drawMascotPortrait(ctx, mascotId, 0, 0, 48, 'victory');
      drawMascotMiniIcon(ctx, mascotId, 20, 20, 16, false);
    }

    const toolEvents: AgentEvent[] = [
      makeEvent({ type: 'FILE_READ', filePath: 'src/auth.ts', offsetMs: 1_000 }),
      makeEvent({ type: 'THINKING', reasoningEffort: 'max', offsetMs: 2_000 }),
      makeEvent({
        type: 'FILE_EDIT',
        filePath: 'src/auth.ts',
        diff: { added: 24, removed: 6 },
        offsetMs: 3_000,
      }),
      makeEvent({ type: 'COMMAND_RUN', command: 'npm run build', offsetMs: 4_000 }),
      makeEvent({ type: 'COMMAND_RUN', command: 'npm run test', offsetMs: 5_000 }),
      makeEvent({ type: 'TEST_PASS', filePath: 'src/auth.ts', offsetMs: 6_000 }),
      makeEvent({ type: 'TEST_FAIL', filePath: 'src/auth.ts', offsetMs: 7_000 }),
      makeEvent({ type: 'MCP_CALL', toolName: 'mcp__github__pr', offsetMs: 8_000 }),
      makeEvent({ type: 'WEB_SEARCH', toolName: 'WebSearch', offsetMs: 9_000 }),
      makeEvent({
        type: 'USER_PROMPT',
        promptIndex: 3,
        isFollowUp: true,
        offsetMs: 10_000,
      }),
    ];

    for (let i = 0; i < toolEvents.length; i += 1) {
      const vis = toolEvents.slice(0, i + 1);
      const t = toolEvents[i]!.offsetMs + 250;
      renderArenaFrame({
        ctx,
        width: 720,
        height: 680,
        replay: baseReplay,
        visibleEvents: vis,
        currentTimeMs: t,
        nowMs: t,
        streamerMode: true,
      });
    }

    expect(rectCount()).toBeGreaterThan(500);
    expect(nanCount()).toBe(0);
  });
});
