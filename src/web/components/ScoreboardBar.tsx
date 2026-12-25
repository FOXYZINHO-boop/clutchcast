import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Film, Pause, Play, RotateCcw, Sparkles, Volume2, VolumeX } from 'lucide-react';
import {
  formatActionLogLabel,
  formatCompactDuration,
  type AgentEvent,
  type MatchReplay,
  type TimelineMode,
} from '../../core/index.js';
import type { PlaybackSpeed } from '../hooks/usePlayback.js';
import type { ClipTrimRange } from '../utils/clipTrim.js';
import { eventIndexAt, timelineBadge, type ReplayJump } from '../utils/playerNavigation.js';

interface ScoreboardBarProps {
  replay: MatchReplay;
  currentTimeMs: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  muted: boolean;
  liveCostUsd: number;
  liveTokens: number;
  liveTurn: number;
  timelineMode: TimelineMode;
  realDurationMs?: number;
  isCompressed?: boolean;
  streamerMode?: boolean;
  onTogglePlay: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onChangeTimelineMode: (mode: TimelineMode) => void;
  onToggleMute: () => void;
  onSeek: (offsetMs: number) => void;
  onInspectEvent?: (event: AgentEvent) => void;
  onRestart: () => void;
  onOpenExport: () => void;
  availableJumps: Record<ReplayJump, boolean>;
  onJump: (kind: ReplayJump) => void;
  trimRange?: ClipTrimRange;
  onSetTrim: (edge: 'in' | 'out') => void;
  onClearTrim: () => void;
}

const SPEEDS: PlaybackSpeed[] = [1, 2, 4, 8];
const JUMPS = [
  { kind: 'error', label: 'Next Error', key: 'E' },
  { kind: 'clutch', label: 'Next Clutch', key: 'C' },
  { kind: 'subagent', label: 'Next Subagent', key: 'U' },
  { kind: 'prompt', label: 'Next Prompt', key: 'P' },
] as const;
const SMALL_CONTROL =
  'border border-[#222B3C] bg-[#0B0E14] px-2 py-0.5 text-[10px] font-bold text-[#CBD5E1] hover:text-[#00F0FF] disabled:opacity-40';

function formatTimer(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function markerColor(ev: AgentEvent): string | null {
  switch (ev.type) {
    case 'HIGHLIGHT':
      return ev.highlight === 'TOKEN BURN'
        ? '#FF3B5C'
        : ev.highlight === 'CLUTCH' || ev.highlight === 'ONE-SHOT'
          ? '#10B981'
          : '#F59E0B';
    case 'TEST_FAIL':
    case 'ERROR':
    case 'PANIC_DELETE':
    case 'OVERHEAT':
      return '#FF3B5C';
    case 'TEST_PASS':
    case 'BIG_BUILD_WIN':
      return '#10B981';
    case 'SUBAGENT_SPAWN':
      return '#A78BFA';
    case 'SESSION_END':
      return '#00F0FF';
    default:
      return null;
  }
}

export function ScoreboardBar({
  replay,
  currentTimeMs,
  isPlaying,
  speed,
  muted,
  liveCostUsd,
  liveTokens,
  liveTurn,
  timelineMode,
  realDurationMs,
  isCompressed = false,
  streamerMode = true,
  onTogglePlay,
  onChangeSpeed,
  onChangeTimelineMode,
  onToggleMute,
  onSeek,
  onInspectEvent,
  onRestart,
  onOpenExport,
  availableJumps,
  onJump,
  trimRange,
  onSetTrim,
  onClearTrim,
}: ScoreboardBarProps) {
  const [hover, setHover] = useState<{ x: number; y: number; offsetMs: number } | null>(null);
  const duration = Math.max(1, replay.durationMs);
  const progressPct = Math.min(100, Math.max(0, (currentTimeMs / duration) * 100));

  const markers = useMemo(
    () =>
      replay.events
        .filter((ev) => ev.type !== 'USER_PROMPT')
        .map((ev) => ({ ev, color: markerColor(ev) }))
        .filter((item): item is { ev: AgentEvent; color: string } => item.color !== null),
    [replay.events],
  );

  const promptMarkers = useMemo(() => {
    const list: Array<{ ev: AgentEvent; num: number }> = [];
    let seq = 0;
    for (const ev of replay.events) {
      if (ev.type === 'USER_PROMPT') {
        seq += 1;
        list.push({ ev, num: ev.promptIndex ?? seq });
      }
    }
    return list;
  }, [replay.events]);

  const hoverEvent = hover ? replay.events[eventIndexAt(replay.events, hover.offsetMs)] : undefined;
  const hoverBadge = hoverEvent ? timelineBadge(hoverEvent) : undefined;
  const hoverLabel = hoverEvent
    ? hoverEvent.type === 'USER_PROMPT'
      ? hoverEvent.promptIndex && hoverEvent.promptIndex >= 2
        ? `Prompt #${hoverEvent.promptIndex} · Follow-up`
        : `Prompt #${hoverEvent.promptIndex ?? 1}`
      : formatActionLogLabel(hoverEvent)
    : 'Match started';
  const hoverSubDetail =
    !streamerMode && hoverEvent?.type === 'USER_PROMPT' && hoverEvent.detail
      ? hoverEvent.detail.slice(0, 60)
      : null;

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  const compactRealDuration =
    isCompressed && realDurationMs !== undefined ? formatCompactDuration(realDurationMs) : null;

  return (
    <section className="chamfer-panel shrink-0 px-4 py-2.5">
      {/* Clickable Timeline with Colored Event Markers */}
      <div className="mb-2.5">
        <div
          role="slider"
          aria-label="Replay timeline"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={Math.round(currentTimeMs)}
          tabIndex={0}
          onClick={handleTrackClick}
          onPointerMove={(event) => {
            if (event.pointerType === 'touch') return;
            const rect = event.currentTarget.getBoundingClientRect();
            const ratio =
              rect.width > 0
                ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
                : 0;
            const margin = Math.min(116, window.innerWidth / 2);
            setHover({
              x: Math.min(window.innerWidth - margin, Math.max(margin, event.clientX)),
              y: rect.top,
              offsetMs: ratio * duration,
            });
          }}
          onPointerLeave={() => setHover(null)}
          className="group relative h-5 cursor-pointer select-none"
        >
          {/* Base rail */}
          <div className="absolute top-1/2 right-0 left-0 h-1.5 -translate-y-1/2 bg-[#222B3C]" />
          {/* Active progress fill */}
          <div
            className="absolute top-1/2 left-0 h-1.5 -translate-y-1/2 bg-[#00F0FF]"
            style={{ width: `${progressPct}%` }}
          />
          {trimRange && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 border-x border-[#F59E0B] bg-[#F59E0B]/30"
              style={{
                left: `${(trimRange.startMs / duration) * 100}%`,
                right: `${100 - (trimRange.endMs / duration) * 100}%`,
              }}
            />
          )}

          {/* Event markers (errors, highlights, big builds, subagents, match end) */}
          {markers.map(({ ev, color }) => {
            const leftPct = Math.min(100, Math.max(0, (ev.offsetMs / duration) * 100));
            const isMajor = ev.type === 'HIGHLIGHT' || ev.type === 'BIG_BUILD_WIN';
            return (
              <button
                key={ev.id}
                type="button"
                title={formatActionLogLabel(ev)}
                onClick={(event) => {
                  event.stopPropagation();
                  if (onInspectEvent) {
                    onInspectEvent(ev);
                  } else {
                    onSeek(ev.offsetMs);
                  }
                }}
                style={{ left: `${leftPct}%`, backgroundColor: color }}
                className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-transform hover:scale-150 ${
                  isMajor ? 'h-3.5 w-2.5 rotate-45 border border-[#0B0E14]' : 'h-3 w-1.5'
                }`}
              />
            );
          })}

          {/* Discrete Prompt Markers (P1, P2, P3...) */}
          {promptMarkers.map(({ ev, num }) => {
            const leftPct = Math.min(98, Math.max(2, (ev.offsetMs / duration) * 100));
            const markerTitle = num >= 2 ? `Prompt #${num} · Follow-up` : `Prompt #${num}`;
            return (
              <button
                key={`prompt-${ev.id}`}
                type="button"
                title={markerTitle}
                aria-label={markerTitle}
                onClick={(event) => {
                  event.stopPropagation();
                  if (onInspectEvent) {
                    onInspectEvent(ev);
                  } else {
                    onSeek(ev.offsetMs);
                  }
                }}
                style={{ left: `${leftPct}%` }}
                className="font-mono-tech absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 border border-[#00F0FF] bg-[#0B0E14] px-1 py-0 text-[8.5px] leading-tight font-bold text-[#00F0FF] shadow-[0_0_6px_rgba(0,240,255,0.35)] transition-transform hover:scale-115 hover:bg-[#00F0FF] hover:text-[#0B0E14]"
              >
                P{num}
              </button>
            );
          })}

          {/* Playhead thumb */}
          <div
            className="pointer-events-none absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 bg-[#F8FAFC] shadow-[0_0_8px_#00F0FF]"
            style={{ left: `${progressPct}%` }}
          />
        </div>
        {hover &&
          createPortal(
            <div
              role="tooltip"
              className="pointer-events-none fixed z-30 w-max max-w-[min(220px,95vw)] -translate-x-1/2 -translate-y-full border border-[#00F0FF]/60 bg-[#0B0E14] px-2 py-1 text-[10px] text-[#F8FAFC] shadow-lg"
              style={{ left: hover.x, top: hover.y }}
            >
              <div className="text-[#8B9BB4]">
                {formatTimer(hover.offsetMs)} · Round {hoverEvent?.turn ?? 1}
              </div>
              <div className="truncate">{hoverLabel}</div>
              {hoverSubDetail && (
                <div className="truncate text-[9px] text-[#8B9BB4]">{hoverSubDetail}</div>
              )}
              {hoverBadge && <div className="text-[#00F0FF]">{hoverBadge}</div>}
            </div>,
            document.body,
          )}
      </div>

      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {JUMPS.map(({ kind, label, key }) => (
          <button
            key={kind}
            type="button"
            aria-label={label}
            title={`${label} (${key})`}
            className={SMALL_CONTROL}
            disabled={!availableJumps[kind]}
            onClick={() => onJump(kind)}
          >
            {label} <kbd className="text-[#8B9BB4]">{key}</kbd>
          </button>
        ))}
        <button
          type="button"
          title="Set In ([)"
          className={SMALL_CONTROL}
          onClick={() => onSetTrim('in')}
        >
          Set In
        </button>
        <button
          type="button"
          title="Set Out (])"
          className={SMALL_CONTROL}
          onClick={() => onSetTrim('out')}
        >
          Set Out
        </button>
        {trimRange && (
          <>
            <button type="button" className={SMALL_CONTROL} onClick={onClearTrim}>
              Clear Trim
            </button>
            <span className="text-[10px] text-[#F59E0B]">
              Clip: {((trimRange.endMs - trimRange.startMs) / 1_000).toFixed(1)}s
            </span>
          </>
        )}
      </div>

      {/* Controls + Live Esports Scoreboard */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Transport controls + Speed + FULL / HIGHLIGHTS segmented toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
            className="chamfer-btn font-display inline-flex items-center gap-1.5 border border-[#00F0FF] bg-[#00F0FF]/15 px-3.5 py-1.5 text-xs font-bold tracking-wider text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF]/25"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? 'PAUSE' : 'PLAY'}
          </button>

          <button
            type="button"
            onClick={onRestart}
            title="Restart replay"
            aria-label="Restart replay"
            className="chamfer-sm border border-[#222B3C] bg-[#0B0E14] p-2 text-[#8B9BB4] transition-colors hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <div className="flex items-center border border-[#222B3C] bg-[#0B0E14]">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onChangeSpeed(s)}
                className={`font-display px-2 py-1 text-xs font-bold transition-colors ${
                  speed === s
                    ? 'bg-[#00F0FF] text-[#0B0E14]'
                    : 'text-[#8B9BB4] hover:text-[#F8FAFC]'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          {/* FULL / HIGHLIGHTS Segmented Toggle */}
          <div
            role="group"
            aria-label="Timeline mode"
            className="flex items-center border border-[#222B3C] bg-[#0B0E14]"
          >
            <button
              type="button"
              aria-pressed={timelineMode === 'full'}
              onClick={() => onChangeTimelineMode('full')}
              className={`font-display px-2.5 py-1 text-xs font-bold tracking-wider uppercase transition-colors ${
                timelineMode === 'full'
                  ? 'bg-[#00F0FF] text-[#0B0E14]'
                  : 'text-[#8B9BB4] hover:text-[#F8FAFC]'
              }`}
            >
              FULL
            </button>
            <button
              type="button"
              aria-pressed={timelineMode === 'highlights'}
              onClick={() => onChangeTimelineMode('highlights')}
              className={`font-display inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold tracking-wider uppercase transition-colors ${
                timelineMode === 'highlights'
                  ? 'bg-[#F59E0B] text-[#0B0E14]'
                  : 'text-[#8B9BB4] hover:text-[#F8FAFC]'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              HIGHLIGHTS
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleMute}
            title={muted ? 'Unmute SFX' : 'Mute SFX'}
            aria-label={muted ? 'Unmute SFX' : 'Mute SFX'}
            className={`chamfer-sm border p-2 transition-colors ${
              muted
                ? 'border-[#FF3B5C]/50 bg-[#FF3B5C]/15 text-[#FF3B5C]'
                : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]'
            }`}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>

        {/* Center: Live Counters (tabular-nums) */}
        <div className="flex flex-wrap items-center gap-4">
          <div className="border-l-2 border-[#00F0FF] pl-2.5">
            <div className="flex items-center gap-2">
              <span className="font-display text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                TIME
              </span>
              {compactRealDuration && (
                <span
                  title={`Original session span: ${compactRealDuration}`}
                  className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-1 py-0 text-[9px] text-[#8B9BB4]"
                >
                  Real: {compactRealDuration}
                </span>
              )}
            </div>
            <div className="font-display text-sm font-bold text-[#F8FAFC]">
              {formatTimer(currentTimeMs)}{' '}
              <span className="text-[#8B9BB4]">/ {formatTimer(duration)}</span>
            </div>
          </div>

          <div className="border-l-2 border-[#10B981] pl-2.5">
            <div className="font-display text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
              ROUNDS
            </div>
            <div className="font-display text-sm font-bold text-[#F8FAFC]">
              {String(liveTurn).padStart(2, '0')} / {String(replay.stats.turns).padStart(2, '0')}
            </div>
          </div>

          <div className="border-l-2 border-[#F59E0B] pl-2.5">
            <div className="font-display text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
              COST
            </div>
            <div
              className={`font-display text-sm font-bold ${
                liveCostUsd >= 1.5 ? 'text-[#FF3B5C]' : 'text-[#F59E0B]'
              }`}
            >
              ${liveCostUsd.toFixed(2)}
            </div>
          </div>

          <div className="border-l-2 border-[#8B9BB4] pl-2.5">
            <div className="font-display text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
              TOKENS
            </div>
            <div className="font-display text-sm font-bold text-[#F8FAFC]">
              {liveTokens.toLocaleString('en-US')}
            </div>
          </div>
        </div>

        {/* Right: Export Clip Action */}
        <button
          type="button"
          onClick={onOpenExport}
          className="chamfer-btn font-display inline-flex items-center gap-1.5 border border-[#10B981] bg-[#10B981]/15 px-3.5 py-1.5 text-xs font-bold tracking-wider text-[#10B981] uppercase transition-colors hover:bg-[#10B981]/25"
        >
          <Film className="h-3.5 w-3.5" />
          EXPORT CLIP
        </button>
      </div>
    </section>
  );
}
