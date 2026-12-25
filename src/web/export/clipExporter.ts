import { drawModelId, drawTruncatedText } from './canvasText.js';
import { exportMatchSlug } from './matchSlug.js';

import {
  buildPlaybackTimeline,
  formatActionLogLabel,
  groupActionLogEvents,
  isPublicModelId,
  sanitizeMatchReplay,
  type ActionLogEntry,
  type AgentEvent,
  type AgentEventType,
  type AgentMascotId,
  type MatchReplay,
  type ReasoningEffort,
  type TimelineMode,
} from '../../core/index.js';
import { sfxEngine } from '../audio/sfx.js';
import { resolveExportClipRange, type ClipTrimRange } from '../utils/clipTrim.js';
import { resolveLivePromptProgress } from '../utils/displayHelpers.js';
import {
  computeArenaTelemetry,
  drawMascotMiniIcon,
  drawMascotPortrait,
  eventTypeDisplayTone,
  getMascotPalette,
  renderArenaFrame,
  type ArenaTelemetry,
} from '../sprites/index.js';

export { exportMatchSlug } from './matchSlug.js';

export type ExportAspect = '16:9' | '9:16';
export type ExportResolution = '720p' | '1080p';

export interface ExportClipOptions {
  replay: MatchReplay;
  streamerMode: boolean;
  startMs: number;
  endMs: number;
  trimRange?: ClipTrimRange;
  aspect: ExportAspect;
  resolution: ExportResolution;
  playbackSpeed: number;
  fps?: number;
  includeAudio?: boolean;
  timelineMode?: TimelineMode;
  customTitle?: string;
  onProgress?: (pct: number) => void;
  signal?: AbortSignal;
}

export interface ExportClipResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  fileName: string;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface CodecSupportInfo {
  supported: boolean;
  mimeType: string | null;
  extension: string;
  reason?: string;
}

interface ExportMapNode {
  filePath: string;
  label: string;
  folder: string;
  x: number;
  y: number;
}

interface ExportMapCluster {
  folder: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExportMapLayout {
  nodes: ExportMapNode[];
  clusters: ExportMapCluster[];
  nodeByPath: Map<string, ExportMapNode>;
}

const VIDEO_AUDIO_CODECS: Array<{ mimeType: string; extension: string }> = [
  { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
  { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
  { mimeType: 'video/webm', extension: 'webm' },
  { mimeType: 'video/mp4', extension: 'mp4' },
];

const VIDEO_ONLY_CODECS: Array<{ mimeType: string; extension: string }> = [
  { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
  { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
  { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
  { mimeType: 'video/webm', extension: 'webm' },
  { mimeType: 'video/mp4', extension: 'mp4' },
];

const MAX_UNPACED_EXPORT_MS = 180_000;

export function detectExportCodecSupport(): CodecSupportInfo {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      supported: false,
      mimeType: null,
      extension: 'webm',
      reason: 'Video export requires a browser environment.',
    };
  }
  if (typeof MediaRecorder === 'undefined') {
    return {
      supported: false,
      mimeType: null,
      extension: 'webm',
      reason:
        'This browser does not support video recording. Try Chrome, Edge, or Firefox, or save a PNG snapshot instead.',
    };
  }

  const probeCanvas = document.createElement('canvas');
  if (typeof probeCanvas.captureStream !== 'function') {
    return {
      supported: false,
      mimeType: null,
      extension: 'webm',
      reason:
        'Video canvas capture is unavailable in this browser. Update your browser or save a PNG snapshot instead.',
    };
  }

  for (const candidate of VIDEO_ONLY_CODECS) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return {
        supported: true,
        mimeType: candidate.mimeType,
        extension: candidate.extension,
      };
    }
  }

  return {
    supported: false,
    mimeType: null,
    extension: 'webm',
    reason:
      'No compatible WebM/MP4 video codec was found in this browser. You can still save a PNG snapshot.',
  };
}

function pickAudioVideoCodec(): { mimeType: string; extension: string } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const candidate of VIDEO_AUDIO_CODECS) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) {
      return candidate;
    }
  }
  return null;
}

export function getExportDimensions(
  aspect: ExportAspect,
  resolution: ExportResolution,
): { width: number; height: number } {
  if (aspect === '16:9') {
    return resolution === '1080p' ? { width: 1920, height: 1080 } : { width: 1280, height: 720 };
  }
  return resolution === '1080p' ? { width: 1080, height: 1920 } : { width: 720, height: 1280 };
}

function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatUsd(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return '$0.00';
  if (cost < 0.01) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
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

export interface ExportFrameHudMeta {
  activeModel: string;
  extraModelsCount: number;
  currentPrompt: number;
  totalPrompts: number;
  promptCounterLabel: string | null;
  isOneShotPrompt: boolean;
}

export function prepareExportReplay(
  replay: MatchReplay,
  streamerMode: boolean,
  customTitle?: string,
): MatchReplay {
  if (streamerMode) return sanitizeMatchReplay(replay);
  const resolvedTitle = customTitle?.trim() || replay.conversationTitle?.trim() || replay.title;
  return resolvedTitle !== replay.title ? { ...replay, title: resolvedTitle } : replay;
}

/**
 * Resolves live HUD telemetry for exported video frames:
 * - Active turn's exact model ID (updating live on mid-session model switches)
 * - Distinct extra model count (+N)
 * - Live PROMPT X/Y counter & 1-SHOT badge
 */
export function resolveExportFrameMeta(
  replay: MatchReplay,
  visibleEvents: readonly AgentEvent[],
  streamerMode: boolean,
): ExportFrameHudMeta {
  const isDemo = replay.source === 'demo';
  const allowModel = (raw?: string): boolean => {
    const trimmed = raw?.trim() ?? '';
    if (!trimmed || trimmed.toLowerCase() === 'unknown model') return false;
    return !streamerMode || isDemo || isPublicModelId(trimmed);
  };

  let activeModel: string | undefined;
  for (let i = visibleEvents.length - 1; i >= 0; i -= 1) {
    const eventModel = visibleEvents[i]?.model?.trim();
    if (eventModel) {
      activeModel = allowModel(eventModel) ? eventModel : 'Unknown model';
      break;
    }
  }
  if (activeModel === undefined) {
    const firstModel = replay.events.find((event) => event.model?.trim())?.model ?? replay.model;
    activeModel = allowModel(firstModel) ? firstModel.trim() : 'Unknown model';
  }

  const distinctModels = new Set<string>();
  const sourceModels =
    replay.modelsUsed && replay.modelsUsed.length > 0
      ? replay.modelsUsed
      : replay.model
        ? [replay.model]
        : [];
  for (const m of sourceModels) {
    if (allowModel(m)) distinctModels.add(m.trim().toLowerCase());
  }
  if (activeModel !== 'Unknown model') {
    distinctModels.add(activeModel.toLowerCase());
  }
  const extraModelsCount = Math.max(0, distinctModels.size - 1);

  const { current: currentPrompt, total: totalPrompts } = resolveLivePromptProgress(
    replay,
    visibleEvents,
  );

  const promptCounterLabel = totalPrompts > 0 ? `PROMPT ${currentPrompt}/${totalPrompts}` : null;
  const isOneShotPrompt = replay.outcome === 'VICTORY' && totalPrompts === 1;

  return {
    activeModel,
    extraModelsCount,
    currentPrompt,
    totalPrompts,
    promptCounterLabel,
    isOneShotPrompt,
  };
}

function buildGroupedExportLog(visibleEvents: AgentEvent[]): ActionLogEntry[] {
  const grouped = groupActionLogEvents(visibleEvents);
  if (grouped.length > 0) return grouped;

  const fallback = visibleEvents.filter(
    (e) => e.type !== 'TOKEN_UPDATE' && e.type !== 'THINKING',
  );
  return fallback.map((ev) => ({
    id: ev.id,
    event: ev,
    label: formatActionLogLabel(ev),
    count: 1,
    offsetMs: ev.offsetMs,
    eventIds: [ev.id],
  }));
}

/**
 * Draws a plain-English label with an optional crisp inline `×N` badge that never gets clipped.
 */
function drawLabelWithCount(params: {
  ctx: CanvasRenderingContext2D;
  label: string;
  count: number;
  x: number;
  centerY: number;
  maxWidth: number;
  labelFont: string;
  labelColor: string;
  badgeFont: string;
  badgeHeight: number;
  accentColor: string;
  scale: number;
}): void {
  const {
    ctx,
    label,
    count,
    x,
    centerY,
    maxWidth,
    labelFont,
    labelColor,
    badgeFont,
    badgeHeight,
    accentColor,
    scale,
  } = params;

  ctx.save();
  ctx.textBaseline = 'middle';

  if (count <= 1) {
    ctx.font = labelFont;
    ctx.fillStyle = labelColor;
    drawTruncatedText(ctx, label, x, centerY, maxWidth);
    ctx.restore();
    return;
  }

  const countText = `×${count}`;
  ctx.font = badgeFont;
  const countTextW = ctx.measureText(countText).width;
  const badgePadX = 6 * scale;
  const badgeW = countTextW + badgePadX * 2;
  const badgeGap = 7 * scale;
  const availLabelW = Math.max(24 * scale, maxWidth - badgeW - badgeGap);

  ctx.font = labelFont;
  let renderedLabel = label;
  if (ctx.measureText(renderedLabel).width > availLabelW) {
    while (renderedLabel.length > 2 && ctx.measureText(`${renderedLabel}…`).width > availLabelW) {
      renderedLabel = renderedLabel.slice(0, -1);
    }
    renderedLabel = `${renderedLabel}…`;
  }

  ctx.fillStyle = labelColor;
  ctx.fillText(renderedLabel, x, centerY);

  const measuredLabelW = ctx.measureText(renderedLabel).width;
  const badgeX = x + measuredLabelW + badgeGap;
  const badgeY = centerY - badgeHeight / 2;

  drawRoundedPill(
    ctx,
    badgeX,
    badgeY,
    badgeW,
    badgeHeight,
    4 * scale,
    'rgba(15, 23, 42, 0.92)',
    accentColor,
    1.1 * scale,
  );

  ctx.font = badgeFont;
  ctx.fillStyle = '#F8FAFC';
  ctx.fillText(countText, badgeX + badgePadX, centerY + 0.5 * scale);
  ctx.restore();
}

function drawChamferBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
  fill: string,
  stroke: string,
  lineWidth = 1.5,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - cut, y);
  ctx.lineTo(x + w, y + cut);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + cut, y + h);
  ctx.lineTo(x, y + h - cut);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  stroke?: string,
  lineWidth = 1,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  ctx.restore();
}


function drawLockBadge(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  topY: number,
  scale: number,
  large = false,
): number {
  const h = (large ? 26 : 21) * scale;
  const fontSize = (large ? 11.5 : 10) * scale;
  ctx.save();
  ctx.font = `700 ${fontSize}px "Chakra Petch", sans-serif`;
  const textW = ctx.measureText('PRIVATE').width;
  const iconW = (large ? 12 : 10) * scale;
  const padX = (large ? 10 : 8) * scale;
  const w = padX * 2 + iconW + 6 * scale + textW;
  const x = rightX - w;

  drawRoundedPill(
    ctx,
    x,
    topY,
    w,
    h,
    4 * scale,
    'rgba(0, 240, 255, 0.12)',
    'rgba(0, 240, 255, 0.5)',
    1.2 * scale,
  );

  // Crisp tiny lock glyph
  const lx = x + padX;
  const ly = topY + h / 2;
  const bw = iconW * 0.85;
  const bh = iconW * 0.62;
  ctx.strokeStyle = '#00F0FF';
  ctx.lineWidth = 1.6 * scale;
  ctx.beginPath();
  ctx.arc(lx + bw / 2, ly - bh * 0.15, bw * 0.34, Math.PI, 0, false);
  ctx.stroke();

  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(lx, ly - bh * 0.1, bw, bh);

  ctx.fillStyle = '#E0F2FE';
  ctx.textBaseline = 'middle';
  ctx.fillText('PRIVATE', lx + iconW + 5 * scale, ly + 0.5 * scale);
  ctx.restore();

  return w;
}

function effortVisualSpec(effort: ReasoningEffort): {
  bars: number;
  color: string;
  label: string;
  pulse: boolean;
} {
  switch (effort) {
    case 'max':
      return { bars: 4, color: '#F43F5E', label: 'MAX', pulse: true };
    case 'high':
      return { bars: 3, color: '#F59E0B', label: 'HIGH', pulse: false };
    case 'medium':
      return { bars: 2, color: '#10B981', label: 'MED', pulse: false };
    case 'low':
    default:
      return { bars: 1, color: '#38BDF8', label: 'LOW', pulse: false };
  }
}

function healthColor(health: number): string {
  if (health >= 65) return '#10B981';
  if (health >= 35) return '#F59E0B';
  return '#FF3B5C';
}

function drawEffortMeter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  effort: ReasoningEffort,
  scale: number,
  nowMs: number,
  large: boolean,
): void {
  const spec = effortVisualSpec(effort);
  const pulseAlpha = spec.pulse ? 0.72 + Math.sin(nowMs * 0.014) * 0.28 : 1;

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#8B9BB4';
  ctx.font = `700 ${(large ? 13 : 10.5) * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('EFFORT', x, y + (large ? 14 : 11) * scale);

  ctx.fillStyle = spec.color;
  ctx.textAlign = 'right';
  ctx.font = `700 ${(large ? 13.5 : 11) * scale}px "Chakra Petch", sans-serif`;
  const tierText = spec.pulse ? `⚡ ${spec.label}` : spec.label;
  ctx.fillText(tierText, x + w, y + (large ? 14 : 11) * scale);
  ctx.textAlign = 'left';

  const barTop = y + (large ? 24 : 18) * scale;
  const barH = Math.max(8 * scale, h - (large ? 26 : 20) * scale);
  const gap = (large ? 8 : 5) * scale;
  const barW = (w - gap * 3) / 4;

  for (let i = 0; i < 4; i += 1) {
    const bx = x + i * (barW + gap);
    const active = i < spec.bars;
    ctx.fillStyle = '#182132';
    ctx.fillRect(bx, barTop, barW, barH);
    ctx.strokeStyle = active ? spec.color : '#26324A';
    ctx.lineWidth = 1.2 * scale;
    ctx.strokeRect(bx + 0.5, barTop + 0.5, barW - 1, barH - 1);

    if (active) {
      ctx.save();
      ctx.globalAlpha = i === 3 && spec.pulse ? pulseAlpha : 1;
      ctx.fillStyle = spec.color;
      ctx.fillRect(bx + 1.5 * scale, barTop + 1.5 * scale, barW - 3 * scale, barH - 3 * scale);
      // Crisp top highlight strip
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(bx + 1.5 * scale, barTop + 1.5 * scale, barW - 3 * scale, Math.max(2, barH * 0.24));
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawHealthBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  health: number,
  scale: number,
  nowMs: number,
  large: boolean,
): void {
  const clamped = Math.max(0, Math.min(100, Math.round(health)));
  const color = healthColor(clamped);
  const isCritical = clamped < 35;
  const pulse = isCritical ? 0.68 + Math.sin(nowMs * 0.016) * 0.32 : 1;

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#8B9BB4';
  ctx.font = `700 ${(large ? 13 : 10.5) * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('HEALTH', x, y + (large ? 14 : 11) * scale);

  ctx.fillStyle = color;
  ctx.textAlign = 'right';
  ctx.font = `700 ${(large ? 14 : 11.5) * scale}px "JetBrains Mono", monospace`;
  ctx.fillText(`${clamped}%`, x + w, y + (large ? 14 : 11) * scale);
  ctx.textAlign = 'left';

  const barTop = y + (large ? 24 : 18) * scale;
  const barH = Math.max(8 * scale, h - (large ? 26 : 20) * scale);

  ctx.fillStyle = '#182132';
  ctx.fillRect(x, barTop, w, barH);
  ctx.strokeStyle = isCritical ? color : '#26324A';
  ctx.lineWidth = (isCritical ? 1.6 : 1.2) * scale;
  ctx.strokeRect(x + 0.5, barTop + 0.5, w - 1, barH - 1);

  const innerW = Math.max(0, (w - 4 * scale) * (clamped / 100));
  if (innerW > 0) {
    ctx.save();
    ctx.globalAlpha = pulse;
    ctx.fillStyle = color;
    ctx.fillRect(x + 2 * scale, barTop + 2 * scale, innerW, barH - 4 * scale);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(x + 2 * scale, barTop + 2 * scale, innerW, Math.max(2, barH * 0.24));
    ctx.restore();
  }

  // Subtle 25% tactical ticks
  ctx.fillStyle = 'rgba(11, 14, 20, 0.45)';
  for (let i = 1; i < 4; i += 1) {
    const tx = x + (w * i) / 4;
    ctx.fillRect(tx, barTop + 2 * scale, 1.5 * scale, barH - 4 * scale);
  }
  ctx.restore();
}

/**
 * 16:9 Top Full Fighter Card
 */
function renderHorizontalFighterCard(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  replay: MatchReplay;
  telemetry: ArenaTelemetry;
  hudMeta: ExportFrameHudMeta;
  streamerMode: boolean;
  nowMs: number;
}): void {
  const { ctx, x, y, w, h, scale, replay, telemetry, hudMeta, streamerMode, nowMs } = params;
  const mascotId = resolveMascotId(replay);
  const palette = getMascotPalette(mascotId);

  drawChamferBox(ctx, x, y, w, h, 12 * scale, '#111827', '#243047', 1.6 * scale);

  // Subtle top accent highlight line
  ctx.save();
  ctx.fillStyle = palette.glow;
  ctx.globalAlpha = 0.65;
  ctx.fillRect(x + 2 * scale, y + 1, w - 16 * scale, 2 * scale);
  ctx.restore();

  const portraitSize = Math.round(h - 20 * scale);
  const portraitX = Math.round(x + 14 * scale);
  const portraitY = Math.round(y + (h - portraitSize) / 2);
  drawMascotPortrait(ctx, mascotId, portraitX, portraitY, portraitSize, telemetry.mood);

  // Identity block (exact live model + optional +N pill + agentLabel + match title)
  const idX = portraitX + portraitSize + 14 * scale;
  const idMaxW = 376 * scale;

  ctx.save();
  let modelMaxW = idMaxW;
  let extraPillW = 0;
  const extraText = hudMeta.extraModelsCount > 0 ? `+${hudMeta.extraModelsCount}` : null;
  if (extraText) {
    ctx.font = `700 ${11 * scale}px "JetBrains Mono", monospace`;
    extraPillW = ctx.measureText(extraText).width + 12 * scale;
    modelMaxW = Math.max(80 * scale, idMaxW - extraPillW - 8 * scale);
  }

  // Exact Live Model Name
  ctx.fillStyle = '#F8FAFC';
  const renderedModelW = drawModelId(
    ctx, hudMeta.activeModel, idX, y + 34 * scale, modelMaxW, 18.5 * scale, 13 * scale,
  );

  if (extraText && extraPillW > 0) {
    const pillX = idX + renderedModelW + 8 * scale;
    drawRoundedPill(
      ctx,
      pillX,
      y + 18 * scale,
      extraPillW,
      19 * scale,
      4 * scale,
      'rgba(0, 240, 255, 0.14)',
      'rgba(0, 240, 255, 0.55)',
      1.1 * scale,
    );
    ctx.fillStyle = '#38BDF8';
    ctx.font = `700 ${10.5 * scale}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText(extraText, pillX + 6 * scale, y + 28 * scale);
    ctx.textBaseline = 'alphabetic';
  }

  // Agent label pill
  const agentTag = replay.agentLabel || replay.agent.toUpperCase();
  ctx.font = `700 ${11 * scale}px "Chakra Petch", sans-serif`;
  const tagW = Math.min(ctx.measureText(agentTag).width + 16 * scale, idMaxW * 0.55);
  drawRoundedPill(
    ctx,
    idX,
    y + 47 * scale,
    tagW,
    21 * scale,
    4 * scale,
    'rgba(15, 23, 42, 0.9)',
    palette.glow,
    1.2 * scale,
  );
  ctx.fillStyle = palette.highlight;
  ctx.textBaseline = 'middle';
  drawTruncatedText(ctx, agentTag, idX + 8 * scale, y + 58 * scale, tagW - 16 * scale);

  // Short match title next to agent tag
  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 ${12.5 * scale}px "Chakra Petch", sans-serif`;
  drawTruncatedText(
    ctx,
    replay.title,
    idX + tagW + 10 * scale,
    y + 58 * scale,
    Math.max(40 * scale, idMaxW - tagW - 10 * scale),
  );
  ctx.restore();

  // Effort 4-bar meter
  const meterY = y + 20 * scale;
  const meterH = h - 40 * scale;
  const effortX = x + Math.round(w * 0.44);
  const effortW = Math.round(w * 0.175);
  drawEffortMeter(ctx, effortX, meterY, effortW, meterH, telemetry.effort, scale, nowMs, false);

  // Health bar
  const healthX = effortX + effortW + 24 * scale;
  const healthW = Math.round(w * 0.21);
  drawHealthBar(ctx, healthX, meterY, healthW, meterH, telemetry.health, scale, nowMs, false);

  // Right corner: ClutchCast watermark + Outcome + discrete PRIVATE lock badge
  const rightEdge = x + w - 16 * scale;
  ctx.save();
  ctx.textAlign = 'right';
  ctx.fillStyle = '#00F0FF';
  ctx.font = `700 ${13 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('CLUTCHCAST', rightEdge, y + 30 * scale);
  ctx.restore();

  if (streamerMode) {
    drawLockBadge(ctx, rightEdge, y + 44 * scale, scale, false);
  } else {
    const outcomeColor =
      replay.outcome === 'VICTORY'
        ? '#10B981'
        : replay.outcome === 'DEFEAT'
          ? '#FF3B5C'
          : '#F59E0B';
    ctx.save();
    ctx.textAlign = 'right';
    ctx.fillStyle = outcomeColor;
    ctx.font = `700 ${13 * scale}px "Chakra Petch", sans-serif`;
    ctx.fillText(replay.outcome, rightEdge, y + 58 * scale);
    ctx.restore();
  }
}

/**
 * 9:16 Top (~18%) Hero Fighter Card — super-legible for mobile TikTok/Reels/Shorts viewing
 */
function renderVerticalFighterCard(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  replay: MatchReplay;
  telemetry: ArenaTelemetry;
  hudMeta: ExportFrameHudMeta;
  streamerMode: boolean;
  nowMs: number;
}): void {
  const { ctx, x, y, w, h, scale, replay, telemetry, hudMeta, streamerMode, nowMs } = params;
  const mascotId = resolveMascotId(replay);
  const palette = getMascotPalette(mascotId);

  drawChamferBox(ctx, x, y, w, h, 14 * scale, '#111827', '#26354E', 2 * scale);

  // Top luminous accent edge
  ctx.save();
  ctx.fillStyle = palette.glow;
  ctx.globalAlpha = 0.75;
  ctx.fillRect(x + 2 * scale, y + 1, w - 18 * scale, 3 * scale);
  ctx.restore();

  const innerPad = 16 * scale;
  const portraitSize = Math.round(Math.min(104 * scale, h * 0.48));
  const portraitX = Math.round(x + innerPad);
  const portraitY = Math.round(y + innerPad);

  drawMascotPortrait(ctx, mascotId, portraitX, portraitY, portraitSize, telemetry.mood);

  // Right of portrait: brand/PRIVATE badge + agentLabel + PROMPT X/Y + 1-SHOT + exact live model
  const textX = portraitX + portraitSize + 16 * scale;
  const rightEdge = x + w - innerPad;

  // Discrete PRIVATE badge on top-right if streamerMode ON
  let reservedRightW = 0;
  if (streamerMode) {
    reservedRightW = drawLockBadge(ctx, rightEdge, portraitY, scale, true) + 8 * scale;
  } else {
    ctx.save();
    ctx.textAlign = 'right';
    ctx.fillStyle = '#00F0FF';
    ctx.font = `700 ${13 * scale}px "Chakra Petch", sans-serif`;
    ctx.fillText('CLUTCHCAST', rightEdge, portraitY + 17 * scale);
    reservedRightW = ctx.measureText('CLUTCHCAST').width + 12 * scale;
    ctx.restore();
  }

  // Top badge row: Agent label + live PROMPT X/Y + optional 1-SHOT badge
  const agentTag = replay.agentLabel || replay.agent.toUpperCase();
  ctx.save();
  ctx.font = `700 ${13 * scale}px "Chakra Petch", sans-serif`;
  const maxBadgeRight = rightEdge - reservedRightW;
  const badgeGap = 8 * scale;
  const agentTextW = ctx.measureText(agentTag).width;
  ctx.font = `700 ${11.5 * scale}px "JetBrains Mono", monospace`;
  const promptW = hudMeta.promptCounterLabel
    ? ctx.measureText(hudMeta.promptCounterLabel).width + 14 * scale
    : 0;
  ctx.font = `700 ${11.5 * scale}px "Chakra Petch", sans-serif`;
  const oneShotW = hudMeta.isOneShotPrompt ? ctx.measureText('1-SHOT').width + 14 * scale : 0;
  const reservedBadgesW = (promptW ? promptW + badgeGap : 0)
    + (oneShotW ? oneShotW + badgeGap : 0);
  const tagW = Math.min(agentTextW + 18 * scale, maxBadgeRight - textX - reservedBadgesW);
  drawRoundedPill(
    ctx,
    textX,
    portraitY,
    tagW,
    26 * scale,
    5 * scale,
    'rgba(15, 23, 42, 0.92)',
    palette.glow,
    1.5 * scale,
  );
  ctx.fillStyle = palette.highlight;
  ctx.textBaseline = 'middle';
  ctx.font = `700 ${13 * scale}px "Chakra Petch", sans-serif`;
  drawTruncatedText(ctx, agentTag, textX + 9 * scale, portraitY + 13.5 * scale, tagW - 18 * scale);

  let badgeX = textX + tagW + badgeGap;

  if (hudMeta.promptCounterLabel) {
    ctx.font = `700 ${11.5 * scale}px "JetBrains Mono", monospace`;
    const pW = ctx.measureText(hudMeta.promptCounterLabel).width + 14 * scale;
    if (badgeX + pW <= maxBadgeRight) {
      drawRoundedPill(
        ctx,
        badgeX,
        portraitY + 1 * scale,
        pW,
        24 * scale,
        4 * scale,
        'rgba(56, 189, 248, 0.14)',
        'rgba(56, 189, 248, 0.5)',
        1.2 * scale,
      );
      ctx.fillStyle = '#38BDF8';
      ctx.fillText(hudMeta.promptCounterLabel, badgeX + 7 * scale, portraitY + 13.5 * scale);
      badgeX += pW + 6 * scale;
    }
  }

  if (hudMeta.isOneShotPrompt) {
    ctx.font = `700 ${11.5 * scale}px "Chakra Petch", sans-serif`;
    const osW = ctx.measureText('1-SHOT').width + 14 * scale;
    if (badgeX + osW <= maxBadgeRight) {
      drawRoundedPill(
        ctx,
        badgeX,
        portraitY + 1 * scale,
        osW,
        24 * scale,
        4 * scale,
        'rgba(16, 185, 129, 0.18)',
        'rgba(16, 185, 129, 0.7)',
        1.2 * scale,
      );
      ctx.fillStyle = '#34D399';
      ctx.fillText('1-SHOT', badgeX + 7 * scale, portraitY + 13.5 * scale);
    }
  }

  // Exact Live Model Name + optional +N models pill
  const extraText = hudMeta.extraModelsCount > 0 ? `+${hudMeta.extraModelsCount}` : null;
  let extraPillW = 0;
  if (extraText) {
    ctx.font = `700 ${13 * scale}px "JetBrains Mono", monospace`;
    extraPillW = ctx.measureText(extraText).width + 14 * scale;
  }
  const availModelW = Math.max(
    110 * scale,
    rightEdge - textX - (extraPillW > 0 ? extraPillW + 10 * scale : 0),
  );

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#F8FAFC';
  drawModelId(
    ctx, hudMeta.activeModel, textX, portraitY + 64 * scale, availModelW, 26 * scale, 16 * scale,
  );

  if (extraText && extraPillW > 0) {
    const pillX = rightEdge - extraPillW;
    drawRoundedPill(
      ctx,
      pillX,
      portraitY + 42 * scale,
      extraPillW,
      24 * scale,
      5 * scale,
      'rgba(0, 240, 255, 0.14)',
      'rgba(0, 240, 255, 0.55)',
      1.3 * scale,
    );
    ctx.fillStyle = '#38BDF8';
    ctx.font = `700 ${12.5 * scale}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';
    ctx.fillText(extraText, pillX + 7 * scale, portraitY + 54.5 * scale);
    ctx.textBaseline = 'alphabetic';
  }

  // Subtle brand + title line under model name
  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 ${13.5 * scale}px "Chakra Petch", sans-serif`;
  const subtitle = streamerMode ? `CLUTCHCAST • ${replay.title}` : replay.title;
  drawTruncatedText(
    ctx,
    subtitle,
    textX,
    portraitY + 94 * scale,
    Math.max(120 * scale, rightEdge - textX),
  );
  ctx.restore();

  // Bottom half of Fighter Card: Large EFFORT 4-bar meter + HEALTH bar side-by-side
  const metersY = portraitY + portraitSize + 14 * scale;
  const metersH = Math.max(46 * scale, y + h - metersY - 14 * scale);
  const metersGap = 20 * scale;
  const totalMetersW = w - innerPad * 2;
  const effortW = Math.round(totalMetersW * 0.45);
  const healthW = totalMetersW - effortW - metersGap;

  drawEffortMeter(ctx, x + innerPad, metersY, effortW, metersH, telemetry.effort, scale, nowMs, true);
  drawHealthBar(
    ctx,
    x + innerPad + effortW + metersGap,
    metersY,
    healthW,
    metersH,
    telemetry.health,
    scale,
    nowMs,
    true,
  );
}

/**
 * Compact privacy-safe Map layout for 16:9 horizontal export ONLY (no minimap in 9:16).
 */
export function computeExportMapLayout(
  files: string[],
  width: number,
  height: number,
  streamerMode: boolean,
): ExportMapLayout {
  const uniqueFiles = files.length > 0 ? Array.from(new Set(files)) : ['workspace/app'];
  const groups = new Map<string, string[]>();

  for (const file of uniqueFiles) {
    const normalized = file.replace(/\\/g, '/');
    const lastSlash = normalized.lastIndexOf('/');
    const folder = lastSlash > 0 ? normalized.slice(0, lastSlash) : 'root';
    const existing = groups.get(folder) ?? [];
    existing.push(file);
    groups.set(folder, existing);
  }

  const folderEntries = Array.from(groups.entries());
  const cols = folderEntries.length > 3 ? 2 : 1;
  const rows = Math.max(1, Math.ceil(folderEntries.length / cols));

  const padX = 12;
  const padY = 12;
  const usableW = Math.max(100, width - padX * 2);
  const usableH = Math.max(100, height - padY * 2);
  const cellW = usableW / cols;
  const cellH = usableH / rows;

  const nodes: ExportMapNode[] = [];
  const clusters: ExportMapCluster[] = [];
  const nodeByPath = new Map<string, ExportMapNode>();

  let modCounter = 1;
  folderEntries.forEach(([folder, folderFiles], groupIdx) => {
    const col = groupIdx % cols;
    const row = Math.floor(groupIdx / cols);
    const boxPad = 6;
    const bx = padX + col * cellW + boxPad;
    const by = padY + row * cellH + boxPad;
    const bw = Math.max(60, cellW - boxPad * 2);
    const bh = Math.max(52, cellH - boxPad * 2);

    const clusterLabel = streamerMode
      ? `ZONE ${String(groupIdx + 1).padStart(2, '0')}`
      : folder.length > 16
        ? `…${folder.slice(-14)}`
        : folder.toUpperCase();

    clusters.push({ folder, label: clusterLabel, x: bx, y: by, w: bw, h: bh });

    const count = folderFiles.length;
    const subCols = Math.max(1, Math.ceil(Math.sqrt(count)));
    const subRows = Math.max(1, Math.ceil(count / subCols));

    folderFiles.forEach((filePath, idx) => {
      const sc = idx % subCols;
      const sr = Math.floor(idx / subCols);
      const nx = bx + ((sc + 0.5) / subCols) * bw;
      const ny = by + 22 + ((sr + 0.5) / subRows) * Math.max(24, bh - 34);

      const rawBase = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
      const safeLabel = streamerMode
        ? `MOD ${String(modCounter).padStart(2, '0')}`
        : rawBase.length > 13
          ? `${rawBase.slice(0, 11)}…`
          : rawBase;
      modCounter += 1;

      const node: ExportMapNode = {
        filePath,
        label: safeLabel,
        folder,
        x: nx,
        y: ny,
      };
      nodes.push(node);
      nodeByPath.set(filePath, node);
    });
  });

  return { nodes, clusters, nodeByPath };
}

/**
 * Renders the compact 16:9 left MAP panel (zero SECTORS // NODES jargon, shows mini-mascot + subagent dots).
 */
function renderExportMapPanel(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  replay: MatchReplay;
  layout: ExportMapLayout;
  visibleEvents: AgentEvent[];
  telemetry: ArenaTelemetry;
  currentTimeMs: number;
  nowMs: number;
}): void {
  const { ctx, x, y, w, h, scale, replay, layout, visibleEvents, telemetry, currentTimeMs, nowMs } =
    params;

  drawChamferBox(ctx, x, y, w, h, 10 * scale, '#111827', '#243047', 1.5 * scale);

  // Clean header: MAP (no SECTORS // NODES or 60 FPS RADAR jargon)
  const headerH = 30 * scale;
  ctx.save();
  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(x + 12 * scale, y + 11 * scale, 7 * scale, 7 * scale);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${12 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('MAP', x + 25 * scale, y + 19 * scale);

  if (telemetry.activeSubagents.length > 0) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#A78BFA';
    ctx.font = `700 ${10 * scale}px "Chakra Petch", sans-serif`;
    ctx.fillText(
      `+${telemetry.activeSubagents.length} HELPER${telemetry.activeSubagents.length > 1 ? 'S' : ''}`,
      x + w - 12 * scale,
      y + 19 * scale,
    );
    ctx.textAlign = 'left';
  }

  ctx.strokeStyle = '#222B3C';
  ctx.beginPath();
  ctx.moveTo(x, y + headerH);
  ctx.lineTo(x + w, y + headerH);
  ctx.stroke();
  ctx.restore();

  const innerX = x + 2;
  const innerY = y + headerH;
  const innerW = w - 4;
  const innerH = h - headerH - 2;
  const mascotId = resolveMascotId(replay);
  const palette = getMascotPalette(mascotId);

  ctx.save();
  ctx.beginPath();
  ctx.rect(innerX, innerY, innerW, innerH);
  ctx.clip();
  ctx.translate(innerX, innerY);

  // Dark tactical background + subtle grid
  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(0, 0, innerW, innerH);

  ctx.strokeStyle = 'rgba(139, 155, 180, 0.08)';
  ctx.lineWidth = 1;
  const step = Math.round(22 * scale);
  for (let gx = 0; gx <= innerW; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx + 0.5, 0);
    ctx.lineTo(gx + 0.5, innerH);
    ctx.stroke();
  }
  for (let gy = 0; gy <= innerH; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy + 0.5);
    ctx.lineTo(innerW, gy + 0.5);
    ctx.stroke();
  }

  // Folder zone clusters
  for (const cluster of layout.clusters) {
    ctx.fillStyle = 'rgba(18, 25, 39, 0.78)';
    ctx.strokeStyle = 'rgba(38, 50, 74, 0.9)';
    ctx.lineWidth = 1;
    ctx.fillRect(cluster.x, cluster.y, cluster.w, cluster.h);
    ctx.strokeRect(cluster.x + 0.5, cluster.y + 0.5, cluster.w - 1, cluster.h - 1);

    ctx.fillStyle = '#00F0FF';
    ctx.fillRect(cluster.x, cluster.y, 4 * scale, 2 * scale);
    ctx.fillRect(cluster.x, cluster.y, 2 * scale, 4 * scale);

    ctx.fillStyle = '#8B9BB4';
    ctx.font = `600 ${9 * scale}px "JetBrains Mono", monospace`;
    drawTruncatedText(ctx, cluster.label, cluster.x + 6 * scale, cluster.y + 12 * scale, cluster.w - 12 * scale);
  }

  // File events & touch states
  const fileEvents = visibleEvents.filter((e) => e.filePath && layout.nodeByPath.has(e.filePath));
  const touchCounts = new Map<string, number>();
  const lastTypeByFile = new Map<string, AgentEventType>();

  for (const ev of fileEvents) {
    if (!ev.filePath) continue;
    touchCounts.set(ev.filePath, (touchCounts.get(ev.filePath) ?? 0) + 1);
    lastTypeByFile.set(ev.filePath, ev.type);
  }

  // Recent travel lines between file nodes
  const recent = fileEvents.slice(-8);
  for (let i = 1; i < recent.length; i += 1) {
    const prev = recent[i - 1];
    const curr = recent[i];
    if (!prev?.filePath || !curr?.filePath || prev.filePath === curr.filePath) continue;
    const from = layout.nodeByPath.get(prev.filePath);
    const to = layout.nodeByPath.get(curr.filePath);
    if (!from || !to) continue;

    const age = Math.max(0, currentTimeMs - curr.offsetMs);
    const color = eventTypeDisplayTone(curr.type);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.strokeStyle = age < 2200 ? color : 'rgba(139, 155, 180, 0.2)';
    ctx.globalAlpha = age < 2200 ? Math.max(0.28, 1 - age / 2200) : 0.4;
    ctx.lineWidth = age < 2200 ? 2 * scale : 1 * scale;
    ctx.stroke();
    ctx.restore();
  }

  const latestFileEv = fileEvents[fileEvents.length - 1];
  const prevFileEv =
    fileEvents.length >= 2 ? fileEvents[fileEvents.length - 2] : undefined;
  const activeFilePath = telemetry.activeFilePath ?? latestFileEv?.filePath;
  const pulsePhase = (nowMs % 1400) / 1400;
  const isDenseMap = layout.nodes.length > 14;
  const recentActiveFiles = new Set<string>();
  if (activeFilePath) recentActiveFiles.add(activeFilePath);
  for (const sub of telemetry.activeSubagents) {
    if (sub.filePath) recentActiveFiles.add(sub.filePath);
  }
  for (let i = fileEvents.length - 1; i >= 0 && recentActiveFiles.size < 8; i -= 1) {
    const fp = fileEvents[i]?.filePath;
    if (fp) recentActiveFiles.add(fp);
  }

  // Draw file nodes (compact dots on dense repos with collision-free labels)
  const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  for (const node of layout.nodes) {
    const touches = touchCounts.get(node.filePath) ?? 0;
    const isActive = node.filePath === activeFilePath;
    const isRecent = recentActiveFiles.has(node.filePath);
    const lastType = lastTypeByFile.get(node.filePath);
    const tone = lastType ? eventTypeDisplayTone(lastType) : '#475569';

    ctx.save();
    if (isActive) {
      const ringR = (8 + pulsePhase * 16) * scale;
      ctx.strokeStyle = tone;
      ctx.globalAlpha = Math.max(0, (1 - pulsePhase) * 0.85);
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(node.x, node.y, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    const dotR = isActive
      ? 5 * scale
      : isRecent
        ? 4 * scale
        : isDenseMap
          ? (touches > 0 ? 2.6 : 1.8) * scale
          : (touches > 0 ? 4 : 3) * scale;
    ctx.globalAlpha = touches > 0 || isActive ? 1 : 0.38;
    ctx.fillStyle = touches > 0 || isActive ? tone : '#334155';
    ctx.beginPath();
    ctx.arc(node.x, node.y, dotR, 0, Math.PI * 2);
    ctx.fill();

    // Only draw labels when non-dense OR active/recent, with 2D bounding-box collision guard
    const shouldLabel = !isDenseMap || isActive || isRecent;
    if (shouldLabel) {
      ctx.font = `${isActive ? '700' : '500'} ${9.5 * scale}px "JetBrains Mono", monospace`;
      const labelW = ctx.measureText(node.label).width + 6 * scale;
      const labelH = 12 * scale;
      const lx1 = node.x - labelW / 2;
      const ly1 = node.y + 7 * scale;
      const box = { x1: lx1, y1: ly1, x2: lx1 + labelW, y2: ly1 + labelH };
      const collides =
        !isActive &&
        placedLabels.some(
          (other) =>
            !(
              box.x2 < other.x1 ||
              box.x1 > other.x2 ||
              box.y2 < other.y1 ||
              box.y1 > other.y2
            ),
        );

      if (!collides) {
        placedLabels.push(box);
        ctx.globalAlpha = isActive ? 1 : touches > 0 ? 0.88 : 0.45;
        ctx.fillStyle = isActive ? '#F8FAFC' : '#8B9BB4';
        ctx.textAlign = 'center';
        ctx.fillText(node.label, node.x, node.y + 15 * scale);
      }
    }
    ctx.restore();
  }

  // Smoothly interpolate mini-mascot position to active node
  const activeNode =
    (activeFilePath ? layout.nodeByPath.get(activeFilePath) : undefined) ?? layout.nodes[0];
  let mascotX = activeNode ? activeNode.x : innerW / 2;
  let mascotY = activeNode ? activeNode.y : innerH / 2;

  if (latestFileEv && prevFileEv?.filePath && activeNode) {
    const prevNode = layout.nodeByPath.get(prevFileEv.filePath);
    const age = Math.max(0, currentTimeMs - latestFileEv.offsetMs);
    if (prevNode && prevNode !== activeNode && age < 520) {
      const t = Math.min(1, age / 520);
      const eased = 1 - (1 - t) * (1 - t);
      mascotX = prevNode.x + (activeNode.x - prevNode.x) * eased;
      mascotY = prevNode.y + (activeNode.y - prevNode.y) * eased;
    }
  }

  // Draw active subagents (pulsing mini-icons + dotted tethers)
  telemetry.activeSubagents.forEach((sub, idx) => {
    const targetNode =
      (sub.filePath ? layout.nodeByPath.get(sub.filePath) : undefined) ??
      layout.nodes[(idx + 1) % Math.max(1, layout.nodes.length)];
    const tx = targetNode ? targetNode.x : mascotX + (idx === 0 ? -36 : 36) * scale;
    const ty = targetNode ? targetNode.y : mascotY + 28 * scale;

    const sx =
      sub.state === 'spawning'
        ? mascotX + (tx - mascotX) * sub.progress
        : sub.state === 'returning'
          ? tx + (mascotX - tx) * sub.progress
          : tx + Math.cos(nowMs * 0.005 + idx * 2) * 8 * scale;
    const sy =
      sub.state === 'spawning'
        ? mascotY + (ty - mascotY) * sub.progress
        : sub.state === 'returning'
          ? ty + (mascotY - ty) * sub.progress
          : ty + Math.sin(nowMs * 0.005 + idx * 2) * 6 * scale;

    ctx.save();
    ctx.setLineDash([3 * scale, 3 * scale]);
    ctx.strokeStyle = palette.accent;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.moveTo(mascotX, mascotY);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Pulsing glow dot under subagent
    const pulseR = (8 + Math.sin(nowMs * 0.012 + idx) * 2.5) * scale;
    ctx.fillStyle = palette.accentBright;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.arc(sx, sy, pulseR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawMascotMiniIcon(ctx, mascotId, sx, sy, Math.round(14 * scale), true);
  });

  // Main mini-mascot on top
  const bob = Math.sin(nowMs * 0.006) * 2 * scale;
  drawMascotMiniIcon(ctx, mascotId, mascotX, mascotY - 10 * scale + bob, Math.round(18 * scale), false);

  ctx.restore();
}

/**
 * 16:9 Right ACTION LOG panel — clean plain English, zero raw TS errors
 */
function renderHorizontalActionLog(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  visibleEvents: AgentEvent[];
}): void {
  const { ctx, x, y, w, h, scale, visibleEvents } = params;

  drawChamferBox(ctx, x, y, w, h, 10 * scale, '#111827', '#243047', 1.5 * scale);

  const headerH = 30 * scale;
  ctx.save();
  ctx.fillStyle = '#10B981';
  ctx.fillRect(x + 12 * scale, y + 11 * scale, 7 * scale, 7 * scale);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${12 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('ACTION LOG', x + 25 * scale, y + 19 * scale);

  ctx.strokeStyle = '#222B3C';
  ctx.beginPath();
  ctx.moveTo(x, y + headerH);
  ctx.lineTo(x + w, y + headerH);
  ctx.stroke();

  const rowH = 30 * scale;
  const rowGap = 6 * scale;
  const maxRows = Math.max(4, Math.floor((h - headerH - 16 * scale) / (rowH + rowGap)));
  const items = buildGroupedExportLog(visibleEvents).slice(-maxRows);

  let rowY = y + headerH + 10 * scale;
  items.forEach((entry, idx) => {
    const isLatest = idx === items.length - 1;
    const color = eventTypeDisplayTone(entry.event.type);

    ctx.fillStyle = isLatest ? 'rgba(30, 41, 59, 0.92)' : '#0B0E14';
    ctx.fillRect(x + 10 * scale, rowY, w - 20 * scale, rowH);
    if (isLatest) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 10 * scale + 0.5, rowY + 0.5, w - 20 * scale - 1, rowH - 1);
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = color;
    ctx.fillRect(x + 10 * scale, rowY, 3.5 * scale, rowH);

    drawLabelWithCount({
      ctx,
      label: entry.label,
      count: entry.count,
      x: x + 21 * scale,
      centerY: rowY + rowH / 2 + 0.5 * scale,
      maxWidth: w - 76 * scale,
      labelFont: `${isLatest ? '700' : '500'} ${11.5 * scale}px "Chakra Petch", sans-serif`,
      labelColor: isLatest ? '#F8FAFC' : '#CBD5E1',
      badgeFont: `700 ${10 * scale}px "JetBrains Mono", monospace`,
      badgeHeight: 17 * scale,
      accentColor: color,
      scale,
    });

    ctx.fillStyle = '#8B9BB4';
    ctx.font = `500 ${10 * scale}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillText(formatClock(entry.offsetMs), x + w - 16 * scale, rowY + rowH / 2 + 0.5 * scale);
    ctx.textAlign = 'left';

    rowY += rowH + rowGap;
  });
  ctx.restore();
}

/**
 * 9:16 Bottom (~27%) — ONLY the 3 latest events in large crisp plain English + prominent USD cost + clock + sleek progress bar!
 */
function renderVerticalBottomPanel(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  replay: MatchReplay;
  visibleEvents: AgentEvent[];
  currentTimeMs: number;
  liveCost: number;
}): void {
  const { ctx, x, y, w, h, scale, replay, visibleEvents, currentTimeMs, liveCost } = params;

  drawChamferBox(ctx, x, y, w, h, 14 * scale, '#111827', '#26354E', 2 * scale);

  const padX = 18 * scale;
  const headerY = y + 24 * scale;

  ctx.save();
  // Clean Action Log header
  ctx.fillStyle = '#10B981';
  ctx.fillRect(x + padX, headerY - 9 * scale, 8 * scale, 8 * scale);
  ctx.fillStyle = '#94A3B8';
  ctx.font = `700 ${13 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('LATEST ACTIONS', x + padX + 14 * scale, headerY);

  // ONLY the 3 latest grouped actions (no repetitive spam or $0.00 burn)
  const latestThree = buildGroupedExportLog(visibleEvents).slice(-3);

  const listTop = y + 36 * scale;
  const footerReserve = 104 * scale;
  const availListH = Math.max(120 * scale, h - (listTop - y) - footerReserve);
  const rowGap = 8 * scale;
  const rowH = Math.floor((availListH - rowGap * 2) / 3);

  for (let slot = 0; slot < 3; slot += 1) {
    const entry = latestThree[slot];
    const rowY = listTop + slot * (rowH + rowGap);

    if (!entry) {
      ctx.fillStyle = 'rgba(11, 14, 20, 0.45)';
      ctx.fillRect(x + padX, rowY, w - padX * 2, rowH);
      continue;
    }

    const isNewest = slot === latestThree.length - 1;
    const tone = eventTypeDisplayTone(entry.event.type);

    ctx.fillStyle = isNewest ? 'rgba(30, 41, 59, 0.94)' : '#0B0E14';
    ctx.fillRect(x + padX, rowY, w - padX * 2, rowH);

    if (isNewest) {
      ctx.strokeStyle = tone;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1.5 * scale;
      ctx.strokeRect(x + padX + 0.5, rowY + 0.5, w - padX * 2 - 1, rowH - 1);
      ctx.globalAlpha = 1;
    }

    // Thick colored left accent bar
    ctx.fillStyle = tone;
    ctx.fillRect(x + padX, rowY, 5 * scale, rowH);

    // Large, super-crisp plain English typography + inline ×N count badge
    drawLabelWithCount({
      ctx,
      label: entry.label,
      count: entry.count,
      x: x + padX + 18 * scale,
      centerY: rowY + rowH / 2 + 1 * scale,
      maxWidth: w - padX * 2 - 104 * scale,
      labelFont: `${isNewest ? '700' : '600'} ${(isNewest ? 21 : 18.5) * scale}px "Chakra Petch", sans-serif`,
      labelColor: isNewest ? '#F8FAFC' : '#CBD5E1',
      badgeFont: `700 ${14.5 * scale}px "JetBrains Mono", monospace`,
      badgeHeight: 24 * scale,
      accentColor: tone,
      scale,
    });

    // Right-aligned crisp timestamp
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isNewest ? '#E2E8F0' : '#8B9BB4';
    ctx.font = `600 ${15.5 * scale}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'right';
    ctx.fillText(formatClock(entry.offsetMs), x + w - padX - 12 * scale, rowY + rowH / 2 + 1 * scale);
    ctx.textAlign = 'left';
  }

  // Divider above Cost / Clock / Progress bar
  const footerTop = y + h - footerReserve + 6 * scale;
  ctx.strokeStyle = '#222B3C';
  ctx.lineWidth = 1.2 * scale;
  ctx.beginPath();
  ctx.moveTo(x + padX, footerTop);
  ctx.lineTo(x + w - padX, footerTop);
  ctx.stroke();

  // Prominent USD Cost on left + Timer Clock on right
  const statsY = footerTop + 44 * scale;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#8B9BB4';
  ctx.font = `700 ${11.5 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('COST', x + padX, footerTop + 18 * scale);

  ctx.fillStyle = liveCost >= 1.0 ? '#FF3B5C' : '#F59E0B';
  ctx.font = `700 ${32 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText(formatUsd(liveCost), x + padX, statsY + 6 * scale);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#8B9BB4';
  ctx.font = `700 ${11.5 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('TIME', x + w - padX, footerTop + 18 * scale);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${25 * scale}px "JetBrains Mono", monospace`;
  ctx.fillText(
    `${formatClock(currentTimeMs)} / ${formatClock(replay.durationMs)}`,
    x + w - padX,
    statsY + 4 * scale,
  );
  ctx.textAlign = 'left';

  // Sleek progress bar along the very bottom
  const railX = x + padX;
  const railY = y + h - 22 * scale;
  const railW = w - padX * 2;
  const railH = 9 * scale;
  const ratio = Math.min(1, Math.max(0, currentTimeMs / Math.max(1, replay.durationMs)));

  drawRoundedPill(ctx, railX, railY, railW, railH, railH / 2, '#1E293B');

  const fillW = Math.max(0, railW * ratio);
  if (fillW > 2) {
    const grad = ctx.createLinearGradient(railX, railY, railX + railW, railY);
    grad.addColorStop(0, '#00F0FF');
    grad.addColorStop(1, '#10B981');
    drawRoundedPill(ctx, railX, railY, fillW, railH, railH / 2, grad);
  }

  // Event ticks on progress rail (including USER_PROMPT markers)
  for (const ev of replay.events) {
    if (
      ev.type === 'HIGHLIGHT' ||
      ev.type === 'BIG_BUILD_WIN' ||
      ev.type === 'TEST_FAIL' ||
      ev.type === 'PANIC_DELETE' ||
      ev.type === 'USER_PROMPT'
    ) {
      const mx = railX + (ev.offsetMs / Math.max(1, replay.durationMs)) * railW;
      ctx.fillStyle = ev.type === 'USER_PROMPT' ? '#38BDF8' : eventTypeDisplayTone(ev.type);
      ctx.fillRect(mx - 1.5 * scale, railY - 3 * scale, 3 * scale, railH + 6 * scale);
    }
  }

  // Glowing playhead knob
  const headX = railX + fillW;
  ctx.fillStyle = '#F8FAFC';
  ctx.beginPath();
  ctx.arc(headX, railY + railH / 2, 6 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * 16:9 Bottom bar — clean USD cost ($0.29), clock, and sleek progress bar
 */
function renderHorizontalBottomBar(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  scale: number;
  replay: MatchReplay;
  currentTimeMs: number;
  liveCost: number;
}): void {
  const { ctx, x, y, w, h, scale, replay, currentTimeMs, liveCost } = params;

  drawChamferBox(ctx, x, y, w, h, 10 * scale, '#111827', '#243047', 1.5 * scale);

  const padX = 18 * scale;
  const railX = x + padX;
  const railY = y + 16 * scale;
  const railW = w - padX * 2;
  const railH = 7 * scale;
  const ratio = Math.min(1, Math.max(0, currentTimeMs / Math.max(1, replay.durationMs)));

  ctx.save();
  drawRoundedPill(ctx, railX, railY, railW, railH, railH / 2, '#1E293B');

  const fillW = Math.max(0, railW * ratio);
  if (fillW > 2) {
    const grad = ctx.createLinearGradient(railX, railY, railX + railW, railY);
    grad.addColorStop(0, '#00F0FF');
    grad.addColorStop(1, '#10B981');
    drawRoundedPill(ctx, railX, railY, fillW, railH, railH / 2, grad);
  }

  for (const ev of replay.events) {
    if (
      ev.type === 'HIGHLIGHT' ||
      ev.type === 'BIG_BUILD_WIN' ||
      ev.type === 'TEST_FAIL' ||
      ev.type === 'TEST_PASS' ||
      ev.type === 'USER_PROMPT'
    ) {
      const mx = railX + (ev.offsetMs / Math.max(1, replay.durationMs)) * railW;
      ctx.fillStyle = ev.type === 'USER_PROMPT' ? '#38BDF8' : eventTypeDisplayTone(ev.type);
      ctx.fillRect(mx - 1.5 * scale, railY - 3 * scale, 3 * scale, railH + 6 * scale);
    }
  }

  ctx.fillStyle = '#F8FAFC';
  ctx.beginPath();
  ctx.arc(railX + fillW, railY + railH / 2, 4.5 * scale, 0, Math.PI * 2);
  ctx.fill();

  // Clean bottom row: Clock on left, Cost ($0.29) prominent in center-right
  const rowY = y + h - 14 * scale;
  ctx.fillStyle = '#8B9BB4';
  ctx.font = `700 ${11 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('TIME', railX, rowY);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 ${16 * scale}px "JetBrains Mono", monospace`;
  ctx.fillText(
    `${formatClock(currentTimeMs)} / ${formatClock(replay.durationMs)}`,
    railX + 42 * scale,
    rowY,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = liveCost >= 1.0 ? '#FF3B5C' : '#F59E0B';
  ctx.font = `700 ${20 * scale}px "Chakra Petch", sans-serif`;
  const costStr = formatUsd(liveCost);
  ctx.fillText(costStr, x + w - padX, rowY + 1 * scale);

  const costW = ctx.measureText(costStr).width;
  ctx.fillStyle = '#8B9BB4';
  ctx.font = `700 ${11 * scale}px "Chakra Petch", sans-serif`;
  ctx.fillText('COST', x + w - padX - costW - 10 * scale, rowY);
  ctx.textAlign = 'left';

  ctx.restore();
}

export function renderExportFrame(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  aspect: ExportAspect;
  replay: MatchReplay;
  mapLayout: ExportMapLayout | null;
  currentTimeMs: number;
  nowMs: number;
  streamerMode: boolean;
}): void {
  const { ctx, width, height, aspect, replay, mapLayout, currentTimeMs, nowMs, streamerMode } =
    params;

  const scale = aspect === '16:9' ? width / 1280 : width / 720;
  const visibleEvents = replay.events.filter((e) => e.offsetMs <= currentTimeMs);
  const telemetry = computeArenaTelemetry(replay, visibleEvents, currentTimeMs);
  const hudMeta = resolveExportFrameMeta(replay, visibleEvents, streamerMode);

  let liveCost = 0;
  for (const ev of visibleEvents) {
    if (ev.cumulativeCostUsd !== undefined) liveCost = ev.cumulativeCostUsd;
  }

  // Subtle screen shake from telemetry on failures/panic/burn
  const shakeAmt = telemetry.shakeIntensity > 0 ? Math.min(3.2, telemetry.shakeIntensity) * scale : 0;
  const shakeX = shakeAmt > 0 ? Math.sin(nowMs * 0.08) * shakeAmt : 0;
  const shakeY = shakeAmt > 0 ? Math.cos(nowMs * 0.1) * (shakeAmt * 0.65) : 0;

  ctx.save();
  ctx.fillStyle = '#080B12';
  ctx.fillRect(0, 0, width, height);
  ctx.translate(shakeX, shakeY);

  if (aspect === '16:9') {
    const pad = Math.round(14 * scale);
    const gap = Math.round(10 * scale);
    const topH = Math.round(92 * scale);
    const bottomH = Math.round(68 * scale);
    const bodyY = pad + topH + gap;
    const bodyH = height - bodyY - bottomH - pad - gap;

    // 1. Top Full Fighter Card
    renderHorizontalFighterCard({
      ctx,
      x: pad,
      y: pad,
      w: width - pad * 2,
      h: topH,
      scale,
      replay,
      telemetry,
      hudMeta,
      streamerMode,
      nowMs,
    });

    // 2. Left Compact MAP (no SECTORS // NODES jargon, mini-mascot + subagent dots)
    const mapW = Math.round(248 * scale);
    const logW = Math.round(276 * scale);
    const arenaX = pad + mapW + gap;
    const arenaW = width - pad * 2 - mapW - logW - gap * 2;

    if (mapLayout) {
      renderExportMapPanel({
        ctx,
        x: pad,
        y: bodyY,
        w: mapW,
        h: bodyH,
        scale,
        replay,
        layout: mapLayout,
        visibleEvents,
        telemetry,
        currentTimeMs,
        nowMs,
      });
    }

    // 3. Center Large Vibrant Pixel Art Arena
    drawChamferBox(ctx, arenaX, bodyY, arenaW, bodyH, 12 * scale, '#0D1322', '#26354E', 1.8 * scale);

    const arenaHeaderH = Math.round(30 * scale);
    ctx.save();
    ctx.fillStyle = '#00F0FF';
    ctx.fillRect(arenaX + 12 * scale, bodyY + 11 * scale, 7 * scale, 7 * scale);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `700 ${12 * scale}px "Chakra Petch", sans-serif`;
    ctx.fillText('LIVE ARENA', arenaX + 25 * scale, bodyY + 19 * scale);

    // Live PROMPT X/Y & 1-SHOT badges aligned cleanly in the Arena header bar
    let headerRightX = arenaX + arenaW - 12 * scale;
    if (hudMeta.isOneShotPrompt) {
      ctx.font = `700 ${10.5 * scale}px "Chakra Petch", sans-serif`;
      const osW = ctx.measureText('1-SHOT').width + 14 * scale;
      const osX = headerRightX - osW;
      drawRoundedPill(
        ctx,
        osX,
        bodyY + 6 * scale,
        osW,
        18 * scale,
        4 * scale,
        'rgba(16, 185, 129, 0.18)',
        'rgba(16, 185, 129, 0.7)',
        1.1 * scale,
      );
      ctx.fillStyle = '#34D399';
      ctx.textBaseline = 'middle';
      ctx.fillText('1-SHOT', osX + 7 * scale, bodyY + 15.5 * scale);
      headerRightX = osX - 8 * scale;
    }
    if (hudMeta.promptCounterLabel) {
      ctx.font = `700 ${10.5 * scale}px "JetBrains Mono", monospace`;
      const pW = ctx.measureText(hudMeta.promptCounterLabel).width + 14 * scale;
      const pX = headerRightX - pW;
      drawRoundedPill(
        ctx,
        pX,
        bodyY + 6 * scale,
        pW,
        18 * scale,
        4 * scale,
        'rgba(56, 189, 248, 0.14)',
        'rgba(56, 189, 248, 0.5)',
        1.1 * scale,
      );
      ctx.fillStyle = '#38BDF8';
      ctx.textBaseline = 'middle';
      ctx.fillText(hudMeta.promptCounterLabel, pX + 7 * scale, bodyY + 15.5 * scale);
    }

    ctx.strokeStyle = '#222B3C';
    ctx.beginPath();
    ctx.moveTo(arenaX, bodyY + arenaHeaderH);
    ctx.lineTo(arenaX + arenaW, bodyY + arenaHeaderH);
    ctx.stroke();
    ctx.restore();

    const innerArenaX = arenaX + 2;
    const innerArenaY = bodyY + arenaHeaderH;
    const innerArenaW = Math.max(64, arenaW - 4);
    const innerArenaH = Math.max(64, bodyH - arenaHeaderH - 2);

    ctx.save();
    ctx.beginPath();
    ctx.rect(innerArenaX, innerArenaY, innerArenaW, innerArenaH);
    ctx.clip();
    ctx.translate(innerArenaX, innerArenaY);
    renderArenaFrame({
      ctx,
      width: innerArenaW,
      height: innerArenaH,
      replay,
      visibleEvents,
      currentTimeMs,
      nowMs,
      streamerMode,
      compact: false,
    });
    ctx.restore();

    // 4. Right Clean ACTION LOG
    renderHorizontalActionLog({
      ctx,
      x: arenaX + arenaW + gap,
      y: bodyY,
      w: logW,
      h: bodyH,
      scale,
      visibleEvents,
    });

    // 5. Bottom Cost, Clock & Progress Bar
    renderHorizontalBottomBar({
      ctx,
      x: pad,
      y: height - bottomH - pad,
      w: width - pad * 2,
      h: bottomH,
      scale,
      replay,
      currentTimeMs,
      liveCost,
    });
  } else {
    // 9:16 Vertical Export (720x1280 / 1080x1920) — NO MINIMAP!
    // Exact ~18% Top Fighter Card, ~55% Center Hero Pixel Art Arena, ~27% Bottom 3 Latest Events + Cost + Clock + Bar
    const pad = Math.round(14 * scale);
    const gap = Math.round(10 * scale);
    const usableW = width - pad * 2;
    const usableH = height - pad * 2 - gap * 2;

    const topH = Math.round(usableH * 0.18);
    const arenaH = Math.round(usableH * 0.55);
    const bottomH = usableH - topH - arenaH;

    // 1. Top (~18%): Large, super-legible Fighter Card
    renderVerticalFighterCard({
      ctx,
      x: pad,
      y: pad,
      w: usableW,
      h: topH,
      scale,
      replay,
      telemetry,
      hudMeta,
      streamerMode,
      nowMs,
    });

    // 2. Center (~55%): Hero Pixel Art Arena (full-width, vibrant, NO minimap)
    const arenaY = pad + topH + gap;
    const mascotPalette = getMascotPalette(resolveMascotId(replay));
    drawChamferBox(ctx, pad, arenaY, usableW, arenaH, 14 * scale, '#0D1322', mascotPalette.glow, 2 * scale);

    const innerX = pad + 2;
    const innerY = arenaY + 2;
    const innerW = Math.max(64, usableW - 4);
    const innerH = Math.max(64, arenaH - 4);

    ctx.save();
    ctx.beginPath();
    ctx.rect(innerX, innerY, innerW, innerH);
    ctx.clip();
    ctx.translate(innerX, innerY);
    renderArenaFrame({
      ctx,
      width: innerW,
      height: innerH,
      replay,
      visibleEvents,
      currentTimeMs,
      nowMs,
      streamerMode,
      compact: false,
    });
    ctx.restore();

    // 3. Bottom (~27%): ONLY 3 latest events + prominent USD cost + clock + sleek progress bar
    const bottomY = arenaY + arenaH + gap;
    renderVerticalBottomPanel({
      ctx,
      x: pad,
      y: bottomY,
      w: usableW,
      h: bottomH,
      scale,
      replay,
      visibleEvents,
      currentTimeMs,
      liveCost,
    });
  }

  ctx.restore();
}

function createMapLayoutForAspect(
  replay: MatchReplay,
  width: number,
  height: number,
  aspect: ExportAspect,
  streamerMode: boolean,
): ExportMapLayout | null {
  if (aspect !== '16:9') return null; // NO minimap in 9:16!
  const scale = width / 1280;
  const pad = Math.round(14 * scale);
  const gap = Math.round(10 * scale);
  const topH = Math.round(92 * scale);
  const bottomH = Math.round(68 * scale);
  const bodyH = height - (pad + topH + gap) - bottomH - pad - gap;
  const mapInnerW = Math.max(100, Math.round(248 * scale) - 4);
  const mapInnerH = Math.max(100, bodyH - Math.round(30 * scale) - 2);
  return computeExportMapLayout(replay.files, mapInnerW, mapInnerH, streamerMode);
}

interface ExportAudioCapture {
  audioCtx: AudioContext;
  dest: MediaStreamAudioDestinationNode;
  sfxGain: GainNode;
  keepAliveOsc: OscillatorNode;
}

function tryInitExportAudio(): ExportAudioCapture | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  let audioCtx: AudioContext | undefined;
  try {
    audioCtx = new AudioCtx();
    if (typeof audioCtx.createMediaStreamDestination !== 'function') {
      void audioCtx.close().catch(() => {});
      return null;
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    const dest = audioCtx.createMediaStreamDestination();
    if (!dest.stream || dest.stream.getAudioTracks().length === 0) {
      void audioCtx.close().catch(() => {});
      return null;
    }

    const sfxGain = audioCtx.createGain();
    sfxGain.gain.value = sfxEngine.getVolume() / 100;
    sfxGain.connect(dest);

    // Near-silent keep-alive oscillator ensures Chromium keeps the audio track active from frame 0
    const keepAliveOsc = audioCtx.createOscillator();
    const keepAliveGain = audioCtx.createGain();
    keepAliveOsc.frequency.value = 40;
    keepAliveGain.gain.value = 0.00001;
    keepAliveOsc.connect(keepAliveGain);
    keepAliveGain.connect(dest);
    keepAliveOsc.start();

    return { audioCtx, dest, sfxGain, keepAliveOsc };
  } catch {
    void audioCtx?.close().catch(() => {});
    return null;
  }
}

export async function exportReplayClip(options: ExportClipOptions): Promise<ExportClipResult> {
  const codec = detectExportCodecSupport();
  if (!codec.supported || !codec.mimeType) {
    throw new Error(codec.reason ?? 'Browser video export is unsupported.');
  }

  // Defensive Smart Pacing safeguard: never record multi-hour unpaced dead air
  let workingReplay = options.replay;
  let requestedStartMs = options.startMs;
  let requestedEndMs = options.endMs;
  if (!options.trimRange && workingReplay.durationMs > MAX_UNPACED_EXPORT_MS) {
    const rawDuration = Math.max(1, workingReplay.durationMs);
    const paced = buildPlaybackTimeline(workingReplay, {
      smartPacing: true,
      mode: options.timelineMode ?? 'full',
    });
    workingReplay = paced.replay;
    const ratioStart = Math.max(0, Math.min(1, requestedStartMs / rawDuration));
    const ratioEnd = Math.max(0, Math.min(1, requestedEndMs / rawDuration));
    requestedStartMs = Math.round(ratioStart * workingReplay.durationMs);
    requestedEndMs = Math.round(ratioEnd * workingReplay.durationMs);
  }

  // Enforce Privacy Shield before rendering any pixels.
  const safeReplay = prepareExportReplay(workingReplay, options.streamerMode, options.customTitle);
  const { width, height } = getExportDimensions(options.aspect, options.resolution);
  const fps = options.fps ?? 30;
  const speed = Math.max(0.5, options.playbackSpeed);
  const { startMs, endMs } = resolveExportClipRange(
    { startMs: requestedStartMs, endMs: requestedEndMs },
    safeReplay.durationMs,
    options.trimRange,
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D export canvas context.');
  }

  const mapLayout = createMapLayoutForAspect(
    safeReplay,
    width,
    height,
    options.aspect,
    options.streamerMode,
  );

  if (options.signal?.aborted) throw new Error('Clip export cancelled.');
  const canvasStream = canvas.captureStream(fps);
  const audioCapture = options.includeAudio === false ? null : tryInitExportAudio();
  let chosenMime = codec.mimeType;
  let chosenExtension = codec.extension;
  let hasAudio = false;
  let recorder: MediaRecorder | undefined;
  let abortRecording: (() => void) | undefined;
  const videoBitsPerSecond = options.resolution === '1080p' ? 6_000_000 : 3_500_000;

  try {
    if (audioCapture) {
      const avCodec = pickAudioVideoCodec();
      if (avCodec) {
        try {
          recorder = new MediaRecorder(new MediaStream([
            ...canvasStream.getVideoTracks(),
            ...audioCapture.dest.stream.getAudioTracks(),
          ]), {
            mimeType: avCodec.mimeType,
            videoBitsPerSecond,
            audioBitsPerSecond: 128_000,
          });
          recorder.start(200);
          chosenMime = avCodec.mimeType;
          chosenExtension = avCodec.extension;
          hasAudio = true;
        } catch {
          recorder = undefined;
        }
      }
    }

    if (!recorder) {
      if (audioCapture) closeExportAudio(audioCapture);
      recorder = new MediaRecorder(canvasStream, { mimeType: chosenMime, videoBitsPerSecond });
      recorder.start(200);
    }

    const activeRecorder = recorder;
    chosenMime = activeRecorder.mimeType || chosenMime;
    chosenExtension = chosenMime.startsWith('video/mp4') ? 'mp4' : chosenExtension;
    const chunks: BlobPart[] = [];
    let recordingError: Error | undefined;
    let encoderStarted = false;
    activeRecorder.onstart = () => { encoderStarted = true; };
    let finishFrameWait: (() => void) | undefined;
    const stopped = new Promise<Blob | Error>((resolve) => {
      activeRecorder.ondataavailable = (ev) => {
        if (ev.data?.size) chunks.push(ev.data);
      };
      activeRecorder.onerror = () => {
        recordingError = new Error('Video recording encountered an encoding error.');
        resolve(recordingError);
        finishFrameWait?.();
      };
      activeRecorder.onstop = () => resolve(new Blob(chunks, { type: chosenMime }));
      abortRecording = () => {
        resolve(new Error('Clip export cancelled.'));
        finishFrameWait?.();
      };
      options.signal?.addEventListener('abort', abortRecording, { once: true });
    });

    const minimumRecordingMs = options.trimRange ? 0 : 1200;
    const realDurationMs = Math.max(minimumRecordingMs, (endMs - startMs) / speed);
    const frameIntervalMs = 1000 / fps;
    const totalFrames = Math.ceil(realDurationMs / frameIntervalMs);
    const recordingStartedAt = performance.now();

    let audioEventIndex = 0;
    while (audioEventIndex < safeReplay.events.length &&
           safeReplay.events[audioEventIndex]!.offsetMs < startMs) audioEventIndex += 1;

    for (let frame = 0; frame <= totalFrames; frame += 1) {
      if (options.signal?.aborted) throw new Error('Clip export cancelled.');
      if (recordingError) throw recordingError;

      const t = totalFrames > 0 ? frame / totalFrames : 1;
      const simTimeMs = startMs + t * (endMs - startMs);
      const animNowMs = frame * frameIntervalMs;

      // Fire synchronized SFX into MediaStreamAudioDestinationNode as events are crossed
      if (audioCapture && hasAudio) {
        let playedThisFrame = 0;
        while (audioEventIndex < safeReplay.events.length) {
          const ev = safeReplay.events[audioEventIndex]!;
          if (ev.offsetMs > simTimeMs) break;
          audioEventIndex += 1;
          if (ev.type === 'TOKEN_UPDATE' || ev.type === 'THINKING') continue;
          if (playedThisFrame < 2) {
            sfxEngine.playIntoDestination(
              audioCapture.sfxGain,
              audioCapture.audioCtx,
              ev.type,
              ev.highlight,
            );
            playedThisFrame += 1;
          }
        }
      }

      renderExportFrame({
        ctx,
        width,
        height,
        aspect: options.aspect,
        replay: safeReplay,
        mapLayout,
        currentTimeMs: simTimeMs,
        nowMs: animNowMs,
        streamerMode: options.streamerMode,
      });

      options.onProgress?.(Math.min(99, Math.round(t * 100)));
      if (options.signal?.aborted) throw new Error('Clip export cancelled.');
      const nextFrameAt = recordingStartedAt + (frame + 1) * frameIntervalMs;
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, Math.max(0, nextFrameAt - performance.now()));
        finishFrameWait = () => {
          window.clearTimeout(timer);
          resolve();
        };
      });
      finishFrameWait = undefined;
    }

    // On a cold encoder a short trim can finish before Edge has accepted its
    // first frame. Wait for startup without advancing beyond the out marker.
    if (!encoderStarted && !chunks.length && !options.signal?.aborted &&
        !recordingError && activeRecorder.state === 'recording') {
      // Keep the live audio track from extending the clip while video drains.
      if (hasAudio && audioCapture) void audioCapture.audioCtx.suspend().catch(() => {});
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 2_000);
        finishFrameWait = () => {
          window.clearTimeout(timer);
          resolve();
        };
        activeRecorder.onstart = finishFrameWait;
      });
      finishFrameWait = undefined;
    }
    if (activeRecorder.state !== 'inactive') {
      activeRecorder.stop();
    }
    const blob = await stopped;
    if (options.signal?.aborted) throw new Error('Clip export cancelled.');
    if (blob instanceof Error) throw blob;
    if (!blob.size) throw new Error('The browser did not produce a video. Try a PNG snapshot.');
    options.onProgress?.(100);

    const aspectSlug = options.aspect === '16:9' ? '16x9' : '9x16';
    const fileName = `clutchcast-${exportMatchSlug(safeReplay.id, options.streamerMode)}-${aspectSlug}.${chosenExtension}`;

    return {
      blob,
      mimeType: chosenMime,
      extension: chosenExtension,
      fileName,
      width,
      height,
      hasAudio,
    };
  } finally {
    if (abortRecording) options.signal?.removeEventListener('abort', abortRecording);
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* It may already be stopping. */ }
    }
    if (recorder) {
      recorder.onstart = null;
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
    }
    for (const track of canvasStream.getTracks()) track.stop();
    if (audioCapture && hasAudio) closeExportAudio(audioCapture);
  }
}

function closeExportAudio(capture: ExportAudioCapture): void {
  for (const track of capture.dest.stream.getTracks()) track.stop();
  try { capture.keepAliveOsc.stop(); } finally {
    void capture.audioCtx.close().catch(() => {});
  }
}


/**
 * Fallback PNG keyframe snapshot exporter (also ideal for instant 16:9 / 9:16 social cards).
 */
export function exportSnapshotPng(params: {
  replay: MatchReplay;
  streamerMode: boolean;
  offsetMs: number;
  aspect: ExportAspect;
  resolution: ExportResolution;
  customTitle?: string;
}): string {
  const safeReplay = prepareExportReplay(params.replay, params.streamerMode, params.customTitle);
  const { width, height } = getExportDimensions(params.aspect, params.resolution);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');

  const mapLayout = createMapLayoutForAspect(
    safeReplay,
    width,
    height,
    params.aspect,
    params.streamerMode,
  );

  renderExportFrame({
    ctx,
    width,
    height,
    aspect: params.aspect,
    replay: safeReplay,
    mapLayout,
    currentTimeMs: params.offsetMs,
    nowMs: Math.max(420, params.offsetMs),
    streamerMode: params.streamerMode,
  });

  return canvas.toDataURL('image/png');
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
