import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { LIVE_SCAN_INTERVAL_MS } from '../src/cli/liveSessions.js';
import { createClutchCastApp } from '../src/cli/server.js';
import type { MatchReplay, MatchSummary } from '../src/core/types.js';

let fixture: string | undefined;

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (fixture) await fs.rm(fixture, { recursive: true, force: true });
});

function toolLine(index: number): string {
  return (
    JSON.stringify({
      type: 'assistant',
      cwd: 'C:\\Users\\PrivateOwner\\PrivateProject',
      timestamp: new Date(Date.UTC(2026, 11, 24, 0, 0, index)).toISOString(),
      message: {
        id: 'fixture-' + index,
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'command-' + index,
            name: 'Bash',
            input: { command: 'npm test PrivateArgument' },
          },
        ],
      },
    }) + '\n'
  );
}

it('polls safely and refreshes a private replay when the file grows', async () => {
  fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'clutchcast-live-api-'));
  vi.stubEnv('CLUTCHCAST_CONFIG_PATH', path.join(fixture, 'config.json'));
  const file = path.join(fixture, 'fixture.jsonl');
  let now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  await fs.writeFile(file, toolLine(1));
  await fs.utimes(file, new Date(now), new Date(now));

  const app = createClutchCastApp({ projectsDir: fixture });
  const read = async (url: string) => {
    const response = await app.request(url);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const text = await response.text();
    expect(text).not.toMatch(/PrivateOwner|PrivateProject|PrivateArgument/);
    return JSON.parse(text) as { matches: MatchSummary[]; liveRevision: string };
  };
  const first = await read('/api/matches');
  const match = first.matches.find((item) => item.source === 'local')!;
  expect(match.liveUntil).toBeGreaterThan(now);
  const pollUrl = '/api/matches?since=' + encodeURIComponent(first.liveRevision);
  const unchanged = await app.request(pollUrl);
  expect(unchanged.status).toBe(204);
  expect(unchanged.headers.get('Cache-Control')).toBe('no-store');
  expect((await app.request(pollUrl, { headers: { origin: 'https://example.test' } })).status).toBe(
    403,
  );
  expect((await app.request(pollUrl + '&streamer=false')).status).toBe(200);

  now += LIVE_SCAN_INTERVAL_MS + 1;
  await fs.appendFile(file, toolLine(2));
  await fs.utimes(file, new Date(now), new Date(now));
  const updated = await read(pollUrl);
  expect(updated.liveRevision).not.toBe(first.liveRevision);
  const updatedMatch = updated.matches.find((item) => item.id === match.id)!;
  expect(updatedMatch.eventCount).toBeGreaterThan(match.eventCount);
  expect(updatedMatch.liveRevision).not.toBe(match.liveRevision);

  const replay = await app.request('/api/matches/' + match.id);
  expect(replay.status).toBe(200);
  const text = await replay.text();
  expect(text).not.toMatch(/PrivateOwner|PrivateProject|PrivateArgument/);
  expect((JSON.parse(text) as MatchReplay).liveRevision).toBe(updatedMatch.liveRevision);
});
