import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClutchCastApp } from '../src/cli/server.js';
import {
  buildPlaybackTimeline,
  computePostMatchStats,
  evaluateBattle1v1,
  extractConversationTitle,
  formatActionLogLabel,
  groupActionLogEvents,
  isPublicModelId,
  isRealHumanPromptText,
  sanitizeMatchReplay,
  toMatchSummary,
  type MatchSummary,
} from '../src/core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../src/demos/index.js';
import {
  claudeCodeParser,
  codexParser,
  cursorParser,
  detectAndParse,
  geminiParser,
} from '../src/parsers/index.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  vi.stubEnv('CLUTCHCAST_CONFIG_PATH', path.join(dir, 'prefs', 'config.json'));
  return dir;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('v1.1.0 Exact Models, Model Switches & PUBLIC_MODEL Whitelist', () => {
  it('recognizes realistic exact model IDs in PUBLIC_MODEL while rejecting private strings', () => {
    const publicModels = [
      'claude-sonnet-4-5',
      'claude-opus-4-1',
      'claude-3-7-sonnet-20250219',
      'gpt-5-codex',
      'gpt-5.3-codex',
      'gpt-4.1',
      'o3-pro',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-4-neon-high',
      'deepseek-r1',
      'cursor-small',
      'muse-1',
    ];
    for (const m of publicModels) {
      expect(isPublicModelId(m)).toBe(true);
    }

    expect(isPublicModelId('const secret = "SyntheticCorp";')).toBe(false);
    expect(isPublicModelId('my-private-corp-finetune')).toBe(false);
  });

  it('tracks exact per-event models and mid-session model switches across parsers and preserves them under Streamer Mode', () => {
    const jsonl = [
      JSON.stringify({
        type: 'user',
        sessionId: 'switch-sess-1',
        timestamp: '2026-12-25T10:00:00.000Z',
        message: { role: 'user', content: 'Refactor auth handler and add tests' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'switch-sess-1',
        timestamp: '2026-12-25T10:00:02.000Z',
        message: {
          id: 'm1',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'src/auth.ts' } }],
        },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'switch-sess-1',
        timestamp: '2026-12-25T10:00:04.000Z',
        message: {
          id: 'm2',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [
            { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/auth.ts', old_string: 'a', new_string: 'b' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        sessionId: 'switch-sess-1',
        timestamp: '2026-12-25T10:00:06.000Z',
        message: { role: 'user', content: 'Now escalate and audit edge cases carefully' },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'switch-sess-1',
        timestamp: '2026-12-25T10:00:08.000Z',
        message: {
          id: 'm3',
          role: 'assistant',
          model: 'claude-opus-4-1',
          content: [
            { type: 'tool_use', id: 'e2', name: 'Edit', input: { file_path: 'src/auth.ts', old_string: 'b', new_string: 'c' } },
          ],
        },
      }),
    ].join('\n');

    const raw = claudeCodeParser.parse(jsonl, { source: 'local' });
    expect(raw.model).toBe('claude-sonnet-4-5');
    expect(raw.modelsUsed).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1']);
    const edits = raw.events.filter((e) => e.type === 'FILE_EDIT');
    expect(edits[0]?.model).toBe('claude-sonnet-4-5');
    expect(edits[1]?.model).toBe('claude-opus-4-1');

    // Exact public model IDs MUST stay visible in Streamer Mode
    const safe = sanitizeMatchReplay(raw);
    expect(safe.model).toBe('claude-sonnet-4-5');
    expect(safe.modelsUsed).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1']);
    const safeEdits = safe.events.filter((e) => e.type === 'FILE_EDIT');
    expect(safeEdits[0]?.model).toBe('claude-sonnet-4-5');
    expect(safeEdits[1]?.model).toBe('claude-opus-4-1');

    // Fallback to 'Unknown model' when model is absent from log
    const noModelLog = JSON.stringify({
      type: 'assistant',
      timestamp: '2026-12-25T10:00:00.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: 'src/x.ts', content: 'x' } }],
      },
    });
    const unknown = claudeCodeParser.parse(noModelLog, { source: 'local' });
    expect(unknown.model).toBe('Unknown model');
    expect(unknown.modelsUsed).toEqual([]);
  });
});

describe('v1.1.0 Human Prompt Counter, USER_PROMPT Events & 1-SHOT Badge', () => {
  it('filters out automated wrappers and tool_result user messages so prompt counts never inflate', () => {
    expect(isRealHumanPromptText('<command-stdout>ok</command-stdout>')).toBe(false);
    expect(isRealHumanPromptText('<local-command-stdout>done</local-command-stdout>')).toBe(false);
    expect(isRealHumanPromptText('<system-reminder>internal</system-reminder>')).toBe(false);
    expect(isRealHumanPromptText('   ')).toBe(false);
    expect(isRealHumanPromptText('Add dark mode toggle to header')).toBe(true);

    const jsonl = [
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-25T11:00:00.000Z',
        message: { role: 'user', content: 'Build the billing retry queue' },
      }),
      // Automated system wrapper — must NOT increment prompt count!
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-25T11:00:01.000Z',
        message: { role: 'user', content: '<local-command-stdout>git status clean</local-command-stdout>' },
      }),
      // Meta user message — must NOT increment prompt count!
      JSON.stringify({
        type: 'user',
        isMeta: true,
        timestamp: '2026-12-25T11:00:01.500Z',
        message: { role: 'user', content: 'Internal meta context' },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-25T11:00:02.000Z',
        message: {
          id: 'a1',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'npm test' } }],
        },
      }),
      // tool_result user message (even with trailing reminder text block) — must NOT increment prompt count!
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-25T11:00:04.000Z',
        message: {
          role: 'user',
          content: [
            { type: 'tool_result', tool_use_id: 'b1', content: 'Tests: 5 passed, 0 failed', is_error: false },
            { type: 'text', text: '<system-reminder>tool completed</system-reminder>' },
          ],
        },
      }),
      // Real follow-up prompt #2!
      JSON.stringify({
        type: 'user',
        timestamp: '2026-12-25T11:00:06.000Z',
        message: { role: 'user', content: 'Also add exponential backoff jitter' },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: '2026-12-25T11:00:08.000Z',
        message: {
          id: 'a2',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [
            { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'src/retry.ts', old_string: '1', new_string: '2' } },
          ],
        },
      }),
    ].join('\n');

    const replay = detectAndParse(jsonl, { source: 'local' });
    expect(replay.totalPrompts).toBe(2);
    expect(replay.stats.totalPrompts).toBe(2);
    expect(replay.stats.followUps).toBe(1);

    const promptEvents = replay.events.filter((e) => e.type === 'USER_PROMPT');
    expect(promptEvents).toHaveLength(2);
    expect(promptEvents[0]?.promptIndex).toBe(1);
    expect(promptEvents[0]?.isFollowUp).toBe(false);
    expect(promptEvents[0]?.summary).toBe('Prompt #1');
    expect(promptEvents[1]?.promptIndex).toBe(2);
    expect(promptEvents[1]?.isFollowUp).toBe(true);
    expect(promptEvents[1]?.summary).toBe('Follow-up #2');

    // Action Log keeps USER_PROMPT ungrouped & cleanly labeled
    const log = groupActionLogEvents(replay.events);
    const logPrompts = log.filter((entry) => entry.event.type === 'USER_PROMPT');
    expect(logPrompts.map((p) => p.label)).toEqual(['Prompt #1', 'Follow-up #2']);
    expect(formatActionLogLabel(promptEvents[1]!)).toBe('Follow-up #2');

    // Highlight Mode pacing preserves USER_PROMPT events
    const hlTimeline = buildPlaybackTimeline(replay, { mode: 'highlights' });
    expect(hlTimeline.replay.events.filter((e) => e.type === 'USER_PROMPT')).toHaveLength(2);

    // Post-Match Stats & Battle 1v1 expose totalPrompts & isOneShotPrompt
    const postStats = computePostMatchStats(replay);
    expect(postStats.totalPrompts).toBe(2);
    expect(postStats.isOneShotPrompt).toBe(false);

    const oneShotDemo = getDemoMatchById('demo-antigravity-oneshot')!;
    const oneShotStats = computePostMatchStats(oneShotDemo);
    expect(oneShotStats.totalPrompts).toBe(1);
    expect(oneShotStats.isOneShotPrompt).toBe(true);

    const verdict = evaluateBattle1v1(oneShotDemo, getDemoMatchById('demo-claude-clutch')!);
    expect(verdict.p1.totalPrompts).toBe(1);
    expect(verdict.p1.isOneShotPrompt).toBe(true);
    expect(verdict.p1.model).toBe('gemini-2.5-pro');
    expect(verdict.p1.privateModel).toBe('gemini-2.5-pro');
    expect(verdict.p1.modelsUsed).toEqual(['gemini-2.5-pro']);
    expect(verdict.p1.privateModelsUsed).toEqual(['gemini-2.5-pro']);
    expect(verdict.p2.totalPrompts).toBe(2);
    expect(verdict.p2.isOneShotPrompt).toBe(false);
    expect(verdict.p2.model).toBe('claude-sonnet-4-5');
    expect(verdict.p2.privateModel).toBe('claude-sonnet-4-5');
    expect(verdict.p2.modelsUsed).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1']);
    expect(verdict.p2.privateModelsUsed).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1']);
  });
});

describe('v1.1.0 Conversation Titles, Demos & Strict Privacy Shield on Wire', () => {
  it('populates realistic exact models, model switches, prompt counts, and conversation titles on all 5 demos', () => {
    expect(DEMO_MATCHES).toHaveLength(5);

    const claudeDemo = getDemoMatchById('demo-claude-clutch')!;
    expect(claudeDemo.model).toBe('claude-sonnet-4-5');
    expect(claudeDemo.modelsUsed).toEqual(['claude-sonnet-4-5', 'claude-opus-4-1']);
    expect(claudeDemo.totalPrompts).toBe(2);
    expect(claudeDemo.conversationTitle).toBeTruthy();

    const agyDemo = getDemoMatchById('demo-antigravity-oneshot')!;
    expect(agyDemo.model).toBe('gemini-2.5-pro');
    expect(agyDemo.totalPrompts).toBe(1);
    expect(agyDemo.conversationTitle).toBeTruthy();

    const codexDemo = getDemoMatchById('demo-codex-speedrun')!;
    expect(codexDemo.model).toBe('gpt-5-codex');
    expect(codexDemo.totalPrompts).toBe(1);

    for (const demo of DEMO_MATCHES) {
      expect(demo.modelsUsed && demo.modelsUsed.length >= 1).toBe(true);
      expect((demo.totalPrompts ?? 0) >= 1).toBe(true);
      expect(demo.conversationTitle).toBeTruthy();
      // Sanitized demo must strip conversationTitle and USER_PROMPT detail
      const safeDemo = sanitizeMatchReplay(demo);
      expect(safeDemo.conversationTitle).toBeUndefined();
      for (const ev of safeDemo.events) {
        if (ev.type === 'USER_PROMPT') {
          expect(ev.detail).toBeUndefined();
          expect(ev.summary).toMatch(/^(?:Prompt #1|Follow-up #\d+)$/);
        }
      }
    }
  });

  it('never leaks conversationTitle or user prompt text when STREAMER MODE is ON (raw !== 1), and includes them when raw=1', async () => {
    const base = await makeTempDir('clutchcast-v11-privacy-');
    const secretPrompt = 'Migrate SecretPayrollCorp ledger from C:\\Users\\PrivateUser\\vault';
    const secretFollowUp = 'Also rotate SecretPayrollCorp webhook token';

    const log = [
      JSON.stringify({
        type: 'user',
        sessionId: 'secret-conv-01',
        timestamp: '2026-12-25T12:00:00.000Z',
        message: { role: 'user', content: secretPrompt },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'secret-conv-01',
        timestamp: '2026-12-25T12:00:02.000Z',
        message: {
          id: 'm1',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [
            { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: 'C:\\Users\\PrivateUser\\vault\\src\\ledger.ts', old_string: 'x', new_string: 'y' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        sessionId: 'secret-conv-01',
        timestamp: '2026-12-25T12:00:05.000Z',
        message: { role: 'user', content: secretFollowUp },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'secret-conv-01',
        timestamp: '2026-12-25T12:00:07.000Z',
        message: {
          id: 'm2',
          role: 'assistant',
          model: 'claude-opus-4-1',
          content: [
            { type: 'tool_use', id: 'e2', name: 'Edit', input: { file_path: 'C:\\Users\\PrivateUser\\vault\\src\\ledger.ts', old_string: 'y', new_string: 'z' } },
          ],
        },
      }),
    ].join('\n');

    await fs.writeFile(path.join(base, 'payroll-session.jsonl'), log, 'utf8');
    const app = createClutchCastApp({ projectsDir: base });

    // 1. Default (STREAMER MODE: ON, raw !== '1') -> zero leakage over wire!
    const privateListRes = await app.request('/api/matches');
    expect(privateListRes.status).toBe(200);
    const privateListText = await privateListRes.text();
    expect(privateListText).not.toContain('SecretPayrollCorp');
    expect(privateListText).not.toContain('PrivateUser');

    const privateList = JSON.parse(privateListText) as { matches: MatchSummary[] };
    const localSummary = privateList.matches.find((m) => m.source === 'local')!;
    expect(localSummary.conversationTitle).toBeUndefined();
    // 1 turn on claude-sonnet-4-5 + 1 turn on claude-opus-4-1 -> tie-break picks last active model
    expect(localSummary.model).toBe('claude-opus-4-1');
    expect(localSummary.modelsUsed).toEqual(['claude-opus-4-1', 'claude-sonnet-4-5']);
    expect(localSummary.totalPrompts).toBe(2);

    const privateDetailRes = await app.request(`/api/matches/${encodeURIComponent(localSummary.id)}`);
    expect(privateDetailRes.status).toBe(200);
    const privateDetailText = await privateDetailRes.text();
    expect(privateDetailText).not.toContain('SecretPayrollCorp');
    expect(privateDetailText).not.toContain('PrivateUser');
    expect(privateDetailText).not.toContain('webhook token');

    // 2. Raw mode (?raw=1) -> conversationTitle & prompt details included cleanly!
    const rawListRes = await app.request('/api/matches?raw=1');
    expect(rawListRes.status).toBe(200);
    const rawList = (await rawListRes.json()) as { matches: MatchSummary[] };
    const rawSummary = rawList.matches.find((m) => m.source === 'local')!;
    expect(rawSummary.conversationTitle).toContain('Migrate SecretPayrollCorp ledger');
    expect(rawSummary.conversationTitle).not.toContain('C:\\Users');
    expect(rawSummary.totalPrompts).toBe(2);

    const rawDetailRes = await app.request(`/api/matches/${encodeURIComponent(rawSummary.id)}?raw=1`);
    expect(rawDetailRes.status).toBe(200);
    const rawDetail = (await rawDetailRes.json()) as {
      conversationTitle?: string;
      events: Array<{ type: string; summary: string; detail?: string }>;
    };
    expect(rawDetail.conversationTitle).toContain('Migrate SecretPayrollCorp ledger');
    const followUpEv = rawDetail.events.find((e) => e.type === 'USER_PROMPT' && e.summary === 'Follow-up #2');
    expect(followUpEv?.detail).toContain('webhook token');

    // Verify toMatchSummary never exposes conversationTitle when replay.sanitized is true
    const rawParsed = claudeCodeParser.parse(log, { source: 'local' });
    expect(toMatchSummary(rawParsed).conversationTitle).toContain('Migrate SecretPayrollCorp ledger');
    expect(toMatchSummary(sanitizeMatchReplay(rawParsed)).conversationTitle).toBeUndefined();
  });

  it('extracts exact models, real prompt counts, and 3-tier conversationTitle across Codex, Gemini, and Cursor parsers', () => {
    const fallbackMatch = getDemoMatchById('demo-antigravity-oneshot')!;

    // 1. 3-tier title priority: explicit metadata > cleaned first prompt > fallback
    expect(extractConversationTitle('  Explicit Session Title  ', 'Fix auth bug', fallbackMatch)).toBe(
      'Explicit Session Title',
    );
    expect(
      extractConversationTitle(undefined, 'Fix C:\\Users\\Dev\\app\\auth.ts login race.\nMore details here', fallbackMatch),
    ).toBe('Fix login race');

    // 2. Codex parser: exact model + prompt count + explicit title
    const codexLog = [
      JSON.stringify({ type: 'session_meta', timestamp: '2026-12-25T09:00:00Z', payload: { id: 'cx-1', cwd: '/repo', title: 'Stripe webhook idempotency' } }),
      JSON.stringify({ type: 'turn_context', timestamp: '2026-12-25T09:00:01Z', payload: { model: 'gpt-5.3-codex' } }),
      JSON.stringify({ type: 'event_msg', timestamp: '2026-12-25T09:00:02Z', payload: { type: 'user_message', message: 'Add idempotency key check' } }),
      JSON.stringify({ type: 'response_item', timestamp: '2026-12-25T09:00:04Z', payload: { type: 'function_call', name: 'exec_command', arguments: '{"cmd":"npm test"}' } }),
    ].join('\n');
    const codexMatch = codexParser.parse(codexLog, { source: 'local' });
    expect(codexMatch.model).toBe('gpt-5.3-codex');
    expect(codexMatch.modelsUsed).toEqual(['gpt-5.3-codex']);
    expect(codexMatch.totalPrompts).toBe(1);
    expect(codexMatch.conversationTitle).toBe('Stripe webhook idempotency');

    // 3. Gemini/Antigravity parser: exact model switch + 2 prompts + prompt-derived title
    const geminiLog = JSON.stringify({
      sessionId: 'gem-1',
      model: 'gemini-2.5-pro',
      messages: [
        { role: 'user', timestamp: '2026-12-25T09:00:00Z', text: 'Optimize canvas sprite batching' },
        { role: 'model', timestamp: '2026-12-25T09:00:03Z', model: 'gemini-2.5-pro', functionCall: { name: 'edit_file', args: { path: 'src/render.ts' } } },
        { role: 'user', timestamp: '2026-12-25T09:00:05Z', text: 'Now benchmark 60fps export' },
        { role: 'model', timestamp: '2026-12-25T09:00:08Z', model: 'gemini-2.5-flash', functionCall: { name: 'run_command', args: { command: 'npm test' } } },
      ],
    });
    const geminiMatch = geminiParser.parse(geminiLog, { source: 'local' });
    expect(geminiMatch.modelsUsed).toContain('gemini-2.5-pro');
    expect(geminiMatch.modelsUsed).toContain('gemini-2.5-flash');
    expect(geminiMatch.totalPrompts).toBe(2);
    expect(geminiMatch.conversationTitle).toBe('Optimize canvas sprite batching');

    // 4. Cursor parser: exact model + prompt count + explicit title
    const cursorLog = JSON.stringify({
      conversationId: 'cur-1',
      title: 'Fix sidebar keyboard navigation',
      model: 'claude-3-7-sonnet-20250219',
      bubbles: [
        { type: 'user', timestamp: '2026-12-25T09:00:00Z', text: 'Add arrow key navigation' },
        { type: 'ai', timestamp: '2026-12-25T09:00:03Z', model: 'claude-3-7-sonnet-20250219', text: 'Updated key handlers', toolCalls: [{ name: 'edit_file', args: { path: 'src/nav.tsx' } }] },
      ],
    });
    const cursorMatch = cursorParser.parse(cursorLog, { source: 'local' });
    expect(cursorMatch.model).toBe('claude-3-7-sonnet-20250219');
    expect(cursorMatch.totalPrompts).toBe(1);
    expect(cursorMatch.conversationTitle).toBe('Fix sidebar keyboard navigation');
  });
});
