import {
  formatCleanModelName,
  formatCompactDuration,
  formatHighlightLabel,
  PrivacyShield,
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
  if (upper.includes('ONE-SHOT') || upper.includes('FAST') || upper.includes('CHEAP')) {
    return '#00F0FF';
  }
  return '#A78BFA';
}

function formatUsd(cost: number): string {
  if (!Number.isFinite(cost) || cost <= 0) return '$0.00';
  if (cost < 0.01) return `$${cost.toFixed(3)}`;
  return `$${cost.toFixed(2)}`;
}

function sanitizeCardTitle(
  rawTitle: string,
  streamerMode: boolean,
  files?: readonly string[],
): string {
  const trimmed = rawTitle.trim();
  if (!trimmed) return 'AI CODING MATCH';
  if (!streamerMode) return trimmed;

  const shield = new PrivacyShield();
  if (files) {
    for (const fp of files) {
      shield.aliasPath(fp);
    }
  }
  const clean = shield.redactText(trimmed).replace(/\s+/g, ' ').trim();
  return clean || 'PRIVATE MATCH';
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
  if (badges.some((b) => b.toUpperCase().includes('ONE-SHOT'))) {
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

function drawTruncatedLine(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
): void {
  if (maxWidth <= 8) return;
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y);
    return;
  }
  let out = text;
  while (out.length > 2 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  ctx.fillText(`${out}…`, x, y);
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
      // Single ultra-long word
      let sliced = word;
      while (sliced.length > 2 && ctx.measureText(`${sliced}…`).width > maxWidth) {
        sliced = sliced.slice(0, -1);
      }
      lines.push(sliced);
      if (lines.length >= maxLines) break;
    } else {
      lines.push(current);
      if (lines.length >= maxLines - 1) {
        // Put all remaining words into the last line and truncate cleanly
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
    if (idx === maxLines - 1) {
      drawTruncatedLine(ctx, line, x, ly, maxWidth);
    } else {
      ctx.fillText(line, x, ly);
    }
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

  // Subtle dual radial atmosphere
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

  // Subtle tactical coordinate grid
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

  // Crisp lock icon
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
  const { match, customTitle, streamerMode } = params;
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;

  const mascotId = resolveMascotId(match.agent, match.model, match.mascotId);
  const palette = getMascotPalette(mascotId);
  const accent = outcomeAccent(match.outcome);
  const cleanModel = match.cleanModelName || formatCleanModelName(match.model);
  const agentTag = match.agentLabel || match.agent.toUpperCase();
  const displayTitle = sanitizeCardTitle(
    customTitle?.trim() || match.title,
    streamerMode,
    isMatchReplay(match) ? match.files : undefined,
  );

  // Collect highlight badges (including BIG BUILD if present in replay events)
  const displayBadges: string[] = match.badges.map((b: HighlightBadgeType) =>
    formatHighlightLabel(b).replace(/!$/, ''),
  );
  if (
    isMatchReplay(match) &&
    match.events.some((e) => e.type === 'BIG_BUILD_WIN') &&
    !displayBadges.some((b) => b.includes('BIG BUILD'))
  ) {
    displayBadges.push('BIG BUILD');
  }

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

  // Stepped inner glow backdrop behind mascot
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
  const floorLineY = pedY + 332;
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
  const { pose, eyeOverride } = mascotPoseForOutcome(match.outcome, displayBadges);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawMascotSprite(ctx, mascotId, pose, pedX + pedW / 2, pedY + 218, 12, 0, {
    eyeOverride,
  });
  ctx.restore();

  // Pedestal nameplate (Agent + Clean Model)
  const plateY = pedY + 382;
  ctx.save();
  ctx.font = `700 13px ${FONT_DISPLAY}`;
  const agentTagW = Math.min(pedW - 48, ctx.measureText(agentTag).width + 26);
  drawRoundedRect(
    ctx,
    pedX + (pedW - agentTagW) / 2,
    plateY,
    agentTagW,
    28,
    5,
    'rgba(15, 23, 42, 0.95)',
    palette.glow,
    1.5,
  );
  ctx.fillStyle = palette.highlight;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(agentTag, pedX + pedW / 2, plateY + 15);

  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 26px ${FONT_DISPLAY}`;
  drawTruncatedLine(ctx, cleanModel, pedX + pedW / 2, plateY + 66, pedW - 32);
  ctx.restore();

  // RIGHT PANEL: Outcome, Identity, Title, Badges & 4 Big Metric Tiles
  const rightX = 456;
  const rightW = frameX + frameW - rightX - 34;

  // Top row: Outcome pill + PRIVATE lock badge
  ctx.save();
  ctx.font = `700 16px ${FONT_DISPLAY}`;
  const outW = ctx.measureText(match.outcome).width + 32;
  drawRoundedRect(ctx, rightX, pedY, outW, 34, 6, `${accent}26`, accent, 1.8);
  ctx.fillStyle = accent;
  ctx.textBaseline = 'middle';
  ctx.fillText(match.outcome, rightX + 16, pedY + 18);

  // Subtle source pill next to outcome
  const srcLabel = match.source.toUpperCase();
  ctx.font = `700 12px ${FONT_MONO}`;
  const srcW = ctx.measureText(srcLabel).width + 20;
  drawRoundedRect(ctx, rightX + outW + 10, pedY + 3, srcW, 28, 5, '#0B0E14', '#26354E', 1.2);
  ctx.fillStyle = '#94A3B8';
  ctx.fillText(srcLabel, rightX + outW + 20, pedY + 18);
  ctx.restore();

  if (streamerMode) {
    drawPrivateLockBadge(ctx, rightX + rightW, pedY + 2);
  }

  // Match Title (up to 2 crisp wrapped lines, never overflows)
  ctx.save();
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 40px ${FONT_DISPLAY}`;
  const titleLines = drawWrappedTitle(
    ctx,
    displayTitle.toUpperCase(),
    rightX,
    pedY + 86,
    rightW,
    46,
    2,
  );
  ctx.restore();

  // Highlight Badges row
  const badgesY = pedY + (titleLines > 1 ? 156 : 124);
  let badgeCursorX = rightX;
  const maxBadgeRight = rightX + rightW;
  const badgesToRender = displayBadges.length > 0 ? displayBadges.slice(0, 4) : ['CLEAN RUN'];

  ctx.save();
  ctx.font = `700 14px ${FONT_DISPLAY}`;
  for (const label of badgesToRender) {
    const bColor = displayBadges.length > 0 ? badgeColor(label) : '#38BDF8';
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

    // Top bar accent
    ctx.fillStyle = tile.color;
    ctx.fillRect(tx + 1, tilesY + 1, tileW - 14, 3);

    ctx.save();
    ctx.fillStyle = '#8B9BB4';
    ctx.font = `700 13px ${FONT_DISPLAY}`;
    ctx.fillText(tile.label, tx + 16, tilesY + 34);

    ctx.fillStyle = tile.color;
    ctx.font = `700 34px ${FONT_DISPLAY}`;
    drawTruncatedLine(ctx, tile.value, tx + 16, tilesY + 94, tileW - 28);
    ctx.restore();
  });

  // Compact Secondary Telemetry Strip below metric tiles
  const stripY = tilesY + tileH + 22;
  const stripH = 66;
  drawRoundedRect(ctx, rightX, stripY, rightW, stripH, 8, '#0B0E14', '#1E293B', 1.4);

  const subMetrics = [
    { label: 'TOKENS', value: match.stats.totalTokens.toLocaleString('en-US') },
    { label: 'FILES TOUCHED', value: String(match.stats.filesTouched) },
    { label: 'EDITS', value: String(match.stats.fileEdits + match.stats.fileCreates) },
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
    drawTruncatedLine(ctx, sm.value, sx, stripY + 48, subColW - 28);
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
  slotLabel: 'PLAYER 1' | 'PLAYER 2';
  isWinner: boolean;
  isDraw: boolean;
  facing: 1 | -1;
  accentColor: string;
  x: number;
  y: number;
  w: number;
  h: number;
  streamerMode: boolean;
}): void {
  const { ctx, side, slotLabel, isWinner, isDraw, facing, accentColor, x, y, w, h, streamerMode } =
    params;
  const mascotId = resolveMascotId(side.agent, side.model, side.mascotId);
  const palette = getMascotPalette(mascotId);
  const borderCol = isWinner ? '#10B981' : accentColor;
  const title = sanitizeCardTitle(side.title, streamerMode);
  const cleanModel = formatCleanModelName(side.model);

  drawChamferRect(ctx, x, y, w, h, 16, '#0C1220', borderCol, isWinner ? 2.6 : 1.6);

  // Glowing winner / draw ribbon along top edge
  if (isWinner) {
    ctx.fillStyle = '#10B981';
    ctx.fillRect(x + 2, y + 1, w - 18, 5);
  }

  // Top header row inside fighter card
  ctx.save();
  ctx.fillStyle = accentColor;
  ctx.font = `700 13px ${FONT_DISPLAY}`;
  ctx.fillText(slotLabel, x + 18, y + 28);

  if (isWinner || isDraw) {
    const tagText = isWinner ? 'WINNER' : 'DRAW';
    const tagCol = isWinner ? '#10B981' : '#F59E0B';
    ctx.font = `700 13px ${FONT_DISPLAY}`;
    const tw = ctx.measureText(tagText).width + 24;
    drawRoundedRect(ctx, x + w - tw - 16, y + 10, tw, 26, 5, `${tagCol}28`, tagCol, 1.5);
    ctx.fillStyle = tagCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tagText, x + w - tw / 2 - 16, y + 24);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Mascot pedestal on inner edge (so P1 faces right toward P2, P2 faces left toward P1)
  const mascotBoxSize = 152;
  const mascotX = facing === 1 ? x + 18 : x + w - mascotBoxSize - 18;
  const mascotY = y + 48;
  drawRoundedRect(ctx, mascotX, mascotY, mascotBoxSize, mascotBoxSize, 10, '#080C15', '#1E293B', 1.4);

  const glow = ctx.createRadialGradient(
    mascotX + mascotBoxSize / 2,
    mascotY + mascotBoxSize / 2,
    8,
    mascotX + mascotBoxSize / 2,
    mascotY + mascotBoxSize / 2,
    84,
  );
  glow.addColorStop(0, `${palette.glow}3A`);
  glow.addColorStop(1, 'rgba(8, 12, 21, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(mascotX + 2, mascotY + 2, mascotBoxSize - 4, mascotBoxSize - 4);

  const { pose, eyeOverride } = mascotPoseForOutcome(
    isWinner ? 'VICTORY' : side.outcome,
    side.badges,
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
  // Agent pill
  ctx.font = `700 12px ${FONT_DISPLAY}`;
  const aW = Math.min(infoW, ctx.measureText(side.agentLabel).width + 20);
  drawRoundedRect(ctx, infoX, mascotY + 2, aW, 24, 4, '#111827', palette.glow, 1.3);
  ctx.fillStyle = palette.highlight;
  ctx.textBaseline = 'middle';
  ctx.fillText(side.agentLabel, infoX + 10, mascotY + 15);

  // Clean model name
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `700 25px ${FONT_DISPLAY}`;
  drawTruncatedLine(ctx, cleanModel, infoX, mascotY + 58, infoW);

  // Match title (wrapped cleanly to 2 lines)
  ctx.fillStyle = '#94A3B8';
  ctx.font = `600 15px ${FONT_DISPLAY}`;
  drawWrappedTitle(ctx, title, infoX, mascotY + 84, infoW, 20, 2);

  // Comparative badges row
  let bx = infoX;
  const by = mascotY + 124;
  ctx.font = `700 11px ${FONT_DISPLAY}`;
  for (const badge of side.badges.slice(0, 2)) {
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
  const W = SHARE_CARD_WIDTH;
  const H = SHARE_CARD_HEIGHT;

  ctx.save();
  drawTacticalBackground(ctx, '#00F0FF', '#A78BFA');

  // Outer chamfered broadcast card
  const frameX = 28;
  const frameY = 24;
  const frameW = W - 56;
  const frameH = H - 48;
  drawChamferRect(ctx, frameX, frameY, frameW, frameH, 24, '#121722', '#26354E', 2);

  // Top split cyan/violet accent stripe
  const topGrad = ctx.createLinearGradient(frameX, frameY, frameX + frameW, frameY);
  topGrad.addColorStop(0, '#00F0FF');
  topGrad.addColorStop(0.5, '#10B981');
  topGrad.addColorStop(1, '#A78BFA');
  ctx.fillStyle = topGrad;
  ctx.fillRect(frameX + 2, frameY + 1, frameW - 26, 5);

  // Header row: Brand + Winner Headline + Private badge
  const headerY = frameY + 22;
  ctx.save();
  ctx.fillStyle = '#00F0FF';
  ctx.fillRect(frameX + 28, headerY + 6, 9, 9);
  ctx.font = `700 18px ${FONT_DISPLAY}`;
  ctx.fillText('CLUTCHCAST 1V1', frameX + 44, headerY + 17);

  // Center verdict banner pill
  const headline =
    verdict.winner === 'p1'
      ? `P1 WINS • ${formatCleanModelName(verdict.p1.model)}`
      : verdict.winner === 'p2'
        ? `P2 WINS • ${formatCleanModelName(verdict.p2.model)}`
        : '1V1 DRAW';
  const headlineColor = verdict.winner === 'draw' ? '#F59E0B' : '#10B981';
  ctx.font = `700 18px ${FONT_DISPLAY}`;
  const headW = Math.min(480, ctx.measureText(headline).width + 44);
  drawRoundedRect(
    ctx,
    W / 2 - headW / 2,
    headerY - 2,
    headW,
    34,
    6,
    `${headlineColor}22`,
    headlineColor,
    1.6,
  );
  ctx.fillStyle = headlineColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  drawTruncatedLine(ctx, headline, W / 2, headerY + 16, headW - 24);
  ctx.restore();

  if (streamerMode) {
    drawPrivateLockBadge(ctx, frameX + frameW - 28, headerY);
  }

  // Fighter Face-Off Row (P1 Left vs P2 Right with glowing VS medallion)
  const cardY = frameY + 72;
  const cardH = 224;
  const sideW = 492;
  const p1X = frameX + 28;
  const p2X = frameX + frameW - 28 - sideW;

  draw1v1SideCard({
    ctx,
    side: verdict.p1,
    slotLabel: 'PLAYER 1',
    isWinner: verdict.winner === 'p1',
    isDraw: verdict.winner === 'draw',
    facing: 1,
    accentColor: '#00F0FF',
    x: p1X,
    y: cardY,
    w: sideW,
    h: cardH,
    streamerMode,
  });

  draw1v1SideCard({
    ctx,
    side: verdict.p2,
    slotLabel: 'PLAYER 2',
    isWinner: verdict.winner === 'p2',
    isDraw: verdict.winner === 'draw',
    facing: -1,
    accentColor: '#A78BFA',
    x: p2X,
    y: cardY,
    w: sideW,
    h: cardH,
    streamerMode,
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
  const reasonY = cardY + cardH + 26;
  ctx.save();
  ctx.fillStyle = '#CBD5E1';
  ctx.font = `600 15px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  drawTruncatedLine(ctx, verdict.reason, W / 2, reasonY, frameW - 96);
  ctx.restore();

  // Direct Comparison Table (OUTCOME, COST, ERRORS, TIME)
  const tableX = frameX + 28;
  const tableY = reasonY + 18;
  const tableW = frameW - 56;
  const rowH = 48;
  const rowGap = 8;

  const p1WinsOutcome = verdict.p1.outcome === 'VICTORY' && verdict.p2.outcome !== 'VICTORY';
  const p2WinsOutcome = verdict.p2.outcome === 'VICTORY' && verdict.p1.outcome !== 'VICTORY';
  const p1Cheaper = verdict.p1.totalCostUsd < verdict.p2.totalCostUsd;
  const p2Cheaper = verdict.p2.totalCostUsd < verdict.p1.totalCostUsd;
  const p1Cleaner = verdict.p1.totalErrors < verdict.p2.totalErrors;
  const p2Cleaner = verdict.p2.totalErrors < verdict.p1.totalErrors;
  const p1Faster = verdict.p1.durationMs < verdict.p2.durationMs;
  const p2Faster = verdict.p2.durationMs < verdict.p1.durationMs;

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
      ctx.fillRect(tableX, ry + 6, 4, rowH - 12);
    }
    if (row.p2Best) {
      ctx.fillStyle = '#10B981';
      ctx.fillRect(tableX + tableW - 4, ry + 6, 4, rowH - 12);
    }

    const midY = ry + rowH / 2 + 1;
    ctx.save();
    ctx.textBaseline = 'middle';

    // Center metric label pill
    const pillW = 148;
    drawRoundedRect(ctx, W / 2 - pillW / 2, ry + 10, pillW, rowH - 20, 4, '#121722', '#26354E', 1);
    ctx.fillStyle = '#8B9BB4';
    ctx.font = `700 13px ${FONT_DISPLAY}`;
    ctx.textAlign = 'center';
    ctx.fillText(row.label, W / 2, midY);

    // P1 value (left-aligned toward center)
    ctx.textAlign = 'right';
    ctx.fillStyle = row.p1Color;
    ctx.font = `700 20px ${FONT_MONO}`;
    ctx.fillText(row.p1Val, W / 2 - pillW / 2 - 28, midY);

    // P2 value (right-aligned from center)
    ctx.textAlign = 'left';
    ctx.fillStyle = row.p2Color;
    ctx.font = `700 20px ${FONT_MONO}`;
    ctx.fillText(row.p2Val, W / 2 + pillW / 2 + 28, midY);

    ctx.restore();
  });

  // Footer
  const footerY = frameY + frameH - 22;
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

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Could not encode PNG Share Card.'));
      }
    }, 'image/png');
  });
}

export async function generateSoloShareCardBlob(params: SoloShareCardParams): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  renderSoloShareCard(ctx, params);
  return canvasToPngBlob(canvas);
}

export async function generateBattle1v1ShareCardBlob(
  params: Battle1v1ShareCardParams,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = SHARE_CARD_WIDTH;
  canvas.height = SHARE_CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable.');
  }
  renderBattle1v1ShareCard(ctx, params);
  return canvasToPngBlob(canvas);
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
