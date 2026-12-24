import { drawTruncatedText } from '../src/web/export/canvasText.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addCustomFolder, loadCustomFolders } from '../src/cli/config.js';
import { createClutchCastApp } from '../src/cli/server.js';
import { publicMatchId } from '../src/cli/discover.js';
import {
  buildPlaybackTimeline,
  evaluateBattle1v1,
  sanitizeMatchReplay,
} from '../src/core/index.js';
import { DEMO_MATCHES } from '../src/demos/index.js';
import { detectAndParse } from '../src/parsers/index.js';
import { exportMatchSlug, exportReplayClip } from '../src/web/export/clipExporter.js';
import { migrateLocalMatchPrefs } from '../src/web/utils/userPrefs.js';

const tempPaths: string[] = [];
const match = DEMO_MATCHES[0]!;
const localLog = JSON.stringify({
  type: 'assistant',
  timestamp: '2026-12-22T12:00:00Z',
  message: {
    role: 'assistant',
    content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }],
  },
});

async function tempDir() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'clutchcast-patch-'));
  tempPaths.push(base);
  vi.stubEnv('CLUTCHCAST_CONFIG_PATH', path.join(base, 'prefs', 'config.json'));
  return base;
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await Promise.all(tempPaths.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('Private replay boundaries', () => {
  it('rebuilds text fields from telemetry and preserves stable file aliases', () => {
    const privateText = 'const owner = "Synthetic Person"; let password = "arbitrary_value";';
    const file = 'C:\\Users\\Synthetic Person\\src\\name.SyntheticSuffix123';
    const raw = {
      ...match,
      source: 'local' as const,
      sanitized: false,
      title: privateText,
      model: privateText,
      cleanModelName: privateText,
      files: [file],
      projectName: privateText,
      firstPrompt: privateText,
      highlights: match.highlights.map((h) => ({
        ...h,
        title: privateText,
        description: privateText,
      })),
      events: match.events.map((e) => ({
        ...e,
        filePath: file,
        summary: privateText,
        detail: privateText,
        command: privateText,
        decision: privateText,
        rawError: privateText,
        toolName: privateText,
        metadata: { [privateText]: privateText },
      })),
    };
    const safe = sanitizeMatchReplay(raw);
    expect(JSON.stringify(safe)).not.toMatch(/Synthetic Person|SyntheticSuffix123|arbitrary_value/);
    expect(safe.files).toEqual(['src/module_01']);
    expect(safe.events.every((e) => e.filePath === 'src/module_01')).toBe(true);
    expect(safe.cleanModelName).toBe('AI MODEL');
    expect(sanitizeMatchReplay(safe)).toBe(safe);

    const verdict = evaluateBattle1v1(raw, match, { p1Title: privateText });
    expect(verdict.p1.title).toBe(privateText);
    expect(verdict.p1.privateTitle).not.toContain('arbitrary_value');
    expect(verdict.p1.privateModel).toBe('AI MODEL');
    expect(exportMatchSlug('local-SyntheticPerson', true)).toBe('private-match');
  });

  it('keeps the same public ID in both modes and accepts existing links', async () => {
    const base = await tempDir();
    await fs.writeFile(path.join(base, 'SyntheticPerson.jsonl'), localLog);
    const app = createClutchCastApp({ projectsDir: base });
    const a = await (await app.request('/api/matches')).json();
    const b = await (await app.request('/api/matches?streamer=false')).json();
    expect(a.matches[0].id).toBe(publicMatchId('local-SyntheticPerson'));
    expect(a.matches[0].id).toBe(b.matches[0].id);
    const detail = await app.request('/api/matches/local-SyntheticPerson');
    expect(detail.status).toBe(200);
    expect(await detail.text()).not.toContain('SyntheticPerson');
  });

  it('migrates legacy local favorites and titles to the public identifier', async () => {
    const items = new Map([
      ['clutchcast:customTitles:v1', JSON.stringify({ 'local-example': 'Saved title' })],
      ['clutchcast:favorites:v1', JSON.stringify(['local-example', match.id])],
    ]);
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => items.get(key),
        setItem: (key: string, value: string) => items.set(key, value),
      },
    });
    const id = publicMatchId('local-example');
    const migrated = await migrateLocalMatchPrefs();
    expect(migrated?.titles).toEqual({ [id]: 'Saved title' });
    expect(migrated?.favorites).toEqual(new Set([id, match.id]));
    expect(await migrateLocalMatchPrefs()).toBeUndefined();
  });
});

describe('Local server and discovery', () => {
  it('permits local requests, rejects external origins, and marks API responses no-store', async () => {
    const app = createClutchCastApp({ demoOnly: true });
    const allowed = await app.request('http://127.0.0.1:4317/api/matches', {
      headers: { origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin' },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('cache-control')).toBe('no-store');
    expect(allowed.headers.has('access-control-allow-origin')).toBe(false);
    expect(
      (await app.request('/api/matches', { headers: { origin: 'https://example.test' } })).status,
    ).toBe(403);
    expect(
      (
        await app.request('/api/folders/rescan', {
          method: 'POST',
          headers: { 'sec-fetch-site': 'cross-site' },
        })
      ).status,
    ).toBe(403);
    expect((await app.request('http://example.test/api/matches')).status).toBe(403);
    expect((await app.request('/api/missing')).status).toBe(404);
  });

  it('bounds uploads, handles malformed JSON, and gives uploads unique IDs', async () => {
    const app = createClutchCastApp({ demoOnly: true });
    function upload(content: string, extraHeaders: Record<string, string> = {}) {
      return app.request('/api/upload', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...extraHeaders },
        body: content,
      });
    }
    expect((await upload('{')).status).toBe(400);
    expect((await upload('null')).status).toBe(400);
    expect((await upload('{}', { 'content-length': String(60 * 1024 * 1024) })).status).toBe(413);

    vi.spyOn(Date, 'now').mockReturnValue(1234);
    const results = await Promise.all([
      upload(JSON.stringify({ content: localLog })),
      upload(JSON.stringify({ content: localLog })),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const bodies = await Promise.all(results.map((r) => r.json()));
    expect(bodies[0].id).not.toBe(bodies[1].id);
  });

  it('keeps concurrent Add Folder writes and tolerates stale removal identifiers', async () => {
    const base = await tempDir();
    const a = path.join(base, 'a');
    const b = path.join(base, 'b');
    await fs.mkdir(a);
    await fs.mkdir(b);
    await Promise.all([addCustomFolder(a), addCustomFolder(b)]);
    expect(await loadCustomFolders()).toEqual([a, b]);

    const app = createClutchCastApp({ demoOnly: true });
    const folders = await (await app.request('/api/folders')).json();
    const firstId = folders.customFolders[0].id;
    const remove = () =>
      app.request('/api/folders', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: firstId }),
      });
    expect((await remove()).status).toBe(200);
    expect((await remove()).status).toBe(200);
    expect(await loadCustomFolders()).toEqual([b]);
  });

  it('refuses static assets resolving outside the frontend root', async () => {
    const base = await tempDir();
    const root = path.join(base, 'web');
    const outside = path.join(base, 'outside');
    await fs.mkdir(root);
    await fs.mkdir(outside);
    await fs.writeFile(path.join(root, 'index.html'), 'frontend');
    await fs.writeFile(path.join(outside, 'sample.json'), 'synthetic content');
    await fs.symlink(
      outside,
      path.join(root, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const app = createClutchCastApp({ demoOnly: true, webDistDir: root });
    expect((await app.request('/linked/sample.json')).status).toBe(403);
    expect(await (await app.request('/')).text()).toBe('frontend');
  });
});

describe('Parser and timeline regressions', () => {
  it('uses valid records for log auto-detection after corrupt lines', () => {
    const samples = [
      ['Claude Code', localLog],
      ['Codex', JSON.stringify({ type: 'session_meta', payload: { id: 'example' } })],
      [
        'Antigravity',
        JSON.stringify({
          step_index: 1,
          source: 'MODEL',
          type: 'PLANNER_RESPONSE',
          content: 'Sample',
        }),
      ],
      [
        'Cursor',
        JSON.stringify({
          role: 'assistant',
          type: 'assistant',
          composerId: 'example',
          content: 'Sample',
        }),
      ],
    ];
    for (const [agent, log] of samples) {
      expect(detectAndParse('{malformed}\n'.repeat(35) + log).agent).toBe(agent);
    }
  });

  it('counts Codex cached and reasoning tokens once across repeated cumulative updates', () => {
    const usage = {
      input_tokens: 10_000,
      cached_input_tokens: 4_000,
      cache_write_input_tokens: 2_000,
      output_tokens: 1_000,
      reasoning_output_tokens: 250,
      total_tokens: 11_000,
    };
    const replay = detectAndParse(
      [
        { type: 'session_meta', payload: { model: 'gpt-5' } },
        { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage } } },
        { type: 'token_usage_record', payload: { thread_token_usage: usage } },
      ]
        .map((record) => JSON.stringify(record))
        .join('\n'),
    );
    expect(replay.stats.totalTokens).toBe(11_000);
    expect(replay.stats.outputTokens).toBe(1_000);
    expect(replay.stats.cacheReadTokens).toBe(4_000);
    expect(replay.stats.cacheWriteTokens).toBe(2_000);
    expect(replay.stats.totalCostUsd).toBeCloseTo(0.03, 8);
  });

  it('keeps Codex effort per turn and ignores duplicate user entries', () => {
    const records = [
      { type: 'turn_context', payload: { effort: 'high' } },
      {
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: 'First question' },
      },
      { type: 'event_msg', payload: { type: 'user_message', message: 'First question' } },
      {
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'exec_command',
          call_id: 'one',
          arguments: '{"cmd":"npm test"}',
        },
      },
      { type: 'event_msg', payload: { type: 'user_message', message: 'Next question' } },
      {
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'exec_command',
          call_id: 'two',
          arguments: '{"cmd":"npm test"}',
        },
      },
    ];
    const replay = detectAndParse(records.map((entry) => JSON.stringify(entry)).join('\n'));
    expect(replay.stats.turns).toBe(2);
    expect(
      replay.events
        .filter((event) => event.type === 'COMMAND_RUN')
        .map((event) => [event.turn, event.reasoningEffort]),
    ).toEqual([
      [1, 'high'],
      [2, 'low'],
    ]);
  });

  it('compresses a ten-hour quiet session in Full and Highlights', () => {
    const start = Date.parse('2026-12-22T00:00:00Z');
    const end = 10 * 60 * 60_000;
    const replay = {
      ...match,
      durationMs: end,
      highlights: [],
      events: [
        { ...match.events[0]!, offsetMs: 0, timestamp: start, type: 'SESSION_START' as const },
        {
          ...match.events[1]!,
          offsetMs: end - 1,
          timestamp: start + end - 1,
          type: 'FILE_EDIT' as const,
        },
        {
          ...match.events[2]!,
          offsetMs: end,
          timestamp: start + end,
          type: 'SESSION_END' as const,
        },
      ],
    };
    for (const mode of ['full', 'highlights'] as const) {
      const timeline = buildPlaybackTimeline(replay, { mode });
      expect(timeline.realDurationMs).toBe(end);
      expect(timeline.replay.durationMs).toBeLessThan(5_000);
      expect(timeline.replay.events.at(-1)?.offsetMs).toBe(timeline.replay.durationMs);
    }
  });
});

describe('PWA and media cleanup', () => {
  it('bypasses scoped API routes and only cleans ClutchCast cache versions', async () => {
    const source = await fs.readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    const callbacks = new Map<string, (event: unknown) => void>();
    const remove = vi.fn(async () => true);
    vm.runInNewContext(source, {
      URL,
      self: {
        registration: { scope: 'https://example.test/clutchcast/' },
        addEventListener: (name: string, cb: (event: unknown) => void) => callbacks.set(name, cb),
        clients: { claim: () => Promise.resolve() },
      },
      caches: {
        keys: async () => [
          'other-app',
          'clutchcast-static:/clutchcast/:2',
          'clutchcast-static:/clutchcast/:3',
        ],
        delete: remove,
      },
    });
    for (const asset of [
      'api',
      'api/matches',
      'api/assets/example.js',
      '../api/matches',
      'sw.js',
    ]) {
      const respondWith = vi.fn();
      callbacks.get('fetch')?.({
        request: { method: 'GET', url: new URL(asset, 'https://example.test/clutchcast/').href },
        respondWith,
      });
      expect(respondWith).not.toHaveBeenCalled();
    }
    let activated: Promise<unknown> | undefined;
    callbacks.get('activate')?.({
      waitUntil: (promise: Promise<unknown>) => {
        activated = promise;
      },
    });
    await activated;
    expect(remove.mock.calls).toEqual([['clutchcast-static:/clutchcast/:2']]);
  });

  it('fits a very long label within the available canvas width', () => {
    const measureText = vi.fn((text: string) => ({ width: Array.from(text).length * 10 }));
    const fillText = vi.fn();
    drawTruncatedText(
      { measureText, fillText } as unknown as CanvasRenderingContext2D,
      '𐐀'.repeat(4096),
      5,
      25,
      45,
    );
    expect(fillText).toHaveBeenCalledWith('𐐀𐐀𐐀…', 5, 25);
    expect(measureText.mock.calls.length).toBeLessThan(20);
  });

  it('releases the canvas track when the advertised video codec cannot be constructed', async () => {
    const stop = vi.fn();
    vi.stubGlobal('window', {});
    vi.stubGlobal('document', {
      createElement: () => ({
        captureStream: () => ({ getTracks: () => [{ stop }] }),
        getContext: () => ({}),
      }),
    });
    vi.stubGlobal(
      'MediaRecorder',
      class {
        static isTypeSupported() {
          return true;
        }
        constructor() {
          throw new Error('Codec unavailable');
        }
      },
    );
    await expect(
      exportReplayClip({
        replay: match,
        aspect: '9:16',
        resolution: '720p',
        playbackSpeed: 2,
        streamerMode: true,
        startMs: 0,
        endMs: 1000,
        includeAudio: false,
      }),
    ).rejects.toThrow('Codec unavailable');
    expect(stop).toHaveBeenCalledOnce();
  });
});
