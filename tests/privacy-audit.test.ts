import fs from 'node:fs/promises';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { createClutchCastApp } from '../src/cli/server.js';
import { isPublicModelId, sanitizeMatchReplay } from '../src/core/privacy.js';
import type { MatchReplay, MatchSummary } from '../src/core/types.js';
import { claudeCodeParser } from '../src/parsers/claude-code.js';

const privateTitle = 'Rotate the Example Payroll credentials';
const privatePrompt = 'Also update the Example Payroll connector';
const failureOutput = '1234567890123456 failed';
const knownModel = 'claude-sonnet-4-20250514';

function claudeLog(model = knownModel): string {
  const records = [
    {
      type: 'user',
      timestamp: '2026-12-25T12:00:00Z',
      message: { role: 'user', content: privateTitle },
    },
    {
      type: 'assistant',
      timestamp: '2026-12-25T12:00:03Z',
      message: {
        role: 'assistant',
        model,
        content: [
          { type: 'tool_use', id: 'run-tests', name: 'Bash', input: { command: 'npm test' } },
        ],
      },
    },
    {
      type: 'user',
      timestamp: '2026-12-25T12:00:05Z',
      message: {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'run-tests', content: failureOutput, is_error: true },
        ],
      },
    },
    {
      type: 'user',
      timestamp: '2026-12-25T12:00:08Z',
      message: { role: 'user', content: privatePrompt },
    },
  ];

  return records.map((record) => JSON.stringify({ sessionId: 'fixture', ...record })).join('\n');
}

describe('Streamer Mode privacy audit', () => {
  it('keeps an explicit private mode on for lists, polling and replay detail', async () => {
    const app = createClutchCastApp({ demoOnly: true });
    const upload = await app.request('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: claudeLog(), fileName: 'fixture.jsonl' }),
    });
    expect(upload.status).toBe(201);
    const { id } = (await upload.json()) as MatchReplay;

    const privateQuery = 'streamer=true&raw=1';
    const list = await app.request('/api/matches?' + privateQuery);
    expect(list.headers.get('Cache-Control')).toBe('no-store');
    const listed = (await list.json()) as {
      streamerMode: boolean;
      liveRevision: string;
      matches: MatchSummary[];
    };
    expect(listed.streamerMode).toBe(true);
    expect(listed.matches.find((match) => match.id === id)).toMatchObject({
      model: knownModel,
      sanitized: true,
      totalPrompts: 2,
    });
    expect(JSON.stringify(listed)).not.toContain(privateTitle);

    const poll = await app.request(
      '/api/matches?' + privateQuery + '&since=' + encodeURIComponent(listed.liveRevision),
    );
    expect(poll.status).toBe(204);
    expect(poll.headers.get('Cache-Control')).toBe('no-store');

    const detailPath = '/api/matches/' + id;
    const detail = await app.request(detailPath + '?' + privateQuery);
    expect(detail.headers.get('Cache-Control')).toBe('no-store');
    const detailText = await detail.text();
    expect(detailText).not.toContain(privateTitle);
    expect(detailText).not.toContain(privatePrompt);
    expect(detailText).not.toContain(failureOutput);

    for (const choice of ['raw=1', 'streamer=false']) {
      const raw = await app.request(detailPath + '?' + choice);
      expect(raw.headers.get('Cache-Control')).toBe('no-store');
      const replay = (await raw.json()) as MatchReplay;
      expect(replay.conversationTitle).toBe(privateTitle);
      expect(replay.events.find((event) => event.promptIndex === 2)?.detail).toBe(privatePrompt);
    }
  });

  it('rebuilds test failure labels without carrying numbers over from terminal output', () => {
    const replay = claudeCodeParser.parse(claudeLog(), { source: 'local' });
    expect(replay.events.find((event) => event.type === 'TEST_FAIL')?.summary).toContain(failureOutput);
    const safe = sanitizeMatchReplay(replay);
    expect(safe.events.find((event) => event.type === 'TEST_FAIL')?.summary).toBe(
      'Code broke (tests failed)',
    );
    expect(JSON.stringify(safe)).not.toContain(failureOutput);
  });

  it('preserves public model versions and dated releases while hiding private model labels', () => {
    for (const model of [
      knownModel,
      'anthropic/claude-3-7-sonnet-20250219',
      'claude-2.1',
      'openai/gpt-4o-mini-2024-07-18',
      'gpt-4-1106-preview',
      'gpt-5.3-codex',
      'o3-pro-2025-06-10',
      'models/gemini-2.0-flash-001',
      'gemini-2.5-flash-lite-preview-06-17',
      'gemini-2.5-flash-preview-09-2025',
      'deepseek-v3-0324',
    ]) {
      expect(isPublicModelId(model), model).toBe(true);
    }

    for (const model of [
      'gpt-5-12345678',
      'claude-sonnet-4-5-Payroll',
      'composer-v1234567',
      'gemini' + '-preview'.repeat(4_096),
    ]) {
      expect(isPublicModelId(model), model.slice(0, 40)).toBe(false);
    }

    const customModel = 'gpt-5-12345678';
    const replay = claudeCodeParser.parse(claudeLog(customModel), { source: 'local' });
    expect(replay.model).toBe(customModel);
    const safe = sanitizeMatchReplay(replay);
    expect(safe.model).toBe('Unknown model');
    expect(safe.modelsUsed).toEqual(['Unknown model']);
    expect(JSON.stringify(safe)).not.toContain(customModel);
  });
});

function browserResponse(body: string, headers: HeadersInit): Response {
  const response = new Response(body, { headers });
  Object.defineProperty(response, 'type', { value: 'basic' });
  return response;
}

describe('Service worker cache boundaries', () => {
  it.each(['/', '/clutchcast/'])('bypasses API requests and respects no-store under %s', async (base) => {
    const scope = 'https://example.test' + base;
    const navigationResponse = browserResponse('Private replay', {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html',
    });
    const staleReplay = browserResponse('Private replay', { 'Content-Type': 'application/json' });
    const put = vi.fn(async () => undefined);
    const fetchPage = vi.fn(async () => navigationResponse);
    const listeners = new Map<string, (event: unknown) => void>();
    const source = await fs.readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
    vm.runInNewContext(source, {
      Response,
      URL,
      fetch: fetchPage,
      self: {
        registration: { scope },
        addEventListener: (name: string, cb: (event: unknown) => void) => listeners.set(name, cb),
      },
      caches: {
        match: async () => staleReplay,
        open: async () => ({ put }),
      },
    });

    function navigate(relative: string) {
      let response: Promise<Response> | undefined;
      const pending: Promise<unknown>[] = [];
      listeners.get('fetch')?.({
        request: { method: 'GET', mode: 'navigate', url: new URL(relative, scope).href },
        respondWith: (result: Promise<Response>) => { response = result; },
        waitUntil: (task: Promise<unknown>) => { pending.push(task); },
      });
      return { response, pending };
    }

    expect(navigate('api/matches').response).toBeUndefined();
    expect(navigate('%61pi/matches').response).toBeUndefined();
    expect(fetchPage).not.toHaveBeenCalled();

    const page = navigate('index.html');
    expect(await page.response).toBe(navigationResponse);
    await Promise.all(page.pending);
    expect(put).not.toHaveBeenCalled();

    fetchPage.mockRejectedValueOnce(new Error('Offline'));
    expect((await navigate('index.html').response)?.type).toBe('error');

    const appShell = browserResponse('ClutchCast', { 'Content-Type': 'text/html' });
    fetchPage.mockResolvedValueOnce(appShell);
    const cacheable = navigate('');
    expect(await cacheable.response).toBe(appShell);
    await Promise.all(cacheable.pending);
    expect(put).toHaveBeenCalledWith(scope + 'index.html', expect.any(Response));
  });
});

