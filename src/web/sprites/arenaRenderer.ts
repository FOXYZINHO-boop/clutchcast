import { getSafeCommandLabel, TEST_VALIDATION_RE } from '../../core/privacy.js';
import type {
  AgentEvent,
  AgentEventType,
  AgentMascotId,
  MatchReplay,
  ReasoningEffort,
} from '../../core/types.js';
import { drawMascotGroundShadow, drawMascotSprite, getMascotPalette } from './mascots.js';
import type {
  ArenaMascotState,
  ArenaSubagentState,
  ArenaTelemetry,
  ArenaToolSpriteKind,
  MascotEyeExpression,
  MascotMood,
  MascotPose,
  RenderArenaFrameParams,
} from './types.js';

const WEB_MCP_TOOL_RE =
  /^(mcp__|mcp_)|\b(web_?search|web_?fetch|google_web_search|fetch_?url|search_web|fetch)\b/i;
const READ_SEARCH_TOOL_RE =
  /\b(read|read_file|view_file|grep|grep_search|glob|find_by_name|search|find|ripgrep|rg|list_dir|ls|cat)\b/i;
const EDIT_CREATE_TOOL_RE =
  /\b(edit|write|write_file|write_to_file|apply_?patch|replace|multi_replace|create_file|insert)\b/i;
const TERMINAL_BUILD_TOOL_RE =
  /\b(bash|shell|terminal|command|exec|run_command|run_shell|local_shell|build)\b/i;

/**
 * Pure deterministic tool/action -> Arena sprite category mapper.
 * Keeps solo Replay, 1v1 Battle, and 16:9 / 9:16 video exports visually consistent
 * and directly unit-testable across all supported coding agents.
 */
export function resolveToolSpriteCategory(
  event:
    | (Pick<AgentEvent, 'type'> &
        Partial<
          Pick<
            AgentEvent,
            'toolName' | 'command' | 'summary' | 'highlight' | 'isFollowUp' | 'promptIndex'
          >
        >)
    | undefined
    | null,
): ArenaToolSpriteKind {
  if (!event) return 'idle';

  switch (event.type) {
    case 'USER_PROMPT':
      return 'follow_up_prompt';
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
    case 'SUBAGENT_RETURN':
      return 'subagent';
    case 'PANIC_DELETE':
      return 'panic_delete';
    case 'OVERHEAT':
      return 'overheat';
    case 'FILE_DELETE':
      return 'delete';
    case 'THINKING':
      return 'reasoning';
    case 'TEST_PASS':
    case 'TEST_FAIL':
    case 'BIG_BUILD_WIN':
    case 'ERROR':
      return 'test_validation';
    case 'MCP_CALL':
    case 'WEB_SEARCH':
      return 'web_mcp';
    case 'FILE_EDIT':
    case 'FILE_CREATE':
      return 'edit_create';
    case 'FILE_READ':
      return 'read_search';
    case 'COMMAND_RUN': {
      const commandLabel = getSafeCommandLabel({ ...event, summary: event.summary ?? '' });
      if (commandLabel === 'Test command') return 'test_validation';
      if (commandLabel === 'Search command') return 'read_search';
      return 'terminal_build';
    }
    case 'HIGHLIGHT':
      return 'highlight';
    case 'SESSION_END':
      return 'celebrate';
    case 'SESSION_START':
    case 'TOKEN_UPDATE':
    default: {
      const tool = event.toolName ?? '';
      if (!tool) return 'idle';
      if (WEB_MCP_TOOL_RE.test(tool)) return 'web_mcp';
      if (TEST_VALIDATION_RE.test(tool)) return 'test_validation';
      if (EDIT_CREATE_TOOL_RE.test(tool)) return 'edit_create';
      if (READ_SEARCH_TOOL_RE.test(tool)) return 'read_search';
      if (TERMINAL_BUILD_TOOL_RE.test(tool)) return 'terminal_build';
      if (/think|reason/i.test(tool)) return 'reasoning';
      return 'idle';
    }
  }
}

const SAFE_ROLE_TAGS = ['SEARCH', 'EXPLORE', 'TEST', 'CODE', 'BUILD', 'DEBUG', 'REVIEW', 'PLAN'];

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function easeOutCubic(t: number): number {
  const k = clamp(t, 0, 1);
  return 1 - (1 - k) * (1 - k) * (1 - k);
}

/** Deterministic pseudo-random in [0, 1) from integer seed for scrub-safe particles. */
function hash01(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function sanitizeRoleTag(raw?: string): string {
  if (!raw) return 'HELPER';
  const upper = raw.toUpperCase();
  for (const tag of SAFE_ROLE_TAGS) {
    if (upper.includes(tag)) return tag;
  }
  return 'HELPER';
}

function sanitizeToolBadge(raw: string | undefined, streamerMode: boolean): string {
  if (!raw) return 'MCP TOOL';
  const cleaned = raw
    .replace(/^mcp__[^_]+__/i, '')
    .replace(/^mcp[_:-]/i, '')
    .replace(/[^a-zA-Z0-9 _-]/g, ' ')
    .trim()
    .toUpperCase();

  if (!cleaned || /HTTP|WWW|TOKEN|SECRET|KEY|PASS|AUTH|PRIVATE/i.test(cleaned)) {
    return 'MCP TOOL';
  }
  if (streamerMode) {
    if (/GIT|PR|ISSUE|REPO/.test(cleaned)) return 'GIT TOOL';
    if (/SQL|DB|DATA|QUERY/.test(cleaned)) return 'DB TOOL';
    if (/DOC|WIKI|SPEC|READ/.test(cleaned)) return 'DOCS';
    if (/WEB|HTTP|FETCH|API/.test(cleaned)) return 'API TOOL';
    if (/TEST|SPEC|LINT/.test(cleaned)) return 'TEST TOOL';
    return 'MCP TOOL';
  }
  return cleaned.length > 10 ? `${cleaned.slice(0, 9)}…` : cleaned;
}

function safeStationLabel(filePath: string, index: number, streamerMode: boolean): string {
  const fallback = `MOD 0${index + 1}`;
  if (streamerMode) return fallback;
  const normalized = filePath.replace(/\\/g, '/');
  if (/https?:\/\/|@|secret|token|\.env|cred|private|password/i.test(normalized)) {
    return fallback;
  }
  const base = normalized.split('/').pop() ?? '';
  const clean = base.replace(/[^a-zA-Z0-9._-]/g, '');
  if (!clean) return fallback;
  return clean.length > 10 ? `${clean.slice(0, 9)}…` : clean;
}

function resolveMascotId(replay: MatchReplay): AgentMascotId {
  if (replay.mascotId) return replay.mascotId;
  const combined = `${replay.agent} ${replay.model}`.toLowerCase();
  if (combined.includes('antigravity') || combined.includes('gemini')) return 'antigravity';
  if (combined.includes('deepseek')) return 'deepseek';
  if (combined.includes('codex') || combined.includes('openai')) return 'codex';
  if (combined.includes('muse')) return 'muse';
  if (combined.includes('cursor')) return 'cursor';
  if (combined.includes('claude') || combined.includes('anthropic')) return 'claude';
  return 'generic';
}

function stateFromEvent(ev: AgentEvent, replay: MatchReplay): ArenaMascotState {
  if (ev.type === 'HIGHLIGHT') {
    switch (ev.highlight) {
      case 'CLUTCH':
        return 'CLUTCH';
      case 'ONE-SHOT':
        return 'ONE_SHOT';
      case 'TOKEN BURN':
        return 'TOKEN_BURN';
      case 'LOOP DETECTED':
        return 'LOOP_DETECTED';
      default:
        return 'CLUTCH';
    }
  }
  switch (ev.type) {
    case 'SESSION_START':
      return 'SESSION_START';
    case 'USER_PROMPT':
      return 'USER_PROMPT';
    case 'FILE_READ':
      return 'FILE_READ';
    case 'THINKING':
      return 'THINKING';
    case 'FILE_EDIT':
      return 'FILE_EDIT';
    case 'FILE_CREATE':
      return 'FILE_CREATE';
    case 'FILE_DELETE':
      return 'FILE_DELETE';
    case 'PANIC_DELETE':
      return 'PANIC_DELETE';
    case 'MCP_CALL':
      return 'MCP_CALL';
    case 'WEB_SEARCH':
      return 'WEB_SEARCH';
    case 'COMMAND_RUN':
      return 'COMMAND_RUN';
    case 'TEST_PASS':
      return 'TEST_PASS';
    case 'BIG_BUILD_WIN':
      return 'BIG_BUILD_WIN';
    case 'TEST_FAIL':
      return 'TEST_FAIL';
    case 'ERROR':
      return 'ERROR';
    case 'OVERHEAT':
      return 'OVERHEAT';
    case 'SUBAGENT_SPAWN':
      return 'SUBAGENT_SPAWN';
    case 'SUBAGENT_WORK':
      return 'SUBAGENT_WORK';
    case 'SUBAGENT_RETURN':
      return 'SUBAGENT_RETURN';
    case 'SESSION_END':
      return replay.outcome === 'VICTORY' ? 'SESSION_END_VICTORY' : 'SESSION_END_DEFEAT';
    case 'TOKEN_UPDATE':
    default:
      return 'IDLE';
  }
}

function speechForState(
  state: ArenaMascotState,
  ev?: AgentEvent,
  toolCategory?: ArenaToolSpriteKind,
): string | undefined {
  switch (state) {
    case 'SESSION_START':
      return 'Ready!';
    case 'USER_PROMPT': {
      const isFollowUp = Boolean(ev?.isFollowUp || (ev?.promptIndex ?? 0) >= 2);
      return isFollowUp ? 'New order!' : 'Ready!';
    }
    case 'FILE_READ':
      return 'Checking...';
    case 'THINKING':
      return 'Thinking...';
    case 'FILE_EDIT':
    case 'FILE_CREATE':
      return 'Coding!';
    case 'FILE_DELETE':
      return 'Cleaning up';
    case 'PANIC_DELETE':
      return 'Undo! Undo!';
    case 'MCP_CALL':
      return 'Using tool!';
    case 'WEB_SEARCH':
      return 'Searching web...';
    case 'COMMAND_RUN':
      return toolCategory === 'test_validation' ? 'Testing...' : 'Running...';
    case 'TEST_PASS':
      return 'Nice!';
    case 'BIG_BUILD_WIN':
      return 'MASSIVE BUILD!';
    case 'TEST_FAIL':
    case 'ERROR':
      return 'Ouch!';
    case 'OVERHEAT':
      return 'Overheating!';
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
      return 'Calling backup!';
    case 'SUBAGENT_RETURN':
      return 'Got it!';
    case 'LOOP_DETECTED':
      return 'Stuck...';
    case 'TOKEN_BURN':
      return 'So expensive!';
    case 'CLUTCH':
      return 'CLUTCH!';
    case 'ONE_SHOT':
      return 'Easy!';
    case 'SESSION_END_VICTORY':
      return 'GG!';
    case 'SESSION_END_DEFEAT':
      return 'Game over';
    case 'IDLE':
    case 'MOVING':
    default:
      return undefined;
  }
}

function moodForState(state: ArenaMascotState, health: number): MascotMood {
  switch (state) {
    case 'BIG_BUILD_WIN':
    case 'CLUTCH':
    case 'SESSION_END_VICTORY':
      return 'victory';
    case 'TEST_PASS':
    case 'SESSION_START':
    case 'USER_PROMPT':
      return 'happy';
    case 'ONE_SHOT':
      return 'cool';
    case 'TEST_FAIL':
    case 'ERROR':
    case 'PANIC_DELETE':
    case 'OVERHEAT':
    case 'LOOP_DETECTED':
    case 'TOKEN_BURN':
      return 'stressed';
    case 'SESSION_END_DEFEAT':
      return 'defeat';
    case 'FILE_EDIT':
    case 'FILE_CREATE':
    case 'THINKING':
    case 'COMMAND_RUN':
    case 'MCP_CALL':
    case 'WEB_SEARCH':
      return health < 40 ? 'stressed' : 'focused';
    default:
      return health < 35 ? 'stressed' : 'neutral';
  }
}

/**
 * Pure deterministic telemetry aggregator shared between FighterCard, Minimap, Live Arena,
 * and 16:9 / 9:16 Video Clip Exporters.
 */
export function computeArenaTelemetry(
  replay: MatchReplay,
  visibleEvents: AgentEvent[],
  currentTimeMs: number,
): ArenaTelemetry {
  let health = 100;
  let effort: ReasoningEffort = 'low';
  let recentFails = 0;
  let activeFilePath: string | undefined;
  let latestVisualEvent: AgentEvent | undefined;
  let prevVisualEvent: AgentEvent | undefined;

  interface TrackedSub {
    id: string;
    role: string;
    filePath?: string;
    spawnMs: number;
    returnMs?: number;
  }
  const subagentMap = new Map<string, TrackedSub>();

  for (let i = 0; i < visibleEvents.length; i += 1) {
    const ev = visibleEvents[i];
    if (!ev) continue;

    const isSubagentEvent =
      ev.type === 'SUBAGENT_SPAWN' ||
      ev.type === 'SUBAGENT_WORK' ||
      ev.type === 'SUBAGENT_RETURN';

    if (ev.filePath && !isSubagentEvent) {
      activeFilePath = ev.filePath;
    }

    if (ev.type !== 'TOKEN_UPDATE') {
      prevVisualEvent = latestVisualEvent;
      latestVisualEvent = ev;
    }

    // Per-turn dynamic effort progression (reflects each event's reasoningEffort directly
    // and cools down cleanly on calm turns rather than permanently latching at MAX)
    if (ev.reasoningEffort) {
      effort = ev.reasoningEffort;
    } else if (ev.type !== 'TOKEN_UPDATE') {
      switch (ev.type) {
        case 'OVERHEAT':
        case 'PANIC_DELETE':
          effort = 'max';
          break;
        case 'HIGHLIGHT':
          if (ev.highlight === 'LOOP DETECTED' || ev.highlight === 'TOKEN BURN') {
            effort = 'max';
          } else if (ev.highlight === 'CLUTCH') {
            effort = 'high';
          } else if (ev.highlight === 'ONE-SHOT') {
            effort = 'low';
          }
          break;
        case 'TEST_FAIL':
        case 'ERROR':
          effort = recentFails >= 1 ? 'max' : 'high';
          break;
        case 'BIG_BUILD_WIN':
        case 'SUBAGENT_SPAWN':
          effort = 'high';
          break;
        case 'THINKING':
        case 'FILE_EDIT':
        case 'FILE_CREATE':
        case 'COMMAND_RUN':
        case 'MCP_CALL':
        case 'WEB_SEARCH':
        case 'SUBAGENT_WORK':
          effort = recentFails >= 2 ? 'high' : 'medium';
          break;
        case 'FILE_READ':
        case 'FILE_DELETE':
        case 'SUBAGENT_RETURN':
        case 'SESSION_START':
        case 'SESSION_END':
        default:
          effort = 'low';
          break;
      }
    }

    // Health progression (drops clearly to ~15-20% under crisis, recovers cleanly on wins)
    switch (ev.type) {
      case 'TEST_FAIL':
        recentFails += 1;
        health = Math.max(15, health - 20);
        break;
      case 'ERROR':
        recentFails += 1;
        health = Math.max(15, health - 18);
        break;
      case 'PANIC_DELETE':
        recentFails += 1;
        health = Math.max(16, health - 22);
        break;
      case 'OVERHEAT':
        recentFails += 1;
        health = Math.max(16, health - 18);
        break;
      case 'HIGHLIGHT':
        if (ev.highlight === 'LOOP DETECTED') {
          recentFails += 1;
          health = Math.max(15, health - 20);
        } else if (ev.highlight === 'TOKEN BURN') {
          health = Math.max(18, health - 12);
        } else if (ev.highlight === 'CLUTCH') {
          recentFails = 0;
          health = Math.min(100, Math.max(health + 42, 94));
        } else if (ev.highlight === 'ONE-SHOT') {
          recentFails = 0;
          health = 100;
        }
        break;
      case 'TEST_PASS':
        recentFails = 0;
        health = Math.min(100, health + 28);
        break;
      case 'BIG_BUILD_WIN':
        recentFails = 0;
        health = Math.min(100, Math.max(health + 45, 92));
        break;
      case 'FILE_EDIT':
      case 'FILE_CREATE':
        if (recentFails > 0) recentFails = Math.max(0, recentFails - 1);
        if (health < 92) {
          health = Math.min(96, health + 3);
        }
        break;
      case 'FILE_READ':
        if (recentFails > 0) recentFails = Math.max(0, recentFails - 1);
        break;
      case 'SESSION_END':
        recentFails = 0;
        if (replay.outcome === 'VICTORY') {
          health = Math.max(health, 94);
        } else if (replay.outcome === 'DEFEAT') {
          health = Math.min(health, 18);
        } else {
          health = Math.min(health, 28);
        }
        break;
      default:
        break;
    }

    // Subagent lifecycle
    if (ev.type === 'SUBAGENT_SPAWN') {
      const subId = ev.subagentId ?? `sub-${i}`;
      subagentMap.set(subId, {
        id: subId,
        role: sanitizeRoleTag(ev.subagentRole),
        filePath: ev.filePath,
        spawnMs: ev.offsetMs,
      });
    } else if (ev.type === 'SUBAGENT_WORK') {
      const subId = ev.subagentId ?? Array.from(subagentMap.keys()).pop() ?? `sub-${i}`;
      const existing = subagentMap.get(subId);
      if (existing) {
        if (ev.filePath) existing.filePath = ev.filePath;
        if (ev.subagentRole) existing.role = sanitizeRoleTag(ev.subagentRole);
      } else {
        subagentMap.set(subId, {
          id: subId,
          role: sanitizeRoleTag(ev.subagentRole),
          filePath: ev.filePath,
          spawnMs: ev.offsetMs - 500,
        });
      }
    } else if (ev.type === 'SUBAGENT_RETURN') {
      const targetId = ev.subagentId;
      if (targetId && subagentMap.has(targetId)) {
        const sub = subagentMap.get(targetId);
        if (sub && sub.returnMs === undefined) {
          sub.returnMs = ev.offsetMs;
        }
      } else {
        // Mark the oldest non-returning subagent as returning
        for (const sub of subagentMap.values()) {
          if (sub.returnMs === undefined) {
            sub.returnMs = ev.offsetMs;
            break;
          }
        }
      }
    } else if (ev.type === 'SESSION_END') {
      for (const sub of subagentMap.values()) {
        if (sub.returnMs === undefined) {
          sub.returnMs = ev.offsetMs;
        }
      }
    }
  }

  // Build activeSubagents array with live animation progress
  const activeSubagents: ArenaSubagentState[] = [];
  for (const sub of subagentMap.values()) {
    if (sub.returnMs !== undefined) {
      const retAge = Math.max(0, currentTimeMs - sub.returnMs);
      const retProgress = clamp(retAge / 850, 0, 1);
      if (retProgress < 1) {
        activeSubagents.push({
          id: sub.id,
          role: sub.role,
          filePath: sub.filePath,
          state: 'returning',
          progress: retProgress,
        });
      }
    } else {
      const spawnAge = Math.max(0, currentTimeMs - sub.spawnMs);
      if (spawnAge < 650) {
        activeSubagents.push({
          id: sub.id,
          role: sub.role,
          filePath: sub.filePath,
          state: 'spawning',
          progress: clamp(spawnAge / 650, 0, 1),
        });
      } else {
        activeSubagents.push({
          id: sub.id,
          role: sub.role,
          filePath: sub.filePath,
          state: 'working',
          progress: 1,
        });
      }
    }
  }

  // Determine current mascot state
  let mascotState: ArenaMascotState = 'IDLE';
  if (latestVisualEvent) {
    const ageMs = Math.max(0, currentTimeMs - latestVisualEvent.offsetMs);
    const baseState = stateFromEvent(latestVisualEvent, replay);
    const movedFile =
      Boolean(latestVisualEvent.filePath) &&
      Boolean(prevVisualEvent?.filePath) &&
      latestVisualEvent.filePath !== prevVisualEvent?.filePath;

    if (
      movedFile &&
      ageMs < 320 &&
      (baseState === 'FILE_READ' ||
        baseState === 'FILE_EDIT' ||
        baseState === 'FILE_CREATE' ||
        baseState === 'FILE_DELETE')
    ) {
      mascotState = 'MOVING';
    } else if (
      ageMs > 4200 &&
      baseState !== 'SESSION_END_VICTORY' &&
      baseState !== 'SESSION_END_DEFEAT' &&
      baseState !== 'THINKING' &&
      baseState !== 'COMMAND_RUN'
    ) {
      mascotState = 'IDLE';
      if (ageMs > 5200) {
        effort = 'low';
      }
    } else {
      mascotState = baseState;
    }
  }

  // Determine active banner & screen shake intensity (brief punchy window on impact events)
  let shakeIntensity = 0;
  let bannerText: string | undefined;
  let bannerTone: ArenaTelemetry['bannerTone'];
  if (latestVisualEvent) {
    const ageMs = Math.max(0, currentTimeMs - latestVisualEvent.offsetMs);
    if (
      ageMs < 750 &&
      (mascotState === 'TEST_FAIL' ||
        mascotState === 'ERROR' ||
        mascotState === 'PANIC_DELETE' ||
        mascotState === 'TOKEN_BURN')
    ) {
      shakeIntensity = clamp(1 - ageMs / 750, 0, 1);
    } else if (mascotState === 'OVERHEAT' && ageMs < 1800) {
      shakeIntensity = 0.45;
    }

    if (ageMs < 2400) {
      if (mascotState === 'CLUTCH') {
        bannerText = 'CLUTCH SAVE!';
        bannerTone = 'gold';
      } else if (mascotState === 'BIG_BUILD_WIN') {
        bannerText = 'MASSIVE BUILD!';
        bannerTone = 'emerald';
      } else if (mascotState === 'ONE_SHOT') {
        bannerText = 'ONE-SHOT!';
        bannerTone = 'cyan';
      } else if (mascotState === 'TOKEN_BURN') {
        bannerText = 'TOKEN BURN!';
        bannerTone = 'amber';
      } else if (mascotState === 'LOOP_DETECTED') {
        bannerText = 'LOOP DETECTED!';
        bannerTone = 'amber';
      } else if (mascotState === 'PANIC_DELETE') {
        bannerText = 'PANIC ROLLBACK!';
        bannerTone = 'crimson';
      } else if (mascotState === 'OVERHEAT') {
        bannerText = 'OVERHEATING!';
        bannerTone = 'crimson';
      } else if (mascotState === 'USER_PROMPT') {
        const promptNum = latestVisualEvent.promptIndex ?? (latestVisualEvent.isFollowUp ? 2 : 1);
        if (latestVisualEvent.isFollowUp || promptNum >= 2) {
          bannerText = `FOLLOW-UP #${promptNum}`;
          bannerTone = 'cyan';
        }
      }
    }
  }

  const toolCategory = resolveToolSpriteCategory(latestVisualEvent);

  return {
    effort,
    health: Math.round(clamp(health, 0, 100)),
    activeSubagents,
    activeFilePath,
    mascotState,
    toolCategory,
    speechBubble: speechForState(mascotState, latestVisualEvent, toolCategory),
    mood: moodForState(mascotState, health),
    toolBadge: latestVisualEvent?.toolName,
    diffAdded: latestVisualEvent?.diff?.added,
    diffRemoved: latestVisualEvent?.diff?.removed,
    shakeIntensity,
    bannerText,
    bannerTone,
  };
}

/* -------------------------------------------------------------------------- */
/*  Pixel-art drawing primitives for arena props, particles & speech bubbles  */
/* -------------------------------------------------------------------------- */

interface StationBlock {
  filePath: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  status: 'idle' | 'read' | 'edit' | 'error' | 'deleted';
}

function drawPixelRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
}

function drawPixelStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  px: number,
  color: string,
): void {
  const s = Math.max(1, Math.round(px));
  const ix = Math.round(cx);
  const iy = Math.round(cy);
  ctx.fillStyle = color;
  ctx.fillRect(ix - s, iy, s * 3, s);
  ctx.fillRect(ix, iy - s, s, s * 3);
}

function drawPixelGear(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  angle: number,
  px: number,
  color: string,
): void {
  const s = Math.max(1, Math.round(px));
  const teeth = 6;
  for (let i = 0; i < teeth; i += 1) {
    const a = angle + (i * Math.PI * 2) / teeth;
    const tx = cx + Math.cos(a) * radius;
    const ty = cy + Math.sin(a) * radius;
    drawPixelRect(ctx, tx - s / 2, ty - s / 2, s * 1.4, s * 1.4, color);
  }
  drawPixelRect(ctx, cx - radius * 0.55, cy - radius * 0.55, radius * 1.1, radius * 1.1, color);
  drawPixelRect(ctx, cx - s * 0.6, cy - s * 0.6, s * 1.2, s * 1.2, '#0B1020');
}

function drawPixelTrophy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  px: number,
  glowPhase: number,
): void {
  const s = Math.max(2, Math.round(px));
  const x = Math.round(cx - 5 * s);
  const y = Math.round(cy - 6 * s);

  const grid = [
    '..GGGGGG..',
    'G.GWWWWG.G',
    'G.GGGGGG.G',
    '.GGGGGGGG.',
    '..GGGGGG..',
    '...GDDG...',
    '....GG....',
    '....GG....',
    '..GGGGGG..',
    '.DDDDDDDD.',
  ];

  // Warm radial pixel halo
  ctx.save();
  ctx.globalAlpha = 0.22 + Math.sin(glowPhase * 4) * 0.08;
  drawPixelRect(ctx, cx - 7 * s, cy - 7 * s, 14 * s, 12 * s, '#FBBF24');
  ctx.restore();

  for (let r = 0; r < grid.length; r += 1) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < row.length; c += 1) {
      const ch = row[c];
      if (!ch || ch === '.') continue;
      const color = ch === 'W' ? '#FEF3C7' : ch === 'D' ? '#B45309' : '#FBBF24';
      drawPixelRect(ctx, x + c * s, y + r * s, s, s, color);
    }
  }

  // Twinkling corner glints
  if (Math.floor(glowPhase * 5) % 2 === 0) {
    drawPixelStar(ctx, cx - 6 * s, cy - 5 * s, Math.max(1, s * 0.7), '#FEF3C7');
    drawPixelStar(ctx, cx + 6 * s, cy - 3 * s, Math.max(1, s * 0.7), '#FDE68A');
  }
}

function drawPixelFirework(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  progress: number,
  px: number,
  colors: [string, string, string],
  seed: number,
): void {
  if (progress <= 0 || progress >= 1) return;
  const s = Math.max(2, Math.round(px));
  const sparks = 14;
  const maxR = s * 16;

  ctx.save();
  for (let i = 0; i < sparks; i += 1) {
    const angle = (i / sparks) * Math.PI * 2 + hash01(seed + i) * 0.35;
    const speed = 0.65 + hash01(seed + i * 7) * 0.55;
    const dist = easeOutCubic(progress) * maxR * speed;
    const gravity = progress * progress * s * 10;
    const fx = cx + Math.cos(angle) * dist;
    const fy = cy + Math.sin(angle) * dist + gravity;
    const alpha = clamp(1 - progress * 1.05, 0, 1);
    ctx.globalAlpha = alpha;
    const color = colors[i % colors.length] ?? '#FBBF24';
    drawPixelRect(ctx, fx, fy, s, s, color);
    // Faint pixel trail behind each spark
    if (progress > 0.08) {
      ctx.globalAlpha = alpha * 0.45;
      const tx = cx + Math.cos(angle) * dist * 0.82;
      const ty = cy + Math.sin(angle) * dist * 0.82 + gravity * 0.72;
      drawPixelRect(ctx, tx, ty, s, s, '#FFFFFF');
    }
  }
  ctx.restore();
}

function drawPixelSpeechBubble(
  ctx: CanvasRenderingContext2D,
  text: string,
  anchorX: number,
  anchorTopY: number,
  canvasWidth: number,
  accentColor: string,
  compact: boolean,
  minTopY = 10,
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  const fontSize = compact ? 10 : 12;
  ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
  const textWidth = Math.ceil(ctx.measureText(text).width);
  const padX = compact ? 8 : 11;
  const padY = compact ? 5 : 6;
  const boxW = textWidth + padX * 2;
  const boxH = fontSize + padY * 2;

  const bx = Math.round(clamp(anchorX - boxW / 2, 10, canvasWidth - boxW - 10));
  const by = Math.round(Math.max(minTopY, anchorTopY - boxH - 12));

  // Pixelated drop shadow
  drawPixelRect(ctx, bx + 2, by + 2, boxW, boxH, 'rgba(3, 6, 12, 0.75)');

  // Stepped pixel border box (cut corners for authentic retro pixel speech bubble)
  drawPixelRect(ctx, bx + 2, by, boxW - 4, boxH, '#0F172A');
  drawPixelRect(ctx, bx, by + 2, boxW, boxH - 4, '#0F172A');

  // Crisp colored pixel outline
  drawPixelRect(ctx, bx + 2, by, boxW - 4, 2, accentColor);
  drawPixelRect(ctx, bx + 2, by + boxH - 2, boxW - 4, 2, accentColor);
  drawPixelRect(ctx, bx, by + 2, 2, boxH - 4, accentColor);
  drawPixelRect(ctx, bx + boxW - 2, by + 2, 2, boxH - 4, accentColor);

  // Pointer tail cleanly aimed at mascot head without covering face
  const tailX = Math.round(clamp(anchorX, bx + 10, bx + boxW - 10));
  drawPixelRect(ctx, tailX - 4, by + boxH - 2, 8, 2, '#0F172A');
  drawPixelRect(ctx, tailX - 4, by + boxH, 8, 2, accentColor);
  drawPixelRect(ctx, tailX - 2, by + boxH, 4, 2, '#0F172A');
  drawPixelRect(ctx, tailX - 2, by + boxH + 2, 4, 3, accentColor);
  drawPixelRect(ctx, tailX - 1, by + boxH + 5, 2, 2, accentColor);

  // Crisp centered speech text
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, Math.round(bx + boxW / 2), Math.round(by + boxH / 2 + 0.5));
  ctx.restore();
}

function drawArenaBanner(
  ctx: CanvasRenderingContext2D,
  text: string,
  tone: NonNullable<ArenaTelemetry['bannerTone']>,
  width: number,
  compact: boolean,
): void {
  const palette: Record<
    NonNullable<ArenaTelemetry['bannerTone']>,
    { bg: string; border: string; text: string }
  > = {
    gold: { bg: 'rgba(245, 158, 11, 0.2)', border: '#FBBF24', text: '#FEF3C7' },
    emerald: { bg: 'rgba(16, 185, 129, 0.2)', border: '#10B981', text: '#D1FAE5' },
    crimson: { bg: 'rgba(255, 59, 92, 0.22)', border: '#FF3B5C', text: '#FFE4E6' },
    amber: { bg: 'rgba(245, 158, 11, 0.22)', border: '#F59E0B', text: '#FEF3C7' },
    cyan: { bg: 'rgba(0, 240, 255, 0.18)', border: '#00F0FF', text: '#ECFEFF' },
  };
  const colors = palette[tone];

  ctx.save();
  const fontSize = compact ? 11 : 14;
  ctx.font = `800 ${fontSize}px "Chakra Petch", "JetBrains Mono", sans-serif`;
  const textW = Math.ceil(ctx.measureText(text).width);
  const w = textW + (compact ? 26 : 38);
  const h = compact ? 22 : 28;
  const x = Math.round(width / 2 - w / 2);
  const y = compact ? 8 : 12;

  // Sleek chamfered esports banner
  ctx.beginPath();
  ctx.moveTo(x + 8, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - 8, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fillStyle = '#090D16';
  ctx.fill();
  ctx.fillStyle = colors.bg;
  ctx.fill();
  ctx.strokeStyle = colors.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = colors.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, Math.round(width / 2), Math.round(y + h / 2 + 0.5));
  ctx.restore();
}

function drawFileStationBlock(
  ctx: CanvasRenderingContext2D,
  station: StationBlock,
  isActive: boolean,
  mascotState: ArenaMascotState,
  nowMs: number,
  px: number,
): void {
  const { x, y, w, h, status, label } = station;
  const s = Math.max(2, Math.round(px * 0.7));

  let trim = '#334155';
  let topFace = '#1E293B';
  const frontFace = '#0F172A';
  if (status === 'edit') {
    trim = '#10B981';
    topFace = '#134E4A';
  } else if (status === 'read') {
    trim = '#00F0FF';
    topFace = '#164E63';
  } else if (status === 'error') {
    trim = '#FF3B5C';
    topFace = '#4C0519';
  } else if (status === 'deleted') {
    trim = '#F59E0B';
    topFace = '#451A03';
  }

  ctx.save();
  // Soft ground shadow beneath block
  drawPixelRect(ctx, x - 3, y + h - 2, w + 6, 5, 'rgba(2, 6, 14, 0.72)');

  // Dissolve flicker on FILE_DELETE / PANIC_DELETE
  if (isActive && (mascotState === 'FILE_DELETE' || mascotState === 'PANIC_DELETE')) {
    ctx.globalAlpha = 0.65 + Math.sin(nowMs * 0.025) * 0.25;
  }

  // Isometric-style crisp pixel workstation block
  const topH = Math.max(8, Math.round(h * 0.36));
  drawPixelRect(ctx, x, y, w, topH, topFace);
  drawPixelRect(ctx, x, y + topH, w, h - topH, frontFace);

  // Crisp pixel rim border
  drawPixelRect(ctx, x, y, w, 2, isActive ? '#F8FAFC' : trim);
  drawPixelRect(ctx, x, y + topH, w, 2, trim);
  drawPixelRect(ctx, x, y, 2, h, trim);
  drawPixelRect(ctx, x + w - 2, y, 2, h, trim);
  drawPixelRect(ctx, x, y + h - 2, w, 2, '#1E293B');

  // Tiny glowing pixel code bars on front face
  const barY = y + topH + 5;
  drawPixelRect(ctx, x + 5, barY, Math.min(w - 14, 16), 2, trim);
  drawPixelRect(ctx, x + 5, barY + 4, Math.min(w - 18, 11), 2, '#475569');

  // Cyan scanline sweeping across block during FILE_READ
  if (isActive && mascotState === 'FILE_READ') {
    const scanPhase = ((nowMs % 700) / 700);
    const scanY = y + scanPhase * h;
    drawPixelRect(ctx, x - 2, scanY, w + 4, 2, '#00F0FF');
    ctx.globalAlpha = 0.22;
    drawPixelRect(ctx, x, y, w, h, '#00F0FF');
    ctx.globalAlpha = 1;
  }

  // Red pixel bug leaping out of file block on TEST_FAIL / ERROR!
  if (isActive && (mascotState === 'TEST_FAIL' || mascotState === 'ERROR')) {
    const bugBounce = Math.abs(Math.sin(nowMs * 0.012)) * 16;
    const bx = Math.round(x + w / 2 - 4 * s);
    const by = Math.round(y - 10 - bugBounce);
    // Cute angry red pixel bug
    drawPixelRect(ctx, bx + s, by, s * 4, s * 3, '#FF3B5C');
    drawPixelRect(ctx, bx + s * 2, by + s, s, s, '#FEF08A');
    drawPixelRect(ctx, bx + s * 4, by + s, s, s, '#FEF08A');
    // Legs + antennae
    drawPixelRect(ctx, bx, by + s, s, s, '#FB7185');
    drawPixelRect(ctx, bx + s * 5, by + s, s, s, '#FB7185');
    drawPixelRect(ctx, bx + s, by - s, s, s, '#FF3B5C');
    drawPixelRect(ctx, bx + s * 4, by - s, s, s, '#FF3B5C');
  }

  // Crisp privacy-safe label underneath block
  ctx.fillStyle = isActive ? '#F8FAFC' : '#7C8DA6';
  ctx.font = `${isActive ? '700' : '600'} 9px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.fillText(label, Math.round(x + w / 2), Math.round(y + h + 11));
  ctx.restore();
}

function drawCommandConsole(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  active: boolean,
  status: 'idle' | 'running' | 'pass' | 'fail',
  nowMs: number,
  px: number,
): void {
  const s = Math.max(2, Math.round(px * 0.75));
  const w = 14 * s;
  const h = 11 * s;
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h);

  ctx.save();
  // Shadow
  drawPixelRect(ctx, x - 2, y + h - 2, w + 4, 4, 'rgba(2, 6, 14, 0.7)');

  // Console chassis
  drawPixelRect(ctx, x, y, w, h, '#1E293B');
  drawPixelRect(ctx, x + s, y + s, w - s * 2, Math.round(h * 0.52), '#090D16');

  const screenAccent =
    status === 'pass'
      ? '#10B981'
      : status === 'fail'
        ? '#FF3B5C'
        : active || status === 'running'
          ? '#00F0FF'
          : '#475569';

  // Border + glowing screen bars
  drawPixelRect(ctx, x, y, w, 2, active ? '#00F0FF' : '#334155');
  drawPixelRect(ctx, x, y + h - 2, w, 2, '#0F172A');

  const barProgress = active ? ((nowMs % 900) / 900) : 0.4;
  drawPixelRect(ctx, x + s * 2, y + s * 2, Math.max(s, (w - s * 4) * barProgress), s, screenAccent);
  drawPixelRect(
    ctx,
    x + s * 2,
    y + s * 4,
    Math.max(s, (w - s * 5) * (active ? 0.8 : 0.35)),
    s,
    active && Math.floor(nowMs / 180) % 2 === 0 ? '#F8FAFC' : screenAccent,
  );

  // Pullable arcade lever on right edge of console
  const leverDown = active || status === 'running';
  const lx = x + w + 1;
  const ly = y + Math.round(h * 0.45);
  drawPixelRect(ctx, lx, ly, s * 2, s, '#64748B');
  if (leverDown) {
    drawPixelRect(ctx, lx + s, ly + s, s, s * 2, '#94A3B8');
    drawPixelRect(ctx, lx + s - 1, ly + s * 3, s + 2, s + 1, '#10B981');
  } else {
    drawPixelRect(ctx, lx + s, ly - s * 2, s, s * 2, '#94A3B8');
    drawPixelRect(ctx, lx + s - 1, ly - s * 3, s + 2, s + 1, '#F59E0B');
  }

  // Tiny label
  ctx.fillStyle = active ? '#00F0FF' : '#64748B';
  ctx.font = '700 8.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('TEST BENCH', Math.round(cx), Math.round(y + h + 10));
  ctx.restore();
}

function drawArenaBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  floorY: number,
  ambientColor: string,
  nowMs: number,
  mascotState: ArenaMascotState,
  roundNumber: number,
  compact: boolean,
): void {
  // Stepped dark esports sky bands (crisp retro aesthetic)
  drawPixelRect(ctx, 0, 0, width, height, '#080C15');
  drawPixelRect(ctx, 0, 0, width, Math.round(floorY * 0.45), '#0A1020');
  drawPixelRect(ctx, 0, Math.round(floorY * 0.45), width, Math.round(floorY * 0.55), '#0C152B');

  // Subtle architectural stage wall grid in upper/mid backdrop
  ctx.save();
  ctx.strokeStyle = 'rgba(139, 155, 180, 0.055)';
  ctx.lineWidth = 1;
  const wallStep = Math.max(28, Math.round(width / 14));
  for (let x = wallStep; x < width; x += wallStep) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, floorY);
    ctx.stroke();
  }
  const midWallY = Math.round(floorY * 0.52);
  ctx.beginPath();
  ctx.moveTo(0, midWallY + 0.5);
  ctx.lineTo(width, midWallY + 0.5);
  ctx.stroke();
  ctx.restore();

  // Subtle angled stadium light beams framing center stage (never competes with mascot/bubbles)
  ctx.save();
  ctx.fillStyle = ambientColor;
  ctx.globalAlpha = 0.045;
  ctx.beginPath();
  ctx.moveTo(width * 0.08, 0);
  ctx.lineTo(width * 0.22, 0);
  ctx.lineTo(width * 0.46, floorY);
  ctx.lineTo(width * 0.24, floorY);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(width * 0.92, 0);
  ctx.lineTo(width * 0.78, 0);
  ctx.lineTo(width * 0.54, floorY);
  ctx.lineTo(width * 0.76, floorY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Ambient reactive arena spotlight centered behind the hero mascot
  ctx.save();
  const glowPulse = 0.16 + Math.sin(nowMs * 0.004) * 0.035;
  const grad = ctx.createRadialGradient(
    width * 0.5,
    floorY + (height - floorY) * 0.12,
    14,
    width * 0.5,
    floorY + (height - floorY) * 0.12,
    Math.max(width, height) * 0.56,
  );
  grad.addColorStop(0, ambientColor);
  grad.addColorStop(1, 'rgba(8, 12, 21, 0)');
  ctx.globalAlpha =
    mascotState === 'TEST_FAIL' || mascotState === 'ERROR' || mascotState === 'PANIC_DELETE'
      ? 0.26
      : glowPulse;
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // Subtle twinkling pixel dust stars in upper arena
  ctx.save();
  for (let i = 0; i < 16; i += 1) {
    const sx = Math.round(hash01(i * 19 + 3) * width);
    const sy = Math.round(hash01(i * 31 + 7) * Math.max(24, floorY - 18));
    const twinkle = Math.sin(nowMs * 0.003 + i * 1.7) * 0.5 + 0.5;
    ctx.globalAlpha = 0.14 + twinkle * 0.22;
    drawPixelRect(ctx, sx, sy, 2, 2, i % 3 === 0 ? ambientColor : '#94A3B8');
  }
  ctx.restore();

  // Horizon atmospheric glow band right above the floor edge
  ctx.save();
  const hGlow = ctx.createLinearGradient(0, floorY - 26, 0, floorY);
  hGlow.addColorStop(0, 'rgba(8, 12, 21, 0)');
  hGlow.addColorStop(1, ambientColor);
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = hGlow;
  ctx.fillRect(0, floorY - 26, width, 26);
  ctx.restore();

  // Pixelated tactical perspective floor (spanning ~55% height for rich stage framing)
  const floorH = height - floorY;
  drawPixelRect(ctx, 0, floorY, width, floorH, '#0E1526');
  drawPixelRect(ctx, 0, floorY, width, 2, ambientColor);
  drawPixelRect(ctx, 0, floorY + 2, width, 2, 'rgba(255, 255, 255, 0.09)');

  // Perspective grid lines converging softly toward horizon center
  ctx.save();
  ctx.strokeStyle = 'rgba(139, 155, 180, 0.13)';
  ctx.lineWidth = 1;
  const vanishX = width * 0.5;
  const vanishY = floorY - Math.max(52, floorH * 0.65);
  const cols = 10;
  for (let c = -2; c <= cols + 2; c += 1) {
    const bx = (c / cols) * width;
    const tHorizon = (floorY - vanishY) / (height - vanishY);
    const tx = vanishX + (bx - vanishX) * tHorizon;
    ctx.beginPath();
    ctx.moveTo(Math.round(tx) + 0.5, Math.round(floorY));
    ctx.lineTo(Math.round(bx) + 0.5, height);
    ctx.stroke();
  }

  // Horizontal perspective depth lines
  const rows = 6;
  for (let r = 1; r <= rows; r += 1) {
    const frac = (r / rows) * (r / rows);
    const ry = Math.round(floorY + frac * floorH);
    ctx.beginPath();
    ctx.moveTo(0, ry + 0.5);
    ctx.lineTo(width, ry + 0.5);
    ctx.stroke();
  }

  // Subtle tactical stage center ring on floor under the spotlight
  const ringY = Math.round(floorY + floorH * 0.28);
  const ringRx = Math.round(Math.min(width * 0.24, 130));
  const ringRy = Math.round(Math.min(floorH * 0.18, 28));
  ctx.strokeStyle = ambientColor;
  ctx.globalAlpha = 0.22;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(width * 0.5, ringY, ringRx, ringRy, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Subtle tactical corner stage brackets + discreet ambient round tag
  if (!compact && width >= 260) {
    ctx.save();
    ctx.fillStyle = 'rgba(139, 155, 180, 0.24)';
    drawPixelRect(ctx, 10, 10, 12, 2, 'rgba(139, 155, 180, 0.24)');
    drawPixelRect(ctx, 10, 10, 2, 12, 'rgba(139, 155, 180, 0.24)');
    drawPixelRect(ctx, width - 22, 10, 12, 2, 'rgba(139, 155, 180, 0.24)');
    drawPixelRect(ctx, width - 12, 10, 2, 12, 'rgba(139, 155, 180, 0.24)');
    if (roundNumber > 0) {
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.52)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`ROUND ${String(roundNumber).padStart(2, '0')}`, 18, 16);
    }
    ctx.restore();
  }
}

function ambientColorForState(state: ArenaMascotState, mascotGlow: string): string {
  switch (state) {
    case 'TEST_PASS':
    case 'BIG_BUILD_WIN':
    case 'SESSION_END_VICTORY':
      return '#10B981';
    case 'CLUTCH':
      return '#FBBF24';
    case 'TEST_FAIL':
    case 'ERROR':
    case 'PANIC_DELETE':
    case 'OVERHEAT':
      return '#FF3B5C';
    case 'LOOP_DETECTED':
    case 'TOKEN_BURN':
    case 'FILE_DELETE':
      return '#F59E0B';
    case 'WEB_SEARCH':
    case 'FILE_READ':
    case 'SESSION_START':
    case 'USER_PROMPT':
    case 'ONE_SHOT':
      return '#00F0FF';
    case 'MCP_CALL':
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
    case 'SUBAGENT_RETURN':
      return '#A78BFA';
    default:
      return mascotGlow;
  }
}

function poseForArenaState(
  state: ArenaMascotState,
  nowMs: number,
): { pose: MascotPose; eyeOverride?: MascotEyeExpression } {
  switch (state) {
    case 'MOVING':
      return { pose: 'walk' };
    case 'FILE_EDIT':
    case 'FILE_CREATE':
    case 'COMMAND_RUN':
      return { pose: 'work', eyeOverride: 'squint' };
    case 'THINKING':
    case 'FILE_READ':
    case 'MCP_CALL':
    case 'WEB_SEARCH':
      return { pose: 'think' };
    case 'TEST_PASS':
    case 'BIG_BUILD_WIN':
    case 'CLUTCH':
    case 'SESSION_END_VICTORY':
    case 'USER_PROMPT':
      return { pose: 'celebrate', eyeOverride: 'happy' };
    case 'TEST_FAIL':
    case 'ERROR':
      return { pose: 'shock', eyeOverride: 'wide' };
    case 'PANIC_DELETE':
    case 'TOKEN_BURN':
      return { pose: 'panic', eyeOverride: 'wide' };
    case 'OVERHEAT':
      return { pose: 'overheat', eyeOverride: 'squint' };
    case 'LOOP_DETECTED':
      return { pose: 'walk', eyeOverride: 'dizzy' };
    case 'ONE_SHOT':
      return { pose: 'cool', eyeOverride: 'cool' };
    case 'SESSION_END_DEFEAT':
      return { pose: 'defeat', eyeOverride: 'sad' };
    default: {
      // Natural periodic blink every ~3.4s for 140ms
      const blink = nowMs % 3400 > 3260;
      return { pose: 'idle', eyeOverride: blink ? 'blink' : 'normal' };
    }
  }
}

/**
 * Shared 60 FPS procedural Pixel Art Arena renderer.
 * Used identically by the live browser StageViewport AND the 16:9 / 9:16 Video Clip Exporter.
 */
export function renderArenaFrame({
  ctx,
  width,
  height,
  replay,
  visibleEvents,
  currentTimeMs,
  nowMs,
  streamerMode,
  compact = false,
}: RenderArenaFrameParams): void {
  if (width <= 0 || height <= 0) return;

  const mascotId = resolveMascotId(replay);
  const palette = getMascotPalette(mascotId);
  const telemetry = computeArenaTelemetry(replay, visibleEvents, currentTimeMs);
  const { mascotState, effort, activeSubagents } = telemetry;

  // Find latest & previous non-TOKEN_UPDATE events for smooth interpolation & effect timing
  let latestEv: AgentEvent | undefined;
  let prevEv: AgentEvent | undefined;
  for (let i = visibleEvents.length - 1; i >= 0; i -= 1) {
    const ev = visibleEvents[i];
    if (!ev || ev.type === 'TOKEN_UPDATE') continue;
    if (!latestEv) {
      latestEv = ev;
    } else {
      prevEv = ev;
      break;
    }
  }

  const eventAgeMs = latestEv ? Math.max(0, currentTimeMs - latestEv.offsetMs) : 0;
  const animClockMs = nowMs;

  // Integer pixel scale generously filling visual center (~60-70% height) on 16:9 & 9:16
  const isVertical = height > width * 1.06;
  const scaleBasis = isVertical ? Math.min(width * 0.92, height * 0.74) : Math.min(width * 0.78, height);
  const baseScale = compact
    ? Math.max(3, Math.min(5, Math.round(scaleBasis / 64)))
    : Math.max(4, Math.min(9, Math.round(scaleBasis / 58)));
  const px = Math.max(2, Math.round(baseScale));

  const floorY = Math.round(height * (isVertical ? 0.45 : 0.44));
  const centerX = Math.round(width * 0.5);
  const stageY = Math.round(height * (isVertical ? 0.56 : 0.57));

  // Subtle screen shake offset on impact states
  let shakeX = 0;
  let shakeY = 0;
  if (telemetry.shakeIntensity > 0.05) {
    const amp = 3 * telemetry.shakeIntensity;
    shakeX = Math.round(Math.sin(animClockMs * 0.08) * amp);
    shakeY = Math.round(Math.cos(animClockMs * 0.11) * amp);
  }

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(shakeX, shakeY);

  // 1. Tactical Arena Backdrop & Raised Perspective Floor
  const ambientColor = ambientColorForState(mascotState, palette.glow);
  drawArenaBackdrop(
    ctx,
    width,
    height,
    floorY,
    ambientColor,
    animClockMs,
    mascotState,
    latestEv?.turn ?? 0,
    compact,
  );

  // 2. Build File Station Blocks (up to 5 clean blocks arranged across arena floor)
  const uniqueFiles: string[] = [];
  const fileStatus = new Map<string, StationBlock['status']>();
  for (const f of replay.files) {
    if (uniqueFiles.length < 5 && !uniqueFiles.includes(f)) {
      uniqueFiles.push(f);
    }
  }
  for (const ev of visibleEvents) {
    if (!ev.filePath) continue;
    if (!uniqueFiles.includes(ev.filePath) && uniqueFiles.length < 5) {
      uniqueFiles.push(ev.filePath);
    }
    if (ev.type === 'TEST_FAIL' || ev.type === 'ERROR') {
      fileStatus.set(ev.filePath, 'error');
    } else if (ev.type === 'FILE_DELETE' || ev.type === 'PANIC_DELETE') {
      fileStatus.set(ev.filePath, 'deleted');
    } else if (ev.type === 'FILE_EDIT' || ev.type === 'FILE_CREATE') {
      fileStatus.set(ev.filePath, 'edit');
    } else if (ev.type === 'FILE_READ' && !fileStatus.has(ev.filePath)) {
      fileStatus.set(ev.filePath, 'read');
    }
  }
  if (uniqueFiles.length === 0) {
    uniqueFiles.push('module-1', 'module-2', 'module-3');
  }

  const stationCount = uniqueFiles.length;
  const blockW = Math.max(44, Math.min(72, Math.round((width * 0.68) / Math.max(3, stationCount))));
  const blockH = Math.max(26, Math.round(blockW * 0.54));
  const spreadW = Math.min(width - blockW - 32, width * 0.76);
  const startX = centerX - spreadW / 2;

  const stations: StationBlock[] = uniqueFiles.map((filePath, idx) => {
    const frac = stationCount === 1 ? 0.5 : idx / (stationCount - 1);
    const sx = Math.round(startX + frac * spreadW - blockW / 2);
    // Balanced foreground/midground arc framing the centered mascot cleanly
    const arcLift = Math.sin(frac * Math.PI) * Math.min(18, Math.round(height * 0.04));
    const sy = Math.round(height * 0.78 - arcLift);
    return {
      filePath,
      label: safeStationLabel(filePath, idx, streamerMode),
      x: sx,
      y: sy,
      w: blockW,
      h: blockH,
      status: fileStatus.get(filePath) ?? 'idle',
    };
  });

  const stationByPath = new Map(stations.map((st) => [st.filePath, st]));
  const consolePos = {
    x: Math.round(Math.min(width - 48, centerX + spreadW * 0.43 + 20)),
    y: Math.round(floorY + (height - floorY) * 0.3),
  };

  // Draw Command Console station
  const consoleStatus: 'idle' | 'running' | 'pass' | 'fail' =
    mascotState === 'COMMAND_RUN'
      ? 'running'
      : mascotState === 'TEST_PASS' || mascotState === 'BIG_BUILD_WIN'
        ? 'pass'
        : mascotState === 'TEST_FAIL' || mascotState === 'ERROR'
          ? 'fail'
          : 'idle';
  drawCommandConsole(
    ctx,
    consolePos.x,
    consolePos.y,
    mascotState === 'COMMAND_RUN',
    consoleStatus,
    animClockMs,
    px,
  );

  // Draw File Station Blocks
  for (const st of stations) {
    const isActive = st.filePath === telemetry.activeFilePath;
    drawFileStationBlock(ctx, st, isActive, mascotState, animClockMs, px);
  }

  // 3. Compute Smooth Mascot Target Position, Movement Arc, Squash & Stretch
  const targetForEvent = (ev: AgentEvent | undefined): { x: number; y: number } => {
    if (!ev) return { x: centerX, y: stageY };
    const stState = stateFromEvent(ev, replay);
    if (stState === 'COMMAND_RUN') {
      return { x: consolePos.x - 10 * px, y: consolePos.y - 4 };
    }
    if (
      stState === 'BIG_BUILD_WIN' ||
      stState === 'CLUTCH' ||
      stState === 'ONE_SHOT' ||
      stState === 'SESSION_START' ||
      stState === 'USER_PROMPT' ||
      stState === 'SESSION_END_VICTORY' ||
      stState === 'SESSION_END_DEFEAT' ||
      stState === 'OVERHEAT' ||
      stState === 'TOKEN_BURN' ||
      stState === 'LOOP_DETECTED' ||
      stState === 'WEB_SEARCH' ||
      stState === 'MCP_CALL' ||
      stState === 'SUBAGENT_SPAWN' ||
      stState === 'SUBAGENT_WORK' ||
      stState === 'SUBAGENT_RETURN'
    ) {
      return { x: centerX, y: stageY - 10 };
    }
    if (ev.filePath) {
      const station = stationByPath.get(ev.filePath);
      if (station) {
        return {
          x: Math.round(station.x + station.w / 2),
          y: Math.round(Math.min(station.y - 8 * px, stageY + 12)),
        };
      }
    }
    return { x: centerX, y: stageY };
  };

  const currTarget = targetForEvent(latestEv);
  const prevTarget = targetForEvent(prevEv);
  const moveDurationMs = 360;
  const moveT = latestEv ? clamp(eventAgeMs / moveDurationMs, 0, 1) : 1;
  const isGliding =
    moveT < 1 &&
    (Math.abs(currTarget.x - prevTarget.x) > 8 || Math.abs(currTarget.y - prevTarget.y) > 8);

  let mx = isGliding
    ? prevTarget.x + (currTarget.x - prevTarget.x) * easeOutCubic(moveT)
    : currTarget.x;
  let my = isGliding
    ? prevTarget.y + (currTarget.y - prevTarget.y) * easeOutCubic(moveT)
    : currTarget.y;
  let facing: 1 | -1 = currTarget.x < prevTarget.x - 4 ? -1 : 1;
  let squashX = 1;
  let squashY = 1;
  let hopOffset = 0;

  if (isGliding) {
    hopOffset = Math.sin(moveT * Math.PI) * (5 * px);
    squashX = moveT < 0.25 ? 1.12 : 0.94;
    squashY = moveT < 0.25 ? 0.88 : 1.08;
  }

  // State-specific motion choreography
  const floatBob = palette.floats
    ? Math.sin(animClockMs * 0.0055) * (2.2 * px) + 2.5 * px
    : Math.sin(animClockMs * 0.004) > 0.35
      ? px * 0.35
      : 0;

  if (mascotState === 'LOOP_DETECTED') {
    const orbitAngle = animClockMs * 0.0075;
    const rx = Math.min(width * 0.2, 68);
    const ry = 18;
    mx = centerX + Math.cos(orbitAngle) * rx;
    my = stageY + Math.sin(orbitAngle) * ry;
    facing = Math.sin(orbitAngle) > 0 ? -1 : 1;
    hopOffset = Math.abs(Math.sin(orbitAngle * 2)) * (2.5 * px);
  } else if (mascotState === 'TEST_PASS') {
    const jumpPhase = (animClockMs % 680) / 680;
    hopOffset = Math.sin(jumpPhase * Math.PI) * (7 * px);
    squashX = jumpPhase < 0.14 ? 1.16 : jumpPhase > 0.86 ? 1.14 : 0.93;
    squashY = jumpPhase < 0.14 ? 0.84 : jumpPhase > 0.86 ? 0.86 : 1.1;
  } else if (mascotState === 'BIG_BUILD_WIN' || mascotState === 'CLUTCH') {
    const jumpPhase = (animClockMs % 740) / 740;
    hopOffset = Math.sin(jumpPhase * Math.PI) * (10 * px);
    facing = Math.floor(animClockMs / 370) % 2 === 0 ? 1 : -1;
    squashX = jumpPhase < 0.15 ? 1.18 : 0.92;
    squashY = jumpPhase < 0.15 ? 0.82 : 1.12;
  } else if (mascotState === 'THINKING') {
    hopOffset = 3 * px + Math.sin(animClockMs * 0.006) * (1.8 * px);
    if (effort === 'max') {
      mx += Math.sin(animClockMs * 0.09) * 1.8;
    }
  } else if (mascotState === 'OVERHEAT') {
    mx += Math.sin(animClockMs * 0.11) * 2.5;
  } else if (mascotState === 'TEST_FAIL' || mascotState === 'ERROR') {
    const recoil = clamp(1 - eventAgeMs / 450, 0, 1);
    hopOffset = Math.sin(recoil * Math.PI) * (4 * px);
    mx += Math.sin(animClockMs * 0.12) * 2.5 * recoil;
  } else if (mascotState === 'SESSION_START') {
    const dropT = clamp(eventAgeMs / 420, 0, 1);
    hopOffset = (1 - easeOutCubic(dropT)) * (18 * px);
    if (dropT > 0.82 && dropT < 0.98) {
      squashX = 1.2;
      squashY = 0.8;
    }
  } else if (mascotState === 'USER_PROMPT') {
    // Crisp alert pop with lively squash-and-stretch on receiving a new command packet
    const popT = clamp(eventAgeMs / 520, 0, 1);
    if (popT < 0.25) {
      squashX = 1.16;
      squashY = 0.84;
    } else if (popT < 0.72) {
      const arc = (popT - 0.25) / 0.47;
      hopOffset = Math.sin(arc * Math.PI) * (6.5 * px);
      squashX = 0.92;
      squashY = 1.1;
    } else {
      squashX = 1.08;
      squashY = 0.92;
    }
  } else if (mascotState === 'SESSION_END_VICTORY') {
    hopOffset = Math.abs(Math.sin(animClockMs * 0.006)) * (4 * px);
  } else {
    hopOffset += floatBob;
    // Subtle smooth idle breathing squash & stretch when grounded & calm
    if (!isGliding && (mascotState === 'IDLE' || mascotState === 'FILE_READ')) {
      const breath = Math.sin(animClockMs * 0.0045);
      squashX = 1 + breath * 0.03;
      squashY = 1 - breath * 0.03;
    }
  }

  const maxSafeHop = Math.max(8, my - (compact ? 64 : 84) - 9 * px);
  const clampedHop = Math.min(hopOffset, maxSafeHop);
  const drawX = Math.round(mx);
  const drawY = Math.round(my - clampedHop);

  // 4. Background State FX (Fireworks, Portals, Effort Auras, Teleport Beam, Clutch Rays)
  if (mascotState === 'BIG_BUILD_WIN') {
    const burstOrigins: Array<[number, number, [string, string, string]]> = [
      [width * 0.22, height * 0.24, ['#FBBF24', '#F472B6', '#38BDF8']],
      [width * 0.78, height * 0.22, ['#10B981', '#A78BFA', '#FDE047']],
      [width * 0.36, height * 0.17, ['#00F0FF', '#FB7185', '#FFFFFF']],
      [width * 0.66, height * 0.28, ['#F59E0B', '#34D399', '#C084FC']],
    ];
    burstOrigins.forEach(([bx, by, colors], idx) => {
      const cycle = ((animClockMs + idx * 340) % 1350) / 1350;
      drawPixelFirework(ctx, bx, by, cycle, px * 0.75, colors, idx * 41 + 9);
    });
  }

  if (mascotState === 'CLUTCH') {
    // Dramatic golden/emerald comeback light beams behind mascot
    ctx.save();
    for (let r = 0; r < 6; r += 1) {
      const rx = drawX + (r - 2.5) * (10 * px);
      ctx.globalAlpha = 0.14 + Math.sin(animClockMs * 0.01 + r) * 0.06;
      drawPixelRect(ctx, rx, 0, 3 * px, floorY + 24, r % 2 === 0 ? '#FBBF24' : '#10B981');
    }
    ctx.restore();
  }

  if (mascotState === 'SESSION_START' && eventAgeMs < 950) {
    // Teleport flash column + expanding ground dust ring
    const beamAlpha = clamp(1 - eventAgeMs / 950, 0, 1);
    ctx.save();
    ctx.globalAlpha = beamAlpha * 0.55;
    drawPixelRect(ctx, drawX - 6 * px, 0, 12 * px, my + 8 * px, '#00F0FF');
    ctx.globalAlpha = beamAlpha * 0.85;
    drawPixelRect(ctx, drawX - 2 * px, 0, 4 * px, my + 8 * px, '#F8FAFC');
    ctx.restore();

    const ringSpread = easeOutCubic(eventAgeMs / 650) * (14 * px);
    drawPixelRect(ctx, drawX - ringSpread, my + 7 * px, 2 * px, px, '#CBD5E1');
    drawPixelRect(ctx, drawX + ringSpread - 2 * px, my + 7 * px, 2 * px, px, '#CBD5E1');
  }

  // Subagent Swirling Ground Portal Ring (drawn on arena floor beneath sprites)
  const showSubagentPortal =
    activeSubagents.length > 0 ||
    mascotState === 'SUBAGENT_SPAWN' ||
    (mascotState === 'SUBAGENT_RETURN' && eventAgeMs < 1100);
  const portalX = Math.round(clamp(drawX - 13 * px, 28, width - 28));
  const portalY = Math.round(my + 7 * px);
  if (showSubagentPortal) {
    const pulse = Math.sin(animClockMs * 0.014) * 2;
    drawPixelRect(ctx, portalX - 8 * px - pulse, portalY - px, 16 * px + pulse * 2, 3 * px, '#7C3AED');
    drawPixelRect(ctx, portalX - 6 * px, portalY, 12 * px, 2 * px, '#38BDF8');
    drawPixelRect(ctx, portalX - 3 * px, portalY, 6 * px, px, '#F8FAFC');
  }

  // 4-Tier Effort Aura behind Mascot during THINKING (speed & intensity scale visibly with effort)
  if (mascotState === 'THINKING' || effort === 'high' || effort === 'max') {
    const auraRadius = 10 * px;
    ctx.save();
    if (effort === 'low') {
      ctx.globalAlpha = 0.18 + Math.sin(animClockMs * 0.004) * 0.05;
      drawPixelRect(ctx, drawX - auraRadius, drawY - auraRadius, auraRadius * 2, auraRadius * 2, '#38BDF8');
      ctx.globalAlpha = 0.85;
      drawPixelGear(ctx, drawX - 9.5 * px, drawY - 5 * px, 2.3 * px, animClockMs * 0.0022, px * 0.45, '#38BDF8');
    } else if (effort === 'medium') {
      ctx.globalAlpha = 0.14 + Math.sin(animClockMs * 0.006) * 0.04;
      drawPixelRect(ctx, drawX - auraRadius, drawY - auraRadius, auraRadius * 2, auraRadius * 2, '#10B981');
      ctx.globalAlpha = 0.92;
      drawPixelGear(ctx, drawX - 10 * px, drawY - 6 * px, 3 * px, animClockMs * 0.0048, px * 0.55, '#34D399');
      drawPixelGear(ctx, drawX + 10 * px, drawY - 4 * px, 2.4 * px, -animClockMs * 0.0058, px * 0.5, '#38BDF8');
    } else if (effort === 'high') {
      ctx.globalAlpha = 0.18 + Math.sin(animClockMs * 0.011) * 0.06;
      drawPixelRect(ctx, drawX - auraRadius, drawY - auraRadius, auraRadius * 2, auraRadius * 2, '#F59E0B');
      ctx.globalAlpha = 0.95;
      // Fast-spinning gears + crackling amber electric sparks
      if (mascotState === 'THINKING') {
        drawPixelGear(ctx, drawX - 11 * px, drawY - 6 * px, 3.2 * px, animClockMs * 0.0085, px * 0.55, '#F59E0B');
        drawPixelGear(ctx, drawX + 10.5 * px, drawY - 3 * px, 2.5 * px, -animClockMs * 0.0095, px * 0.5, '#FDE047');
      }
      for (let i = 0; i < 6; i += 1) {
        const a = animClockMs * 0.009 + (i * Math.PI) / 3;
        const sx = drawX + Math.cos(a) * (10.5 * px);
        const sy = drawY + Math.sin(a) * (9 * px);
        drawPixelRect(ctx, sx, sy, px, px, i % 2 === 0 ? '#FBBF24' : '#FEF3C7');
      }
    } else if (effort === 'max') {
      // Rapid twin crimson/gold gears + intense pulsing electric aura + blazing sparks
      ctx.globalAlpha = 0.24 + Math.sin(animClockMs * 0.02) * 0.1;
      drawPixelRect(ctx, drawX - 11 * px, drawY - 10 * px, 22 * px, 20 * px, '#F43F5E');
      ctx.globalAlpha = 0.95;
      if (mascotState === 'THINKING') {
        drawPixelGear(ctx, drawX - 11.5 * px, drawY - 6 * px, 3.4 * px, animClockMs * 0.014, px * 0.58, '#FF3B5C');
        drawPixelGear(ctx, drawX + 11 * px, drawY - 4 * px, 2.8 * px, -animClockMs * 0.016, px * 0.52, '#FDE047');
      }
      for (let i = 0; i < 8; i += 1) {
        const a = animClockMs * 0.014 + (i * Math.PI) / 4;
        const r = (9.5 + (i % 2) * 2.5) * px;
        const sx = drawX + Math.cos(a) * r;
        const sy = drawY + Math.sin(a) * (r * 0.85);
        drawPixelRect(ctx, sx, sy, px * 1.1, px * 1.1, i % 2 === 0 ? '#FF3B5C' : '#FDE047');
      }
    }
    ctx.restore();
  }

  // Movement pixel dust trail behind gliding mascot
  if (isGliding || mascotState === 'MOVING') {
    for (let i = 1; i <= 4; i += 1) {
      const trailX = drawX - facing * (5 * px + i * 3.5 * px);
      const trailY = my + 6 * px - (i % 2) * px;
      ctx.save();
      ctx.globalAlpha = 0.55 - i * 0.1;
      drawPixelRect(ctx, trailX, trailY, 2 * px, 1.5 * px, '#94A3B8');
      ctx.restore();
    }
  }

  // Crisp oval pixel-stepped ground contact shadow tracking jump & floating elevation
  drawMascotGroundShadow(ctx, drawX, my + 7.5 * px, px, clampedHop, palette.floats);

  // 5. Draw Main Pixel Art Mascot!
  const { pose, eyeOverride } = poseForArenaState(mascotState, animClockMs);
  const frameRateMs =
    mascotState === 'FILE_EDIT' ||
    mascotState === 'FILE_CREATE' ||
    mascotState === 'PANIC_DELETE' ||
    mascotState === 'LOOP_DETECTED'
      ? 110
      : 260;
  const animFrame = Math.floor(animClockMs / frameRateMs);
  const sunglassesDrop = mascotState === 'ONE_SHOT' ? clamp(eventAgeMs / 460, 0, 1) : 1;

  drawMascotSprite(ctx, mascotId, pose, drawX, drawY, px, animFrame, {
    facing,
    eyeOverride,
    squashX,
    squashY,
    sunglassesDrop,
    tintColor:
      mascotState === 'OVERHEAT'
        ? '#FF3B5C'
        : mascotState === 'TEST_FAIL' || mascotState === 'ERROR'
          ? '#EF4444'
          : undefined,
    tintAlpha:
      mascotState === 'OVERHEAT'
        ? 0.36 + Math.sin(animClockMs * 0.025) * 0.12
        : mascotState === 'TEST_FAIL' || mascotState === 'ERROR'
          ? clamp(0.45 - eventAgeMs / 900, 0, 0.45)
          : 0,
  });

  // 5.5 Draw Active Parallel Subagents, Energy Tethers & Role Badges cleanly in foreground
  //     Each subagent is assigned a distinct station/flank well clear of the main mascot & peers.
  if (activeSubagents.length > 0) {
    const minClearanceX = Math.max(54, 14 * px);
    const usedStationIdx = new Set<number>();
    const placedPositions: Array<{ x: number; y: number }> = [];

    activeSubagents.forEach((sub, idx) => {
      const preferredSide = idx % 2 === 0 ? -1 : 1;
      let chosenStationIdx = -1;

      // 1) Try the subagent's own filePath station if distinct from main mascot & already-claimed stations
      if (sub.filePath) {
        const matchIdx = stations.findIndex((st) => st.filePath === sub.filePath);
        const st = matchIdx >= 0 ? stations[matchIdx] : undefined;
        if (st && !usedStationIdx.has(matchIdx)) {
          const stCenterX = st.x + st.w / 2;
          if (Math.abs(stCenterX - drawX) >= minClearanceX) {
            chosenStationIdx = matchIdx;
          }
        }
      }

      // 2) Otherwise pick the best available station on preferredSide (or furthest clear station)
      if (chosenStationIdx < 0) {
        let bestIdx = -1;
        let bestScore = -Infinity;
        for (let si = 0; si < stations.length; si += 1) {
          if (usedStationIdx.has(si)) continue;
          const st = stations[si];
          if (!st) continue;
          const stCenterX = st.x + st.w / 2;
          const distFromMain = Math.abs(stCenterX - drawX);
          if (distFromMain < minClearanceX) continue;
          const onPreferredSide = (stCenterX - drawX) * preferredSide > 0;
          const score = distFromMain + (onPreferredSide ? 240 : 0);
          if (score > bestScore) {
            bestScore = score;
            bestIdx = si;
          }
        }
        chosenStationIdx = bestIdx;
      }

      let workX: number;
      let workY: number;
      if (chosenStationIdx >= 0) {
        usedStationIdx.add(chosenStationIdx);
        const st = stations[chosenStationIdx]!;
        workX = Math.round(st.x + st.w / 2);
        workY = Math.round(st.y - 6 * px + 4);
      } else {
        // Fallback wing slots cleanly flanking the main mascot
        const wingDist = Math.max(minClearanceX + 12, Math.min(width * 0.3, 140));
        const tierOffset = Math.floor(idx / 2) * 34;
        workX = Math.round(clamp(drawX + preferredSide * (wingDist + tierOffset), 34, width - 34));
        workY = Math.round(stageY + 6 + (idx % 2) * 6);
      }

      // Ensure no two subagents overlap each other
      for (const prev of placedPositions) {
        if (Math.abs(workX - prev.x) < 36) {
          workX = Math.round(clamp(workX + preferredSide * 44, 34, width - 34));
        }
      }
      placedPositions.push({ x: workX, y: workY });

      let subX = workX;
      let subY = workY;
      let subScale = Math.max(2, Math.round(px * 0.62));
      let subAlpha = 1;

      if (sub.state === 'spawning') {
        const t = easeOutCubic(sub.progress);
        subX = Math.round(portalX + (workX - portalX) * t);
        subY = Math.round(
          portalY - 8 * px + (workY - (portalY - 8 * px)) * t - Math.sin(t * Math.PI) * 26,
        );
        subAlpha = clamp(sub.progress * 1.4, 0.25, 1);
      } else if (sub.state === 'returning') {
        const t = easeOutCubic(sub.progress);
        subX = Math.round(workX + (portalX - workX) * t);
        subY = Math.round(
          workY + (portalY - 6 * px - workY) * t - Math.sin(t * Math.PI) * 22,
        );
        subAlpha = clamp(1 - sub.progress * 0.9, 0.15, 1);
        subScale = Math.max(2, Math.round(px * 0.62 * (1 - t * 0.3)));
      } else {
        subY += Math.round(Math.sin(animClockMs * 0.01 + idx * 2) * 3);
      }

      // Animated dotted pixel energy tether connecting main mascot to subagent
      ctx.save();
      const steps = 11;
      for (let d = 1; d < steps; d += 1) {
        const frac = (d + ((animClockMs / 160) % 1)) / steps;
        if (frac >= 1) continue;
        const dx = drawX + (subX - drawX) * frac;
        const dy = drawY + (subY - drawY) * frac - Math.sin(frac * Math.PI) * 18;
        ctx.globalAlpha = 0.8 * subAlpha;
        drawPixelRect(ctx, dx, dy, Math.max(2, px * 0.65), Math.max(2, px * 0.65), palette.accent);
      }
      ctx.restore();

      // Oval pixel ground contact shadow under mini-subagent
      drawMascotGroundShadow(ctx, subX, subY + 7.5 * subScale, subScale, 0, palette.floats);

      // Palette-matched mini subagent sprite
      const subFrame = Math.floor(animClockMs / 165) + idx;
      drawMascotSprite(
        ctx,
        mascotId,
        sub.state === 'working' ? 'work' : 'walk',
        subX,
        subY,
        subScale,
        subFrame,
        {
          isSubagent: true,
          facing: subX < drawX ? -1 : 1,
          alpha: subAlpha,
        },
      );

      // Return sparkles burst
      if (sub.state === 'returning') {
        drawPixelStar(ctx, subX - 6, subY - 8, 2, '#F8FAFC');
        drawPixelStar(ctx, subX + 8, subY - 2, 2, palette.accent);
      }

      // Crisp short pixel role badge above subagent (`SEARCH`, `EXPLORE`, `TEST`, `CODE`)
      ctx.save();
      ctx.globalAlpha = subAlpha;
      ctx.font = '700 9px "JetBrains Mono", monospace';
      const roleW = Math.ceil(ctx.measureText(sub.role).width) + 10;
      const rx = Math.round(clamp(subX - roleW / 2, 6, width - roleW - 6));
      const ry = Math.round(Math.max(compact ? 38 : 46, subY - 9 * subScale - 15));
      drawPixelRect(ctx, rx, ry, roleW, 14, '#090D16');
      drawPixelRect(ctx, rx, ry, roleW, 1, palette.accent);
      drawPixelRect(ctx, rx, ry + 13, roleW, 1, palette.accent);
      drawPixelRect(ctx, rx, ry, 1, 14, palette.accent);
      drawPixelRect(ctx, rx + roleW - 1, ry, 1, 14, palette.accent);
      ctx.fillStyle = palette.accentBright;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sub.role, Math.round(rx + roleW / 2), ry + 7.5);
      ctx.restore();
    });
  }

  // 6. Foreground Tool/Action Sprite Pool & State-Specific Pixel Props
  const toolCategory = telemetry.toolCategory ?? resolveToolSpriteCategory(latestEv);

  if (mascotState === 'USER_PROMPT') {
    // Glowing signal/command packet dropping in from top of Arena + reception burst + alert `!`
    const dropT = clamp(eventAgeMs / 360, 0, 1);
    const packetStartY = compact ? 16 : 24;
    const packetEndY = drawY - 10 * px;
    const packetY = Math.round(packetStartY + (packetEndY - packetStartY) * easeOutCubic(dropT));

    if (dropT < 1) {
      // Vertical descending signal beam
      ctx.save();
      ctx.globalAlpha = 0.45 * (1 - dropT * 0.4);
      drawPixelRect(ctx, drawX - px, packetStartY, 2 * px, Math.max(4, packetY - packetStartY), '#00F0FF');
      ctx.restore();
      // Glowing pixel command packet
      drawPixelRect(ctx, drawX - 2.5 * px, packetY - 2 * px, 5 * px, 4 * px, '#00F0FF');
      drawPixelRect(ctx, drawX - 1.5 * px, packetY - px, 3 * px, 2 * px, '#F8FAFC');
    } else if (eventAgeMs < 1100) {
      // Crisp reception spark burst + golden alert `!` glint
      const burstP = clamp((eventAgeMs - 360) / 600, 0, 1);
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const sx = drawX + Math.cos(a) * (4 * px + burstP * 9 * px);
        const sy = drawY - 4 * px + Math.sin(a) * (3 * px + burstP * 7 * px);
        ctx.save();
        ctx.globalAlpha = clamp(1 - burstP, 0, 1);
        drawPixelRect(ctx, sx, sy, px, px, i % 2 === 0 ? '#00F0FF' : '#FBBF24');
        ctx.restore();
      }
      // Crisp pixel `!` badge beside head
      const ex = drawX + 9 * px;
      const ey = drawY - 9 * px;
      drawPixelRect(ctx, ex, ey, px * 1.4, 3.6 * px, '#FBBF24');
      drawPixelRect(ctx, ex, ey + 4.4 * px, px * 1.4, 1.3 * px, '#FEF08A');
    }
  } else if (mascotState === 'FILE_READ' || toolCategory === 'read_search') {
    // Pixel magnifying glass + cyan scanner visor + sweeping ground radar beam
    const gx = Math.round(clamp(drawX + facing * (9.5 * px), 22, width - 22));
    const gy = drawY - 1 * px + Math.round(Math.sin(animClockMs * 0.01) * px);
    // Sweeping ground radar beam cone from lens toward arena floor
    const sweep = Math.sin(animClockMs * 0.007) * (6 * px);
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = '#00F0FF';
    ctx.beginPath();
    ctx.moveTo(gx, gy + px);
    ctx.lineTo(gx + facing * (11 * px) + sweep - 4 * px, my + 7 * px);
    ctx.lineTo(gx + facing * (11 * px) + sweep + 4 * px, my + 7 * px);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.85;
    drawPixelRect(ctx, gx + facing * (11 * px) + sweep - 3 * px, my + 6.5 * px, 6 * px, px, '#00F0FF');
    ctx.restore();

    // Crisp pixel magnifying glass
    drawPixelRect(ctx, gx - 2.5 * px, gy - 2.5 * px, 5 * px, 5 * px, '#00F0FF');
    drawPixelRect(ctx, gx - 1.5 * px, gy - 1.5 * px, 3 * px, 3 * px, '#0C1428');
    drawPixelRect(ctx, gx - px, gy - px, px, px, '#E0F2FE');
    drawPixelRect(ctx, gx + 1.5 * px, gy + 1.5 * px, 2 * px, 2 * px, '#94A3B8');
  } else if (mascotState === 'THINKING') {
    // Pixel thought cloud floating above shoulder with gear speed matching reasoningEffort
    const cx = Math.round(clamp(drawX + 10 * px, 30, width - 30));
    const cy = drawY - 10 * px + Math.round(Math.sin(animClockMs * 0.006) * 2);
    const gearSpeed =
      effort === 'max' ? 0.015 : effort === 'high' ? 0.01 : effort === 'medium' ? 0.0065 : 0.003;
    const gearColor =
      effort === 'max' ? '#FF3B5C' : effort === 'high' ? '#F59E0B' : effort === 'medium' ? '#10B981' : '#38BDF8';
    drawPixelRect(ctx, drawX + 6 * px, drawY - 6 * px, px, px, '#CBD5E1');
    drawPixelRect(ctx, drawX + 8 * px, drawY - 8 * px, px * 1.4, px * 1.4, '#E2E8F0');
    drawPixelRect(ctx, cx - 3 * px, cy - 2 * px, 8 * px, 4 * px, '#F8FAFC');
    drawPixelRect(ctx, cx - 2 * px, cy - 3 * px, 6 * px, 6 * px, '#F8FAFC');
    drawPixelGear(ctx, cx + px, cy, 1.8 * px, animClockMs * gearSpeed, px * 0.45, gearColor);
  } else if (mascotState === 'FILE_EDIT' || mascotState === 'FILE_CREATE') {
    // Animated swinging pixel wrench / code hammer + lively green/cyan pixel sparks + floating +N/-M
    const swing = Math.sin(animClockMs * 0.028);
    const hx = Math.round(clamp(drawX + facing * (9.5 * px), 22, width - 22));
    const hy = drawY - 2 * px + Math.round(swing * 2.5 * px);
    // Pixel wrench/hammer handle + glowing emerald/cyan head
    drawPixelRect(ctx, hx - px, hy, 2 * px, 5 * px, '#94A3B8');
    drawPixelRect(ctx, hx - 2.5 * px, hy - 2 * px, 5 * px, 2.5 * px, '#38BDF8');
    drawPixelRect(ctx, hx - 1.5 * px, hy - 2 * px, 3 * px, px, '#A7F3D0');

    for (let i = 0; i < 7; i += 1) {
      const p = ((animClockMs + i * 95) % 500) / 500;
      const sx = hx + (hash01(i * 13) - 0.5) * 14 * px * p;
      const sy = hy + px - p * 11 * px + p * p * 10 * px;
      drawPixelRect(ctx, sx, sy, px, px, i % 3 === 0 ? '#00F0FF' : i % 2 === 0 ? '#10B981' : '#A7F3D0');
    }
    const added = telemetry.diffAdded ?? 18;
    const removed = telemetry.diffRemoved ?? 0;
    const floatY = drawY - 11 * px - clamp(eventAgeMs / 1800, 0, 1) * 18;
    ctx.save();
    ctx.font = `800 ${compact ? 11 : 13}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    if (added > 0) {
      ctx.fillStyle = '#090D16';
      ctx.fillText(`+${added}`, drawX + 12 * px + 1, floatY + 1);
      ctx.fillStyle = '#10B981';
      ctx.fillText(`+${added}`, drawX + 12 * px, floatY);
    }
    if (removed > 0) {
      ctx.fillStyle = '#090D16';
      ctx.fillText(`-${removed}`, drawX - 12 * px + 1, floatY + 8);
      ctx.fillStyle = '#FF3B5C';
      ctx.fillText(`-${removed}`, drawX - 12 * px, floatY + 7);
    }
    ctx.restore();
  } else if (mascotState === 'FILE_DELETE') {
    // Clean cyan/amber dissolve beam disintegrating pixels upward
    const activeSt = telemetry.activeFilePath ? stationByPath.get(telemetry.activeFilePath) : undefined;
    const tx = activeSt ? activeSt.x + activeSt.w / 2 : drawX + 12 * px;
    const ty = activeSt ? activeSt.y + 4 : drawY + 4 * px;
    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = Math.max(2, px * 0.7);
    ctx.beginPath();
    ctx.moveTo(drawX + facing * 6 * px, drawY);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    ctx.restore();
    for (let i = 0; i < 8; i += 1) {
      const p = ((animClockMs + i * 95) % 680) / 680;
      const dx = tx + (hash01(i * 23) - 0.5) * 26;
      const dy = ty - p * 32;
      drawPixelRect(ctx, dx, dy, px * 0.85, px * 0.85, i % 2 === 0 ? '#F59E0B' : '#FEF3C7');
    }
  } else if (mascotState === 'PANIC_DELETE') {
    // Flying sweat drops + chunky red pixel panic button blasting red/orange shards sideways!
    const sweatP = (animClockMs % 450) / 450;
    drawPixelRect(ctx, drawX - 9 * px - sweatP * 8, drawY - 6 * px + sweatP * 8, px, px * 1.4, '#38BDF8');
    drawPixelRect(ctx, drawX + 9 * px + sweatP * 8, drawY - 5 * px + sweatP * 8, px, px * 1.4, '#38BDF8');

    // Red Panic Shredder / Button beside mascot
    const bx = Math.round(clamp(drawX + 11 * px, 28, width - 32));
    const by = my + 2 * px;
    drawPixelRect(ctx, bx - 3 * px, by, 6 * px, 4 * px, '#334155');
    const pressed = Math.floor(animClockMs / 120) % 2 === 0 ? px : 0;
    drawPixelRect(ctx, bx - 2 * px, by - 2 * px + pressed, 4 * px, 2 * px, '#FF3B5C');

    // Blasting red/orange pixel fragments sideways
    for (let i = 0; i < 10; i += 1) {
      const p = ((animClockMs + i * 75) % 520) / 520;
      const fx = bx + 2 * px + p * (20 * px) * (0.6 + hash01(i * 11) * 0.6);
      const fy = by - 2 * px - Math.sin(p * Math.PI) * 14 + (hash01(i * 5) - 0.5) * 16;
      drawPixelRect(ctx, fx, fy, px, px, i % 2 === 0 ? '#FF3B5C' : '#F97316');
    }
  } else if (mascotState === 'MCP_CALL' || mascotState === 'WEB_SEARCH' || toolCategory === 'web_mcp') {
    // Pixel satellite antenna dish pulling glowing data packets in along a curved signal arc
    const dishX = Math.round(clamp(drawX + 16 * px, 38, width - 38));
    const dishY = Math.round(drawY - 5 * px + Math.sin(animClockMs * 0.007) * 2.5);

    // Curved pixel signal arc pulling glowing data packets inward toward mascot
    const packets = 7;
    for (let i = 0; i < packets; i += 1) {
      const t = ((1 - ((animClockMs / 950 + i / packets) % 1)));
      const arcX = drawX + 7 * px + (dishX - (drawX + 7 * px)) * t;
      const arcY = drawY - px + (dishY - (drawY - px)) * t - Math.sin(t * Math.PI) * (4.5 * px);
      const isPacket = i % 2 === 0;
      drawPixelRect(
        ctx,
        arcX,
        arcY,
        isPacket ? px * 1.25 : px * 0.75,
        isPacket ? px * 1.25 : px * 0.75,
        isPacket ? '#F8FAFC' : mascotState === 'MCP_CALL' ? '#A78BFA' : '#00F0FF',
      );
    }

    if (mascotState === 'MCP_CALL') {
      // Holographic satellite plug / gear hub + sanitized tool badge
      drawPixelRect(ctx, dishX - 4 * px, dishY - 3 * px, 8 * px, 7 * px, '#1E1B4B');
      drawPixelRect(ctx, dishX - 4 * px, dishY - 3 * px, 8 * px, 2, '#A78BFA');
      drawPixelRect(ctx, dishX - 4 * px, dishY + 4 * px - 2, 8 * px, 2, '#00F0FF');
      drawPixelRect(ctx, dishX - px * 0.5, dishY - 6 * px, px, 3 * px, '#94A3B8');
      drawPixelRect(ctx, dishX - px, dishY - 7 * px, 2 * px, px, '#00F0FF');
      drawPixelGear(ctx, dishX, dishY + 0.5 * px, 2.2 * px, animClockMs * 0.006, px * 0.45, '#00F0FF');

      const badge = sanitizeToolBadge(telemetry.toolBadge, streamerMode);
      ctx.save();
      ctx.font = '700 8.5px "JetBrains Mono", monospace';
      const bw = Math.ceil(ctx.measureText(badge).width) + 10;
      const badgeCx = Math.round(clamp(dishX, bw / 2 + 8, width - bw / 2 - 8));
      drawPixelRect(ctx, badgeCx - bw / 2, dishY + 5 * px, bw, 13, '#0B1120');
      drawPixelRect(ctx, badgeCx - bw / 2, dishY + 5 * px, bw, 1, '#A78BFA');
      ctx.fillStyle = '#E0E7FF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, badgeCx, dishY + 5 * px + 7);
      ctx.restore();
    } else {
      // Expanding cyan pixel radar rings + pixel satellite dish/globe + 3 orbiting mini web pages
      for (let r = 0; r < 2; r += 1) {
        const p = ((animClockMs + r * 550) % 1100) / 1100;
        const radius = 3 * px + p * 11 * px;
        ctx.save();
        ctx.globalAlpha = clamp(1 - p, 0, 1) * 0.8;
        ctx.strokeStyle = '#00F0FF';
        ctx.lineWidth = 2;
        ctx.strokeRect(
          Math.round(dishX - radius),
          Math.round(dishY - radius),
          Math.round(radius * 2),
          Math.round(radius * 2),
        );
        ctx.restore();
      }
      // Satellite antenna dish + globe core
      drawPixelRect(ctx, dishX - 2.5 * px, dishY - 2.5 * px, 5 * px, 5 * px, '#0284C7');
      drawPixelRect(ctx, dishX - 1.5 * px, dishY - 1.5 * px, 3 * px, px, '#34D399');
      drawPixelRect(ctx, dishX - px, dishY + 0.5 * px, 2 * px, px, '#38BDF8');
      drawPixelRect(ctx, dishX - px * 0.5, dishY - 5 * px, px, 2.5 * px, '#E2E8F0');
      drawPixelRect(ctx, dishX - px, dishY - 6 * px, 2 * px, px, '#00F0FF');

      for (let i = 0; i < 3; i += 1) {
        const a = animClockMs * 0.0045 + (i * Math.PI * 2) / 3;
        const pxCard = Math.round(clamp(drawX + Math.cos(a) * (14 * px), 16, width - 16));
        const pyCard = Math.round(drawY - 3 * px + Math.sin(a) * (6.5 * px));
        drawPixelRect(ctx, pxCard - 2 * px, pyCard - 2.5 * px, 4 * px, 5 * px, '#F8FAFC');
        drawPixelRect(ctx, pxCard - 2 * px, pyCard - 2.5 * px, 4 * px, px, '#00F0FF');
        drawPixelRect(ctx, pxCard - px, pyCard, 2 * px, px * 0.6, '#64748B');
      }
    }
  } else if (mascotState === 'COMMAND_RUN') {
    if (toolCategory === 'test_validation') {
      // Pixel test shield / bubbling validation flask held beside mascot
      const fx = Math.round(clamp(drawX + facing * (10 * px), 26, width - 26));
      const fy = drawY - 1 * px;
      drawPixelRect(ctx, fx - 2.5 * px, fy - 3 * px, 5 * px, 6.5 * px, '#0F172A');
      drawPixelRect(ctx, fx - 2.5 * px, fy - 3 * px, 5 * px, px, '#00F0FF');
      drawPixelRect(ctx, fx - 2.5 * px, fy + 2.5 * px, 5 * px, px, '#00F0FF');
      drawPixelRect(ctx, fx - 2.5 * px, fy - 3 * px, px, 6.5 * px, '#00F0FF');
      drawPixelRect(ctx, fx + 1.5 * px, fy - 3 * px, px, 6.5 * px, '#00F0FF');
      // Animated liquid/meter fill inside flask
      const fillRatio = 0.35 + ((animClockMs % 900) / 900) * 0.55;
      const fillH = Math.max(px, Math.round(4.5 * px * fillRatio));
      drawPixelRect(ctx, fx - 1.5 * px, fy + 2.5 * px - fillH, 3 * px, fillH, '#10B981');
      // Bubbling validation pixel
      const bubY = fy + 2 * px - ((animClockMs % 600) / 600) * 4 * px;
      drawPixelRect(ctx, fx - 0.5 * px, bubY, px, px, '#A7F3D0');
    } else {
      // Retro pixel mini-terminal desk right beside mascot with scrolling green lines
      const tx = Math.round(clamp(drawX + facing * (10.5 * px), 30, width - 30));
      const ty = drawY + 0.5 * px;
      const tw = 9 * px;
      const th = 7 * px;
      drawPixelRect(ctx, tx - tw / 2, ty - th / 2, tw, th, '#334155');
      drawPixelRect(ctx, tx - tw / 2 + px, ty - th / 2 + px, tw - 2 * px, th - 2 * px, '#04120B');
      drawPixelRect(ctx, tx - tw / 2, ty - th / 2, tw, px * 0.7, '#10B981');
      // Scrolling green terminal lines
      const scrollTick = Math.floor(animClockMs / 160);
      for (let lineIdx = 0; lineIdx < 3; lineIdx += 1) {
        const lineW = (2.5 + ((scrollTick + lineIdx * 2) % 4)) * px;
        drawPixelRect(
          ctx,
          tx - tw / 2 + 1.6 * px,
          ty - th / 2 + (1.8 + lineIdx * 1.4) * px,
          Math.min(tw - 3.2 * px, lineW),
          Math.max(1.5, px * 0.65),
          lineIdx === 2 && scrollTick % 2 === 0 ? '#A7F3D0' : '#10B981',
        );
      }
      // Keyboard stand
      drawPixelRect(ctx, tx - 3 * px, ty + th / 2, 6 * px, px * 1.2, '#475569');
    }
    // Sweat drop while command executes
    const drop = (animClockMs % 700) / 700;
    drawPixelRect(ctx, drawX - 8 * px, drawY - 6 * px + drop * 6 * px, px, px * 1.6, '#38BDF8');
  } else if (mascotState === 'TEST_PASS') {
    // Expanding emerald green pass pulse ring + pixel shield + celebratory stars
    const pulseP = (animClockMs % 900) / 900;
    const pulseR = 6 * px + pulseP * 14 * px;
    ctx.save();
    ctx.globalAlpha = clamp(1 - pulseP, 0, 0.85);
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = Math.max(2, px * 0.6);
    ctx.strokeRect(
      Math.round(drawX - pulseR),
      Math.round(drawY - pulseR * 0.85),
      Math.round(pulseR * 2),
      Math.round(pulseR * 1.7),
    );
    ctx.restore();

    // Raised glowing emerald test shield
    const shX = Math.round(clamp(drawX + 9.5 * px, 22, width - 22));
    const shY = drawY - 3 * px;
    drawPixelRect(ctx, shX - 2.5 * px, shY - 2.5 * px, 5 * px, 5 * px, '#10B981');
    drawPixelRect(ctx, shX - 1.5 * px, shY + 2.5 * px, 3 * px, px, '#059669');
    drawPixelRect(ctx, shX - px, shY - px, 2 * px, 2 * px, '#D1FAE5');

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + animClockMs * 0.004;
      const p = ((animClockMs + i * 90) % 750) / 750;
      const sx = drawX + Math.cos(a) * (6 * px + p * 10 * px);
      const sy = drawY - 2 * px + Math.sin(a) * (5 * px + p * 8 * px);
      if (i % 2 === 0) {
        drawPixelStar(ctx, sx, sy, px * 0.55, '#FBBF24');
      } else {
        drawPixelRect(ctx, sx, sy, px, px, '#10B981');
      }
    }
  } else if (mascotState === 'BIG_BUILD_WIN') {
    // Expanding emerald pass pulse + giant glowing pixel trophy beside celebrating mascot
    const pulseP = (animClockMs % 1000) / 1000;
    const pulseR = 7 * px + pulseP * 15 * px;
    ctx.save();
    ctx.globalAlpha = clamp(1 - pulseP, 0, 0.75);
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = Math.max(2, px * 0.65);
    ctx.strokeRect(
      Math.round(drawX - pulseR),
      Math.round(drawY - pulseR * 0.85),
      Math.round(pulseR * 2),
      Math.round(pulseR * 1.7),
    );
    ctx.restore();
    drawPixelTrophy(
      ctx,
      Math.round(clamp(drawX + 13 * px, 34, width - 34)),
      drawY - 2 * px,
      px * 0.85,
      animClockMs * 0.002,
    );
  } else if (mascotState === 'TEST_FAIL' || mascotState === 'ERROR') {
    // Spinning dizzy stars + red static crackle sparks + dark smoke puffs + subtle red flash
    for (let i = 0; i < 3; i += 1) {
      const a = animClockMs * 0.009 + (i * Math.PI * 2) / 3;
      const sx = drawX + Math.cos(a) * (7 * px);
      const sy = drawY - 10 * px + Math.sin(a) * (2.2 * px);
      drawPixelStar(ctx, sx, sy, px * 0.55, '#FDE047');
    }
    // Red static sparks + rising smoke puffs
    for (let i = 0; i < 5; i += 1) {
      const sp = ((animClockMs + i * 160) % 760) / 760;
      const smX = drawX + (i % 2 === 0 ? -7 * px : 7 * px) + Math.sin(sp * 5 + i) * 5;
      const smY = drawY - 2 * px - sp * (11 * px);
      ctx.save();
      ctx.globalAlpha = clamp(1 - sp, 0, 0.75);
      drawPixelRect(ctx, smX, smY, (1.3 + sp) * px, (1.3 + sp) * px, i % 2 === 0 ? '#475569' : '#FF3B5C');
      ctx.restore();
    }
    // Electric lightning bolt flicker
    if (Math.floor(animClockMs / 90) % 2 === 0) {
      drawPixelRect(ctx, drawX - 10 * px, drawY - 4 * px, 2 * px, px, '#FF3B5C');
      drawPixelRect(ctx, drawX - 9 * px, drawY - 3 * px, 2 * px, px, '#FEF08A');
      drawPixelRect(ctx, drawX + 8 * px, drawY - 2 * px, 2 * px, px, '#FF3B5C');
    }
    if (eventAgeMs < 350) {
      ctx.save();
      ctx.globalAlpha = clamp((1 - eventAgeMs / 350) * 0.25, 0, 0.25);
      drawPixelRect(ctx, -4, -4, width + 8, height + 8, '#FF3B5C');
      ctx.restore();
    }
  } else if (mascotState === 'OVERHEAT') {
    // Rising pixel steam/smoke jets from head + blinking red thermometer + jammed wobbling gear
    for (let i = 0; i < 6; i += 1) {
      const p = ((animClockMs + i * 140) % 820) / 820;
      const sx = drawX + (i % 2 === 0 ? -4 * px : 4 * px) + Math.sin(p * 6 + i) * 6;
      const sy = drawY - 8 * px - p * (14 * px);
      const sz = (1.5 + p * 1.4) * px;
      ctx.save();
      ctx.globalAlpha = clamp(1 - p, 0, 0.85);
      drawPixelRect(ctx, sx, sy, sz, sz, i % 2 === 0 ? '#E2E8F0' : '#94A3B8');
      ctx.restore();
    }
    // Blinking red pixel thermometer on right
    const tx = drawX + 11 * px;
    const ty = drawY - 6 * px;
    const blinkRed = Math.floor(animClockMs / 180) % 2 === 0;
    drawPixelRect(ctx, tx, ty, 2 * px, 8 * px, '#F8FAFC');
    drawPixelRect(ctx, tx - px * 0.5, ty + 7 * px, 3 * px, 3 * px, '#FF3B5C');
    drawPixelRect(ctx, tx + px * 0.4, ty + (blinkRed ? px : 2 * px), px * 1.2, 6 * px, '#FF3B5C');

    // Jammed wobbling gear on left
    const jamWobble = Math.sin(animClockMs * 0.04) * 0.22;
    drawPixelGear(ctx, drawX - 11 * px, drawY - 2 * px, 2.8 * px, jamWobble, px * 0.55, '#F59E0B');
  } else if (mascotState === 'LOOP_DETECTED') {
    // Blinking amber pixel warning siren cleanly positioned at top
    const sirenOn = Math.floor(animClockMs / 220) % 2 === 0;
    const sx = telemetry.bannerText ? Math.min(width - 28, centerX + (compact ? 74 : 96)) : centerX;
    const sy = compact ? 14 : 18;
    drawPixelRect(ctx, sx - 3 * px, sy, 6 * px, 4 * px, sirenOn ? '#F59E0B' : '#78350F');
    drawPixelRect(ctx, sx - 4 * px, sy + 4 * px, 8 * px, 2 * px, '#334155');
    if (sirenOn) {
      drawPixelRect(ctx, sx - 7 * px, sy + px, 2.5 * px, px, '#FDE047');
      drawPixelRect(ctx, sx + 4.5 * px, sy + px, 2.5 * px, px, '#FDE047');
      drawPixelRect(ctx, sx - px, sy - 2.5 * px, 2 * px, 2 * px, '#FEF08A');
    }
  } else if (mascotState === 'TOKEN_BURN') {
    // Pixel flames flickering around mascot + burning pixel `$` bills floating upward
    for (let i = 0; i < 8; i += 1) {
      const fx = drawX + (i - 3.5) * (3.2 * px);
      const fh = (2.5 + Math.sin(animClockMs * 0.02 + i * 1.4) * 1.5) * px;
      drawPixelRect(ctx, fx, my + 7 * px - fh, 2 * px, fh, i % 2 === 0 ? '#F97316' : '#EF4444');
      drawPixelRect(ctx, fx + px * 0.4, my + 7 * px - fh * 0.6, px, fh * 0.6, '#FDE047');
    }
    ctx.save();
    ctx.font = `800 ${compact ? 11 : 13}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    for (let b = 0; b < 4; b += 1) {
      const p = ((animClockMs + b * 240) % 1100) / 1100;
      const bx = drawX + (b - 1.5) * (9 * px) + Math.sin(p * 5 + b) * 5;
      const by = drawY - 4 * px - p * (16 * px);
      ctx.globalAlpha = clamp(1 - p, 0, 1);
      drawPixelRect(ctx, bx - 7, by - 7, 14, 11, '#065F46');
      drawPixelRect(ctx, bx - 7, by - 7, 14, 2, '#F97316');
      ctx.fillStyle = '#34D399';
      ctx.fillText('$', bx, by + 2);
    }
    ctx.restore();
  } else if (mascotState === 'CLUTCH' || mascotState === 'SESSION_END_VICTORY') {
    // Raised pixel trophy + continuous pixel confetti shower!
    drawPixelTrophy(ctx, drawX + 11 * px, drawY - 3 * px, px * 0.72, animClockMs * 0.0025);
    const confettiColors = ['#FBBF24', '#10B981', '#00F0FF', '#F472B6', '#A78BFA'];
    for (let i = 0; i < 18; i += 1) {
      const p = ((animClockMs * 0.045 + i * 29) % (height * 0.85)) / (height * 0.85);
      const cx = (hash01(i * 17 + 5) * width + Math.sin(p * 8 + i) * 14) % width;
      const cy = p * height;
      drawPixelRect(ctx, cx, cy, px * 0.9, px * 0.9, confettiColors[i % confettiColors.length] ?? '#FBBF24');
    }
  } else if (mascotState === 'ONE_SHOT') {
    // Crisp gleaming star glint beside pixel sunglasses
    const glintP = (animClockMs % 700) / 700;
    if (glintP < 0.75) {
      drawPixelStar(ctx, drawX + 6 * px, drawY - 4 * px, px * 0.75, '#F8FAFC');
      drawPixelStar(ctx, drawX - 8 * px, drawY - 7 * px, px * 0.55, '#00F0FF');
    }
  } else if (mascotState === 'SESSION_END_DEFEAT') {
    // Waving little pixel white flag beside slumped mascot
    const wave = Math.sin(animClockMs * 0.008) * px;
    const fx = drawX + 9 * px;
    const fy = drawY + 4 * px;
    drawPixelRect(ctx, fx, fy - 10 * px, px, 12 * px, '#94A3B8');
    drawPixelRect(ctx, fx + px, fy - 10 * px, 6 * px, 4 * px, '#F8FAFC');
    drawPixelRect(ctx, fx + 5 * px, fy - 10 * px + wave, 2 * px, 4 * px, '#E2E8F0');
  }

  // 7. Non-overlapping Pixel Speech Bubble cleanly above Mascot & below top Banner
  if (telemetry.speechBubble) {
    const bubbleTopAnchor = drawY - 9 * px;
    const minTopY = telemetry.bannerText ? (compact ? 36 : 48) : 10;
    drawPixelSpeechBubble(
      ctx,
      telemetry.speechBubble,
      drawX,
      bubbleTopAnchor,
      width,
      ambientColor,
      compact,
      minTopY,
    );
  }

  // 8. Clean Highlight / Event Banner (never duplicates words!)
  if (telemetry.bannerText && telemetry.bannerTone) {
    drawArenaBanner(ctx, telemetry.bannerText, telemetry.bannerTone, width, compact);
  }

  ctx.restore();
}

export function eventTypeDisplayTone(type: AgentEventType): string {
  switch (type) {
    case 'TEST_PASS':
    case 'BIG_BUILD_WIN':
    case 'FILE_EDIT':
    case 'FILE_CREATE':
      return '#10B981';
    case 'TEST_FAIL':
    case 'ERROR':
    case 'PANIC_DELETE':
    case 'OVERHEAT':
      return '#FF3B5C';
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
    case 'SUBAGENT_RETURN':
    case 'MCP_CALL':
      return '#A78BFA';
    case 'WEB_SEARCH':
    case 'FILE_READ':
    case 'USER_PROMPT':
      return '#00F0FF';
    case 'FILE_DELETE':
    case 'HIGHLIGHT':
      return '#F59E0B';
    default:
      return '#94A3B8';
  }
}
