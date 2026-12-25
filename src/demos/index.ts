import {
  calculateTokenCostUsd,
  detectHighlights,
  formatHighlightLabel,
  resolveAgentIdentity,
  type AgentEvent,
  type MatchOutcome,
  type MatchReplay,
  type MatchStats,
  type ReasoningEffort,
} from '../core/index.js';

interface ScriptedEvent {
  offsetMs: number;
  turn: number;
  type: AgentEvent['type'];
  summary: string;
  detail?: string;
  filePath?: string;
  diff?: AgentEvent['diff'];
  command?: string;
  exitCode?: number;
  tokens?: AgentEvent['tokens'];
  severity?: AgentEvent['severity'];
  subagentId?: string;
  subagentRole?: string;
  toolName?: string;
  reasoningEffort?: ReasoningEffort;
  rawError?: string;
  promptIndex?: number;
  isFollowUp?: boolean;
  model?: string;
}

function buildDemoMatch(config: {
  id: string;
  title: string;
  conversationTitle: string;
  agent: string;
  model: string;
  projectName: string;
  startedAt: string;
  outcome: MatchOutcome;
  script: ScriptedEvent[];
}): MatchReplay {
  const startMs = Date.parse(config.startedAt);
  const identity = resolveAgentIdentity(config.agent, config.model);
  const stats: MatchStats = {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalCostUsd: 0,
    turns: 1,
    filesTouched: 0,
    fileReads: 0,
    fileEdits: 0,
    fileCreates: 0,
    fileDeletes: 0,
    commandsRun: 0,
    testsPassed: 0,
    testsFailed: 0,
    errors: 0,
    retries: 0,
  };

  const fileSet = new Set<string>();
  const modelsSeen = new Set<string>([config.model]);
  let activeModel = config.model;
  let totalPrompts = 0;
  const events: AgentEvent[] = [
    {
      id: `${config.id}-start`,
      type: 'SESSION_START',
      timestamp: startMs,
      offsetMs: 0,
      turn: 1,
      model: config.model,
      summary: 'Match started',
      reasoningEffort: 'low',
      cumulativeCostUsd: 0,
      cumulativeTokens: 0,
      severity: 'info',
    },
  ];

  let idx = 0;
  for (const step of config.script) {
    idx += 1;
    stats.turns = Math.max(stats.turns, step.turn);
    if (step.filePath) fileSet.add(step.filePath);
    if (step.model) {
      activeModel = step.model;
      modelsSeen.add(step.model);
    }
    if (step.type === 'USER_PROMPT') {
      totalPrompts += 1;
    }

    let costUsd: number | undefined;
    if (step.tokens) {
      costUsd = calculateTokenCostUsd(step.tokens, activeModel);
      const stepTokens =
        step.tokens.input +
        step.tokens.output +
        (step.tokens.cacheRead ?? 0) +
        (step.tokens.cacheWrite ?? 0);
      stats.inputTokens += step.tokens.input;
      stats.outputTokens += step.tokens.output;
      stats.cacheReadTokens += step.tokens.cacheRead ?? 0;
      stats.cacheWriteTokens += step.tokens.cacheWrite ?? 0;
      stats.totalTokens += stepTokens;
      stats.totalCostUsd = Math.round((stats.totalCostUsd + costUsd) * 1_000_000) / 1_000_000;
    }

    switch (step.type) {
      case 'FILE_READ':
        stats.fileReads += 1;
        break;
      case 'FILE_EDIT':
        stats.fileEdits += 1;
        break;
      case 'FILE_CREATE':
        stats.fileCreates += 1;
        break;
      case 'FILE_DELETE':
        stats.fileDeletes += 1;
        break;
      case 'COMMAND_RUN':
      case 'MCP_CALL':
        stats.commandsRun += 1;
        break;
      case 'TEST_PASS':
        stats.testsPassed += 1;
        break;
      case 'TEST_FAIL':
        stats.testsFailed += 1;
        stats.retries += 1;
        break;
      case 'ERROR':
        stats.errors += 1;
        stats.retries += 1;
        break;
      default:
        break;
    }

    events.push({
      id: `${config.id}-ev-${String(idx).padStart(3, '0')}`,
      type: step.type,
      timestamp: startMs + step.offsetMs,
      offsetMs: step.offsetMs,
      turn: step.turn,
      summary: step.summary,
      detail: step.detail,
      filePath: step.filePath,
      diff: step.diff,
      command: step.command,
      exitCode: step.exitCode,
      tokens: step.tokens,
      costUsd,
      cumulativeCostUsd: stats.totalCostUsd,
      cumulativeTokens: stats.totalTokens,
      severity: step.severity,
      subagentId: step.subagentId,
      subagentRole: step.subagentRole,
      toolName: step.toolName,
      reasoningEffort: step.reasoningEffort,
      rawError: step.rawError,
      promptIndex: step.promptIndex,
      isFollowUp: step.isFollowUp,
      model: activeModel,
    });
  }

  stats.filesTouched = fileSet.size;
  stats.totalPrompts = totalPrompts;
  stats.followUps = Math.max(0, totalPrompts - 1);
  const lastOffset = events[events.length - 1]?.offsetMs ?? 10_000;
  const durationMs = lastOffset + 2_000;

  events.push({
    id: `${config.id}-end`,
    type: 'SESSION_END',
    timestamp: startMs + durationMs,
    offsetMs: durationMs,
    turn: stats.turns,
    summary:
      config.outcome === 'VICTORY'
        ? 'Victory!'
        : config.outcome === 'DEFEAT'
          ? 'Match lost'
          : 'Session ended',
    cumulativeCostUsd: stats.totalCostUsd,
    cumulativeTokens: stats.totalTokens,
    severity:
      config.outcome === 'VICTORY'
        ? 'success'
        : config.outcome === 'DEFEAT'
          ? 'danger'
          : 'warning',
  });

  const { badges, highlights } = detectHighlights({
    events,
    stats,
    outcome: config.outcome,
    durationMs,
  });

  for (const hl of highlights) {
    events.push({
      id: hl.id,
      type: 'HIGHLIGHT',
      timestamp: startMs + hl.offsetMs,
      offsetMs: hl.offsetMs + 10,
      turn: stats.turns,
      summary: formatHighlightLabel(hl.badge),
      detail: hl.description,
      highlight: hl.badge,
      cumulativeCostUsd: stats.totalCostUsd,
      cumulativeTokens: stats.totalTokens,
      severity:
        hl.badge === 'ONE-SHOT' || hl.badge === 'CLUTCH'
          ? 'success'
          : hl.badge === 'TOKEN BURN'
            ? 'danger'
            : 'warning',
    });
  }

  events.sort((a, b) => a.offsetMs - b.offsetMs);

  return {
    id: config.id,
    title: config.title,
    conversationTitle: config.conversationTitle,
    agent: config.agent,
    model: config.model,
    modelsUsed: Array.from(modelsSeen),
    mascotId: identity.mascotId,
    agentLabel: identity.agentLabel,
    cleanModelName: identity.cleanModelName,
    projectName: config.projectName,
    source: 'demo',
    startedAt: config.startedAt,
    durationMs,
    outcome: config.outcome,
    badges,
    highlights,
    stats,
    files: Array.from(fileSet),
    totalPrompts,
    events,
  };
}

/**
 * Demo 1: Claude Code CLUTCH comeback — failures, PANIC_DELETE, 2 parallel subagents (EXPLORE + TEST),
 * mid-session model switch (claude-sonnet-4-5 -> claude-opus-4-1), follow-up prompt, effort escalating to max,
 * TOKEN BURN, and finale with BIG_BUILD_WIN + CLUTCH.
 */
const DEMO_CLAUDE_CLUTCH = buildDemoMatch({
  id: 'demo-claude-clutch',
  title: 'Distributed Lock Race Condition — 1v4 Clutch Recovery',
  conversationTitle: 'Fix distributed lock race condition in worker pool',
  agent: 'Claude Code',
  model: 'claude-sonnet-4-5',
  projectName: 'queue-engine',
  startedAt: '2026-12-22T22:08:00.000Z',
  outcome: 'VICTORY',
  script: [
    {
      offsetMs: 400,
      turn: 1,
      type: 'USER_PROMPT',
      promptIndex: 1,
      isFollowUp: false,
      summary: 'Prompt #1',
      detail: 'Fix the distributed lock race condition under concurrent workers.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 1_100,
      turn: 1,
      type: 'FILE_READ',
      filePath: 'src/core/lockManager.ts',
      summary: 'Reading lockManager.ts',
      reasoningEffort: 'low',
      tokens: { input: 16_000, output: 1_400, cacheWrite: 8_000 },
      severity: 'info',
    },
    {
      offsetMs: 2_500,
      turn: 1,
      type: 'FILE_READ',
      filePath: 'src/core/workerPool.ts',
      summary: 'Reading workerPool.ts',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 4_100,
      turn: 1,
      type: 'FILE_EDIT',
      filePath: 'src/core/lockManager.ts',
      summary: 'Writing code (+24/-9)',
      reasoningEffort: 'medium',
      diff: {
        added: 24,
        removed: 9,
        snippet:
          '- if (this.locks.has(key)) return false;\n+ const existing = this.locks.get(key);\n+ if (existing && existing.expiresAt > Date.now()) return false;',
      },
      severity: 'success',
    },
    {
      offsetMs: 5_800,
      turn: 2,
      type: 'COMMAND_RUN',
      command: 'npm test -- concurrency',
      summary: 'Running tests',
      detail: 'Running concurrency stress suite.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 7_400,
      turn: 2,
      type: 'TEST_FAIL',
      command: 'npm test -- concurrency',
      exitCode: 1,
      summary: 'Code broke (3 failed)',
      detail: 'Two workers grabbed the same lock at the exact same moment.',
      rawError:
        'AssertionError: Worker #2 acquired lock while Worker #1 lease still active (expected 1 owner, got 2)',
      reasoningEffort: 'medium',
      tokens: { input: 26_000, output: 3_200, cacheRead: 12_000 },
      severity: 'danger',
    },
    {
      offsetMs: 9_200,
      turn: 3,
      type: 'FILE_EDIT',
      filePath: 'src/core/workerPool.ts',
      summary: 'Writing code (+15/-6)',
      reasoningEffort: 'high',
      diff: {
        added: 15,
        removed: 6,
        snippet:
          '+ await this.lockManager.renew(job.key, this.workerId);\n  await this.executeJob(job);',
      },
      severity: 'success',
    },
    {
      offsetMs: 11_000,
      turn: 3,
      type: 'TEST_FAIL',
      command: 'npm test -- concurrency',
      exitCode: 1,
      summary: 'Code broke (2 failed)',
      detail: 'A stale worker overwrote a newer lease during the clock-skew check.',
      rawError:
        'Error: Fencing token mismatch — stale worker overwrote newer lease during clock skew test',
      reasoningEffort: 'high',
      tokens: { input: 34_000, output: 4_800, cacheRead: 18_000 },
      severity: 'danger',
    },
    {
      offsetMs: 12_600,
      turn: 3,
      type: 'PANIC_DELETE',
      filePath: 'src/core/workerPool.ts',
      command: 'git checkout -- src/core/workerPool.ts',
      summary: 'Panic rollback!',
      detail: 'Rolled back the broken lease-renewal patch after back-to-back test failures.',
      reasoningEffort: 'high',
      severity: 'warning',
    },
    {
      offsetMs: 13_400,
      turn: 4,
      type: 'USER_PROMPT',
      promptIndex: 2,
      isFollowUp: true,
      model: 'claude-opus-4-1',
      summary: 'Follow-up #2',
      detail: 'Switch to atomic fencing tokens and isolate the clock-skew chaos seed.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 14_100,
      turn: 4,
      type: 'SUBAGENT_SPAWN',
      subagentId: 'sub-explore',
      subagentRole: 'EXPLORE',
      toolName: 'Task',
      summary: 'Summoned helper (Explore)',
      detail: 'Scanning all lock release paths for missing fencing token checks.',
      reasoningEffort: 'max',
      severity: 'info',
    },
    {
      offsetMs: 14_900,
      turn: 4,
      type: 'SUBAGENT_SPAWN',
      subagentId: 'sub-test',
      subagentRole: 'TEST',
      toolName: 'Task',
      summary: 'Summoned helper (Test)',
      detail: 'Isolating the exact chaos test seed causing split-brain ownership.',
      reasoningEffort: 'max',
      severity: 'info',
    },
    {
      offsetMs: 16_200,
      turn: 4,
      type: 'SUBAGENT_WORK',
      subagentId: 'sub-explore',
      subagentRole: 'EXPLORE',
      filePath: 'src/core/leaseStore.ts',
      summary: 'Helper working (Explore)',
      detail: 'Traced stale release path inside leaseStore.ts.',
      reasoningEffort: 'max',
      severity: 'info',
    },
    {
      offsetMs: 17_000,
      turn: 4,
      type: 'SUBAGENT_WORK',
      subagentId: 'sub-test',
      subagentRole: 'TEST',
      filePath: 'tests/concurrency.test.ts',
      summary: 'Helper working (Test)',
      detail: 'Reproduced clock-skew race on seed #409.',
      reasoningEffort: 'max',
      severity: 'info',
    },
    {
      offsetMs: 18_200,
      turn: 4,
      type: 'SUBAGENT_RETURN',
      subagentId: 'sub-explore',
      subagentRole: 'EXPLORE',
      summary: 'Helper finished (Explore)',
      detail: 'Found unguarded release() call that ignored fencing sequence.',
      reasoningEffort: 'max',
      severity: 'success',
    },
    {
      offsetMs: 19_000,
      turn: 4,
      type: 'SUBAGENT_RETURN',
      subagentId: 'sub-test',
      subagentRole: 'TEST',
      summary: 'Helper finished (Test)',
      detail: 'Confirmed atomic fencing check eliminates all split-brain flakes.',
      reasoningEffort: 'max',
      severity: 'success',
    },
    {
      offsetMs: 20_400,
      turn: 5,
      type: 'THINKING',
      summary: 'Deep thinking',
      detail: 'Locking in an atomic monotonic fencing token across acquire, renew, and release.',
      reasoningEffort: 'max',
      tokens: { input: 52_000, output: 7_200, cacheWrite: 24_000 },
      severity: 'info',
    },
    {
      offsetMs: 22_300,
      turn: 5,
      type: 'FILE_EDIT',
      filePath: 'src/core/lockManager.ts',
      summary: 'Writing code (+38/-14)',
      reasoningEffort: 'max',
      diff: {
        added: 38,
        removed: 14,
        snippet:
          '+ private fencingSeq = 0;\n+ acquire(key: string, ownerId: string, ttlMs: number): Lease | null {\n+   const token = ++this.fencingSeq;\n+   this.locks.set(key, { ownerId, token, expiresAt: performance.now() + ttlMs });\n+   return { key, ownerId, token };\n+ }',
      },
      severity: 'success',
    },
    {
      offsetMs: 24_100,
      turn: 5,
      type: 'FILE_EDIT',
      filePath: 'src/core/leaseStore.ts',
      summary: 'Writing code (+16/-5)',
      reasoningEffort: 'max',
      diff: {
        added: 16,
        removed: 5,
        snippet:
          '+ if (current.token !== lease.token) throw new StaleLeaseError(lease.token);',
      },
      severity: 'success',
    },
    {
      offsetMs: 25_800,
      turn: 6,
      type: 'COMMAND_RUN',
      command: 'npm test -- concurrency',
      summary: 'Running tests',
      detail: 'Re-running full concurrency and chaos test suite.',
      reasoningEffort: 'high',
      tokens: { input: 18_000, output: 1_200, cacheRead: 28_000 },
      severity: 'info',
    },
    {
      offsetMs: 27_600,
      turn: 6,
      type: 'TEST_PASS',
      command: 'npm test -- concurrency',
      exitCode: 0,
      summary: 'Tests passed (32 passed)',
      detail: 'All 32 concurrency and chaos tests passed with zero split-brain violations.',
      reasoningEffort: 'high',
      severity: 'success',
    },
    {
      offsetMs: 28_500,
      turn: 6,
      type: 'BIG_BUILD_WIN',
      command: 'npm test -- concurrency',
      exitCode: 0,
      summary: 'Big build passed!',
      detail: 'Recovered from panic rollback and nailed a clean green build!',
      reasoningEffort: 'high',
      severity: 'success',
    },
  ],
});

/**
 * Demo 2: Antigravity (GEMINI PRO) — fast ONE-SHOT using WEB_SEARCH, MCP_CALL, 1 EXPLORE subagent, clean finish.
 */
const DEMO_ANTIGRAVITY_ONESHOT = buildDemoMatch({
  id: 'demo-antigravity-oneshot',
  title: 'Edge Rate Limiter — Clean One-Shot Delivery',
  conversationTitle: 'Add sliding-window rate limiter to edge gateway',
  agent: 'Antigravity',
  model: 'gemini-2.5-pro',
  projectName: 'edge-gateway',
  startedAt: '2026-12-20T14:15:00.000Z',
  outcome: 'VICTORY',
  script: [
    {
      offsetMs: 400,
      turn: 1,
      type: 'USER_PROMPT',
      promptIndex: 1,
      isFollowUp: false,
      summary: 'Prompt #1',
      detail: 'Add a sliding-window rate limiter middleware to the v1 gateway router with tests.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 1_000,
      turn: 1,
      type: 'THINKING',
      summary: 'Thinking it through',
      detail: 'Planning a sliding-window rate limiter with zero allocations on hot requests.',
      reasoningEffort: 'low',
      tokens: { input: 4_200, output: 680, cacheRead: 1_200 },
      severity: 'info',
    },
    {
      offsetMs: 2_400,
      turn: 1,
      type: 'WEB_SEARCH',
      toolName: 'search_web',
      summary: 'Searching web',
      detail: 'Checking IETF RateLimit response header standard drafts.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 4_000,
      turn: 1,
      type: 'SUBAGENT_SPAWN',
      subagentId: 'sub-1',
      subagentRole: 'EXPLORE',
      toolName: 'dispatch_agent',
      summary: 'Summoned helper (Explore)',
      detail: 'Mapping existing middleware order in the API gateway.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 5_400,
      turn: 1,
      type: 'SUBAGENT_WORK',
      subagentId: 'sub-1',
      subagentRole: 'EXPLORE',
      filePath: 'src/api/router.ts',
      summary: 'Helper working (Explore)',
      detail: 'Verified auth middleware runs before route handlers.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 6_600,
      turn: 1,
      type: 'SUBAGENT_RETURN',
      subagentId: 'sub-1',
      subagentRole: 'EXPLORE',
      summary: 'Helper finished (Explore)',
      detail: 'Confirmed ideal insertion slot right ahead of authMiddleware.',
      reasoningEffort: 'medium',
      severity: 'success',
    },
    {
      offsetMs: 8_000,
      turn: 2,
      type: 'MCP_CALL',
      toolName: 'docs:lookup_spec',
      summary: 'Using MCP tool',
      detail: 'Loaded internal gateway quota defaults from docs MCP server.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 9_600,
      turn: 2,
      type: 'FILE_CREATE',
      filePath: 'src/api/middleware/rateLimit.ts',
      summary: 'Creating file (+64)',
      reasoningEffort: 'medium',
      diff: {
        added: 64,
        removed: 0,
        snippet:
          '+ export function createRateLimiter(opts: RateLimitOptions) {\n+   const buckets = new Map<string, number[]>();\n+   return async (ctx: Context, next: Next) => {\n+     const now = Date.now();\n+     const hits = (buckets.get(ctx.ip) ?? []).filter(t => now - t < opts.windowMs);\n+     if (hits.length >= opts.maxRequests) return ctx.json({ error: "TOO_MANY_REQUESTS" }, 429);',
      },
      tokens: { input: 6_400, output: 1_850, cacheRead: 4_200 },
      severity: 'success',
    },
    {
      offsetMs: 11_600,
      turn: 2,
      type: 'FILE_EDIT',
      filePath: 'src/api/router.ts',
      summary: 'Writing code (+9/-2)',
      reasoningEffort: 'low',
      diff: {
        added: 9,
        removed: 2,
        snippet:
          '- app.use("/v1/*", authMiddleware);\n+ app.use("/v1/*", createRateLimiter({ windowMs: 60_000, maxRequests: 120 }));\n+ app.use("/v1/*", authMiddleware);',
      },
      severity: 'success',
    },
    {
      offsetMs: 13_400,
      turn: 2,
      type: 'FILE_CREATE',
      filePath: 'tests/rateLimit.test.ts',
      summary: 'Creating file (+48)',
      reasoningEffort: 'low',
      diff: {
        added: 48,
        removed: 0,
        snippet:
          '+ describe("rateLimit middleware", () => {\n+   it("blocks requests exceeding sliding window quota", async () => {\n+     expect(res.status).toBe(429);\n+   });',
      },
      severity: 'success',
    },
    {
      offsetMs: 15_200,
      turn: 3,
      type: 'COMMAND_RUN',
      command: 'npm test -- rateLimit',
      summary: 'Running tests',
      detail: 'Running rate limiter test suite.',
      reasoningEffort: 'low',
      tokens: { input: 5_100, output: 540, cacheRead: 9_800 },
      severity: 'info',
    },
    {
      offsetMs: 17_400,
      turn: 3,
      type: 'TEST_PASS',
      command: 'npm test -- rateLimit',
      exitCode: 0,
      summary: 'Tests passed (14 passed)',
      detail: 'All 14 rate limiter tests passed on the first run.',
      reasoningEffort: 'low',
      severity: 'success',
    },
  ],
});

/**
 * Demo 3: DeepSeek (DEEPSEEK R1) — heavy max reasoning effort, OVERHEAT + LOOP DETECTED,
 * breaks out of the loop and hits BIG_BUILD_WIN.
 */
const DEMO_DEEPSEEK_OVERHEAT = buildDemoMatch({
  id: 'demo-deepseek-overheat',
  title: 'Circular Bundler Graph — Overheat & Loop Escape',
  conversationTitle: 'Break circular import loop in bundler core',
  agent: 'DeepSeek',
  model: 'deepseek-r1',
  projectName: 'bundler-core',
  startedAt: '2026-12-21T19:42:00.000Z',
  outcome: 'VICTORY',
  script: [
    {
      offsetMs: 400,
      turn: 1,
      type: 'USER_PROMPT',
      promptIndex: 1,
      isFollowUp: false,
      summary: 'Prompt #1',
      detail: 'Fix the circular dependency error blocking the production build.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 1_000,
      turn: 1,
      type: 'FILE_READ',
      filePath: 'src/config/bundler.config.ts',
      summary: 'Reading bundler.config.ts',
      reasoningEffort: 'medium',
      tokens: { input: 14_000, output: 2_100 },
      severity: 'info',
    },
    {
      offsetMs: 2_600,
      turn: 1,
      type: 'THINKING',
      summary: 'Deep thinking',
      detail: 'Analyzing circular import chain across registry, plugins, and bundler config.',
      reasoningEffort: 'high',
      severity: 'info',
    },
    {
      offsetMs: 4_300,
      turn: 1,
      type: 'FILE_EDIT',
      filePath: 'src/config/bundler.config.ts',
      summary: 'Writing code (+18/-12)',
      reasoningEffort: 'high',
      diff: {
        added: 18,
        removed: 12,
        snippet:
          '- extensionAlias: { ".js": [".ts", ".js"] },\n+ fullySpecified: false,',
      },
      severity: 'success',
    },
    {
      offsetMs: 6_000,
      turn: 2,
      type: 'COMMAND_RUN',
      command: 'npm run build',
      summary: 'Running tests',
      detail: 'Testing production bundle output.',
      reasoningEffort: 'high',
      severity: 'info',
    },
    {
      offsetMs: 7_800,
      turn: 2,
      type: 'TEST_FAIL',
      command: 'npm run build',
      exitCode: 1,
      summary: 'Code broke',
      detail: 'Files are importing each other in a loop.',
      rawError:
        'ERROR in ./src/core/registry.ts: Circular dependency detected between registry.ts and plugins.ts',
      reasoningEffort: 'max',
      tokens: { input: 18_500, output: 4_600 },
      severity: 'danger',
    },
    {
      offsetMs: 9_800,
      turn: 3,
      type: 'FILE_EDIT',
      filePath: 'src/config/bundler.config.ts',
      summary: 'Writing code (+14/-16)',
      reasoningEffort: 'max',
      diff: {
        added: 14,
        removed: 16,
        snippet:
          '- fullySpecified: false,\n+ transpileOnly: true,',
      },
      severity: 'warning',
    },
    {
      offsetMs: 11_600,
      turn: 3,
      type: 'TEST_FAIL',
      command: 'npm run build',
      exitCode: 1,
      summary: 'Code broke',
      detail: 'Files are importing each other in a loop.',
      rawError:
        'ERROR in ./src/core/registry.ts: Circular dependency detected between registry.ts and plugins.ts',
      reasoningEffort: 'max',
      tokens: { input: 22_000, output: 5_200 },
      severity: 'danger',
    },
    {
      offsetMs: 13_400,
      turn: 4,
      type: 'FILE_EDIT',
      filePath: 'src/config/bundler.config.ts',
      summary: 'Writing code (+22/-19)',
      reasoningEffort: 'max',
      diff: {
        added: 22,
        removed: 19,
        snippet:
          '- transpileOnly: true,\n+ outputModule: true, topLevelAwait: true,',
      },
      severity: 'warning',
    },
    {
      offsetMs: 15_000,
      turn: 4,
      type: 'OVERHEAT',
      summary: 'Overheating...',
      detail: 'Max reasoning load hit after repeating config tweaks on the same file.',
      reasoningEffort: 'max',
      severity: 'warning',
    },
    {
      offsetMs: 15_900,
      turn: 5,
      type: 'USER_PROMPT',
      promptIndex: 2,
      isFollowUp: true,
      summary: 'Follow-up #2',
      detail: 'Stop tweaking bundler config and extract the shared types instead.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 16_800,
      turn: 5,
      type: 'THINKING',
      summary: 'Deep thinking',
      detail: 'Breaking out of config loop — moving shared types into a leaf module fixes the cycle at its root.',
      reasoningEffort: 'max',
      tokens: { input: 20_000, output: 4_900 },
      severity: 'info',
    },
    {
      offsetMs: 18_800,
      turn: 5,
      type: 'FILE_CREATE',
      filePath: 'src/core/pluginTypes.ts',
      summary: 'Creating file (+26)',
      reasoningEffort: 'max',
      diff: {
        added: 26,
        removed: 0,
        snippet:
          '+ export interface PluginSpec {\n+   id: string;\n+   register(ctx: RegistryContext): void;\n+ }',
      },
      severity: 'success',
    },
    {
      offsetMs: 20_600,
      turn: 5,
      type: 'FILE_EDIT',
      filePath: 'src/core/registry.ts',
      summary: 'Writing code (+8/-14)',
      reasoningEffort: 'high',
      diff: {
        added: 8,
        removed: 14,
        snippet:
          '- import { PluginSpec } from "./plugins.js";\n+ import type { PluginSpec } from "./pluginTypes.js";',
      },
      severity: 'success',
    },
    {
      offsetMs: 22_400,
      turn: 6,
      type: 'COMMAND_RUN',
      command: 'npm run build',
      summary: 'Running tests',
      detail: 'Re-running production build after breaking the import cycle.',
      reasoningEffort: 'high',
      severity: 'info',
    },
    {
      offsetMs: 24_200,
      turn: 6,
      type: 'TEST_PASS',
      command: 'npm run build',
      exitCode: 0,
      summary: 'Build passed!',
      detail: 'Bundle compiled cleanly in 420ms with zero circular warnings.',
      reasoningEffort: 'medium',
      severity: 'success',
    },
    {
      offsetMs: 25_100,
      turn: 6,
      type: 'BIG_BUILD_WIN',
      command: 'npm run build',
      exitCode: 0,
      summary: 'Big build passed!',
      detail: 'Escaped the overheat loop and shipped a clean multi-file refactor!',
      reasoningEffort: 'medium',
      severity: 'success',
    },
  ],
});

/**
 * Demo 4: Codex (CODEX) — rapid multi-file edits, TEST subagent, MCP_CALL, BIG_BUILD_WIN.
 */
const DEMO_CODEX_SPEEDRUN = buildDemoMatch({
  id: 'demo-codex-speedrun',
  title: 'Checkout Webhooks — Multi-File Speedrun',
  conversationTitle: 'Implement checkout webhook signature verification',
  agent: 'Codex',
  model: 'gpt-5-codex',
  projectName: 'commerce-api',
  startedAt: '2026-12-22T11:20:00.000Z',
  outcome: 'VICTORY',
  script: [
    {
      offsetMs: 350,
      turn: 1,
      type: 'USER_PROMPT',
      promptIndex: 1,
      isFollowUp: false,
      summary: 'Prompt #1',
      detail: 'Add HMAC signature verification and idempotency protection for checkout webhooks.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 900,
      turn: 1,
      type: 'FILE_READ',
      filePath: 'src/routes/webhooks.ts',
      summary: 'Reading webhooks.ts',
      reasoningEffort: 'low',
      tokens: { input: 5_200, output: 850 },
      severity: 'info',
    },
    {
      offsetMs: 2_100,
      turn: 1,
      type: 'MCP_CALL',
      toolName: 'github:get_issue',
      summary: 'Using MCP tool',
      detail: 'Fetched webhook retry acceptance criteria from issue tracker.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 3_600,
      turn: 1,
      type: 'FILE_EDIT',
      filePath: 'src/routes/webhooks.ts',
      summary: 'Writing code (+34/-8)',
      reasoningEffort: 'medium',
      diff: {
        added: 34,
        removed: 8,
        snippet:
          '+ const verified = verifyWebhookSignature(rawBody, signatureHeader);\n+ if (!verified) return c.json({ error: "INVALID_SIGNATURE" }, 401);',
      },
      severity: 'success',
    },
    {
      offsetMs: 5_200,
      turn: 1,
      type: 'FILE_CREATE',
      filePath: 'src/services/idempotencyStore.ts',
      summary: 'Creating file (+46)',
      reasoningEffort: 'medium',
      diff: {
        added: 46,
        removed: 0,
        snippet:
          '+ export class IdempotencyStore {\n+   private seen = new Map<string, number>();\n+   claim(eventId: string): boolean { ... }\n+ }',
      },
      tokens: { input: 7_800, output: 2_100 },
      severity: 'success',
    },
    {
      offsetMs: 6_900,
      turn: 2,
      type: 'FILE_EDIT',
      filePath: 'src/services/orderFulfillment.ts',
      summary: 'Writing code (+21/-4)',
      reasoningEffort: 'medium',
      diff: {
        added: 21,
        removed: 4,
        snippet:
          '+ if (!this.idempotency.claim(evt.id)) return { status: "duplicate" };',
      },
      severity: 'success',
    },
    {
      offsetMs: 8_600,
      turn: 2,
      type: 'FILE_CREATE',
      filePath: 'tests/webhooks.test.ts',
      summary: 'Creating file (+58)',
      reasoningEffort: 'low',
      diff: {
        added: 58,
        removed: 0,
        snippet:
          '+ it("ignores replayed checkout events safely", async () => {\n+   expect(second.status).toBe(200);\n+ });',
      },
      severity: 'success',
    },
    {
      offsetMs: 10_300,
      turn: 2,
      type: 'SUBAGENT_SPAWN',
      subagentId: 'sub-qa',
      subagentRole: 'TEST',
      toolName: 'dispatch_agent',
      summary: 'Summoned helper (Test)',
      detail: 'Running full webhook integration suite and replay fuzz tests.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 11_800,
      turn: 2,
      type: 'SUBAGENT_WORK',
      subagentId: 'sub-qa',
      subagentRole: 'TEST',
      filePath: 'tests/webhooks.test.ts',
      summary: 'Helper working (Test)',
      detail: 'Verifying HMAC signature edge cases and duplicate delivery handling.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 13_300,
      turn: 2,
      type: 'SUBAGENT_RETURN',
      subagentId: 'sub-qa',
      subagentRole: 'TEST',
      summary: 'Helper finished (Test)',
      detail: 'All replay and signature test cases passed cleanly.',
      reasoningEffort: 'low',
      severity: 'success',
    },
    {
      offsetMs: 14_800,
      turn: 3,
      type: 'COMMAND_RUN',
      command: 'npm test',
      summary: 'Running tests',
      detail: 'Running full project test suite.',
      reasoningEffort: 'low',
      tokens: { input: 6_100, output: 640 },
      severity: 'info',
    },
    {
      offsetMs: 16_600,
      turn: 3,
      type: 'TEST_PASS',
      command: 'npm test',
      exitCode: 0,
      summary: 'Tests passed (44 passed)',
      detail: 'All 44 API tests passed in 1.1s.',
      reasoningEffort: 'low',
      severity: 'success',
    },
    {
      offsetMs: 17_500,
      turn: 3,
      type: 'BIG_BUILD_WIN',
      command: 'npm test',
      exitCode: 0,
      summary: 'Big build passed!',
      detail: 'Zero-error multi-file speedrun across 4 files!',
      reasoningEffort: 'low',
      severity: 'success',
    },
  ],
});

/**
 * Demo 5: Muse (MUSE) — WEB_SEARCH, MCP_CALL, PANIC_DELETE scare, and clean victory recovery.
 */
const DEMO_MUSE_CREATIVE = buildDemoMatch({
  id: 'demo-muse-creative',
  title: 'Interactive Shader Canvas — Panic Scare & Clean Recovery',
  conversationTitle: 'Build WebGL aurora shader pass with fallback',
  agent: 'Muse',
  model: 'muse-1',
  projectName: 'studio-canvas',
  startedAt: '2026-12-23T09:30:00.000Z',
  outcome: 'VICTORY',
  script: [
    {
      offsetMs: 400,
      turn: 1,
      type: 'USER_PROMPT',
      promptIndex: 1,
      isFollowUp: false,
      summary: 'Prompt #1',
      detail: 'Create an interactive aurora shader pass using the studio neon palette.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 1_000,
      turn: 1,
      type: 'WEB_SEARCH',
      toolName: 'search_web',
      summary: 'Searching web',
      detail: 'Checking WebGL2 instanced particle blending best practices.',
      reasoningEffort: 'low',
      tokens: { input: 6_200, output: 1_100 },
      severity: 'info',
    },
    {
      offsetMs: 2_600,
      turn: 1,
      type: 'MCP_CALL',
      toolName: 'design:get_palette',
      summary: 'Using MCP tool',
      detail: 'Loaded studio neon palette tokens from design MCP server.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 4_200,
      turn: 1,
      type: 'FILE_CREATE',
      filePath: 'src/shaders/auroraPass.ts',
      summary: 'Creating file (+72)',
      reasoningEffort: 'medium',
      diff: {
        added: 72,
        removed: 0,
        snippet:
          '+ export const AURORA_FRAG = `#version 300 es\n+ precision highp float;\n+ out vec4 fragColor;`;',
      },
      severity: 'success',
    },
    {
      offsetMs: 6_000,
      turn: 2,
      type: 'FILE_EDIT',
      filePath: 'src/canvas/renderer.ts',
      summary: 'Writing code (+28/-6)',
      reasoningEffort: 'medium',
      diff: {
        added: 28,
        removed: 6,
        snippet:
          '+ this.pipeline.attachPass(createAuroraPass(gl, palette));',
      },
      severity: 'success',
    },
    {
      offsetMs: 7_800,
      turn: 2,
      type: 'COMMAND_RUN',
      command: 'npm test -- renderer',
      summary: 'Running tests',
      detail: 'Running WebGL fallback and shader compilation checks.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 9_600,
      turn: 2,
      type: 'TEST_FAIL',
      command: 'npm test -- renderer',
      exitCode: 1,
      summary: 'Code broke (2 failed)',
      detail: 'Shader compile failed when running on WebGL1 fallback devices.',
      rawError: 'ShaderCompileError: "#version 300 es" is not supported in WebGL1 fallback context',
      reasoningEffort: 'high',
      tokens: { input: 9_800, output: 1_900 },
      severity: 'danger',
    },
    {
      offsetMs: 11_300,
      turn: 3,
      type: 'ERROR',
      filePath: 'src/shaders/auroraPass.ts',
      summary: 'Hit an error',
      detail: 'TypeScript found a type mismatch in the shader uniform table.',
      rawError: 'error TS2322: Type "WebGLUniformLocation | null" is not assignable to type "WebGLUniformLocation"',
      reasoningEffort: 'high',
      severity: 'danger',
    },
    {
      offsetMs: 12_900,
      turn: 3,
      type: 'PANIC_DELETE',
      filePath: 'src/shaders/auroraPass.ts',
      summary: 'Panic rollback!',
      detail: 'Scrapped the rigid WebGL2-only shader pass to rebuild with clean fallback support.',
      diff: {
        added: 0,
        removed: 54,
        snippet: '- export const AURORA_FRAG = `#version 300 es ...`;',
      },
      reasoningEffort: 'high',
      severity: 'warning',
    },
    {
      offsetMs: 13_800,
      turn: 4,
      type: 'USER_PROMPT',
      promptIndex: 2,
      isFollowUp: true,
      summary: 'Follow-up #2',
      detail: 'Make sure the shader compiles cleanly on WebGL1 fallback devices too.',
      reasoningEffort: 'medium',
      severity: 'info',
    },
    {
      offsetMs: 14_800,
      turn: 4,
      type: 'THINKING',
      summary: 'Deep thinking',
      detail: 'Splitting vertex and fragment emitters into a clean WebGL1/2 compatible shader helper.',
      reasoningEffort: 'high',
      tokens: { input: 11_400, output: 2_300 },
      severity: 'info',
    },
    {
      offsetMs: 16_700,
      turn: 4,
      type: 'FILE_EDIT',
      filePath: 'src/shaders/auroraPass.ts',
      summary: 'Writing code (+52/-4)',
      reasoningEffort: 'medium',
      diff: {
        added: 52,
        removed: 4,
        snippet:
          '+ export function compileAuroraProgram(gl: WebGLRenderingContext) {\n+   const uniformLoc = gl.getUniformLocation(program, "uTime");\n+   if (uniformLoc) gl.uniform1f(uniformLoc, timeSec);\n+ }',
      },
      severity: 'success',
    },
    {
      offsetMs: 18_500,
      turn: 4,
      type: 'FILE_EDIT',
      filePath: 'tests/renderer.test.ts',
      summary: 'Writing code (+19/-2)',
      reasoningEffort: 'low',
      diff: {
        added: 19,
        removed: 2,
        snippet:
          '+ it("renders aurora pass cleanly on WebGL1 fallback", () => {\n+   expect(frame.dropped).toBe(false);\n+ });',
      },
      severity: 'success',
    },
    {
      offsetMs: 20_300,
      turn: 5,
      type: 'COMMAND_RUN',
      command: 'npm test -- renderer',
      summary: 'Running tests',
      detail: 'Verifying WebGL1 and WebGL2 renderer test suites.',
      reasoningEffort: 'low',
      severity: 'info',
    },
    {
      offsetMs: 22_100,
      turn: 5,
      type: 'TEST_PASS',
      command: 'npm test -- renderer',
      exitCode: 0,
      summary: 'Tests passed (18 passed)',
      detail: 'All 18 shader and fallback canvas checks passed.',
      reasoningEffort: 'low',
      severity: 'success',
    },
    {
      offsetMs: 23_000,
      turn: 5,
      type: 'BIG_BUILD_WIN',
      command: 'npm test -- renderer',
      exitCode: 0,
      summary: 'Big build passed!',
      detail: 'Bounced back from the shader rollback with a clean victory!',
      reasoningEffort: 'low',
      severity: 'success',
    },
  ],
});

export const DEMO_MATCHES: readonly MatchReplay[] = [
  DEMO_CLAUDE_CLUTCH,
  DEMO_ANTIGRAVITY_ONESHOT,
  DEMO_DEEPSEEK_OVERHEAT,
  DEMO_CODEX_SPEEDRUN,
  DEMO_MUSE_CREATIVE,
];

export function getDemoMatchById(id: string): MatchReplay | undefined {
  return DEMO_MATCHES.find((m) => m.id === id);
}
