import type { AgentEvent, HighlightBadgeType, MatchOutcome, MatchStats } from './types.js';

export interface TitleGeneratorInput {
  id: string;
  outcome: MatchOutcome;
  badges: HighlightBadgeType[];
  stats: MatchStats;
  events: AgentEvent[];
  firstPrompt?: string;
}

export interface TitleGeneratorOptions {
  /** When true, guarantees zero private prompt text — pure esports archetype title */
  streamerMode?: boolean;
}

const CALLSIGNS = [
  'ALPHA',
  'APEX',
  'BLITZ',
  'COBALT',
  'DELTA',
  'ECHO',
  'FLARE',
  'HELIX',
  'KINETIC',
  'NOVA',
  'OMEGA',
  'ORBIT',
  'PULSE',
  'QUARTZ',
  'SIGMA',
  'TITAN',
  'VALKYRIE',
  'VECTOR',
  'VORTEX',
  'ZENITH',
] as const;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shortTagFromId(id: string): string {
  const hash = hashString(id || 'match');
  const callsign = CALLSIGNS[hash % CALLSIGNS.length] ?? 'APEX';
  const num = String((hash >>> 5) % 90 + 10);
  return `${callsign}-${num}`;
}

function cleanPromptSnippet(rawPrompt?: string): string | null {
  if (!rawPrompt) return null;

  let text = rawPrompt
    // Remove code fences and inline code
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    // Remove URLs, file paths, emails, secrets
    .replace(/\b(?:https?|wss?|postgres(?:ql)?|mysql|redis|mongodb):\/\/\S+/gi, ' ')
    .replace(/[A-Za-z]:\\[^\s"'`]+/g, ' ')
    .replace(/\/(?:Users|home|var|etc|opt|tmp|src|app)\/[^\s"'`]+/g, ' ')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, ' ')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9._-]{12,})\b/g, ' ')
    // Remove XML/system tags or JSON-like noise
    .replace(/<[^>]+>/g, ' ')
    .replace(/[{}[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Reject noisy stack-trace or error-dump prompts
  if (
    /\b(?:TypeError|SyntaxError|ReferenceError|error TS\d+|at\s+\S+:\d+:\d+|Traceback)\b/i.test(
      text,
    )
  ) {
    return null;
  }

  // Strip conversational lead-in fluff
  text = text
    .replace(
      /^(?:hey|hi|hello|please|pls|can you|could you|would you|help me|i want you to|i need you to|let's|lets)\s+/i,
      '',
    )
    .replace(/^[.,:;!?-]+\s*/, '')
    .trim();

  // Take first sentence/clause
  const sentenceEnd = text.search(/[.!?\n]/);
  if (sentenceEnd > 8) {
    text = text.slice(0, sentenceEnd).trim();
  }

  const words = text.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w));
  if (words.length < 2) {
    return null;
  }

  // Build concise phrase up to 38 chars on word boundaries
  let snippet = '';
  for (const word of words) {
    const candidate = snippet ? `${snippet} ${word}` : word;
    if (candidate.length > 38) break;
    snippet = candidate;
  }

  if (snippet.length < 6) {
    return null;
  }

  return snippet.charAt(0).toUpperCase() + snippet.slice(1);
}

interface MatchArchetype {
  esportsHeadline: string;
  shortSuffix: string;
}

function classifyArchetype(input: TitleGeneratorInput): MatchArchetype {
  const badges = new Set(input.badges);
  const turns = Math.max(1, input.stats.turns);
  const failCount = input.stats.testsFailed + input.stats.errors;
  const totalWrites = input.stats.fileEdits + input.stats.fileCreates;

  let subagentCount = 0;
  let mcpCount = 0;
  let panicCount = 0;
  let overheatCount = 0;
  let bigWinCount = 0;

  for (const ev of input.events) {
    if (ev.type === 'SUBAGENT_SPAWN') subagentCount += 1;
    else if (ev.type === 'MCP_CALL') mcpCount += 1;
    else if (ev.type === 'PANIC_DELETE') panicCount += 1;
    else if (ev.type === 'OVERHEAT') overheatCount += 1;
    else if (ev.type === 'BIG_BUILD_WIN') bigWinCount += 1;
  }

  if (badges.has('LOOP DETECTED')) {
    if (input.outcome === 'VICTORY') {
      return {
        esportsHeadline:
          turns >= 5 ? `${turns}-ROUND LOOP ESCAPE` : 'LOOP ESCAPE SHOWDOWN',
        shortSuffix: 'Loop Escape',
      };
    }
    return {
      esportsHeadline:
        turns >= 5 ? `${turns}-ROUND LOOP NIGHTMARE` : 'INFINITE LOOP NIGHTMARE',
      shortSuffix: 'Loop Nightmare',
    };
  }

  if (badges.has('CLUTCH')) {
    if (panicCount > 0) {
      return {
        esportsHeadline: 'PANIC ROLLBACK SAVE',
        shortSuffix: 'Clutch Save',
      };
    }
    const odds = Math.min(5, Math.max(2, failCount));
    return {
      esportsHeadline: `1V${odds} CLUTCH RECOVERY`,
      shortSuffix: 'Clutch Win',
    };
  }

  if (overheatCount > 0) {
    return {
      esportsHeadline: 'OVERHEAT SHOWDOWN',
      shortSuffix: 'Overheat Run',
    };
  }

  if (subagentCount >= 2) {
    return {
      esportsHeadline: `SUBAGENT SWARM (${subagentCount}X)`,
      shortSuffix: 'Subagent Swarm',
    };
  }

  if (panicCount > 0) {
    return {
      esportsHeadline:
        input.outcome === 'VICTORY' ? 'PANIC ROLLBACK SAVE' : 'PANIC ROLLBACK SCRAMBLE',
      shortSuffix: 'Rollback Recovery',
    };
  }

  if (badges.has('TOKEN BURN')) {
    return {
      esportsHeadline: 'TOKEN BURN BLITZ',
      shortSuffix: 'Heavy Burn',
    };
  }

  if (mcpCount >= 4) {
    return {
      esportsHeadline: `MCP MARATHON (${mcpCount} CALLS)`,
      shortSuffix: 'MCP Run',
    };
  }

  if (badges.has('ONE-SHOT')) {
    return {
      esportsHeadline: 'CLEAN ONE-SHOT',
      shortSuffix: 'One-Shot',
    };
  }

  if (bigWinCount > 0 || totalWrites >= 5) {
    return {
      esportsHeadline: 'HEAVY BUILD GRIND',
      shortSuffix: 'Heavy Build',
    };
  }

  if (input.outcome === 'DEFEAT') {
    return {
      esportsHeadline: 'BUILD WIPEOUT',
      shortSuffix: 'Failed Run',
    };
  }

  if (input.outcome === 'ABORTED') {
    return {
      esportsHeadline: 'QUICK RECON SCOUT',
      shortSuffix: 'Quick Scout',
    };
  }

  if (totalWrites > 0) {
    return {
      esportsHeadline: 'SURGICAL CODE STRIKE',
      shortSuffix: 'Clean Win',
    };
  }

  return {
    esportsHeadline: 'TACTICAL CODE BRIEFING',
    shortSuffix: 'Briefing',
  };
}

/**
 * Generates a bold, deterministic esports match title with zero paid APIs.
 * - `streamerMode: true`: pure game-style title + deterministic match callsign (zero private text).
 * - `streamerMode: false`: combines clean `firstPrompt` summary with match archetype when available.
 */
export function generateMatchTitle(
  input: TitleGeneratorInput,
  options: TitleGeneratorOptions = {},
): string {
  const streamerMode = options.streamerMode ?? true;
  const archetype = classifyArchetype(input);

  if (!streamerMode) {
    const promptSnippet = cleanPromptSnippet(input.firstPrompt);
    if (promptSnippet) {
      return `${promptSnippet} — ${archetype.shortSuffix}`;
    }
  }

  const tag = shortTagFromId(input.id);
  return `${archetype.esportsHeadline} • ${tag}`;
}
