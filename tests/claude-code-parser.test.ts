import { describe, expect, it } from 'vitest';
import {
  estimateReasoningEffort,
  formatCleanModelName,
  resolveAgentIdentity,
} from '../src/core/index.js';
import { claudeCodeParser, parseAgentLog } from '../src/parsers/index.js';

describe('Model formatting, Agent identity, and Reasoning effort', () => {
  it('formats raw model identifiers into clean broadcast labels', () => {
    expect(formatCleanModelName('claude-sonnet-4-20250514')).toBe('CLAUDE SONNET 4');
    expect(formatCleanModelName('claude-opus-4-20250514')).toBe('CLAUDE OPUS 4');
    expect(formatCleanModelName('claude-opus-4-1-20250805')).toBe('CLAUDE OPUS 4');
    expect(formatCleanModelName('gemini-2.5-pro')).toBe('GEMINI PRO');
    expect(formatCleanModelName('gemini-2.5-flash')).toBe('GEMINI FLASH');
    expect(formatCleanModelName('deepseek-r1')).toBe('DEEPSEEK R1');
    expect(formatCleanModelName('codex-mini-latest')).toBe('CODEX');
    expect(formatCleanModelName('muse-v1-preview')).toBe('MUSE');
    expect(formatCleanModelName('custom-lab-model-20260101')).toBe('CUSTOM LAB MODEL');
    expect(formatCleanModelName('')).toBe('AI MODEL');
  });

  it('resolves mascotId and agentLabel including Antigravity and Gemini sharing antigravity mascot', () => {
    expect(resolveAgentIdentity('Claude Code', 'claude-sonnet-4-20250514')).toEqual({
      mascotId: 'claude',
      agentLabel: 'CLAUDE CODE',
      cleanModelName: 'CLAUDE SONNET 4',
    });
    expect(resolveAgentIdentity('Antigravity', 'gemini-2.5-pro')).toEqual({
      mascotId: 'antigravity',
      agentLabel: 'ANTIGRAVITY',
      cleanModelName: 'GEMINI PRO',
    });
    expect(resolveAgentIdentity('Gemini CLI', 'gemini-2.5-pro')).toEqual({
      mascotId: 'antigravity',
      agentLabel: 'GEMINI',
      cleanModelName: 'GEMINI PRO',
    });
    expect(resolveAgentIdentity('DeepSeek', 'deepseek-r1')).toEqual({
      mascotId: 'deepseek',
      agentLabel: 'DEEPSEEK',
      cleanModelName: 'DEEPSEEK R1',
    });
    expect(resolveAgentIdentity('Codex', 'codex-1')).toEqual({
      mascotId: 'codex',
      agentLabel: 'CODEX',
      cleanModelName: 'CODEX',
    });
    expect(resolveAgentIdentity('Muse', 'muse-1')).toEqual({
      mascotId: 'muse',
      agentLabel: 'MUSE',
      cleanModelName: 'MUSE',
    });
    expect(resolveAgentIdentity('Cursor', 'claude-sonnet-4-20250514')).toEqual({
      mascotId: 'cursor',
      agentLabel: 'CURSOR',
      cleanModelName: 'CLAUDE SONNET 4',
    });
    expect(resolveAgentIdentity('MysteryBot', 'unknown-v2')).toEqual({
      mascotId: 'generic',
      agentLabel: 'MYSTERYBOT',
      cleanModelName: 'UNKNOWN V2',
    });
  });

  it('estimates per-step reasoning effort without locking no-thinking steps at high/max', () => {
    expect(estimateReasoningEffort(40, 120, 0)).toBe('low');
    expect(estimateReasoningEffort(350, 400, 0)).toBe('medium');
    expect(estimateReasoningEffort(0, 200, 1)).toBe('medium');
    // Large tool/code output with NO explicit thinking block stays medium (never high/max)
    expect(estimateReasoningEffort(0, 4_500, 0)).toBe('medium');
    expect(estimateReasoningEffort(0, 2_500, 2)).toBe('medium');
    // Genuine deep thinking blocks reach high/max
    expect(estimateReasoningEffort(1100, 900, 0)).toBe('high');
    expect(estimateReasoningEffort(2600, 1000, 0)).toBe('max');
    // Severe active multi-failure crunch without thinking
    expect(estimateReasoningEffort(0, 200, 3)).toBe('high');
    expect(estimateReasoningEffort(0, 200, 4)).toBe('max');
  });
});

describe('ClaudeCodeParser', () => {
  it('parses realistic Claude Code JSONL with identity, pricing, jargon-free summaries, and clean highlight labels', () => {
    const jsonl = [
      JSON.stringify({
        type: 'summary',
        summary: 'Implement JWT session refresh',
        sessionId: 'sess-alpha-01',
      }),
      JSON.stringify({
        type: 'user',
        sessionId: 'sess-alpha-01',
        cwd: 'C:\\Users\\Alice\\projects\\vault-api',
        timestamp: '2026-12-20T10:00:00.000Z',
        message: { role: 'user', content: 'Add JWT refresh endpoint and tests' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'sess-alpha-01',
        timestamp: '2026-12-20T10:00:02.000Z',
        message: {
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: {
            input_tokens: 10000,
            output_tokens: 2000,
            cache_read_input_tokens: 5000,
            cache_creation_input_tokens: 1000,
          },
          content: [
            { type: 'thinking', thinking: 'Reading existing auth handler first.' },
            {
              type: 'tool_use',
              id: 'toolu_read_1',
              name: 'Read',
              input: { file_path: 'C:\\Users\\Alice\\projects\\vault-api\\src\\auth\\jwt.ts' },
            },
            {
              type: 'tool_use',
              id: 'toolu_edit_1',
              name: 'Edit',
              input: {
                file_path: 'C:\\Users\\Alice\\projects\\vault-api\\src\\auth\\jwt.ts',
                old_string: 'return null;',
                new_string: 'return signRefreshToken(userId);\n// verified',
              },
            },
            {
              type: 'tool_use',
              id: 'toolu_bash_1',
              name: 'Bash',
              input: { command: 'npm test' },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        sessionId: 'sess-alpha-01',
        timestamp: '2026-12-20T10:00:06.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_bash_1',
              content: 'Tests: 12 passed, 0 failed',
              is_error: false,
            },
          ],
        },
      }),
    ].join('\n');

    expect(claudeCodeParser.canParse(jsonl, 'session.jsonl')).toBe(true);

    const replay = parseAgentLog(jsonl, { fileName: 'session.jsonl', source: 'local' });

    expect(replay.id).toBe('sess-alpha-01');
    expect(replay.title).toBe('Implement JWT session refresh');
    expect(replay.agent).toBe('Claude Code');
    expect(replay.mascotId).toBe('claude');
    expect(replay.agentLabel).toBe('CLAUDE CODE');
    expect(replay.cleanModelName).toBe('CLAUDE SONNET 4');
    expect(replay.outcome).toBe('VICTORY');
    expect(replay.stats.fileReads).toBe(1);
    expect(replay.stats.fileEdits).toBe(1);
    expect(replay.stats.commandsRun).toBe(1);
    expect(replay.stats.testsPassed).toBe(1);
    expect(replay.stats.testsFailed).toBe(0);
    expect(replay.stats.totalTokens).toBe(18000);
    expect(replay.stats.totalCostUsd).toBeCloseTo(0.06525, 5);
    expect(replay.badges).toContain('ONE-SHOT');

    const highlightEv = replay.events.find((e) => e.type === 'HIGHLIGHT');
    expect(highlightEv?.summary).toBe('ONE-SHOT!');
    expect(highlightEv?.summary).not.toContain('HIGHLIGHT //');

    const thinkingEv = replay.events.find((e) => e.type === 'THINKING');
    expect(thinkingEv?.reasoningEffort).toBe('medium');
  });

  it('detects subagents, web search, MCP calls, PANIC_DELETE, OVERHEAT, and BIG_BUILD_WIN', () => {
    const longThinking = 'Analyzing root cause of race condition. '.repeat(60);
    const jsonl = [
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T11:00:00.000Z',
        message: {
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          content: [
            {
              type: 'tool_use',
              id: 'sub_1',
              name: 'Task',
              input: { subagent_type: 'Explore', description: 'Inspect auth handlers' },
            },
            {
              type: 'tool_use',
              id: 'ws_1',
              name: 'WebSearch',
              input: { query: 'vitest async timeout docs' },
            },
            {
              type: 'tool_use',
              id: 'mcp_1',
              name: 'mcp__github__search_issues',
              input: { repo: 'clutchcast', query: 'race' },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T11:00:03.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'sub_1',
              content: 'Found 2 auth files with stale locks.',
            },
          ],
        },
      }),
      // First failure
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T11:00:05.000Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'cmd_1', name: 'Bash', input: { command: 'npm test' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T11:00:07.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'cmd_1',
              is_error: true,
              content: 'error TS2322: Type string is not assignable to number',
            },
          ],
        },
      }),
      // Second failure -> triggers OVERHEAT
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T11:00:09.000Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'cmd_2', name: 'Bash', input: { command: 'npm test' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T11:00:11.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'cmd_2',
              is_error: true,
              content: 'FAIL tests/lock.test.ts — 3 failed',
            },
          ],
        },
      }),
      // Panic rollback + long thinking + multi-file edits + passing test -> PANIC_DELETE & BIG_BUILD_WIN
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T11:00:13.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'rb_1',
              name: 'Bash',
              input: { command: 'git checkout -- src/lock.ts' },
            },
            { type: 'thinking', thinking: longThinking },
            {
              type: 'tool_use',
              id: 'ed_1',
              name: 'Edit',
              input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' },
            },
            {
              type: 'tool_use',
              id: 'ed_2',
              name: 'Edit',
              input: { file_path: 'src/b.ts', old_string: 'c', new_string: 'd' },
            },
            {
              type: 'tool_use',
              id: 'ed_3',
              name: 'Edit',
              input: { file_path: 'src/c.ts', old_string: 'e', new_string: 'f' },
            },
            { type: 'tool_use', id: 'cmd_3', name: 'Bash', input: { command: 'npm test' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T11:00:17.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'cmd_3',
              is_error: false,
              content: 'Tests: 18 passed, 0 failed',
            },
          ],
        },
      }),
    ].join('\n');

    const replay = claudeCodeParser.parse(jsonl, { id: 'rich-events' });

    const spawnEv = replay.events.find((e) => e.type === 'SUBAGENT_SPAWN');
    const workEv = replay.events.find((e) => e.type === 'SUBAGENT_WORK');
    const returnEv = replay.events.find((e) => e.type === 'SUBAGENT_RETURN');
    expect(spawnEv?.subagentId).toBe('sub-1');
    expect(spawnEv?.subagentRole).toBe('EXPLORE');
    expect(spawnEv?.summary).toBe('Summoned helper (Explore)');
    expect(workEv?.subagentId).toBe('sub-1');
    expect(returnEv?.subagentId).toBe('sub-1');

    const webEv = replay.events.find((e) => e.type === 'WEB_SEARCH');
    expect(webEv?.summary).toBe('Searching web');

    const mcpEv = replay.events.find((e) => e.type === 'MCP_CALL');
    expect(mcpEv?.toolName).toBe('github:search_issues');
    expect(mcpEv?.summary).toBe('Using MCP tool');

    const panicEv = replay.events.find((e) => e.type === 'PANIC_DELETE');
    expect(panicEv?.summary).toBe('Panic rollback!');

    const overheatEv = replay.events.find((e) => e.type === 'OVERHEAT');
    expect(overheatEv?.summary).toBe('Overheating...');
    expect(overheatEv?.reasoningEffort).toBe('max');

    const failEv = replay.events.find((e) => e.type === 'TEST_FAIL');
    expect(failEv?.rawError).toContain('TS2322');
    expect(failEv?.detail).toContain('TypeScript found a type mismatch');

    const bigWinEv = replay.events.find((e) => e.type === 'BIG_BUILD_WIN');
    expect(bigWinEv?.summary).toBe('Big build passed!');

    expect(replay.badges).toContain('CLUTCH');
    const clutchHl = replay.events.find((e) => e.type === 'HIGHLIGHT' && e.highlight === 'CLUTCH');
    expect(clutchHl?.summary).toBe('CLUTCH SAVE!');
  });

  it('gracefully skips corrupted/malformed JSONL lines and missing optional fields without crashing', () => {
    const brokenLog = [
      '{not valid json at all',
      '',
      '42',
      '["array-not-object"]',
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 't1',
              name: 'Write',
              input: {
                file_path: '/Users/dev/app/src/newFile.ts',
                content: 'export const x = 1;\n',
              },
            },
          ],
        },
      }),
      '{"truncated": true',
    ].join('\n');

    const replay = claudeCodeParser.parse(brokenLog, { id: 'broken-test' });
    expect(replay.id).toBe('broken-test');
    expect(replay.stats.fileCreates).toBe(1);
    expect(replay.outcome).toBe('VICTORY');
    const startEv = replay.events.find((e) => e.type === 'SESSION_START');
    expect(startEv?.metadata?.malformedLines).toBe(4);
  });

  it('classifies failed test commands with jargon-free summary and rawError preserved', () => {
    const failLog = [
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T12:00:00.000Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npx vitest run' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T12:00:04.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'b1',
              is_error: true,
              content: 'FAIL tests/auth.test.ts — 3 failed',
            },
          ],
        },
      }),
    ].join('\n');

    const replay = claudeCodeParser.parse(failLog);
    expect(replay.stats.testsFailed).toBe(1);
    expect(replay.outcome).toBe('DEFEAT');
    const failEv = replay.events.find((e) => e.type === 'TEST_FAIL');
    expect(failEv?.summary).toBe('Code broke (3 failed)');
    expect(failEv?.rawError).toContain('FAIL tests/auth.test.ts');
    expect(failEv?.detail).toContain('Automated tests failed');
  });

  it('attaches positive spike costUsd on TOKEN BURN highlights and avoids warning severity on tiny token updates', () => {
    const burnLog = [
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T12:00:00.000Z',
        message: {
          role: 'assistant',
          model: 'claude-opus-4-20250514',
          usage: { input_tokens: 100, output_tokens: 20 },
          content: [{ type: 'thinking', thinking: 'Quick check.' }],
        },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T12:00:05.000Z',
        message: {
          role: 'assistant',
          model: 'claude-opus-4-20250514',
          usage: { input_tokens: 50_000, output_tokens: 6_000 },
          content: [
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: { file_path: 'src/big.ts', old_string: 'a', new_string: 'b' },
            },
          ],
        },
      }),
    ].join('\n');

    const replay = claudeCodeParser.parse(burnLog, { id: 'burn-cost-test' });
    const tinyUpdates = replay.events.filter(
      (e) => e.type === 'TOKEN_UPDATE' && (e.costUsd ?? 0) < 0.05,
    );
    for (const ev of tinyUpdates) {
      expect(ev.severity).toBe('info');
    }

    const burnHl = replay.events.find(
      (e) => e.type === 'HIGHLIGHT' && e.highlight === 'TOKEN BURN',
    );
    expect(burnHl).toBeDefined();
    expect(burnHl?.costUsd).toBeGreaterThanOrEqual(0.05);
    expect(burnHl?.detail).not.toContain('$0.00');
  });

  it('computes EFFORT per assistant step so calm turns stay low/medium and deep thinking peaks then cools down', () => {
    const deepThinking = 'Carefully proving distributed invariant under network partition. '.repeat(45);
    const jsonl = [
      // Step 1: calm file read with no thinking
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T13:00:00.000Z',
        message: {
          id: 'msg_1',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: { input_tokens: 4000, output_tokens: 300 },
          content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/a.ts' } }],
        },
      }),
      // Step 2: large code edit with NO thinking block (high output tokens should stay medium, NOT max)
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T13:00:03.000Z',
        message: {
          id: 'msg_2',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: { input_tokens: 6000, output_tokens: 5500 },
          content: [
            { type: 'text', text: 'Updating the router to support batched webhook retries.' },
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: { file_path: 'src/a.ts', old_string: 'old', new_string: 'new' },
            },
          ],
        },
      }),
      // Step 3: genuine deep thinking -> peaks at max
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T13:00:08.000Z',
        message: {
          id: 'msg_3',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: { input_tokens: 8000, output_tokens: 1200 },
          content: [
            { type: 'thinking', thinking: deepThinking },
            {
              type: 'tool_use',
              id: 'e2',
              name: 'Edit',
              input: { file_path: 'src/b.ts', old_string: 'x', new_string: 'y' },
            },
          ],
        },
      }),
      // Step 4: calm follow-up read with no thinking -> cools back down to low
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T13:00:12.000Z',
        message: {
          id: 'msg_4',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: { input_tokens: 5000, output_tokens: 180 },
          content: [{ type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: 'src/c.ts' } }],
        },
      }),
    ].join('\n');

    const replay = claudeCodeParser.parse(jsonl, { id: 'effort-variation' });
    const reads = replay.events.filter((e) => e.type === 'FILE_READ');
    const edits = replay.events.filter((e) => e.type === 'FILE_EDIT');

    expect(reads[0]?.reasoningEffort).toBe('low');
    expect(edits[0]?.reasoningEffort).toBe('medium');
    expect(edits[0]?.decision).toContain('Updating the router');
    expect(edits[1]?.reasoningEffort).toBe('max');
    expect(reads[1]?.reasoningEffort).toBe('low');
  });

  it('deduplicates streaming message.id usage chunks and prices cache reads at 0.1x', () => {
    const jsonl = [
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T14:00:00.000Z',
        message: {
          id: 'msg_stream_01',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: {
            input_tokens: 10_000,
            output_tokens: 100,
            cache_read_input_tokens: 50_000,
            cache_creation_input_tokens: 2_000,
          },
          content: [{ type: 'thinking', thinking: 'Checking config.' }],
        },
      }),
      // Same message.id streaming chunk with repeated input/cacheRead and growing output
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T14:00:01.000Z',
        message: {
          id: 'msg_stream_01',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: {
            input_tokens: 10_000,
            output_tokens: 400,
            cache_read_input_tokens: 50_000,
            cache_creation_input_tokens: 2_000,
          },
          content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/cfg.ts' } }],
        },
      }),
      // Final streaming chunk for same message.id
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T14:00:02.000Z',
        message: {
          id: 'msg_stream_01',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          usage: {
            input_tokens: 10_000,
            output_tokens: 800,
            cache_read_input_tokens: 50_000,
            cache_creation_input_tokens: 2_000,
          },
          content: [
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: { file_path: 'src/cfg.ts', old_string: '1', new_string: '2' },
            },
          ],
        },
      }),
    ].join('\n');

    const replay = claudeCodeParser.parse(jsonl, { id: 'stream-dedup' });
    expect(replay.stats.inputTokens).toBe(10_000);
    expect(replay.stats.outputTokens).toBe(800);
    expect(replay.stats.cacheReadTokens).toBe(50_000);
    expect(replay.stats.cacheWriteTokens).toBe(2_000);
    expect(replay.stats.totalTokens).toBe(62_800);

    // Sonnet: 10k*3/1M (0.03) + 800*15/1M (0.012) + 50k*0.3/1M (0.015) + 2k*3.75/1M (0.0075) = 0.0645
    expect(replay.stats.totalCostUsd).toBeCloseTo(0.0645, 5);
  });

  it('assigns fair outcomes: VICTORY without tests when finishing cleanly, DEFEAT on unresolved errors, ABORTED on trivial/interrupted chats', () => {
    // 1. Mid-session Read error recovered by clean file edit without running npm test -> VICTORY
    const recoveredNoTests = [
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T15:00:00.000Z',
        message: { role: 'user', content: 'Add health route to server' },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T15:00:01.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/missing.ts' } }],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T15:00:02.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'r1', is_error: true, content: 'ENOENT: no such file' }],
        },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T15:00:04.000Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'text', text: 'File was missing, creating src/health.ts cleanly now.' },
            {
              type: 'tool_use',
              id: 'w1',
              name: 'Write',
              input: { file_path: 'src/health.ts', content: 'export const ok = true;\n' },
            },
          ],
        },
      }),
    ].join('\n');
    expect(claudeCodeParser.parse(recoveredNoTests, { id: 'fair-win' }).outcome).toBe('VICTORY');

    // 2. Substantive Q&A assistant response with no errors -> VICTORY
    const substantiveAnswer = [
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T15:10:00.000Z',
        message: { role: 'user', content: 'Explain how the auth middleware handles token rotation' },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T15:10:02.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'text',
              text: 'The auth middleware verifies the JWT signature, checks revocation state, and rotates refresh tokens atomically.',
            },
          ],
        },
      }),
    ].join('\n');
    expect(claudeCodeParser.parse(substantiveAnswer, { id: 'qa-win' }).outcome).toBe('VICTORY');

    // 3. Trivial 1-turn greeting with no meaningful work -> ABORTED
    const trivialChat = [
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T15:20:00.000Z',
        message: { role: 'user', content: 'hi' },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T15:20:01.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }] },
      }),
    ].join('\n');
    expect(claudeCodeParser.parse(trivialChat, { id: 'tiny-chat' }).outcome).toBe('ABORTED');

    // 4. Interrupted mid-session -> ABORTED
    const interruptedLog = [
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-20T15:30:00.000Z',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: 'src/x.ts', content: 'x' } }],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-20T15:30:02.000Z',
        toolUseResult: { interrupted: true },
        message: { role: 'user', content: [] },
      }),
    ].join('\n');
    expect(claudeCodeParser.parse(interruptedLog, { id: 'interrupted-run' }).outcome).toBe('ABORTED');
  });
});
