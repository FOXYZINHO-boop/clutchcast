import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateBattle1v1, sanitizeMatchReplay, type AgentEvent } from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import {
  exportReplayClip,
  renderExportFrame,
  resolveExportFrameMeta,
} from '../src/web/export/clipExporter.js';
import {
  generateBattle1v1ShareCardBlob,
  generateSoloShareCardBlob,
  renderBattle1v1ShareCard,
  renderSoloShareCard,
  resolveBattle1v1SideMeta,
  resolveSoloShareCardMeta,
} from '../src/web/export/shareCard.js';
import { resolveToolSpriteCategory } from '../src/web/sprites/index.js';

const demo = DEMO_MATCHES[1]!;

function makeEvent(type: AgentEvent['type'], model?: string): AgentEvent {
  return { id: type, type, model, turn: 1, timestamp: 0, offsetMs: 0, summary: type };
}

function mockCanvas(onFrame?: () => void) {
  const text: { label: string; left: number; right: number }[] = [];
  const state = { font: '12px sans-serif', textAlign: 'left' };
  const saved: (typeof state)[] = [];
  const measureText = (value: string) => {
    const size = Number(state.font.match(/([\d.]+)px/)?.[1] ?? 12);
    return { width: Array.from(value).length * size * 0.6 };
  };
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key === 'save') return () => saved.push({ ...state });
      if (key === 'restore') return () => Object.assign(state, saved.pop());
      if (key === 'measureText') return measureText;
      if (key === 'fillRect') {
        return (x: number, y: number, w: number, h: number) => {
          if (x === 0 && y === 0 && w === 1280 && h === 720) onFrame?.();
        };
      }
      if (key === 'fillText') {
        return (label: string, x: number) => {
          const { width } = measureText(label);
          const offset = state.textAlign === 'center' ? width / 2 : state.textAlign === 'right' ? width : 0;
          text.push({ label, left: x - offset, right: x - offset + width });
        };
      }
      if (key === 'createLinearGradient' || key === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      return Reflect.get(target, key) ?? (() => {});
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, text };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('export metadata and canvas', () => {
  it('shows the first turn model before events and preserves an explicit unknown switch', () => {
    const first = makeEvent('FILE_READ', 'gpt-5-codex');
    const unknown = makeEvent('FILE_EDIT', ' Unknown model ');
    const noModel = makeEvent('TEST_PASS');
    const replay = {
      ...demo,
      model: 'gpt-5.4',
      modelsUsed: ['gpt-5-codex', 'gpt-5.4', 'Unknown model'],
      events: [first, unknown, noModel],
    };

    expect(resolveExportFrameMeta(replay, [], true).activeModel).toBe('gpt-5-codex');
    expect(resolveExportFrameMeta(replay, [first, noModel], true).activeModel).toBe('gpt-5-codex');
    const switched = resolveExportFrameMeta(replay, replay.events, true);
    expect(switched.activeModel).toBe('Unknown model');
    expect(switched.extraModelsCount).toBe(1);
  });

  it('shows unknown instead of the previous public model when a private model takes over', () => {
    const events = [
      makeEvent('FILE_READ', 'gpt-5-codex'),
      makeEvent('FILE_EDIT', 'confidential-model'),
    ];
    const replay = { ...demo, source: 'local' as const, sanitized: false, events };
    expect(resolveExportFrameMeta(replay, events, true).activeModel).toBe('Unknown model');
    expect(resolveExportFrameMeta(replay, events, false).activeModel).toBe('confidential-model');
  });

  it('keeps zero prompts consistent with the player when no count is available from events', () => {
    const stalePrompt = { ...makeEvent('USER_PROMPT'), promptIndex: 1 };
    const replay = { ...demo, totalPrompts: 0, events: [stalePrompt], outcome: 'VICTORY' as const };
    const meta = resolveExportFrameMeta(replay, replay.events, true);
    expect(meta.promptCounterLabel).toBeNull();
    expect(meta.isOneShotPrompt).toBe(false);
  });

  it.each([
    { aspect: '16:9' as const, width: 1280, height: 720, identityRight: 490 },
    { aspect: '16:9' as const, width: 1920, height: 1080, identityRight: 735 },
    { aspect: '9:16' as const, width: 720, height: 1280, identityRight: 690 },
    { aspect: '9:16' as const, width: 1080, height: 1920, identityRight: 1035 },
  ])('fits title, model and one-shot badge at $width x $height', ({ aspect, width, height, identityRight }) => {
    const title = `Long conversation title ${'details '.repeat(60)}`;
    const model = `gemini-2.5-pro-${'preview-'.repeat(16)}latest`;
    const replay = {
      ...demo,
      title,
      agentLabel: 'W'.repeat(300),
      model,
      modelsUsed: [model, 'gpt-5.4'],
      events: demo.events.map((event) => ({ ...event, model })),
    };
    const { ctx, text } = mockCanvas();
    renderExportFrame({
      ctx, width, height, aspect, replay, mapLayout: null, streamerMode: false,
      currentTimeMs: replay.durationMs, nowMs: 1000,
    });
    const titleDraw = text.find(({ label }) => label.startsWith('Long conversation'));
    const modelDraw = text.find(({ label }) => label.startsWith('gemini-2.5-pro'));
    expect(titleDraw?.label).toMatch(/…$/);
    expect(titleDraw?.right).toBeLessThanOrEqual(identityRight);
    expect(modelDraw?.label).toMatch(/…$/);
    expect(modelDraw?.right).toBeLessThanOrEqual(identityRight);
    expect(text.some(({ label }) => label === '1-SHOT')).toBe(true);
    expect(text.some(({ label }) => label === 'PROMPT 1/1')).toBe(true);
  });

  it('counts legacy model lists missing the primary and fits long card identities', () => {
    const match = { ...demo, agentLabel: 'W'.repeat(300), modelsUsed: ['gpt-5.4'] };
    const verdict = evaluateBattle1v1(match, DEMO_MATCHES[0]!);
    expect(resolveSoloShareCardMeta({ match, streamerMode: true }).extraModelsCount).toBe(1);
    expect(resolveBattle1v1SideMeta(verdict.p1, true).extraModelsCount).toBe(1);

    const solo = mockCanvas();
    renderSoloShareCard(solo.ctx, { match, streamerMode: true });
    const side = mockCanvas();
    renderBattle1v1ShareCard(side.ctx, { verdict, streamerMode: true });
    for (const { text } of [solo, side]) {
      expect(text.some(({ label }) => label === match.model)).toBe(true);
      expect(text.some(({ label }) => label === '+1 MODEL')).toBe(true);
      expect(text.some(({ label }) => label === '1-SHOT')).toBe(true);
      expect(text.find(({ label }) => label.startsWith('WWW'))?.label).toMatch(/…$/);
    }
  });

  it('keeps a provider-prefixed model ID in full on both card and video layouts', () => {
    const model = 'anthropic/claude-sonnet-4-5-20250929';
    const match = {
      ...demo,
      model,
      modelsUsed: [model, 'gpt-5.4'],
      events: demo.events.map((event) => ({ ...event, model })),
    };
    const solo = mockCanvas();
    renderSoloShareCard(solo.ctx, { match, streamerMode: true });
    const side = mockCanvas();
    renderBattle1v1ShareCard(side.ctx, {
      verdict: evaluateBattle1v1(match, DEMO_MATCHES[0]!),
      streamerMode: true,
    });
    expect(solo.text.some(({ label }) => label === model)).toBe(true);
    expect(side.text.some(({ label }) => label === model)).toBe(true);

    for (const aspect of ['16:9', '9:16'] as const) {
      const frame = mockCanvas();
      renderExportFrame({
        ctx: frame.ctx, width: aspect === '16:9' ? 1280 : 720,
        height: aspect === '16:9' ? 720 : 1280, aspect, replay: match, mapLayout: null,
        streamerMode: true, currentTimeMs: match.durationMs, nowMs: 1000,
      });
      expect(frame.text.some(({ label }) => label === model)).toBe(true);
    }
  });

  it('keeps the search sprite when the terminal command is redacted', () => {
    const command = {
      ...makeEvent('COMMAND_RUN'),
      command: 'rg private-needle C:\\Users\\Alice\\project',
      toolName: 'Bash',
    };
    const match = { ...demo, source: 'local' as const, sanitized: false, events: [command] };
    const [safeCommand] = sanitizeMatchReplay(match).events;
    expect(safeCommand?.command).toBe('Search command');
    expect(resolveToolSpriteCategory(command)).toBe('read_search');
    expect(resolveToolSpriteCategory(safeCommand)).toBe('read_search');
  });
});

describe('export cancellation and recording time', () => {
  it.each(['solo', '1v1'])('discards an encoded %s card when privacy changes during encoding', async (mode) => {
    const { ctx } = mockCanvas();
    let completeEncoding!: BlobCallback;
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => ctx,
        toBlob: (done: BlobCallback) => { completeEncoding = done; },
      }),
    });
    const controller = new AbortController();
    const result = mode === 'solo'
      ? generateSoloShareCardBlob({ match: demo, streamerMode: false }, controller.signal)
      : generateBattle1v1ShareCardBlob({
        verdict: evaluateBattle1v1(demo, DEMO_MATCHES[0]!), streamerMode: false,
      }, controller.signal);

    controller.abort();
    completeEncoding(new Blob(['encoded PNG'], { type: 'image/png' }));
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  });

  function mockRecording(onFrame?: () => void, startupMs = 0) {
    const { ctx } = mockCanvas(onFrame);
    const stopTrack = vi.fn();
    const stopped = vi.fn();
    class Recorder {
      state = 'inactive';
      mimeType = 'video/webm';
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      onstart?: () => void;
      ready = false;

      static isTypeSupported() {
        return true;
      }

      start() {
        this.state = 'recording';
        const start = () => { this.ready = true; this.onstart?.(); };
        if (startupMs) setTimeout(start, startupMs);
        else queueMicrotask(start);
      }

      stop() {
        stopped();
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(this.ready ? ['video data'] : []) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', Recorder);
    vi.stubGlobal('document', {
      createElement: () => ({
        getContext: () => ctx,
        captureStream: () => ({ getTracks: () => [{ stop: stopTrack }], getVideoTracks: () => [{}] }),
      }),
    });
    return { stopTrack, stopped };
  }

  const clipOptions = {
    replay: demo,
    streamerMode: true,
    startMs: 0,
    endMs: 500,
    trimRange: { startMs: 0, endMs: 500 },
    playbackSpeed: 2,
    fps: 10,
    aspect: '16:9',
    resolution: '720p',
    includeAudio: false,
  } as const;

  it('subtracts frame rendering time from each recording interval', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    mockRecording(() => { now += 20; });
    const setTimeout = vi.fn((done: () => void, delay: number) => {
      now += delay;
      queueMicrotask(done);
      return 1;
    });
    vi.stubGlobal('window', { setTimeout, clearTimeout: vi.fn() });

    const result = await exportReplayClip(clipOptions);
    expect(result.blob.size).toBeGreaterThan(0);
    expect(setTimeout.mock.calls.map(([, delay]) => delay)).toEqual([80, 80, 80, 80]);
  });

  it('waits for a cold video encoder before stopping a short trim', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('window', { setTimeout, clearTimeout });
      const { stopped } = mockRecording(undefined, 850);
      const recording = exportReplayClip(clipOptions);
      await vi.advanceTimersByTimeAsync(500);
      expect(stopped).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(350);
      expect((await recording).blob.size).toBeGreaterThan(0);
      expect(stopped).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops producing audio at the out marker while the cold encoder drains', async () => {
    vi.useFakeTimers();
    try {
      const suspend = vi.fn(async () => {});
      const close = vi.fn(async () => {});
      const stream = { getAudioTracks: () => [{}], getTracks: () => [] };
      class AudioContext {
        suspend = suspend;
        close = close;
        createMediaStreamDestination() { return { stream }; }
        createGain() { return { gain: {}, connect: vi.fn() }; }
        createOscillator() {
          return { frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
        }
      }
      vi.stubGlobal('window', { setTimeout, clearTimeout, AudioContext });
      vi.stubGlobal('MediaStream', class {});
      const { stopped } = mockRecording(undefined, 850);
      const recording = exportReplayClip({
        ...clipOptions, includeAudio: true, replay: { ...demo, events: [] },
      });
      await vi.advanceTimersByTimeAsync(200);
      expect(suspend).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      expect(suspend).toHaveBeenCalledOnce();
      expect(stopped).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(350);
      expect((await recording).hasAudio).toBe(true);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('immediately cancels the pending frame timer and releases recording resources', async () => {
    const { stopTrack, stopped } = mockRecording();
    const setTimeout = vi.fn(() => 7);
    const clearTimeout = vi.fn();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const controller = new AbortController();
    const result = exportReplayClip({ ...clipOptions, signal: controller.signal });

    expect(setTimeout).toHaveBeenCalledOnce();
    controller.abort();
    await expect(result).rejects.toThrow('Clip export cancelled.');
    expect(clearTimeout).toHaveBeenCalledWith(7);
    expect(stopped).toHaveBeenCalledOnce();
    expect(stopTrack).toHaveBeenCalledOnce();
  });
});
