import type {
  AgentEvent,
  AgentMascotId,
  MatchReplay,
  ReasoningEffort,
} from '../../core/types.js';

export type { AgentMascotId, ReasoningEffort };

export type MascotPose =
  | 'idle'
  | 'walk'
  | 'work'
  | 'think'
  | 'celebrate'
  | 'shock'
  | 'panic'
  | 'overheat'
  | 'cool'
  | 'defeat';

export type MascotEyeExpression =
  | 'normal'
  | 'blink'
  | 'happy'
  | 'wide'
  | 'dizzy'
  | 'cool'
  | 'squint'
  | 'sad';

export type MascotMood =
  | 'neutral'
  | 'happy'
  | 'focused'
  | 'stressed'
  | 'victory'
  | 'defeat'
  | 'cool';

export interface MascotPalette {
  id: AgentMascotId;
  name: string;
  primary: string;
  highlight: string;
  rimHighlight: string;
  shadow: string;
  deepShadow: string;
  outline: string;
  accent: string;
  accentBright: string;
  eye: string;
  cheek: string;
  glow: string;
  floats: boolean;
}

export interface MascotDrawOptions {
  facing?: 1 | -1;
  eyeOverride?: MascotEyeExpression;
  tintColor?: string;
  tintAlpha?: number;
  squashX?: number;
  squashY?: number;
  isSubagent?: boolean;
  sunglassesDrop?: number;
  blink?: boolean;
  alpha?: number;
}

export interface ArenaSubagentState {
  id: string;
  role: string;
  filePath?: string;
  state: 'spawning' | 'working' | 'returning';
  progress: number;
}

export type ArenaToolSpriteKind =
  | 'read_search'
  | 'edit_create'
  | 'terminal_build'
  | 'test_validation'
  | 'web_mcp'
  | 'reasoning'
  | 'follow_up_prompt'
  | 'subagent'
  | 'delete'
  | 'panic_delete'
  | 'overheat'
  | 'celebrate'
  | 'highlight'
  | 'idle';

export type ArenaMascotState =
  | 'SESSION_START'
  | 'USER_PROMPT'
  | 'IDLE'
  | 'MOVING'
  | 'FILE_READ'
  | 'THINKING'
  | 'FILE_EDIT'
  | 'FILE_CREATE'
  | 'FILE_DELETE'
  | 'PANIC_DELETE'
  | 'MCP_CALL'
  | 'WEB_SEARCH'
  | 'COMMAND_RUN'
  | 'TEST_PASS'
  | 'BIG_BUILD_WIN'
  | 'TEST_FAIL'
  | 'ERROR'
  | 'OVERHEAT'
  | 'SUBAGENT_SPAWN'
  | 'SUBAGENT_WORK'
  | 'SUBAGENT_RETURN'
  | 'LOOP_DETECTED'
  | 'TOKEN_BURN'
  | 'CLUTCH'
  | 'ONE_SHOT'
  | 'SESSION_END_VICTORY'
  | 'SESSION_END_DEFEAT';

export interface ArenaTelemetry {
  effort: ReasoningEffort;
  health: number;
  activeSubagents: ArenaSubagentState[];
  activeFilePath?: string;
  mascotState: ArenaMascotState;
  toolCategory?: ArenaToolSpriteKind;
  speechBubble?: string;
  mood: MascotMood;
  toolBadge?: string;
  diffAdded?: number;
  diffRemoved?: number;
  shakeIntensity: number;
  bannerText?: string;
  bannerTone?: 'gold' | 'emerald' | 'crimson' | 'amber' | 'cyan';
}

export interface RenderArenaFrameParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  replay: MatchReplay;
  visibleEvents: AgentEvent[];
  currentTimeMs: number;
  nowMs: number;
  streamerMode: boolean;
  compact?: boolean;
}
