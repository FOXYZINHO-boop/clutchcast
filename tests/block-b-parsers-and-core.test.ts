import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addCustomFolder, loadCustomFolders, removeCustomFolder } from '../src/cli/config.js';
import { createClutchCastApp } from '../src/cli/server.js';
import {
  calculateTokenCostUsd,
  computeCareerStats,
  evaluateBattle1v1,
  sanitizeMatchReplay,
  toMatchSummary,
  type MatchSummary,
} from '../src/core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../src/demos/index.js';
import {
  codexParser,
  cursorParser,
  detectAndParse,
  geminiParser,
  UnrecognizedLogError,
} from '../src/parsers/index.js';

const tempDirs: string[] = [];
let originalConfigEnv: string | undefined;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  if (originalConfigEnv !== undefined) {
    process.env.CLUTCHCAST_CONFIG_PATH = originalConfigEnv;
    originalConfigEnv = undefined;
  } else {
    delete process.env.CLUTCHCAST_CONFIG_PATH;
  }

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const SAMPLE_CODEX_JSONL = [
  JSON.stringify({
    timestamp: '2026-12-23T10:00:00.000Z',
    type: 'session_meta',
    payload: { id: 'codex-sess-01', cwd: 'C:\\Users\\Alice\\secret-repo', model: 'o4-mini' },
  }),
  '{corrupt json line',
  JSON.stringify({
    timestamp: '2026-12-23T10:00:01.000Z',
    type: 'event_msg',
    payload: { type: 'user_message', message: 'Fix auth retry logic and run tests' },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:02.000Z',
    type: 'event_msg',
    payload: { type: 'agent_reasoning', text: 'Inspecting auth client and preparing patch.' },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:03.000Z',
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: {
          input_tokens: 10_000,
          cached_input_tokens: 4_000,
          output_tokens: 500,
        },
      },
    },
  }),
  // Repeated cumulative total_token_usage snapshot — must deduplicate!
  JSON.stringify({
    timestamp: '2026-12-23T10:00:04.000Z',
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        total_token_usage: {
          input_tokens: 10_000,
          cached_input_tokens: 4_000,
          output_tokens: 900,
        },
      },
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:05.000Z',
    type: 'response_item',
    payload: {
      type: 'function_call',
      call_id: 'call_patch_1',
      name: 'apply_patch',
      arguments: JSON.stringify({
        input: [
          '*** Begin Patch',
          '*** Update File: C:\\Users\\Alice\\secret-repo\\src\\auth\\client.ts',
          '@@',
          '-return false;',
          '+return retryAuth(token);',
          '*** End Patch',
        ].join('\n'),
      }),
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:06.000Z',
    type: 'response_item',
    payload: {
      type: 'function_call',
      call_id: 'call_mcp_1',
      name: 'mcp__github__list_prs',
      arguments: JSON.stringify({ repo: 'secret-repo' }),
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:07.000Z',
    type: 'response_item',
    payload: {
      type: 'function_call',
      call_id: 'call_web_1',
      name: 'web_search',
      arguments: JSON.stringify({ query: 'https://internal.corp.local/auth-spec' }),
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:08.000Z',
    type: 'response_item',
    payload: {
      type: 'function_call',
      call_id: 'call_sub_1',
      name: 'spawn_agent',
      arguments: JSON.stringify({ role: 'test', description: 'Run auth tests' }),
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:09.000Z',
    type: 'response_item',
    payload: { type: 'function_call_output', call_id: 'call_sub_1', output: 'All auth checks green.' },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:10.000Z',
    type: 'response_item',
    payload: {
      type: 'local_shell_call',
      call_id: 'call_sh_1',
      action: { command: ['bash', '-lc', 'npm test'] },
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T10:00:12.000Z',
    type: 'response_item',
    payload: {
      type: 'function_call_output',
      call_id: 'call_sh_1',
      output: 'Exit code: 0\nTests: 14 passed, 0 failed',
    },
  }),
].join('\n');

const SAMPLE_GEMINI_JSON = JSON.stringify({
  sessionId: 'gem-sess-01',
  model: 'gemini-2.5-pro',
  messages: [
    {
      id: 'u1',
      timestamp: '2026-12-23T11:00:00.000Z',
      type: 'user',
      content: 'Add caching middleware and verify with vitest',
    },
    {
      id: 'g1',
      timestamp: '2026-12-23T11:00:02.000Z',
      type: 'gemini',
      model: 'gemini-2.5-pro',
      thoughts: [{ subject: 'Plan', description: 'Check router then add cache middleware.' }],
      content: 'Creating cache middleware and running the test suite now.',
      tokens: { input: 8_000, output: 1_200, cached: 4_000, thoughts: 300 },
      toolCalls: [
        {
          id: 'tc1',
          name: 'google_web_search',
          args: { query: 'https://docs.internal.local/cache-headers' },
          status: 'success',
          result: 'Found cache header docs.',
        },
        {
          id: 'tc2',
          name: 'write_file',
          args: {
            file_path: '/Users/alice/private-app/src/cache.ts',
            content: 'export const ttl = 60;\n',
          },
          status: 'success',
          result: 'File written.',
        },
        {
          id: 'tc3',
          name: 'mcp_docs_lookup',
          args: { topic: 'etag' },
          status: 'success',
          result: 'ETag spec returned.',
        },
        {
          id: 'tc4',
          name: 'run_shell_command',
          args: { command: 'npx vitest run' },
          status: 'success',
          result: 'Tests: 9 passed, 0 failed',
        },
      ],
    },
  ],
});

const SAMPLE_CURSOR_JSON = JSON.stringify({
  composerId: 'cursor-comp-01',
  model: 'cursor-agent',
  workspacePath: 'C:\\Users\\Bob\\stealth-shop',
  conversation: [
    {
      bubbleId: 'b1',
      type: 1,
      timestamp: '2026-12-23T12:00:00.000Z',
      text: 'Fix checkout discount rounding bug',
    },
    {
      bubbleId: 'b2',
      type: 2,
      timestamp: '2026-12-23T12:00:03.000Z',
      text: 'Fixing rounding in checkout pricing helper and running tests.',
      thinking: 'Need integer cents arithmetic to avoid float drift.',
      usage: { inputTokens: 6_000, outputTokens: 900, cacheReadTokens: 2_000 },
      toolFormerData: {
        name: 'edit_file',
        rawArgs: JSON.stringify({
          file_path: 'C:\\Users\\Bob\\stealth-shop\\src\\checkout\\discount.ts',
          old_string: 'return price * 0.9;',
          new_string: 'return Math.round(price * 90) / 100;',
        }),
        status: 'completed',
      },
      terminal: [
        {
          command: 'npm test',
          output: 'Tests: 8 passed, 0 failed',
          exitCode: 0,
        },
      ],
    },
  ],
});

describe('Multi-Agent Parsers & Auto-Detection (Codex, Gemini/Antigravity, Cursor)', () => {
  it('parses Codex rollout JSONL with corrupt line tolerance, token dedup, and Privacy Shield masking', () => {
    expect(codexParser.canParse(SAMPLE_CODEX_JSONL)).toBe(true);

    const replay = detectAndParse(SAMPLE_CODEX_JSONL, { fileName: 'rollout-01.jsonl', source: 'local' });
    expect(replay.agent).toBe('Codex');
    expect(replay.mascotId).toBe('codex');
    expect(replay.agentLabel).toBe('CODEX');
    expect(replay.outcome).toBe('VICTORY');
    // Deduplicated cumulative tokens: input 10k, cacheRead 4k, output 900 (NOT 1400!)
    expect(replay.stats.inputTokens).toBe(10_000);
    expect(replay.stats.cacheReadTokens).toBe(4_000);
    expect(replay.stats.outputTokens).toBe(900);
    expect(replay.stats.totalCostUsd).toBeGreaterThan(0);
    expect(replay.events.some((e) => e.type === 'FILE_EDIT')).toBe(true);
    expect(replay.events.some((e) => e.type === 'MCP_CALL' && e.toolName === 'github:list_prs')).toBe(true);
    expect(replay.events.some((e) => e.type === 'WEB_SEARCH')).toBe(true);
    expect(replay.events.some((e) => e.type === 'SUBAGENT_SPAWN')).toBe(true);
    expect(replay.events.some((e) => e.type === 'TEST_PASS')).toBe(true);

    const sanitized = sanitizeMatchReplay(replay);
    const json = JSON.stringify(sanitized);
    expect(json).not.toContain('Alice');
    expect(json).not.toContain('secret-repo');
    expect(json).not.toContain('internal.corp.local');
    expect(sanitized.firstPrompt).toBeUndefined();
  });

  it('parses Gemini CLI chat JSON and Antigravity JSONL with proper labels and pricing', () => {
    expect(geminiParser.canParse(SAMPLE_GEMINI_JSON)).toBe(true);

    const gemReplay = detectAndParse(SAMPLE_GEMINI_JSON, { fileName: 'chat.json', source: 'local' });
    expect(gemReplay.mascotId).toBe('antigravity');
    expect(gemReplay.agentLabel).toBe('GEMINI CLI');
    expect(gemReplay.cleanModelName).toBe('GEMINI PRO');
    expect(gemReplay.outcome).toBe('VICTORY');
    expect(gemReplay.stats.fileCreates).toBe(1);
    expect(gemReplay.stats.testsPassed).toBe(1);
    expect(gemReplay.events.some((e) => e.type === 'WEB_SEARCH')).toBe(true);
    expect(gemReplay.events.some((e) => e.type === 'MCP_CALL')).toBe(true);
    expect(gemReplay.stats.totalCostUsd).toBeGreaterThan(0);

    const agyJsonl = [
      '{broken line',
      JSON.stringify({
        agent: 'antigravity',
        type: 'gemini',
        model: 'gemini-2.5-flash',
        timestamp: '2026-12-23T11:30:00.000Z',
        content: 'Completed the responsive layout refactor cleanly with zero issues.',
        toolCalls: [{ name: 'write_file', args: { file_path: 'src/hero.tsx', content: 'export const Hero = () => null;' }, status: 'success' }],
      }),
    ].join('\n');

    const agyReplay = detectAndParse(agyJsonl, { fileName: 'agy.jsonl', source: 'local' });
    expect(agyReplay.mascotId).toBe('antigravity');
    expect(agyReplay.agentLabel).toBe('ANTIGRAVITY');
    expect(agyReplay.cleanModelName).toBe('GEMINI FLASH');
    expect(agyReplay.outcome).toBe('VICTORY');
  });

  it('parses Cursor composer JSON transcripts and enforces Privacy Shield', () => {
    expect(cursorParser.canParse(SAMPLE_CURSOR_JSON)).toBe(true);

    const replay = detectAndParse(SAMPLE_CURSOR_JSON, { fileName: 'composer.json', source: 'local' });
    expect(replay.mascotId).toBe('cursor');
    expect(replay.agentLabel).toBe('CURSOR');
    expect(replay.outcome).toBe('VICTORY');
    expect(replay.stats.fileEdits).toBe(1);
    expect(replay.stats.testsPassed).toBe(1);
    expect(replay.stats.totalCostUsd).toBeGreaterThan(0);

    const safe = sanitizeMatchReplay(replay);
    expect(JSON.stringify(safe)).not.toContain('stealth-shop');
    expect(JSON.stringify(safe)).not.toContain('Bob');
  });

  it('throws friendly UnrecognizedLogError on non-log JSON/JSONL files', () => {
    const pkgJson = JSON.stringify({ name: 'my-app', version: '1.0.0', scripts: { test: 'vitest' } });
    expect(() => detectAndParse(pkgJson, { fileName: 'package.json' })).toThrow(UnrecognizedLogError);

    const randomJsonl = '{"foo":"bar"}\n{"baz":123}\n';
    expect(() => detectAndParse(randomJsonl, { fileName: 'random.jsonl' })).toThrow(
      UnrecognizedLogError,
    );
  });

  it('prices multi-agent models realistically (GPT-4o, o4-mini, Gemini Flash/Pro, DeepSeek R1)', () => {
    const sample = { input: 100_000, output: 10_000, cacheRead: 100_000 };
    const opus = calculateTokenCostUsd(sample, 'claude-opus-4-20250514');
    const flash = calculateTokenCostUsd(sample, 'gemini-2.5-flash');
    const r1 = calculateTokenCostUsd(sample, 'deepseek-r1');
    const o4mini = calculateTokenCostUsd(sample, 'o4-mini');

    expect(opus).toBeGreaterThan(o4mini);
    expect(o4mini).toBeGreaterThan(r1);
    expect(r1).toBeGreaterThan(flash);
    expect(flash).toBeGreaterThan(0);
  });
});

describe('Custom Log Folders Persistence & /api/folders Hono Routes', () => {
  it('persists custom folders, masks paths in Streamer Mode, discovers multi-agent logs, and rejects bad uploads', async () => {
    const cfgDir = await makeTempDir('clutchcast-cfg-');
    const logsDir = await makeTempDir('clutchcast-logs-');
    const emptyBaseDir = await makeTempDir('clutchcast-empty-');

    originalConfigEnv = process.env.CLUTCHCAST_CONFIG_PATH;
    process.env.CLUTCHCAST_CONFIG_PATH = path.join(cfgDir, 'config.json');

    // Write Codex + Gemini logs and a non-log package.json into custom folder
    await fs.writeFile(path.join(logsDir, 'codex-run.jsonl'), SAMPLE_CODEX_JSONL, 'utf8');
    await fs.writeFile(path.join(logsDir, 'gemini-run.json'), SAMPLE_GEMINI_JSON, 'utf8');
    await fs.writeFile(path.join(logsDir, 'package.json'), '{"name":"ignored"}', 'utf8');

    // Direct config helpers check
    expect(await loadCustomFolders()).toEqual([]);
    await addCustomFolder(logsDir);
    expect(await loadCustomFolders()).toHaveLength(1);
    await removeCustomFolder(logsDir);
    expect(await loadCustomFolders()).toEqual([]);

    const app = createClutchCastApp({ projectsDir: emptyBaseDir });

    // Invalid folder path -> 400
    const badFolderRes = await app.request('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: path.join(cfgDir, 'does-not-exist') }),
    });
    expect(badFolderRes.status).toBe(400);

    // Valid custom folder -> 201 and masked in Streamer Mode
    const addRes = await app.request('/api/folders?streamer=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: logsDir }),
    });
    expect(addRes.status).toBe(201);
    const addText = await addRes.text();
    expect(addText).not.toContain(logsDir);
    const addData = JSON.parse(addText) as {
      customFolders: Array<{ id: string; path: string; displayPath: string }>;
    };
    expect(addData.customFolders).toHaveLength(1);
    expect(addData.customFolders[0]!.displayPath).toBe('Custom Folder #1');

    // Immediately discovers both Codex & Gemini logs without server restart
    const matchesRes = await app.request('/api/matches');
    const matchesData = (await matchesRes.json()) as {
      localCount: number;
      matches: MatchSummary[];
    };
    expect(matchesData.localCount).toBe(2);
    const localAgents = matchesData.matches
      .filter((m) => m.source === 'local')
      .map((m) => m.agentLabel);
    expect(localAgents).toContain('CODEX');
    expect(localAgents).toContain('GEMINI CLI');

    // Remove custom folder using streamer-safe id (`custom-1`)
    const delRes = await app.request('/api/folders?streamer=true', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: addData.customFolders[0]!.path }),
    });
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as { customFolders: unknown[] };
    expect(delData.customFolders).toHaveLength(0);

    // Upload Gemini .json succeeds (201), while unrecognized package.json returns 400
    const uploadOk = await app.request('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'session.json', content: SAMPLE_GEMINI_JSON }),
    });
    expect(uploadOk.status).toBe(201);

    const uploadBad = await app.request('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName: 'package.json', content: '{"name":"not-a-log"}' }),
    });
    expect(uploadBad.status).toBe(400);
    const errBody = (await uploadBad.json()) as { error: string };
    expect(errBody.error).toContain('Unrecognized');
  });
});

describe('1v1 Battle Evaluator (src/core/battle1v1.ts) & Career Stats (src/core/careerStats.ts)', () => {
  it('evaluates head-to-head 1v1 verdicts transparently with comparative badges and draw detection', () => {
    const claudeClutch = getDemoMatchById('demo-claude-clutch')!;
    const agyOneShot = getDemoMatchById('demo-antigravity-oneshot')!;

    const verdict = evaluateBattle1v1(claudeClutch, agyOneShot, {
      p1Title: 'Custom P1 Title',
      p2Title: 'Custom P2 Title',
    });

    // Both VICTORY, Antigravity had 0 errors vs Claude's 2 -> p2 wins
    expect(verdict.winner).toBe('p2');
    expect(verdict.p1.title).toBe('Custom P1 Title');
    expect(verdict.p2.title).toBe('Custom P2 Title');
    expect(verdict.p2.badges).toContain('CLEANER');
    expect(verdict.p2.badges).toContain('FEWER ERRORS');
    expect(verdict.p2.badges).toContain('CHEAPER');
    expect(verdict.costDiffUsd).toBeGreaterThan(0);

    // VICTORY beats DEFEAT
    const defeatCopy = { ...agyOneShot, outcome: 'DEFEAT' as const };
    const outcomeVerdict = evaluateBattle1v1(claudeClutch, defeatCopy);
    expect(outcomeVerdict.winner).toBe('p1');
    expect(outcomeVerdict.reason).toContain('VICTORY');

    // Identical match vs itself -> draw
    const drawVerdict = evaluateBattle1v1(agyOneShot, agyOneShot);
    expect(drawVerdict.winner).toBe('draw');
  });

  it('computes Career Stats totals, MVP, leaderboard, Hall of Fame, and includeDemos filtering', () => {
    const summaries = DEMO_MATCHES.map((m) => toMatchSummary(m));
    const career = computeCareerStats(summaries, {
      includeDemos: true,
      customTitles: { 'demo-claude-clutch': 'Grand Finals Clutch' },
    });

    expect(career.totalMatches).toBe(5);
    expect(career.wins).toBe(5);
    expect(career.winRatePct).toBe(100);
    expect(career.totalSubagents).toBeGreaterThanOrEqual(4);
    expect(career.mvpAgent).not.toBeNull();
    expect(career.leaderboard.length).toBe(5);
    expect(career.hallOfFame.mostExpensive).not.toBeNull();
    expect(career.hallOfFame.biggestClutch?.title).toBe('Grand Finals Clutch');
    expect(career.hallOfFame.longestGrind).not.toBeNull();
    expect(career.hallOfFame.cleanestOneShot).not.toBeNull();

    // When includeDemos is false and only demos are present -> 0 matches
    const emptyCareer = computeCareerStats(summaries, { includeDemos: false });
    expect(emptyCareer.totalMatches).toBe(0);
    expect(emptyCareer.mvpAgent).toBeNull();
  });
});
