import { drawModelId, drawTruncatedText } from './canvasText.js';
import {
  formatCompactDuration,
  formatHighlightLabel,
  isPublicModelId,
  privateMatchTitle,
  sanitizeMatchReplay,
  type AgentMascotId,
  type HighlightBadgeType,
  type MatchOutcome,
  type MatchReplay,
  type MatchSummary,
} from '../../core/index.js';
import type { Battle1v1SideStats, Battle1v1Verdict } from '../../core/battle1v1.js';
import {
  drawMascotSprite,
  getMascotPalette,
  type MascotEyeExpression,
  type MascotPose,
} from '../sprites/index.js';

export const SHARE_CARD_WIDTH = 1200;
export const SHARE_CARD_HEIGHT = 675;

const FONT_DISPLAY = '"Chakra Petch", system-ui, -apple-system, "Segoe UI", sans-serif';
const FONT_MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export interface SoloShareCardParams {
  match: MatchSummary | MatchReplay;
  customTitle?: string;
  streamerMode: boolean;
}

export interface Battle1v1ShareCardParams {
  verdict: Battle1v1Verdict;
  streamerMode: boolean;
}

export interface SoloShareCardMeta {
  displayTitle: string;
  exactModel: string;
  modelsUsed: string[];
  extraModelsCount: number;
  extraModelsLabel: string | null;
  agentTag: string;
  totalPrompts: number;
  isOneShotPrompt: boolean;
  badges: string[];
}

export interface Battle1v1SideCardMeta {
  displayTitle: string;
  exactModel: string;
  extraModelsCount: number;
  extraModelsLabel: string | null;
  totalPrompts: number;
  isOneShotPrompt: boolean;
  badges: string[];
}

function isMatchReplay(match: MatchSummary | MatchReplay): match is MatchReplay {
  return 'events' in match && Array.isArray(match.events);
}

function outcomeAccent(outcome: MatchOutcome): string {
  switch (outcome) {
    case 'VICTORY':
      return '#10B981';
    case 'DEFEAT':
      return '#FF3B5C';
    case 'ABORTED':
    default:
      return '#F59E0B';
  }
}

function badgeColor(badge: string): string {
  const upper = badge.toUpperCase();
  if (upper.includes('CLUTCH') || upper.includes('BIG BUILD') || upper.includes('CLEAN')) {
    return '#10B981';
  }
  if (upper.includes('BURN')) return '#FF3B5C';
  if (upper.includes('LOOP')) return '#F59E0B';
  if (
    upper.includes('1-SHOT') ||
    upper.includes('ONE-SHOT') ||
    upper.includes('FAST') ||
    upper.includes('CHEAP')
  ) {
    return '#00F0FF';
  }
  return '#A78BFA';
}

function formatUsd(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return '$0.00';
  if (cost < 0.01) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
}

function resolveMascotId(agent: string, model: string, explicit?: AgentMascotId): AgentMascotId {
  if (explicit) return explicit;
  const combined = `${agent} ${model}`.toLowerCase();
  if (combined.includes('antigravity') || combined.includes('gemini')) return 'antigravity';
  if (combined.includes('deepseek')) return 'deepseek';
  if (combined.includes('codex') || combined.includes('openai')) return 'codex';
  if (combined.includes('muse')) return 'muse';
  if (combined.includes('cursor')) return 'cursor';
  if (combined.includes('claude') || combined.includes('anthropic')) return 'claude';
  return 'generic';
}

function mascotPoseForOutcome(
  outcome: MatchOutcome,
  badges: readonly string[],
): { pose: MascotPose; eyeOverride?: MascotEyeExpression } {
  if (badges.some((b) => b.toUpperCase().includes('1-SHOT') || b.toUpperCase().includes('ONE-SHOT'))) {
    return { pose: 'cool', eyeOverride: 'cool' };
  }
  if (outcome === 'VICTORY') {
    return { pose: 'celebrate', eyeOverride: 'happy' };
  }
  if (outcome === 'DEFEAT') {
    return { pose: 'defeat', eyeOverride: 'sad' };
  }
  return { pose: 'idle', eyeOverride: 'squint' };
}

function countPrompts(match: MatchSummary | MatchReplay): number {
  if (typeof match.totalPrompts === 'number' && match.totalPrompts >= 0) {
    return match.totalPrompts;
  }
  if (typeof match.stats.totalPrompts === 'number' && match.stats.totalPrompts >= 0) {
    return match.stats.totalPrompts;
  }
  if (isMatchReplay(match)) {
    return match.events.filter((e) => e.type === 'USER_PROMPT').length;
  }
  return 0;
}

/**
 * Pure metadata resolver for Solo Share Cards.
 * Strictly enforces Privacy Shield: when `streamerMode === true`, NEVER exposes
 * `conversationTitle`, raw user prompt text, or non-public model strings, while keeping
 * exact public model IDs, `+N MODELS`, `PROMPTS`, and `1-SHOT` visible.
 */
export function resolveSoloShareCardMeta(params: SoloShareCardParams): SoloShareCardMeta {
  const { customTitle, streamerMode } = params;
  const match =
    streamerMode && isMatchReplay(params.match)
      ? sanitizeMatchReplay(params.match)
      : params.match;

  const isDemo = match.source === 'demo';
  const allowModel = (raw: string): boolean => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unknown model') return false;
    return !streamerMode || isDemo || isPublicModelId(trimmed);
  };

  const rawPrimary = (match.model ?? '').trim();
  const exactModel = allowModel(rawPrimary) ? rawPrimary : 'Unknown model';

  const rawModels =
    match.modelsUsed && match.modelsUsed.length > 0
      ? match.modelsUsed
      : rawPrimary
        ? [rawPrimary]
        : [];
  const visibleModels: string[] = [];
  const seen = new Set<string>();
  for (const m of rawModels) {
    const trimmed = m.trim();
    if (!allowModel(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    visibleModels.push(trimmed);
  }
  if (exactModel !== 'Unknown model' && !seen.has(exactModel.toLowerCase())) {
    visibleModels.unshift(exactModel);
  }

  const extraModelsCount = Math.max(0, visibleModels.length - 1);
  const extraModelsLabel =
    extraModelsCount > 0
      ? `+${extraModelsCount} ${extraModelsCount === 1 ? 'MODEL' : 'MODELS'}`
      : null;

  const displayTitle = streamerMode
    ? match.sanitized || isDemo
      ? match.title
      : privateMatchTitle(match)
    : customTitle?.trim() || match.conversationTitle?.trim() || match.title;

  const totalPrompts = countPrompts(match);
  const isOneShotPrompt = match.outcome === 'VICTORY' && totalPrompts === 1;

  const badges: string[] = [];
  if (isOneShotPrompt) {
    badges.push('1-SHOT');
  }
  for (const b of match.badges) {
    const formatted = formatHighlightLabel(b as HighlightBadgeType).replace(/!$/, '');
    if (isOneShotPrompt && formatted.toUpperCase() === 'ONE-SHOT') continue;
    if (!badges.includes(formatted)) {
      badges.push(formatted);
    }
  }
  if (
    isMatchReplay(match) &&
    match.events.some((e) => e.type === 'BIG_BUILD_WIN') &&
    !badges.some((b) => b.includes('BIG BUILD'))
  ) {
    badges.push('BIG BUILD');
  }

  return {
    displayTitle,
    exactModel,
    modelsUsed: visibleModels,
    extraModelsCount,
    extraModelsLabel,
    agentTag: match.agentLabel || match.agent.toUpperCase(),
    totalPrompts,
    isOneShotPrompt,
    badges,
  };
}

/**
 * Pure metadata resolver for one fighter side of a 1v1 Share Card.
 */
export function resolveBattle1v1SideMeta(
  side: Battle1v1SideStats,
  streamerMode: boolean,
): Battle1v1SideCardMeta {
  const displayTitle = streamerMode
    ? side.privateTitle
    : side.title?.trim() || side.privateTitle;

  const rawModel = (side.model ?? '').trim();
  let exactModel: string;
  if (!streamerMode) {
    exactModel = rawModel || 'Unknown model';
  } else if (rawModel && isPublicModelId(rawModel)) {
    exactModel = rawModel;
  } else if (side.privateModel && side.privateModel !== 'AI MODEL') {
    exactModel = side.privateModel;
  } else {
    exactModel = 'Unknown model';
  }

  const sourceModels = streamerMode
    ? (side.privateModelsUsed ?? (exactModel !== 'Unknown model' ? [exactModel] : []))
    : (side.modelsUsed ?? (exactModel !== 'Unknown model' ? [exactModel] : []));
  const seen = new Set<string>();
  for (const m of sourceModels) {
    const trimmed = m.trim();
    if (!trimmed || trimmed.toLowerCase() === 'unknown model') continue;
    if (streamerMode && !isPublicModelId(trimmed)) continue;
    seen.add(trimmed.toLowerCase());
  }
  if (isPublicModelId(exactModel) || (!streamerMode && exactModel.toLowerCase() !== 'unknown model')) {
    seen.add(exactModel.toLowerCase());
  }
  const extraModelsCount = Math.max(0, seen.size - 1);
  const extraModelsLabel =
    extraModelsCount > 0
      ? `+${extraModelsCount} ${extraModelsCount === 1 ? 'MODEL' : 'MODELS'}`
      : null;

  const totalPrompts = typeof side.totalPrompts === 'number' ? Math.max(0, side.totalPrompts) : 0;
  const isOneShotPrompt =
    typeof side.isOneShotPrompt === 'boolean'
      ? side.isOneShotPrompt
      : side.outcome === 'VICTORY' && totalPrompts === 1;

  const badges = isOneShotPrompt
    ? ['1-SHOT', ...side.badges.filter((b) => b.toUpperCase() !== '1-SHOT')]
    : [...side.badges];

  return {
    displayTitle,
    exactModel,
    extraModelsCount,
    extraModelsLabel,
    totalPrompts,
    isOneShotPrompt,
    badges,
  };
}

function drawChamferRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: number,
  fill: string | CanvasGradient,
  stroke?: string,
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
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
  ctx.restore();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  stroke?: string,
  lineWidth = 1.2,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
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

/**
 * Wraps long titles cleanly up to `maxLines` with ellipsis on the final line
 * so text never clips or collides with neighboring badges/tiles.
 */
function drawWrappedTitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;

  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      lines.push(word);
      if (lines.length >= maxLines) break;
    } else {
      lines.push(current);
      if (lines.length >= maxLines - 1) {
        current = words.slice(i).join(' ');
        break;
      }
      current = word;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  lines.slice(0, maxLines).forEach((line, idx) => {
    const ly = y + idx * lineHeight;
    drawTruncatedText(ctx, line, x, ly, maxWidth);
  });

  return Math.min(lines.length, maxLines);
}

function drawTacticalBackground(
  ctx: CanvasRenderingContext2D,
  leftGlowColor: string,
  rightGlowColor: string,
): void {
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;

  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(0, 0, W, H);

  const gLeft = ctx.createRadialGradient(220, 260, 20, 220, 260, 440);
  gLeft.addColorStop(0, `${leftGlowColor}24`);
  gLeft.addColorStop(1, 'rgba(11, 14, 20, 0)');
  ctx.fillStyle = gLeft;
  ctx.fillRect(0, 0, W, H);

  const gRight = ctx.createRadialGradient(980, 240, 20, 980, 240, 460);
  gRight.addColorStop(0, `${rightGlowColor}1F`);
  gRight.addColorStop(1, 'rgba(11, 14, 20, 0)');
  ctx.fillStyle = gRight;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.strokeStyle = 'rgba(139, 155, 180, 0.065)';
  ctx.lineWidth = 1;
  const step = 32;
  for (let x = 0; x <= W; x += step) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
    ctx.stroke();
  }
  for (let y = 0; y <= H; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPrivateLockBadge(
  ctx: CanvasRenderingContext2D,
  rightX: number,
  topY: number,
): number {
  const h = 30;
  ctx.save();
  ctx.font = `700 13px ${FONT_DISPLAY}`;
  const textW = ctx.measureText('PRIVATE').width;
  const iconW = 13;
  const padX = 12;
  const w = padX * 2 + iconW + 7 + textW;
  const x = rightX - w;

  drawRoundedRect(
    ctx,
    x,
    topY,
    w,
    h,
    6,
    'rgba(0, 240, 255, 0.12)',
    'rgba(0, 240, 255, 0.55)',
    1.5,
  );

  const lx = x + padX;
  const ly = topY + h / 2;
  ctx.strokeStyle = '#00F0FF';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(lx + 5.5, ly - 1.5, 3.8, Math.PI, 0, false);
  ctx.stroke();
  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(lx, ly - 1, 11, 8);

  ctx.fillStyle = '#E0F2FE';
  ctx.textBaseline = 'middle';
  ctx.fillText('PRIVATE', lx + iconW + 6, ly + 1);
  ctx.restore();
  return w;
}

function countSubagents(match: MatchSummary | MatchReplay): number {
  if (isMatchReplay(match)) {
    const ids = new Set<string>();
    let spawns = 0;
    for (const ev of match.events) {
      if (ev.type === 'SUBAGENT_SPAWN') {
        spawns += 1;
        if (ev.subagentId) ids.add(ev.subagentId);
      }
    }
    return Math.max(spawns, ids.size);
  }
  const maybeSummary = match as MatchSummary & { totalSubagents?: number };
  return typeof maybeSummary.totalSubagents === 'number' ? maybeSummary.totalSubagents : 0;
}

/**
 * Renders a crisp 1200x675 Solo Match Share Card onto a Canvas 2D context.
 */
export function renderSoloShareCard(
  ctx: CanvasRenderingContext2D,
  params: SoloShareCardParams,
): void {
  const { streamerMode } = params;
  const match =
    streamerMode && isMatchReplay(params.match)
      ? sanitizeMatchReplay(params.match)
      : params.match;
  const meta = resolveSoloShareCardMeta(params);

  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;

  const mascotId = resolveMascotId(match.agent, match.model, match.mascotId);
  const palette = getMascotPalette(mascotId);
  const accent = outcomeAccent(match.outcome);

  ctx.save();
  drawTacticalBackground(ctx, palette.glow, accent);

  // Outer chamfered broadcast card
  const frameX = 28;
  const frameY = 26;
  const frameW = W - 56;
  const frameH = H - 52;
  drawChamferRect(ctx, frameX, frameY, frameW, frameH, 26, '#121722', '#26354E', 2);

  // Top outcome accent stripe
  ctx.fillStyle = accent;
  ctx.fillRect(frameX + 2, frameY + 1, frameW - 28, 5);

  // Corner tactical accent ticks
  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(frameX, frameY, 18, 3);
  ctx.fillRect(frameX, frameY, 3, 18);
  ctx.fillRect(frameX + frameW - 3, frameY + frameH - 18, 3, 18);
  ctx.fillRect(frameX + frameW - 18, frameY + frameH - 3, 18, 3);

  // LEFT PEDESTAL FRAME (Large Razor-Sharp Pixel Mascot)
  const pedX = 62;
  const pedY = 66;
  const pedW = 360;
  const pedH = 496;
  drawChamferRect(ctx, pedX, pedY, pedW, pedH, 18, '#0A0F1A', '#243047', 1.8);

  const pedGrad = ctx.createRadialGradient(
    pedX + pedW / 2,
    pedY + 215,
    18,
    pedX + pedW / 2,
    pedY + 215,
    180,
  );
  pedGrad.addColorStop(0, `${palette.glow}38`);
  pedGrad.addColorStop(0.6, `${accent}14`);
  pedGrad.addColorStop(1, 'rgba(10, 15, 26, 0)');
  ctx.fillStyle = pedGrad;
  ctx.fillRect(pedX + 2, pedY + 2, pedW - 4, pedH - 4);

  // Subtle scanlines inside pedestal
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
  for (let sy = pedY + 6; sy < pedY + pedH - 6; sy += 6) {
    ctx.fillRect(pedX + 4, sy, pedW - 8, 2);
  }
  ctx.restore();

  // Perspective floor horizon & glowing pixel platform ring
  const floorLineY = pedY + 324;
  ctx.strokeStyle = `${palette.glow}55`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pedX + 18, floorLineY);
  ctx.lineTo(pedX + pedW - 18, floorLineY);
  ctx.stroke();

  ctx.save();
  ctx.fillStyle = palette.glow;
  ctx.globalAlpha = 0.22;
  ctx.fillRect(pedX + 76, floorLineY - 4, pedW - 152, 12);
  ctx.globalAlpha = 0.7;
  ctx.fillRect(pedX + 104, floorLineY, pedW - 208, 4);
  ctx.restore();

  // Draw large crisp integer-scaled pixel mascot (16x16 * 12 = 192x192)
  const { pose, eyeOverride } = mascotPoseForOutcome(match.outcome, meta.badges);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawMascotSprite(ctx, mascotId, pose, pedX + pedW / 2, pedY + 210, 12, 0, {
    eyeOverride,
  });
  ctx.restore();

  // Pedestal nameplate (Agent pill + optional +N MODELS pill + Exact Model ID)
  const plateY = pedY + 362;
  ctx.save();
  ctx.font = `700 13px ${FONT_DISPLAY}`;
  const agentTextW = ctx.measureText(meta.agentTag).width;
  const extraPillW = meta.extraModelsLabel
    ? ctx.measureText(meta.extraModelsLabel).width + 18
    : 0;
  const pillGap = extraPillW > 0 ? 8 : 0;
  const agentTagW = Math.min(pedW - 44 - extraPillW - pillGap, agentTextW + 24);
  const totalPillsW = agentTagW + pillGap + extraPillW;
  const pillsStartX = pedX + (pedW - totalPillsW) / 2;

  drawRoundedRect(
    ctx,
    pillsStartX,
    plateY,
    agentTagW,
    26,
    5,
    'rgba(15, 23, 42, 0.95)',
    palette.glow,
    1.5,
  );
  ctx.fillStyle = palette.highlight;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawTruncatedText(ctx, meta.agentTag, pillsStartX + agentTagW / 2, plateY + 14, agentTagW - 24);

  if (meta.extraModelsLabel && extraPillW > 0) {
    const exX = pillsStartX + agentTagW + pillGap;
    drawRoundedRect(
      ctx,
      exX,
      plateY,
      extraPillW,
      26,
      5,
      'rgba(0, 240, 255, 0.14)',
      'rgba(0, 240, 255, 0.55)',
      1.3,
    );
    ctx.fillStyle = '#38BDF8';
    ctx.font = `700 11.5px ${FONT_MONO}`;
    ctx.fillText(meta.extraModelsLabel, exX + extraPillW / 2, plateY + 14);
  }

  // Fit the exact model ID in the pedestal.
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  drawModelId(ctx, meta.exactModel, pedX + pedW / 2, plateY + 62, pedW - 30, 22, 14);

  if (meta.totalPrompts > 0) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.fillText(
      `PROMPTS: ${meta.totalPrompts}`,
      pedX + pedW / 2,
      plateY + 90,
    );
  }
  ctx.restore();

  // RIGHT PANEL: Outcome, Prompts, Title, Badges & 4 Big Metric Tiles
  const rightX = 456;
  const rightW = frameX + frameW - rightX - 34;

  // Top row: Outcome pill + source pill + PROMPTS: Y pill + PRIVATE lock badge
  ctx.save();
  ctx.font = `700 16px ${FONT_DISPLAY}`;
  const outW = ctx.measureText(match.outcome).width + 32;
  drawRoundedRect(ctx, rightX, pedY, outW, 34, 6, `${accent}26`, accent, 1.8);
  ctx.fillStyle = accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(match.outcome, rightX + 16, pedY + 18);

  let topCursorX = rightX + outW + 10;

  const srcLabel = match.source.toUpperCase();
  ctx.font = `700 12px ${FONT_MONO}`;
  const srcW = ctx.measureText(srcLabel).width + 20;
  drawRoundedRect(ctx, topCursorX, pedY + 3, srcW, 28, 5, '#0B0E14', '#26354E', 1.2);
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(srcLabel, topCursorX + 10, pedY + 18);
  topCursorX += srcW + 10;

  if (meta.totalPrompts > 0) {
    const promptText = `PROMPTS: ${meta.totalPrompts}`;
    ctx.font = `700 12px ${FONT_MONO}`;
    const pW = ctx.measureText(promptText).width + 20;
    const maxRight = streamerMode ? rightX + rightW - 126 : rightX + rightW;
    if (topCursorX + pW <= maxRight) {
      drawRoundedRect(
        ctx,
        topCursorX,
        pedY + 3,
        pW,
        28,
        5,
        'rgba(56, 189, 248, 0.12)',
        'rgba(56, 189, 248, 0.45)',
        1.2,
      );
      ctx.fillStyle = '#38BDF8';
      ctx.fillText(promptText, topCursorX + 10, pedY + 18);
    }
  }
  ctx.restore();

  if (streamerMode) {
    drawPrivateLockBadge(ctx, rightX + rightW, pedY + 2);
  }

  // Match Title (up to 2 crisp wrapped lines, never overflows)
  ctx.save();
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 38px ${FONT_DISPLAY}`;
  const titleLines = drawWrappedTitle(
    ctx,
    meta.displayTitle.toUpperCase(),
    rightX,
    pedY + 86,
    rightW,
    45,
    2,
  );
  ctx.restore();

  // Highlight Badges row (includes prominent 1-SHOT when outcome === VICTORY && totalPrompts === 1)
  const badgesY = pedY + (titleLines > 1 ? 156 : 124);
  let badgeCursorX = rightX;
  const maxBadgeRight = rightX + rightW;
  const badgesToRender = meta.badges.length > 0 ? meta.badges.slice(0, 4) : ['CLEAN RUN'];

  ctx.save();
  ctx.font = `700 14px ${FONT_DISPLAY}`;
  for (const label of badgesToRender) {
    const bColor = meta.badges.length > 0 ? badgeColor(label) : '#38BDF8';
    const bw = ctx.measureText(label).width + 26;
    if (badgeCursorX + bw > maxBadgeRight) break;
    drawRoundedRect(ctx, badgeCursorX, badgesY, bw, 32, 5, `${bColor}1E`, `${bColor}99`, 1.4);
    ctx.fillStyle = bColor;
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeCursorX + 13, badgesY + 17);
    badgeCursorX += bw + 10;
  }
  ctx.restore();

  // 4 Big Readable Metric Tiles (COST, ROUNDS, TIME, SUBAGENTS / RECOVERIES / EVENTS)
  const subagents = countSubagents(match);
  const hasRecoveries =
    match.stats.testsPassed > 0 && (match.stats.testsFailed > 0 || match.stats.errors > 0);
  const fourthTile =
    subagents > 0
      ? { label: 'SUBAGENTS', value: String(subagents), color: '#A78BFA' }
      : hasRecoveries
        ? { label: 'RECOVERIES', value: String(match.stats.testsPassed), color: '#10B981' }
        : {
            label: 'EVENTS',
            value: String(isMatchReplay(match) ? match.events.length : match.eventCount),
            color: '#38BDF8',
          };

  const tiles = [
    {
      label: 'COST',
      value: formatUsd(match.stats.totalCostUsd),
      color: match.stats.totalCostUsd >= 1.5 ? '#FF3B5C' : '#F59E0B',
    },
    {
      label: 'ROUNDS',
      value: String(Math.max(1, match.stats.turns)),
      color: '#00F0FF',
    },
    {
      label: 'TIME',
      value: formatCompactDuration(match.durationMs),
      color: '#F8FAFC',
    },
    fourthTile,
  ];

  const tilesY = pedY + 236;
  const tileGap = 14;
  const tileW = Math.floor((rightW - tileGap * 3) / 4);
  const tileH = 142;

  tiles.forEach((tile, idx) => {
    const tx = rightX + idx * (tileW + tileGap);
    drawChamferRect(ctx, tx, tilesY, tileW, tileH, 12, '#0B0E14', '#243047', 1.6);

    ctx.fillStyle = tile.color;
    ctx.fillRect(tx + 1, tilesY + 1, tileW - 14, 3);

    ctx.save();
    ctx.fillStyle = '#8B9BB4';
    ctx.font = `700 13px ${FONT_DISPLAY}`;
    ctx.fillText(tile.label, tx + 16, tilesY + 34);

    ctx.fillStyle = tile.color;
    ctx.font = `700 34px ${FONT_DISPLAY}`;
    drawTruncatedText(ctx, tile.value, tx + 16, tilesY + 94, tileW - 28);
    ctx.restore();
  });

  // Compact Secondary Telemetry Strip below metric tiles
  const stripY = tilesY + tileH + 22;
  const stripH = 66;
  drawRoundedRect(ctx, rightX, stripY, rightW, stripH, 8, '#0B0E14', '#1E293B', 1.4);

  const subMetrics = [
    { label: 'TOKENS', value: match.stats.totalTokens.toLocaleString('en-US') },
    { label: 'PROMPTS', value: meta.totalPrompts > 0 ? String(meta.totalPrompts) : '—' },
    { label: 'FILES TOUCHED', value: String(match.stats.filesTouched) },
    { label: 'ERRORS', value: String(match.stats.errors + match.stats.testsFailed) },
  ];

  const subColW = rightW / subMetrics.length;
  subMetrics.forEach((sm, idx) => {
    const sx = rightX + idx * subColW + 18;
    ctx.save();
    ctx.fillStyle = '#64748B';
    ctx.font = `700 11px ${FONT_DISPLAY}`;
    ctx.fillText(sm.label, sx, stripY + 24);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `700 18px ${FONT_MONO}`;
    drawTruncatedText(ctx, sm.value, sx, stripY + 48, subColW - 28);
    ctx.restore();
  });

  // Footer signature bar
  const footerY = frameY + frameH - 42;
  ctx.save();
  ctx.strokeStyle = '#222B3C';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(frameX + 34, footerY - 12);
  ctx.lineTo(frameX + frameW - 34, footerY - 12);
  ctx.stroke();

  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(frameX + 34, footerY + 2, 10, 10);
  ctx.font = `700 19px ${FONT_DISPLAY}`;
  ctx.fillText('CLUTCHCAST', frameX + 52, footerY + 14);

  ctx.fillStyle = '#64748B';
  ctx.font = `600 13px ${FONT_MONO}`;
  ctx.fillText('// AI CODING ESPORTS REPLAYS', frameX + 186, footerY + 13);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 13px ${FONT_MONO}`;
  ctx.fillText(
    streamerMode ? 'STREAMER SHIELD VERIFIED' : 'LOCAL SESSION SNAPSHOT',
    frameX + frameW - 34,
    footerY + 13,
  );
  ctx.restore();

  ctx.restore();
}

function draw1v1SideCard(params: {
  ctx: CanvasRenderingContext2D;
  side: Battle1v1SideStats;
  meta: Battle1v1SideCardMeta;
  slotLabel: 'PLAYER 1' | 'PLAYER 2';
  isWinner: boolean;
  isDraw: boolean;
  facing: 1 | -1;
  accentColor: string;
  x: number;
  y: number;
  w: number;
  h: number;
}): void {
  const { ctx, side, meta, slotLabel, isWinner, isDraw, facing, accentColor, x, y, w, h } = params;
  const mascotId = resolveMascotId(side.agent, side.model, side.mascotId);
  const palette = getMascotPalette(mascotId);
  const borderCol = isWinner ? '#10B981' : accentColor;

  drawChamferRect(ctx, x, y, w, h, 16, '#0C1220', borderCol, isWinner ? 2.6 : 1.6);

  if (isWinner) {
    ctx.fillStyle = '#10B981';
    ctx.fillRect(x + 2, y + 1, w - 18, 5);
  }

  // Top header row inside fighter card
  ctx.save();
  ctx.fillStyle = accentColor;
  ctx.font = `700 13px ${FONT_DISPLAY}`;
  ctx.fillText(slotLabel, x + 18, y + 26);

  if (isWinner || isDraw) {
    const tagText = isWinner ? 'WINNER' : 'DRAW';
    const tagCol = isWinner ? '#10B981' : '#F59E0B';
    ctx.font = `700 13px ${FONT_DISPLAY}`;
    const tw = ctx.measureText(tagText).width + 24;
    drawRoundedRect(ctx, x + w - tw - 16, y + 9, tw, 24, 5, `${tagCol}28`, tagCol, 1.5);
    ctx.fillStyle = tagCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, x + w - tw / 2 - 16, y + 22);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Mascot pedestal on inner edge
  const mascotBoxSize = 146;
  const mascotX = facing === 1 ? x + 18 : x + w - mascotBoxSize - 18;
  const mascotY = y + 44;
  drawRoundedRect(ctx, mascotX, mascotY, mascotBoxSize, mascotBoxSize, 10, '#080C15', '#1E293B', 1.4);

  const glow = ctx.createRadialGradient(
    mascotX + mascotBoxSize / 2,
    mascotY + mascotBoxSize / 2,
    8,
    mascotX + mascotBoxSize / 2,
    mascotY + mascotBoxSize / 2,
    80,
  );
  glow.addColorStop(0, `${palette.glow}3A`);
  glow.addColorStop(1, 'rgba(8, 12, 21, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(mascotX + 2, mascotY + 2, mascotBoxSize - 4, mascotBoxSize - 4);

  const { pose, eyeOverride } = mascotPoseForOutcome(
    isWinner ? 'VICTORY' : side.outcome,
    meta.badges,
  );
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawMascotSprite(
    ctx,
    mascotId,
    pose,
    mascotX + mascotBoxSize / 2,
    mascotY + mascotBoxSize / 2 + 4,
    8,
    0,
    { facing, eyeOverride },
  );
  ctx.restore();

  // Identity block beside mascot
  const infoX = facing === 1 ? mascotX + mascotBoxSize + 18 : x + 18;
  const infoW = w - mascotBoxSize - 54;

  ctx.save();
  // Agent pill + optional +N MODEL pill
  ctx.font = `700 12px ${FONT_DISPLAY}`;
  const agentTextW = ctx.measureText(side.agentLabel).width;
  ctx.font = `700 10.5px ${FONT_MONO}`;
  const exW = meta.extraModelsLabel ? ctx.measureText(meta.extraModelsLabel).width + 14 : 0;
  const aW = Math.min(infoW - (exW ? exW + 6 : 0), agentTextW + 20);
  drawRoundedRect(ctx, infoX, mascotY + 2, aW, 24, 4, '#111827', palette.glow, 1.3);
  ctx.fillStyle = palette.highlight;
  ctx.textBaseline = 'middle';
  ctx.font = `700 12px ${FONT_DISPLAY}`;
  drawTruncatedText(ctx, side.agentLabel, infoX + 10, mascotY + 15, aW - 20);

  if (meta.extraModelsLabel) {
    ctx.font = `700 10.5px ${FONT_MONO}`;
    const exX = infoX + aW + 6;
    if (exX + exW <= infoX + infoW) {
      drawRoundedRect(
        ctx,
        exX,
        mascotY + 2,
        exW,
        24,
        4,
        'rgba(0, 240, 255, 0.14)',
        'rgba(0, 240, 255, 0.55)',
        1.2,
      );
      ctx.fillStyle = '#38BDF8';
      ctx.fillText(meta.extraModelsLabel, exX + 7, mascotY + 15);
    }
  }

  // Fit the exact model ID beside the mascot.
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#F8FAFC';
  drawModelId(ctx, meta.exactModel, infoX, mascotY + 54, infoW, 20, 13);

  // Match title (wrapped cleanly to 2 lines)
  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 14.5px ${FONT_DISPLAY}`;
  drawWrappedTitle(ctx, meta.displayTitle, infoX, mascotY + 78, infoW, 19, 2);

  // Comparative + 1-SHOT badges row
  let bx = infoX;
  const by = mascotY + 118;
  ctx.font = `700 11px ${FONT_DISPLAY}`;
  for (const badge of meta.badges.slice(0, 3)) {
    const bc = badgeColor(badge);
    const bw = ctx.measureText(badge).width + 16;
    if (bx + bw > infoX + infoW) break;
    drawRoundedRect(ctx, bx, by, bw, 22, 4, `${bc}22`, `${bc}99`, 1.2);
    ctx.fillStyle = bc;
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, bx + 8, by + 12);
    bx += bw + 6;
  }
  ctx.restore();
}

/**
 * Renders a crisp 1200x675 1v1 Head-to-Head Battle Share Card onto a Canvas 2D context.
 */
export function renderBattle1v1ShareCard(
  ctx: CanvasRenderingContext2D,
  params: Battle1v1ShareCardParams,
): void {
  const { verdict, streamerMode } = params;
  const p1Meta = resolveBattle1v1SideMeta(verdict.p1, streamerMode);
  const p2Meta = resolveBattle1v1SideMeta(verdict.p2, streamerMode);
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;

  ctx.save();
  drawTacticalBackground(ctx, '#00F0FF', '#A78BFA');

  const frameX = 28;
  const frameY = 24;
  const frameW = W - 56;
  const frameH = H - 48;
  drawChamferRect(ctx, frameX, frameY, frameW, frameH, 24, '#121722', '#26354E', 2);

  const topGrad = ctx.createLinearGradient(frameX, frameY, frameX + frameW, frameY);
  topGrad.addColorStop(0, '#00F0FF');
  topGrad.addColorStop(0.5, '#10B981');
  topGrad.addColorStop(1, '#A78BFA');
  ctx.fillStyle = topGrad;
  ctx.fillRect(frameX + 2, frameY + 1, frameW - 26, 5);

  // Header row: Brand + Winner Headline + Private badge
  const headerY = frameY + 20;
  ctx.save();
  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(frameX + 28, headerY + 6, 9, 9);
  ctx.font = `700 18px ${FONT_DISPLAY}`;
  ctx.fillText('CLUTCHCAST 1V1', frameX + 44, headerY + 17);

  const headline =
    verdict.winner === 'p1'
      ? `P1 WINS • ${p1Meta.exactModel}`
      : verdict.winner === 'p2'
        ? `P2 WINS • ${p2Meta.exactModel}`
        : '1V1 DRAW';
  const headlineColor = verdict.winner === 'draw' ? '#F59E0B' : '#10B981';
  ctx.font = `700 17px ${FONT_DISPLAY}`;
  const headW = Math.min(480, ctx.measureText(headline).width + 44);
  drawRoundedRect(
    ctx,
    W / 2 - headW / 2,
    headerY - 2,
    headW,
    32,
    6,
    `${headlineColor}22`,
    headlineColor,
    1.6,
  );
  ctx.fillStyle = headlineColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawTruncatedText(ctx, headline, W / 2, headerY + 15, headW - 24);
  ctx.restore();

  if (streamerMode) {
    drawPrivateLockBadge(ctx, frameX + frameW - 28, headerY);
  }

  // Fighter Face-Off Row
  const cardY = frameY + 66;
  const cardH = 208;
  const sideW = 492;
  const p1X = frameX + 28;
  const p2X = frameX + frameW - 28 - sideW;

  draw1v1SideCard({
    ctx,
    side: verdict.p1,
    meta: p1Meta,
    slotLabel: 'PLAYER 1',
    isWinner: verdict.winner === 'p1',
    isDraw: verdict.winner === 'draw',
    facing: 1,
    accentColor: '#00F0FF',
    x: p1X,
    y: cardY,
    w: sideW,
    h: cardH,
  });

  draw1v1SideCard({
    ctx,
    side: verdict.p2,
    meta: p2Meta,
    slotLabel: 'PLAYER 2',
    isWinner: verdict.winner === 'p2',
    isDraw: verdict.winner === 'draw',
    facing: -1,
    accentColor: '#A78BFA',
    x: p2X,
    y: cardY,
    w: sideW,
    h: cardH,
  });

  // Center VS Medallion
  const vsCx = W / 2;
  const vsCy = cardY + cardH / 2;
  drawChamferRect(ctx, vsCx - 38, vsCy - 34, 76, 68, 14, '#0B0E14', '#F59E0B', 2.2);
  ctx.save();
  ctx.fillStyle = '#F59E0B';
  ctx.font = `700 32px ${FONT_DISPLAY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VS', vsCx, vsCy + 2);
  ctx.restore();

  // Verdict reason subtitle
  const reasonY = cardY + cardH + 22;
  ctx.save();
  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 14.5px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  drawTruncatedText(ctx, verdict.reason, W / 2, reasonY, frameW - 96);
  ctx.restore();

  // Direct Comparison Table (OUTCOME, PROMPTS, COST, ERRORS, TIME)
  const tableX = frameX + 28;
  const tableY = reasonY + 14;
  const tableW = frameW - 56;
  const rowH = 42;
  const rowGap = 7;

  const p1WinsOutcome = verdict.p1.outcome === 'VICTORY' && verdict.p2.outcome !== 'VICTORY';
  const p2WinsOutcome = verdict.p2.outcome === 'VICTORY' && verdict.p1.outcome !== 'VICTORY';
  const p1FewerPrompts =
    p1Meta.totalPrompts > 0 &&
    p2Meta.totalPrompts > 0 &&
    p1Meta.totalPrompts < p2Meta.totalPrompts;
  const p2FewerPrompts =
    p1Meta.totalPrompts > 0 &&
    p2Meta.totalPrompts > 0 &&
    p2Meta.totalPrompts < p1Meta.totalPrompts;
  const p1Cheaper = verdict.p1.totalCostUsd < verdict.p2.totalCostUsd;
  const p2Cheaper = verdict.p2.totalCostUsd < verdict.p1.totalCostUsd;
  const p1Cleaner = verdict.p1.totalErrors < verdict.p2.totalErrors;
  const p2Cleaner = verdict.p2.totalErrors < verdict.p1.totalErrors;
  const p1Faster = verdict.p1.durationMs < verdict.p2.durationMs;
  const p2Faster = verdict.p2.durationMs < verdict.p1.durationMs;

  const formatPromptCell = (meta: Battle1v1SideCardMeta): string => {
    if (meta.totalPrompts <= 0) return '—';
    return meta.isOneShotPrompt ? `${meta.totalPrompts} · 1-SHOT` : String(meta.totalPrompts);
  };

  const rows = [
    {
      label: 'OUTCOME',
      p1Val: verdict.p1.outcome,
      p2Val: verdict.p2.outcome,
      p1Best: p1WinsOutcome,
      p2Best: p2WinsOutcome,
      p1Color: outcomeAccent(verdict.p1.outcome),
      p2Color: outcomeAccent(verdict.p2.outcome),
    },
    {
      label: 'PROMPTS',
      p1Val: formatPromptCell(p1Meta),
      p2Val: formatPromptCell(p2Meta),
      p1Best: p1Meta.isOneShotPrompt || p1FewerPrompts,
      p2Best: p2Meta.isOneShotPrompt || p2FewerPrompts,
      p1Color: p1Meta.isOneShotPrompt ? '#00F0FF' : p1FewerPrompts ? '#10B981' : '#F8FAFC',
      p2Color: p2Meta.isOneShotPrompt ? '#00F0FF' : p2FewerPrompts ? '#10B981' : '#F8FAFC',
    },
    {
      label: 'COST',
      p1Val: formatUsd(verdict.p1.totalCostUsd),
      p2Val: formatUsd(verdict.p2.totalCostUsd),
      p1Best: p1Cheaper,
      p2Best: p2Cheaper,
      p1Color: p1Cheaper ? '#10B981' : '#F8FAFC',
      p2Color: p2Cheaper ? '#10B981' : '#F8FAFC',
    },
    {
      label: 'ERRORS',
      p1Val: `${verdict.p1.totalErrors} (${verdict.p1.totalRounds} rds)`,
      p2Val: `${verdict.p2.totalErrors} (${verdict.p2.totalRounds} rds)`,
      p1Best: p1Cleaner,
      p2Best: p2Cleaner,
      p1Color: p1Cleaner ? '#10B981' : verdict.p1.totalErrors > 0 ? '#FF3B5C' : '#F8FAFC',
      p2Color: p2Cleaner ? '#10B981' : verdict.p2.totalErrors > 0 ? '#FF3B5C' : '#F8FAFC',
    },
    {
      label: 'TIME',
      p1Val: formatCompactDuration(verdict.p1.durationMs),
      p2Val: formatCompactDuration(verdict.p2.durationMs),
      p1Best: p1Faster,
      p2Best: p2Faster,
      p1Color: p1Faster ? '#10B981' : '#F8FAFC',
      p2Color: p2Faster ? '#10B981' : '#F8FAFC',
    },
  ];

  rows.forEach((row, idx) => {
    const ry = tableY + idx * (rowH + rowGap);
    drawRoundedRect(ctx, tableX, ry, tableW, rowH, 6, '#0B0E14', '#1E293B', 1.2);

    if (row.p1Best) {
      ctx.fillStyle = '#10B981';
      ctx.fillRect(tableX, ry + 5, 4, rowH - 10);
    }
    if (row.p2Best) {
      ctx.fillStyle = '#10B981';
      ctx.fillRect(tableX + tableW - 4, ry + 5, 4, rowH - 10);
    }

    const midY = ry + rowH / 2 + 1;
    ctx.save();
    ctx.textBaseline = 'middle';

    const pillW = 148;
    drawRoundedRect(ctx, W / 2 - pillW / 2, ry + 8, pillW, rowH - 16, 4, '#121722', '#26354E', 1);
    ctx.fillStyle = '#8B9BB4';
    ctx.font = `700 12.5px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.fillText(row.label, W / 2, midY);

    ctx.textAlign = 'right';
    ctx.fillStyle = row.p1Color;
    ctx.font = `700 18.5px ${FONT_MONO}`;
    ctx.fillText(row.p1Val, W / 2 - pillW / 2 - 26, midY);

    ctx.textAlign = 'left';
    ctx.fillStyle = row.p2Color;
    ctx.font = `700 18.5px ${FONT_MONO}`;
    ctx.fillText(row.p2Val, W / 2 + pillW / 2 + 26, midY);

    ctx.restore();
  });

  // Footer
  const footerY = frameY + frameH - 18;
  ctx.save();
  ctx.fillStyle = '#64748B';
  ctx.font = `600 12px ${FONT_MONO}`;
  ctx.fillText('CLUTCHCAST 1V1 // HEAD-TO-HEAD BENCHMARK', frameX + 28, footerY);

  const deltaBits: string[] = [];
  if (verdict.costDiffUsd >= 0.01) {
    deltaBits.push(`${formatUsd(verdict.costDiffUsd)} COST DELTA`);
  }
  if (verdict.timeDiffMs >= 1000) {
    deltaBits.push(`${formatCompactDuration(verdict.timeDiffMs)} TIME DELTA`);
  }
  ctx.textAlign = 'right';
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(
    deltaBits.length > 0 ? deltaBits.join(' • ') : 'SIDE-BY-SIDE AI ARENA',
    frameX + frameW - 28,
    footerY,
  );
  ctx.restore();

  ctx.restore();
}

function canvasToPngBlob(canvas: HTMLCanvasElement, signal?: AbortSignal): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (signal?.aborted) {
        reject(signal.reason);
      } else if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Could not encode PNG Share Card.'));
      }
    }, 'image/png');
  });
}

export async function generateSoloShareCardBlob(
  params: SoloShareCardParams,
  signal?: AbortSignal,
): Promise<Blob> {
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  renderSoloShareCard(ctx, params);
  return canvasToPngBlob(canvas, signal);
}

export async function generateBattle1v1ShareCardBlob(
  params: Battle1v1ShareCardParams,
  signal?: AbortSignal,
): Promise<Blob> {
  signal?.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  renderBattle1v1ShareCard(ctx, params);
  return canvasToPngBlob(canvas, signal);
}

export function downloadPngBlob(blob: Blob, filename: string): void {
  const safeName = filename.endsWith('.png') ? filename : `${filename}.png`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function isClipboardImageSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  );
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<boolean> {
  if (!isClipboardImageSupported()) return false;
  try {
    const item = new ClipboardItem({ 'image/png': blob });
    await navigator.clipboard.write([item]);
    return true;
  } catch {
    return false;
  }
}
