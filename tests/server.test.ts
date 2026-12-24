import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createClutchCastApp } from '../src/cli/server.js';

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) {
    await fs.rm(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe('Hono local replay server', () => {
  it('falls back cleanly to Demo Mode with 5 matches when no local logs exist', async () => {
    const app = createClutchCastApp({
      projectsDir: path.join(os.tmpdir(), 'clutchcast-nonexistent-dir'),
    });

    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      mode: string;
      demoCount: number;
      localCount: number;
    };
    expect(health.mode).toBe('demo');
    expect(health.localCount).toBe(0);
    expect(health.demoCount).toBe(5);

    const listRes = await app.request('/api/matches');
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as {
      streamerMode: boolean;
      matches: Array<{
        id: string;
        mascotId: string;
        agentLabel: string;
        cleanModelName: string;
      }>;
    };
    expect(body.streamerMode).toBe(true);
    expect(body.matches).toHaveLength(5);
    expect(body.matches.map((m) => m.id)).toEqual([
      'demo-claude-clutch',
      'demo-antigravity-oneshot',
      'demo-deepseek-overheat',
      'demo-codex-speedrun',
      'demo-muse-creative',
    ]);
    expect(body.matches[0]?.mascotId).toBe('claude');
    expect(body.matches[0]?.cleanModelName).toBe('CLAUDE SONNET 4');
    expect(body.matches[1]?.mascotId).toBe('antigravity');
    expect(body.matches[1]?.cleanModelName).toBe('GEMINI PRO');
  });

  it('discovers local Claude Code .jsonl sessions and enforces Privacy Shield by default', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clutchcast-local-'));
    const projectDir = path.join(tempDir, 'C--Users-Alice-secret-app');
    await fs.mkdir(projectDir, { recursive: true });

    const sessionLog = [
      JSON.stringify({
        type: 'user',
        sessionId: 'local-sess-1',
        cwd: 'C:\\Users\\Alice\\secret-app',
        timestamp: '2026-12-22T15:00:00.000Z',
        message: { role: 'user', content: 'Rotate sk-live-supersecret1234567890 key' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'local-sess-1',
        timestamp: '2026-12-22T15:00:02.000Z',
        message: {
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          content: [
            {
              type: 'tool_use',
              id: 'ws1',
              name: 'WebFetch',
              input: { url: 'https://secrets.internal.corp/vault/rotate' },
            },
            {
              type: 'tool_use',
              id: 't1',
              name: 'Edit',
              input: {
                file_path: 'C:\\Users\\Alice\\secret-app\\src\\billing\\secrets.ts',
                old_string: 'const k = "sk-live-supersecret1234567890";',
                new_string: 'const k = process.env.API_KEY;',
              },
            },
          ],
        },
      }),
    ].join('\n');

    await fs.writeFile(path.join(projectDir, 'session-001.jsonl'), sessionLog, 'utf8');

    const app = createClutchCastApp({ projectsDir: tempDir });
    const listRes = await app.request('/api/matches');
    const listText = await listRes.text();

    expect(listRes.status).toBe(200);
    expect(listText).not.toContain('Alice');
    expect(listText).not.toContain('sk-live-supersecret1234567890');

    const listData = JSON.parse(listText) as {
      localCount: number;
      matches: Array<{ id: string }>;
    };
    expect(listData.localCount).toBe(1);
    const localId = listData.matches[0]?.id ?? '';

    const detailRes = await app.request(`/api/matches/${encodeURIComponent(localId)}`);
    const detailText = await detailRes.text();
    expect(detailRes.status).toBe(200);
    expect(detailText).not.toContain('Alice');
    expect(detailText).not.toContain('secrets.ts');
    expect(detailText).not.toContain('sk-live-supersecret1234567890');
    expect(detailText).not.toContain('secrets.internal.corp');
  });

  it('parses uploaded .jsonl via POST /api/upload and sanitizes by default', async () => {
    const app = createClutchCastApp({ demoOnly: true });
    const rawJsonl = JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-22T18:00:00.000Z',
      message: {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'u1',
            name: 'Write',
            input: {
              file_path: '/Users/bob/private/src/tokenVault.ts',
              content: 'export const ok = true;',
            },
          },
        ],
      },
    });

    const uploadRes = await app.request('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'my-run.jsonl', content: rawJsonl }),
    });

    expect(uploadRes.status).toBe(201);
    const text = await uploadRes.text();
    expect(text).not.toContain('/Users/bob');
    expect(text).not.toContain('tokenVault.ts');
  });
});
