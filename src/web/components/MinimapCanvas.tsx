import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentEvent, AgentEventType, AgentMascotId } from '../../core/types.js';
import {
  drawMascotMiniIcon,
  getMascotPalette,
  type ArenaSubagentState,
} from '../sprites/index.js';

export interface MinimapNode {
  filePath: string;
  label: string;
  folder: string;
  x: number;
  y: number;
}

export interface MinimapCluster {
  folder: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fileCount: number;
  files: string[];
}

export interface MinimapLayout {
  nodes: MinimapNode[];
  clusters: MinimapCluster[];
  nodeByPath: Map<string, MinimapNode>;
  worldWidth: number;
  worldHeight: number;
}

export interface MinimapCamera {
  zoom: number;
  panX: number;
  panY: number;
}

export interface MinimapRenderParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  layout: MinimapLayout;
  visibleEvents: AgentEvent[];
  currentTimeMs: number;
  pulsePhase: number;
  mascotId?: AgentMascotId;
  activeSubagents?: ArenaSubagentState[];
  camera?: MinimapCamera;
  hoveredFilePath?: string | null;
  hoveredFolder?: string | null;
}

interface LabelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface HoverTooltip {
  kind: 'file' | 'folder';
  title: string;
  subtitle: string;
  touches: number;
  x: number;
  y: number;
  containerW: number;
  containerH: number;
}

const MAX_RECENT_EXPANDED = 8;
const DENSE_FILE_THRESHOLD = 14;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export function colorForEventType(type: AgentEventType): string {
  switch (type) {
    case 'FILE_EDIT':
    case 'FILE_CREATE':
    case 'TEST_PASS':
    case 'BIG_BUILD_WIN':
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
    case 'FILE_DELETE':
    case 'HIGHLIGHT':
      return '#F59E0B';
    case 'WEB_SEARCH':
    default:
      return '#00F0FF';
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function easeOutCubic(t: number): number {
  const k = clamp(t, 0, 1);
  return 1 - (1 - k) * (1 - k) * (1 - k);
}

function extractFolderKey(filePath: string, maxDepth: number): string {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length <= 1) return 'root';
  const dirParts = parts.slice(0, -1);
  return dirParts.slice(0, maxDepth).join('/');
}

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 3) return text.slice(0, Math.max(1, maxChars));
  return text.length > maxChars ? `${text.slice(0, maxChars - 1)}…` : text;
}

function truncateFolder(folder: string, maxChars: number): string {
  if (folder.length <= maxChars) return folder;
  if (maxChars <= 4) return folder.slice(-maxChars);
  return `…${folder.slice(-(maxChars - 1))}`;
}

export function computeMinimapLayout(
  files: string[],
  width: number,
  height: number,
): MinimapLayout {
  const uniqueFiles = files.length > 0 ? Array.from(new Set(files)) : ['workspace/root'];

  // First pass: check how many unique full folders exist; collapse deep nesting on large repos
  const rawFolders = new Set<string>();
  for (const file of uniqueFiles) {
    rawFolders.add(extractFolderKey(file, 6));
  }
  const folderDepth = rawFolders.size > 12 ? 2 : 4;

  const groups = new Map<string, string[]>();
  for (const file of uniqueFiles) {
    const folder = extractFolderKey(file, folderDepth);
    const existing = groups.get(folder) ?? [];
    existing.push(file);
    groups.set(folder, existing);
  }

  // Sort clusters deterministically by file count descending then alphabetically for neat packing
  const folderEntries = Array.from(groups.entries()).sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return a[0].localeCompare(b[0]);
  });

  const cols = Math.max(1, Math.ceil(Math.sqrt(folderEntries.length)));
  const rows = Math.max(1, Math.ceil(folderEntries.length / cols));

  // Keep world dimensions >= viewport so dense repos have breathing room when zoomed/auto-focused
  const worldWidth = Math.max(width, cols * 124);
  const worldHeight = Math.max(height, rows * 92);

  const padX = 12;
  const padY = 12;
  const usableW = Math.max(120, worldWidth - padX * 2);
  const usableH = Math.max(96, worldHeight - padY * 2);
  const cellW = usableW / cols;
  const cellH = usableH / rows;

  const nodes: MinimapNode[] = [];
  const clusters: MinimapCluster[] = [];
  const nodeByPath = new Map<string, MinimapNode>();

  folderEntries.forEach(([folder, folderFiles], groupIdx) => {
    const col = groupIdx % cols;
    const row = Math.floor(groupIdx / cols);
    const cx = padX + col * cellW;
    const cy = padY + row * cellH;
    const boxPad = 6;
    const bx = cx + boxPad;
    const by = cy + boxPad;
    const bw = Math.max(58, cellW - boxPad * 2);
    const bh = Math.max(46, cellH - boxPad * 2);

    clusters.push({
      folder,
      x: bx,
      y: by,
      w: bw,
      h: bh,
      fileCount: folderFiles.length,
      files: folderFiles,
    });

    const count = folderFiles.length;
    const subCols = Math.max(1, Math.ceil(Math.sqrt(count)));
    const subRows = Math.max(1, Math.ceil(count / subCols));
    const headerH = 18;
    const innerH = Math.max(20, bh - headerH - 8);
    const innerW = Math.max(28, bw - 12);

    folderFiles.forEach((filePath, idx) => {
      const sc = idx % subCols;
      const sr = Math.floor(idx / subCols);
      const nx = bx + 6 + ((sc + 0.5) / subCols) * innerW;
      const ny = by + headerH + ((sr + 0.5) / subRows) * innerH;
      const shortName = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath;
      const node: MinimapNode = {
        filePath,
        label: shortName,
        folder,
        x: nx,
        y: ny,
      };
      nodes.push(node);
      nodeByPath.set(filePath, node);
    });
  });

  return { nodes, clusters, nodeByPath, worldWidth, worldHeight };
}

function getEffectiveTransform(
  layout: MinimapLayout,
  width: number,
  height: number,
  camera?: MinimapCamera,
): { scale: number; offsetX: number; offsetY: number; zoom: number } {
  const fitScale = Math.min(width / layout.worldWidth, height / layout.worldHeight);
  const zoom = clamp(camera?.zoom ?? 1, MIN_ZOOM, MAX_ZOOM);
  const scale = fitScale * zoom;
  const centerWorldX = camera ? camera.panX : layout.worldWidth / 2;
  const centerWorldY = camera ? camera.panY : layout.worldHeight / 2;

  const offsetX = width / 2 - centerWorldX * scale;
  const offsetY = height / 2 - centerWorldY * scale;

  return { scale, offsetX, offsetY, zoom };
}

function computeAutoFocusZoom(fileCount: number, clusterCount: number): number {
  if (fileCount <= 10 && clusterCount <= 4) return 1;
  if (fileCount <= 24) return 1.45;
  if (fileCount <= 55) return 1.85;
  return 2.3;
}

function resolveMascotWorldPos(
  layout: MinimapLayout,
  visibleEvents: AgentEvent[],
  currentTimeMs: number,
): {
  mascotX: number;
  mascotY: number;
  activeFilePath?: string;
  latestFileEvent?: AgentEvent;
} {
  const fileEvents = visibleEvents.filter(
    (e) =>
      e.filePath &&
      layout.nodeByPath.has(e.filePath) &&
      e.type !== 'SUBAGENT_SPAWN' &&
      e.type !== 'SUBAGENT_WORK' &&
      e.type !== 'SUBAGENT_RETURN',
  );
  const fallbackEvents =
    fileEvents.length > 0
      ? fileEvents
      : visibleEvents.filter((e) => e.filePath && layout.nodeByPath.has(e.filePath));

  const latestFileEvent = fallbackEvents[fallbackEvents.length - 1];
  const prevFileEvent =
    fallbackEvents.length > 1 ? fallbackEvents[fallbackEvents.length - 2] : undefined;

  let mascotX = layout.nodes[0]?.x ?? layout.worldWidth / 2;
  let mascotY = layout.nodes[0]?.y ?? layout.worldHeight / 2;

  if (latestFileEvent?.filePath) {
    const targetNode = layout.nodeByPath.get(latestFileEvent.filePath);
    if (targetNode) {
      const fromNode = prevFileEvent?.filePath
        ? layout.nodeByPath.get(prevFileEvent.filePath)
        : undefined;
      if (fromNode && fromNode.filePath !== targetNode.filePath) {
        const ageMs = Math.max(0, currentTimeMs - latestFileEvent.offsetMs);
        const t = easeOutCubic(ageMs / 650);
        mascotX = fromNode.x + (targetNode.x - fromNode.x) * t;
        mascotY = fromNode.y + (targetNode.y - fromNode.y) * t;
      } else {
        mascotX = targetNode.x;
        mascotY = targetNode.y;
      }
    }
  }

  return {
    mascotX,
    mascotY,
    activeFilePath: latestFileEvent?.filePath,
    latestFileEvent,
  };
}

/**
 * Pure 2D Canvas map renderer (shared between live 60 FPS canvas & video clip exporter).
 * Features folder block clustering with counts, active + recent expansion for large repos,
 * 2D bounding-box label collision prevention, optional camera zoom/pan, mini-mascot & subagents.
 */
export function renderMinimapFrame({
  ctx,
  width,
  height,
  layout,
  visibleEvents,
  currentTimeMs,
  pulsePhase,
  mascotId = 'claude',
  activeSubagents = [],
  camera,
  hoveredFilePath = null,
  hoveredFolder = null,
}: MinimapRenderParams): void {
  ctx.clearRect(0, 0, width, height);

  // Deep arena base
  ctx.fillStyle = '#0B0E14';
  ctx.fillRect(0, 0, width, height);

  // Subtle screen-space coordinate grid
  ctx.save();
  ctx.strokeStyle = 'rgba(139, 155, 180, 0.075)';
  ctx.lineWidth = 1;
  const gridStep = 24;
  for (let x = 0; x <= width; x += gridStep) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += gridStep) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
    ctx.stroke();
  }
  ctx.restore();

  const { scale, offsetX, offsetY, zoom } = getEffectiveTransform(layout, width, height, camera);
  const toScreenX = (wx: number) => wx * scale + offsetX;
  const toScreenY = (wy: number) => wy * scale + offsetY;

  // Extract file-targeted events, touch counts, and active/recent sets
  const fileEvents = visibleEvents.filter((e) => e.filePath && layout.nodeByPath.has(e.filePath));
  const touchCounts = new Map<string, number>();
  const lastActionByFile = new Map<string, AgentEventType>();
  const touchedFilesInFolder = new Map<string, Set<string>>();

  for (const ev of fileEvents) {
    if (!ev.filePath) continue;
    touchCounts.set(ev.filePath, (touchCounts.get(ev.filePath) ?? 0) + 1);
    lastActionByFile.set(ev.filePath, ev.type);
    const node = layout.nodeByPath.get(ev.filePath);
    if (node) {
      const set = touchedFilesInFolder.get(node.folder) ?? new Set<string>();
      set.add(ev.filePath);
      touchedFilesInFolder.set(node.folder, set);
    }
  }

  const { mascotX, mascotY, activeFilePath, latestFileEvent } = resolveMascotWorldPos(
    layout,
    visibleEvents,
    currentTimeMs,
  );

  // Collect active + last N recently touched files + active subagent targets
  const recentOrder: string[] = [];
  const recentSet = new Set<string>();
  const pushRecent = (fp?: string) => {
    if (!fp || recentSet.has(fp) || !layout.nodeByPath.has(fp)) return;
    recentSet.add(fp);
    recentOrder.push(fp);
  };

  pushRecent(activeFilePath);
  for (const sub of activeSubagents) {
    pushRecent(sub.filePath);
  }
  for (let i = fileEvents.length - 1; i >= 0 && recentOrder.length < MAX_RECENT_EXPANDED; i -= 1) {
    pushRecent(fileEvents[i]?.filePath);
  }

  const subagentTargetSet = new Set(
    activeSubagents.map((s) => s.filePath).filter((fp): fp is string => Boolean(fp)),
  );
  const isDenseMap = layout.nodes.length > DENSE_FILE_THRESHOLD;

  const activeFolders = new Set<string>();
  for (const fp of recentSet) {
    const node = layout.nodeByPath.get(fp);
    if (node) activeFolders.add(node.folder);
  }

  const placedLabelBoxes: LabelBox[] = [];

  // 1. Draw Folder Cluster Cards (in screen space so borders & typography stay razor-sharp!)
  for (const cluster of layout.clusters) {
    const sx = toScreenX(cluster.x);
    const sy = toScreenY(cluster.y);
    const sw = cluster.w * scale;
    const sh = cluster.h * scale;

    if (sx + sw < -10 || sx > width + 10 || sy + sh < -10 || sy > height + 10) continue;

    const isActiveFolder = activeFolders.has(cluster.folder);
    const isHoveredFolder = hoveredFolder === cluster.folder;
    const touchedInCluster = touchedFilesInFolder.get(cluster.folder)?.size ?? 0;

    ctx.save();
    ctx.fillStyle = isHoveredFolder
      ? 'rgba(26, 36, 56, 0.88)'
      : isActiveFolder
        ? 'rgba(18, 27, 44, 0.86)'
        : 'rgba(15, 20, 31, 0.66)';
    ctx.strokeStyle = isHoveredFolder
      ? '#00F0FF'
      : isActiveFolder
        ? 'rgba(0, 240, 255, 0.45)'
        : 'rgba(34, 43, 60, 0.85)';
    ctx.lineWidth = isActiveFolder || isHoveredFolder ? 1.25 : 1;
    ctx.fillRect(sx, sy, sw, sh);
    ctx.strokeRect(Math.round(sx) + 0.5, Math.round(sy) + 0.5, Math.max(1, sw - 1), Math.max(1, sh - 1));

    // Corner accent tick
    ctx.fillStyle = isActiveFolder ? '#00F0FF' : '#334155';
    ctx.fillRect(sx, sy, 4, 2);
    ctx.fillRect(sx, sy, 2, 4);

    // Folder header with clean count badge (e.g. `SRC/CORE (12)`)
    if (sw >= 46 && sh >= 24) {
      const countLabel =
        touchedInCluster > 0 && touchedInCluster < cluster.fileCount
          ? ` (${touchedInCluster}/${cluster.fileCount})`
          : ` (${cluster.fileCount})`;
      ctx.font = '600 8.5px "JetBrains Mono", monospace';
      const maxChars = Math.max(5, Math.floor((sw - 12) / 5.4) - countLabel.length);
      const folderText = `${truncateFolder(cluster.folder.toUpperCase(), maxChars)}${countLabel}`;

      ctx.fillStyle = isActiveFolder ? '#CBD5E1' : '#73849E';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(folderText, sx + 6, sy + 4);

      // Reserve header box so node labels never collide with folder titles
      placedLabelBoxes.push({
        x1: sx + 2,
        y1: sy,
        x2: sx + sw - 2,
        y2: sy + 16,
      });
    }
    ctx.restore();
  }

  // 2. Draw Recent Active Trail Beams (last 8 transitions)
  const recentTransitions = fileEvents.slice(-8);
  for (let i = 1; i < recentTransitions.length; i += 1) {
    const prev = recentTransitions[i - 1];
    const curr = recentTransitions[i];
    if (!prev?.filePath || !curr?.filePath || prev.filePath === curr.filePath) continue;
    const fromNode = layout.nodeByPath.get(prev.filePath);
    const toNode = layout.nodeByPath.get(curr.filePath);
    if (!fromNode || !toNode) continue;

    const fx = toScreenX(fromNode.x);
    const fy = toScreenY(fromNode.y);
    const tx = toScreenX(toNode.x);
    const ty = toScreenY(toNode.y);

    const ageMs = Math.max(0, currentTimeMs - curr.offsetMs);
    const isFresh = ageMs < 2400;
    const color = colorForEventType(curr.type);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(tx, ty);
    ctx.strokeStyle = isFresh ? color : 'rgba(139, 155, 180, 0.22)';
    ctx.globalAlpha = isFresh ? Math.max(0.28, 1 - ageMs / 2400) : 0.42;
    ctx.lineWidth = isFresh ? 2 : 1;
    ctx.stroke();

    // Luminous comet trail along active transition
    if (ageMs < 900) {
      const progress = Math.min(1, ageMs / 650);
      const tailStart = Math.max(0, progress - 0.35);
      const csx = fx + (tx - fx) * tailStart;
      const csy = fy + (ty - fy) * tailStart;
      const cex = fx + (tx - fx) * progress;
      const cey = fy + (ty - fy) * progress;

      const grad = ctx.createLinearGradient(csx, csy, cex, cey);
      grad.addColorStop(0, 'rgba(0, 240, 255, 0)');
      grad.addColorStop(1, color);

      ctx.globalAlpha = 1;
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(csx, csy);
      ctx.lineTo(cex, cey);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. Draw File Nodes (expanded for active/recent/hovered; clean compact dots for inactive background)
  for (const node of layout.nodes) {
    const sx = toScreenX(node.x);
    const sy = toScreenY(node.y);
    if (sx < -20 || sx > width + 20 || sy < -20 || sy > height + 20) continue;

    const touches = touchCounts.get(node.filePath) ?? 0;
    const isActive = node.filePath === activeFilePath;
    const isHovered = node.filePath === hoveredFilePath;
    const isRecent = recentSet.has(node.filePath);
    const isSubTarget = subagentTargetSet.has(node.filePath);
    const lastType = lastActionByFile.get(node.filePath);
    const nodeColor = lastType ? colorForEventType(lastType) : '#475569';

    ctx.save();

    if (isActive && latestFileEvent) {
      const activeColor = colorForEventType(latestFileEvent.type);
      const r1 = 8 + (pulsePhase % 1) * 16;
      const alpha1 = Math.max(0, 1 - (pulsePhase % 1));
      ctx.strokeStyle = activeColor;
      ctx.globalAlpha = alpha1 * 0.85;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, r1, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = activeColor;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.arc(sx, sy, 11, 0, Math.PI * 2);
      ctx.fill();
    } else if (isHovered) {
      ctx.strokeStyle = '#00F0FF';
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 8, 0, Math.PI * 2);
      ctx.stroke();
    }

    const compactBackground = isDenseMap && !isActive && !isRecent && !isHovered && !isSubTarget;
    const radius = isActive
      ? 5
      : isHovered
        ? 4.6
        : isRecent || isSubTarget
          ? 4
          : compactBackground
            ? touches > 0
              ? 2.4
              : 1.9
            : touches > 0
              ? 3.6
              : 2.6;

    ctx.globalAlpha =
      isActive || isHovered ? 1 : isRecent || isSubTarget ? 0.95 : touches > 0 ? 0.65 : 0.34;
    ctx.fillStyle = touches > 0 || isHovered ? nodeColor : '#334155';
    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fill();

    if (isActive || isHovered) {
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(sx, sy, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 4. Priority-Sorted 2D Bounding-Box Collision-Free Labels
  const labelCandidates: Array<{ node: MinimapNode; priority: number }> = [];
  for (const node of layout.nodes) {
    const isHovered = node.filePath === hoveredFilePath;
    const isActive = node.filePath === activeFilePath;
    const isSubTarget = subagentTargetSet.has(node.filePath);
    const recentIdx = recentOrder.indexOf(node.filePath);
    const touches = touchCounts.get(node.filePath) ?? 0;

    // On dense maps at 1x zoom, only label hovered/active/subagent/recent nodes to eliminate clutter!
    if (isDenseMap && zoom < 1.65 && !isHovered && !isActive && !isSubTarget && recentIdx < 0) {
      continue;
    }

    let priority = 0;
    if (isHovered) priority = 1000;
    else if (isActive) priority = 900;
    else if (isSubTarget) priority = 800;
    else if (recentIdx >= 0) priority = 700 - recentIdx * 10;
    else if (touches > 0) priority = 300 + Math.min(50, touches);
    else priority = 100;

    labelCandidates.push({ node, priority });
  }

  labelCandidates.sort((a, b) => b.priority - a.priority);

  const maxLabelChars = zoom >= 1.8 ? 18 : isDenseMap ? 12 : 15;
  for (const { node, priority } of labelCandidates) {
    const sx = toScreenX(node.x);
    const sy = toScreenY(node.y);
    if (sx < 8 || sx > width - 8 || sy < 8 || sy > height - 8) continue;

    const isHighlighted = priority >= 800;
    const displayLabel = truncateText(node.label, maxLabelChars);

    ctx.save();
    ctx.font = `${isHighlighted ? '700' : '500'} 9.5px "JetBrains Mono", monospace`;
    const textW = Math.ceil(ctx.measureText(displayLabel).width);
    const pillW = textW + 6;
    const pillH = 12;

    const tryPositions: Array<{ lx: number; ly: number }> = [
      { lx: clamp(sx, pillW / 2 + 4, width - pillW / 2 - 4), ly: sy + 14 },
      { lx: clamp(sx, pillW / 2 + 4, width - pillW / 2 - 4), ly: sy - 11 },
    ];

    let placed: { lx: number; ly: number; box: LabelBox } | null = null;
    for (const pos of tryPositions) {
      const box: LabelBox = {
        x1: pos.lx - pillW / 2 - 2,
        y1: pos.ly - pillH / 2 - 1,
        x2: pos.lx + pillW / 2 + 2,
        y2: pos.ly + pillH / 2 + 1,
      };
      if (box.y1 < 2 || box.y2 > height - 2) continue;
      if (!placedLabelBoxes.some((existing) => boxesOverlap(existing, box))) {
        placed = { lx: pos.lx, ly: pos.ly, box };
        break;
      }
    }

    if (placed) {
      placedLabelBoxes.push(placed.box);
      // Subtle dark pill behind highlighted/recent labels for crisp contrast over trails
      if (priority >= 600) {
        ctx.fillStyle = 'rgba(9, 13, 22, 0.82)';
        ctx.fillRect(
          Math.round(placed.lx - pillW / 2),
          Math.round(placed.ly - pillH / 2),
          pillW,
          pillH,
        );
      }
      ctx.globalAlpha = isHighlighted ? 1 : priority >= 600 ? 0.92 : 0.72;
      ctx.fillStyle = isHighlighted ? '#F8FAFC' : '#94A3B8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(displayLabel, Math.round(placed.lx), Math.round(placed.ly));
    }
    ctx.restore();
  }

  // 5. Draw Pulsing Mini Subagents + Energy Tethers
  const mascotScreenX = toScreenX(mascotX);
  const mascotScreenY = toScreenY(mascotY);
  const palette = getMascotPalette(mascotId);

  if (activeSubagents.length > 0) {
    activeSubagents.forEach((sub, index) => {
      const targetNode = sub.filePath ? layout.nodeByPath.get(sub.filePath) : undefined;
      const angle = (index / Math.max(1, activeSubagents.length)) * Math.PI * 2 + pulsePhase * 2;
      const destScreenX = targetNode
        ? toScreenX(targetNode.x) + (index % 2 === 0 ? 12 : -12)
        : mascotScreenX + Math.cos(angle) * 24;
      const destScreenY = targetNode
        ? toScreenY(targetNode.y) - 10
        : mascotScreenY + Math.sin(angle) * 18;

      const ratio =
        sub.state === 'spawning'
          ? easeOutCubic(sub.progress)
          : sub.state === 'returning'
            ? 1 - easeOutCubic(sub.progress)
            : 1;
      const sx = mascotScreenX + (destScreenX - mascotScreenX) * ratio;
      const sy = mascotScreenY + (destScreenY - mascotScreenY) * ratio;

      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(mascotScreenX, mascotScreenY - 8);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      const subPulse = 5 + ((pulsePhase + index * 0.33) % 1) * 9;
      ctx.strokeStyle = palette.accentBright;
      ctx.globalAlpha = Math.max(0.15, 1 - ((pulsePhase + index * 0.33) % 1)) * 0.85;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, subPulse, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = 1;
      drawMascotMiniIcon(ctx, mascotId, sx, sy, 12, true);
      ctx.restore();
    });
  }

  // 6. Draw Main Active Mini-Mascot Hovering Crisply Above Active Node
  const bobY = Math.sin(pulsePhase * Math.PI * 2) * 1.5;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawMascotMiniIcon(ctx, mascotId, mascotScreenX, mascotScreenY - 10 + bobY, 16, false);
  ctx.restore();
}

interface MinimapCanvasProps {
  files: string[];
  visibleEvents: AgentEvent[];
  currentTimeMs: number;
  mascotId?: AgentMascotId;
  activeSubagents?: ArenaSubagentState[];
}

export function MinimapCanvas({
  files,
  visibleEvents,
  currentTimeMs,
  mascotId = 'claude',
  activeSubagents = [],
}: MinimapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoFocus, setAutoFocus] = useState(true);
  const [zoomUi, setZoomUi] = useState(1);
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const cameraRef = useRef<MinimapCamera>({ zoom: 1, panX: 160, panY: 110 });
  const zoomUiRef = useRef(1);
  const manualZoomRef = useRef<number | null>(null);
  const layoutRef = useRef<MinimapLayout | null>(null);
  const viewportRef = useRef({ width: 320, height: 220 });
  const hoverRef = useRef<{ filePath: string | null; folder: string | null }>({
    filePath: null,
    folder: null,
  });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  }>({ active: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0 });

  const stateRef = useRef({
    files,
    visibleEvents,
    currentTimeMs,
    mascotId,
    activeSubagents,
    autoFocus,
  });
  stateRef.current = { files, visibleEvents, currentTimeMs, mascotId, activeSubagents, autoFocus };

  const handleZoomStep = useCallback((delta: number) => {
    const next = clamp(Number((cameraRef.current.zoom + delta).toFixed(2)), MIN_ZOOM, MAX_ZOOM);
    manualZoomRef.current = next;
    cameraRef.current.zoom = next;
    zoomUiRef.current = next;
    setZoomUi(next);
  }, []);

  const handleResetView = useCallback(() => {
    manualZoomRef.current = null;
    setAutoFocus(true);
    const layout = layoutRef.current;
    if (layout) {
      cameraRef.current.zoom = 1;
      cameraRef.current.panX = layout.worldWidth / 2;
      cameraRef.current.panY = layout.worldHeight / 2;
    }
    zoomUiRef.current = 1;
    setZoomUi(1);
  }, []);

  const handleToggleAutoFocus = useCallback(() => {
    setAutoFocus((prev) => {
      const next = !prev;
      if (next) {
        manualZoomRef.current = null;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 320;
    let height = 220;
    let cachedFilesKey = '';

    const rebuildLayout = () => {
      const nextLayout = computeMinimapLayout(stateRef.current.files, width, height);
      layoutRef.current = nextLayout;
      cachedFilesKey = stateRef.current.files.join('|');
      cameraRef.current.panX = nextLayout.worldWidth / 2;
      cameraRef.current.panY = nextLayout.worldHeight / 2;
    };

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(160, Math.floor(rect.width));
      height = Math.max(120, Math.floor(rect.height));
      viewportRef.current = { width, height };
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      rebuildLayout();
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    const draw = (now: number) => {
      const {
        files: curFiles,
        visibleEvents: curEvents,
        currentTimeMs: curMs,
        mascotId: curMascot,
        activeSubagents: curSubagents,
        autoFocus: curAutoFocus,
      } = stateRef.current;

      const nextKey = curFiles.join('|');
      if (nextKey !== cachedFilesKey || !layoutRef.current) {
        rebuildLayout();
      }
      const layout = layoutRef.current!;

      // Smooth Auto-Focus camera following active mini-mascot on dense/zoomed maps
      const cam = cameraRef.current;
      if (curAutoFocus && !dragRef.current.active) {
        const autoZoom =
          manualZoomRef.current ?? computeAutoFocusZoom(layout.nodes.length, layout.clusters.length);
        const { mascotX, mascotY } = resolveMascotWorldPos(layout, curEvents, curMs);
        const targetPanX = autoZoom > 1.04 ? mascotX : layout.worldWidth / 2;
        const targetPanY = autoZoom > 1.04 ? mascotY : layout.worldHeight / 2;

        cam.zoom += (autoZoom - cam.zoom) * 0.1;
        cam.panX += (targetPanX - cam.panX) * 0.12;
        cam.panY += (targetPanY - cam.panY) * 0.12;

        const roundedZoom = Number(cam.zoom.toFixed(1));
        if (Math.abs(roundedZoom - zoomUiRef.current) >= 0.1) {
          zoomUiRef.current = roundedZoom;
          setZoomUi(roundedZoom);
        }
      }

      // Clamp pan softly inside world bounds
      cam.panX = clamp(cam.panX, 0, layout.worldWidth);
      cam.panY = clamp(cam.panY, 0, layout.worldHeight);

      renderMinimapFrame({
        ctx,
        width,
        height,
        layout,
        visibleEvents: curEvents,
        currentTimeMs: curMs,
        pulsePhase: (now % 1400) / 1400,
        mascotId: curMascot,
        activeSubagents: curSubagents,
        camera: cam,
        hoveredFilePath: hoverRef.current.filePath,
        hoveredFolder: hoverRef.current.folder,
      });

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const layout = layoutRef.current;
    if (!canvas || !layout) return;

    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const { width, height } = viewportRef.current;
    const { scale, offsetX, offsetY } = getEffectiveTransform(layout, width, height, cameraRef.current);

    if (dragRef.current.active) {
      const dx = (e.clientX - dragRef.current.startX) / scale;
      const dy = (e.clientY - dragRef.current.startY) / scale;
      cameraRef.current.panX = clamp(dragRef.current.startPanX - dx, 0, layout.worldWidth);
      cameraRef.current.panY = clamp(dragRef.current.startPanY - dy, 0, layout.worldHeight);
      setTooltip(null);
      return;
    }

    const wx = (mx - offsetX) / scale;
    const wy = (my - offsetY) / scale;

    // Hit-test file nodes first (within 11px screen radius)
    const hitRadiusWorld = 11 / scale;
    let bestNode: MinimapNode | null = null;
    let bestDist = hitRadiusWorld;

    for (const node of layout.nodes) {
      const d = Math.hypot(node.x - wx, node.y - wy);
      if (d <= bestDist) {
        bestDist = d;
        bestNode = node;
      }
    }

    if (bestNode) {
      const touches = stateRef.current.visibleEvents.reduce(
        (acc, ev) => acc + (ev.filePath === bestNode.filePath ? 1 : 0),
        0,
      );
      hoverRef.current = { filePath: bestNode.filePath, folder: bestNode.folder };
      setTooltip({
        kind: 'file',
        title: bestNode.label,
        subtitle: bestNode.folder,
        touches,
        x: mx,
        y: my,
        containerW: width,
        containerH: height,
      });
      return;
    }

    // Fallback: hit-test folder clusters
    const hitCluster = layout.clusters.find(
      (c) => wx >= c.x && wx <= c.x + c.w && wy >= c.y && wy <= c.y + c.h,
    );
    if (hitCluster) {
      const touchedSet = new Set<string>();
      for (const ev of stateRef.current.visibleEvents) {
        if (ev.filePath && hitCluster.files.includes(ev.filePath)) {
          touchedSet.add(ev.filePath);
        }
      }
      hoverRef.current = { filePath: null, folder: hitCluster.folder };
      setTooltip({
        kind: 'folder',
        title: hitCluster.folder,
        subtitle: `${touchedSet.size} touched / ${hitCluster.fileCount} files`,
        touches: touchedSet.size,
        x: mx,
        y: my,
        containerW: width,
        containerH: height,
      });
      return;
    }

    hoverRef.current = { filePath: null, folder: null };
    setTooltip(null);
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (cameraRef.current.zoom <= 1.02) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: cameraRef.current.panX,
      startPanY: cameraRef.current.panY,
    };
    setAutoFocus(false);
    setIsDragging(true);
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      setIsDragging(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  }, []);

  const handlePointerLeave = useCallback(() => {
    dragRef.current.active = false;
    setIsDragging(false);
    hoverRef.current = { filePath: null, folder: null };
    setTooltip(null);
  }, []);

  const handleWheel = useCallback((e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.35 : -0.35;
    const next = clamp(Number((cameraRef.current.zoom + step).toFixed(2)), MIN_ZOOM, MAX_ZOOM);
    manualZoomRef.current = next;
    cameraRef.current.zoom = next;
    zoomUiRef.current = next;
    setZoomUi(next);
  }, []);

  const showZoomBadge = zoomUi > 1.05;

  return (
    <section className="chamfer-panel flex h-full min-h-0 flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-1.5 border-b border-[#222B3C] px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-block h-2 w-2 shrink-0 bg-[#00F0FF]" />
          <h2 className="font-display text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
            MAP
          </h2>
          {activeSubagents.length > 0 && (
            <span className="font-mono-tech truncate text-[10px] text-[#C4B5FD]">
              +{activeSubagents.length}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleToggleAutoFocus}
            title="Keep active mascot centered"
            className={`font-mono-tech rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition-colors ${
              autoFocus
                ? 'border-[#00F0FF]/50 bg-[#00F0FF]/15 text-[#00F0FF]'
                : 'border-[#26324A] bg-[#0F1624] text-[#8B9BB4] hover:text-[#F8FAFC]'
            }`}
          >
            Auto-Focus
          </button>
          <button
            type="button"
            onClick={() => handleZoomStep(-0.4)}
            title="Zoom out"
            aria-label="Zoom out"
            className="font-mono-tech rounded border border-[#26324A] bg-[#0F1624] px-1.5 py-0.5 text-[10px] font-bold text-[#94A3B8] hover:border-[#38BDF8]/50 hover:text-[#F8FAFC]"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => handleZoomStep(0.4)}
            title="Zoom in"
            aria-label="Zoom in"
            className="font-mono-tech rounded border border-[#26324A] bg-[#0F1624] px-1.5 py-0.5 text-[10px] font-bold text-[#94A3B8] hover:border-[#38BDF8]/50 hover:text-[#F8FAFC]"
          >
            +
          </button>
          <button
            type="button"
            onClick={handleResetView}
            title="Reset map zoom and pan"
            className="font-mono-tech rounded border border-[#26324A] bg-[#0F1624] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#94A3B8] hover:border-[#38BDF8]/50 hover:text-[#F8FAFC]"
          >
            Reset
          </button>
        </div>
      </header>

      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#0B0E14]">
        <canvas
          ref={canvasRef}
          onPointerMove={handlePointerMove}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onWheel={handleWheel}
          className={`pixel-canvas absolute inset-0 block h-full w-full ${
            zoomUi > 1.02 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-crosshair'
          }`}
        />

        {showZoomBadge && (
          <div className="font-mono-tech pointer-events-none absolute bottom-1.5 right-2 rounded border border-[#26324A] bg-[#0B1120]/85 px-1.5 py-0.5 text-[9.5px] text-[#8B9BB4]">
            {zoomUi.toFixed(1)}×
          </div>
        )}

        {tooltip && (
          <div
            className="pointer-events-none absolute z-20 max-w-[210px] rounded border border-[#00F0FF]/50 bg-[#090D16]/95 px-2.5 py-1.5 shadow-lg backdrop-blur-sm"
            style={{
              left:
                tooltip.x > tooltip.containerW * 0.62
                  ? Math.max(6, tooltip.x - 160)
                  : Math.min(tooltip.containerW - 150, tooltip.x + 12),
              top:
                tooltip.y > tooltip.containerH * 0.72
                  ? Math.max(6, tooltip.y - 46)
                  : Math.min(tooltip.containerH - 46, tooltip.y + 12),
            }}
          >
            <div className="font-mono-tech truncate text-[10.5px] font-bold text-[#F8FAFC]">
              {tooltip.title}
            </div>
            <div className="font-mono-tech truncate text-[9.5px] text-[#8B9BB4]">
              {tooltip.kind === 'file'
                ? `${tooltip.subtitle} · ${tooltip.touches} touch${tooltip.touches === 1 ? '' : 'es'}`
                : tooltip.subtitle}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
