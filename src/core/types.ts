export type AgentMascotId =
  | 'claude'
  | 'antigravity'
  | 'codex'
  | 'deepseek'
  | 'muse'
  | 'cursor'
  | 'generic';

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'max';

export type AgentEventType =
  | 'SESSION_START'
  | 'FILE_READ'
  | 'FILE_EDIT'
  | 'FILE_CREATE'
  | 'FILE_DELETE'
  | 'COMMAND_RUN'
  | 'TEST_PASS'
  | 'TEST_FAIL'
  | 'ERROR'
  | 'THINKING'
  | 'TOKEN_UPDATE'
  | 'HIGHLIGHT'
  | 'SESSION_END'
  | 'SUBAGENT_SPAWN'
  | 'SUBAGENT_WORK'
  | 'SUBAGENT_RETURN'
  | 'MCP_CALL'
  | 'WEB_SEARCH'
  | 'PANIC_DELETE'
  | 'OVERHEAT'
  | 'BIG_BUILD_WIN'
  | 'USER_PROMPT';

export type HighlightBadgeType = 'ONE-SHOT' | 'TOKEN BURN' | 'LOOP DETECTED' | 'CLUTCH';

export type MatchOutcome = 'VICTORY' | 'DEFEAT' | 'ABORTED';

export type MatchSource = 'local' | 'demo' | 'upload';

export type EventSeverity = 'info' | 'success' | 'warning' | 'danger';

export interface DiffPayload {
  added: number;
  removed: number;
  snippet?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface AgentEvent {
  id: string;
  type: AgentEventType;
  timestamp: number;
  offsetMs: number;
  turn: number;
  summary: string;
  detail?: string;
  filePath?: string;
  diff?: DiffPayload;
  command?: string;
  exitCode?: number;
  tokens?: TokenUsage;
  costUsd?: number;
  cumulativeCostUsd?: number;
  cumulativeTokens?: number;
  highlight?: HighlightBadgeType;
  severity?: EventSeverity;
  subagentId?: string;
  subagentRole?: string;
  toolName?: string;
  reasoningEffort?: ReasoningEffort;
  decision?: string;
  rawError?: string;
  promptIndex?: number;
  isFollowUp?: boolean;
  model?: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface HighlightMoment {
  id: string;
  badge: HighlightBadgeType;
  offsetMs: number;
  eventId: string;
  title: string;
  description: string;
  clipStartMs: number;
  clipEndMs: number;
}

export interface MatchStats {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalCostUsd: number;
  turns: number;
  filesTouched: number;
  fileReads: number;
  fileEdits: number;
  fileCreates: number;
  fileDeletes: number;
  commandsRun: number;
  testsPassed: number;
  testsFailed: number;
  errors: number;
  retries: number;
  totalPrompts?: number;
  followUps?: number;
}

export interface MatchReplay {
  id: string;
  title: string;
  agent: string;
  model: string;
  modelsUsed?: string[];
  mascotId: AgentMascotId;
  agentLabel: string;
  cleanModelName: string;
  projectName: string;
  source: MatchSource;
  startedAt: string;
  durationMs: number;
  outcome: MatchOutcome;
  badges: HighlightBadgeType[];
  highlights: HighlightMoment[];
  stats: MatchStats;
  files: string[];
  events: AgentEvent[];
  firstPrompt?: string;
  totalPrompts?: number;
  conversationTitle?: string;
  sanitized?: boolean;
  liveRevision?: string;
  liveUntil?: number;
}

export interface MatchSummary {
  id: string;
  title: string;
  agent: string;
  model: string;
  modelsUsed?: string[];
  mascotId: AgentMascotId;
  agentLabel: string;
  cleanModelName: string;
  projectName: string;
  source: MatchSource;
  startedAt: string;
  durationMs: number;
  outcome: MatchOutcome;
  badges: HighlightBadgeType[];
  stats: MatchStats;
  eventCount: number;
  totalSubagents?: number;
  totalPrompts?: number;
  conversationTitle?: string;
  sanitized?: boolean;
  liveRevision?: string;
  liveUntil?: number;
}

export function toMatchSummary(replay: MatchReplay): MatchSummary {
  const totalSubagents = replay.events.filter((e) => e.type === 'SUBAGENT_SPAWN').length;
  const totalPrompts =
    replay.totalPrompts ??
    replay.stats.totalPrompts ??
    replay.events.filter((e) => e.type === 'USER_PROMPT').length;
  const modelsUsed =
    replay.modelsUsed && replay.modelsUsed.length > 0
      ? replay.modelsUsed
      : replay.model
        ? [replay.model]
        : undefined;
  return {
    id: replay.id,
    title: replay.title,
    agent: replay.agent,
    model: replay.model,
    modelsUsed,
    mascotId: replay.mascotId,
    agentLabel: replay.agentLabel,
    cleanModelName: replay.cleanModelName,
    projectName: replay.projectName,
    source: replay.source,
    startedAt: replay.startedAt,
    durationMs: replay.durationMs,
    outcome: replay.outcome,
    badges: replay.badges,
    stats: replay.stats,
    eventCount: replay.events.length,
    totalSubagents,
    totalPrompts: totalPrompts > 0 ? totalPrompts : undefined,
    conversationTitle: replay.sanitized ? undefined : replay.conversationTitle,
    sanitized: replay.sanitized,
    liveRevision: replay.liveRevision,
    liveUntil: replay.liveUntil,
  };
}
