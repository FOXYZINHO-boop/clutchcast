import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { publicMatchId } from '../src/cli/discover.js';
import { createClutchCastApp } from '../src/cli/server.js';
import { sanitizeMatchReplay } from '../src/core/index.js';
import { detectAndParse } from '../src/parsers/index.js';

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

// 100% synthetic anonymized fixture matching real Antigravity transcript.jsonl structure
const SYNTHETIC_ANTIGRAVITY_TRANSCRIPT = [
  JSON.stringify({
    step_index: 0,
    source: 'SYSTEM',
    type: 'SYSTEM_MESSAGE',
    status: 'DONE',
    created_at: '2026-12-23T18:00:00.000Z',
    content: '<USER_REQUEST>Build a responsive navbar component and run tests</USER_REQUEST>',
  }),
  JSON.stringify({
    step_index: 1,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: '2026-12-23T18:00:02.000Z',
    model: 'gemini-4-neon-high',
    input_tokens: 12_000,
    cache_read_tokens: 8_000,
    output_tokens: 950,
    thinking: 'Inspecting layout structure before editing the navbar.',
    tool_calls: [
      { name: 'update_focus', args: { focus: 'Inspecting layout' } },
      { name: 'read_file', args: { Path: '/Users/demo/sample-app/src/Navbar.tsx' } },
      { name: 'search_web', args: { query: 'https://internal.example.local/nav-spec' } },
    ],
  }),
  JSON.stringify({
    step_index: 2,
    source: 'MODEL',
    type: 'PLANNER_RESPONSE',
    status: 'DONE',
    created_at: '2026-12-23T18:00:05.000Z',
    model: 'gemini-4-neon-high',
    input_tokens: 14_000,
    cache_read_tokens: 10_000,
    output_tokens: 1_200,
    content: 'Updated the navbar component and invoked a helper to verify responsive checks.',
    tool_calls: [
      {
        name: 'edit_file',
        args: {
          Path: '/Users/demo/sample-app/src/Navbar.tsx',
          Target: 'return <nav />;',
          Replacement: 'return <nav className="responsive-nav" />;',
        },
      },
      { name: 'call_mcp_tool', args: { ServerName: 'docs', ToolName: 'get_tokens' } },
      { name: 'invoke_subagent', args: { role: 'test', description: 'Verify nav layout' } },
      { name: 'run_command', args: { CommandLine: 'npm test' } },
    ],
  }),
  JSON.stringify({
    step_index: 3,
    source: 'SYSTEM_SDK',
    type: 'GENERIC',
    status: 'DONE',
    created_at: '2026-12-23T18:00:08.000Z',
    content: 'Tests: 10 passed, 0 failed',
  }),
].join('\n');

// 100% synthetic anonymized fixture matching newer Codex token_usage_record + exec tool schema
const SYNTHETIC_CODEX_MODERN = [
  JSON.stringify({
    timestamp: '2026-12-23T19:00:00.000Z',
    ordinal: 1,
    type: 'session_meta',
    payload: { session_id: 'codex-modern-01', cwd: '/Users/demo/api-svc' },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T19:00:01.000Z',
    ordinal: 2,
    type: 'turn_context',
    payload: { model: 'o4-mini', effort: 'medium' },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T19:00:02.000Z',
    ordinal: 3,
    type: 'token_usage_record',
    payload: {
      response_id: 'resp_1',
      model: 'o4-mini',
      thread_token_usage: {
        input_tokens: 15_000,
        cached_input_tokens: 6_000,
        cache_write_input_tokens: 0,
        output_tokens: 750,
        reasoning_output_tokens: 250,
      },
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T19:00:03.000Z',
    ordinal: 4,
    type: 'response_item',
    payload: {
      type: 'function_call',
      call_id: 'c1',
      name: 'exec',
      arguments: JSON.stringify({ cmd: 'npm test' }),
    },
  }),
  JSON.stringify({
    timestamp: '2026-12-23T19:00:05.000Z',
    ordinal: 5,
    type: 'response_item',
    payload: {
      type: 'function_call_output',
      call_id: 'c1',
      output: 'Exit code: 0\nTests: 6 passed, 0 failed',
    },
  }),
].join('\n');

describe('Local Discovery & Real Transcript Schema Fixes', () => {
  it('parses Antigravity transcript.jsonl with unique tools, tokens, subagents, MCP, and Privacy Shield', () => {
    const replay = detectAndParse(SYNTHETIC_ANTIGRAVITY_TRANSCRIPT, {
      id: 'local-agy-conv-001',
      fileName: 'transcript.jsonl',
      source: 'local',
    });

    expect(replay.mascotId).toBe('antigravity');
    expect(replay.agentLabel).toBe('ANTIGRAVITY');
    expect(replay.outcome).toBe('VICTORY');
    expect(replay.stats.fileReads).toBe(1);
    expect(replay.stats.fileEdits).toBe(1);
    expect(replay.stats.testsPassed).toBe(1);
    expect(replay.stats.totalTokens).toBeGreaterThan(40_000);
    expect(replay.stats.totalCostUsd).toBeGreaterThan(0);
    expect(replay.events.some((e) => e.type === 'WEB_SEARCH')).toBe(true);
    expect(replay.events.some((e) => e.type === 'MCP_CALL' && e.toolName === 'docs:get_tokens')).toBe(true);
    expect(replay.events.some((e) => e.type === 'SUBAGENT_SPAWN')).toBe(true);
    // Internal update_focus meta-tool must NOT spam MCP_CALL
    expect(replay.events.some((e) => e.toolName === 'update_focus')).toBe(false);

    const safe = sanitizeMatchReplay(replay);
    expect(JSON.stringify(safe)).not.toContain('internal.example.local');
    expect(JSON.stringify(safe)).not.toContain('sample-app');
    expect(safe.firstPrompt).toBeUndefined();
  });

  it('parses modern Codex token_usage_record and exec tool calls cleanly', () => {
    const replay = detectAndParse(SYNTHETIC_CODEX_MODERN, {
      fileName: 'rollout.jsonl',
      source: 'local',
    });

    expect(replay.mascotId).toBe('codex');
    expect(replay.agentLabel).toBe('CODEX');
    expect(replay.outcome).toBe('VICTORY');
    expect(replay.stats.inputTokens).toBe(15_000);
    expect(replay.stats.cacheReadTokens).toBe(6_000);
    expect(replay.stats.outputTokens).toBe(1_000);
    expect(replay.stats.testsPassed).toBe(1);
    expect(replay.stats.totalCostUsd).toBeGreaterThan(0);
  });

  it('assigns unique IDs to multiple Antigravity transcript.jsonl files, skips transcript_full.jsonl, and serves agentSummary + POST /api/folders/rescan', async () => {
    const cfgDir = await makeTempDir('clutchcast-cfg-fix-');
    const brainRoot = await makeTempDir('clutchcast-brain-fix-');
    originalConfigEnv = process.env.CLUTCHCAST_CONFIG_PATH;
    process.env.CLUTCHCAST_CONFIG_PATH = path.join(cfgDir, 'config.json');

    const conv1Logs = path.join(brainRoot, 'conv-aaa', '.system_generated', 'logs');
    const conv2Logs = path.join(brainRoot, 'conv-bbb', '.system_generated', 'logs');
    await fs.mkdir(conv1Logs, { recursive: true });
    await fs.mkdir(conv2Logs, { recursive: true });

    await fs.writeFile(path.join(conv1Logs, 'transcript.jsonl'), SYNTHETIC_ANTIGRAVITY_TRANSCRIPT, 'utf8');
    await fs.writeFile(path.join(conv1Logs, 'transcript_full.jsonl'), SYNTHETIC_ANTIGRAVITY_TRANSCRIPT, 'utf8');
    await fs.writeFile(path.join(conv2Logs, 'transcript.jsonl'), SYNTHETIC_ANTIGRAVITY_TRANSCRIPT, 'utf8');

    const app = createClutchCastApp({ projectsDir: brainRoot });

    const matchesRes = await app.request('/api/matches?rescan=true');
    expect(matchesRes.status).toBe(200);
    const matchesData = (await matchesRes.json()) as {
      localCount: number;
      matches: Array<{ id: string; source: string; agentLabel: string }>;
    };
    // Both conversations loaded with distinct IDs, and transcript_full.jsonl skipped (no duplicates!)
    expect(matchesData.localCount).toBe(2);
    const localIds = matchesData.matches
      .filter((m) => m.source === 'local')
      .map((m) => m.id)
      .sort();
    expect(localIds).toEqual(['local-agy-conv-aaa', 'local-agy-conv-bbb'].map(publicMatchId).sort());

    const rescanRes = await app.request('/api/folders/rescan?streamer=true', { method: 'POST' });
    expect(rescanRes.status).toBe(200);
    const rescanData = (await rescanRes.json()) as {
      ok: boolean;
      localCount: number;
      agentSummary: Array<{ agent: string; mascotId: string; foldersFound: number; matchesLoaded: number }>;
    };
    expect(rescanData.ok).toBe(true);
    expect(rescanData.localCount).toBe(2);
    const agyRow = rescanData.agentSummary.find((r) => r.agent === 'Antigravity');
    expect(agyRow?.matchesLoaded).toBe(2);
  });

  it('guarantees 100% unique match IDs even when separate files in different subfolders share the exact same filename and internal sessionId', async () => {
    const cfgDir = await makeTempDir('clutchcast-cfg-dup-');
    const projectsRoot = await makeTempDir('clutchcast-dup-ids-');
    originalConfigEnv = process.env.CLUTCHCAST_CONFIG_PATH;
    process.env.CLUTCHCAST_CONFIG_PATH = path.join(cfgDir, 'config.json');

    const projA = path.join(projectsRoot, 'proj-alpha', 'subagents');
    const projB = path.join(projectsRoot, 'proj-beta', 'subagents');
    await fs.mkdir(projA, { recursive: true });
    await fs.mkdir(projB, { recursive: true });

    const claudeSubagentLog = [
      JSON.stringify({
        type: 'user',
        sessionId: 'shared-parent-session-99',
        timestamp: '2026-12-23T20:00:00.000Z',
        message: { role: 'user', content: 'Inspect module layout' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'shared-parent-session-99',
        timestamp: '2026-12-23T20:00:02.000Z',
        message: {
          id: 'm-sub-1',
          role: 'assistant',
          model: 'claude-haiku-4-5-20251001',
          content: [
            { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/index.ts' } },
          ],
        },
      }),
    ].join('\n');

    await fs.writeFile(path.join(projA, 'agent-worker.jsonl'), claudeSubagentLog, 'utf8');
    await fs.writeFile(path.join(projB, 'agent-worker.jsonl'), claudeSubagentLog, 'utf8');

    const app = createClutchCastApp({ projectsDir: projectsRoot });
    const listRes = await app.request('/api/matches?rescan=true');
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      localCount: number;
      matches: Array<{ id: string; source: string }>;
    };

    const localIds = listData.matches.filter((m) => m.source === 'local').map((m) => m.id);
    expect(listData.localCount).toBe(2);
    expect(new Set(localIds).size).toBe(2);

    // Both matches must be individually fetchable by their unique IDs
    for (const id of localIds) {
      const detailRes = await app.request(`/api/matches/${encodeURIComponent(id)}`);
      expect(detailRes.status).toBe(200);
    }
  });
});
