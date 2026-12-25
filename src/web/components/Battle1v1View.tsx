import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Flag,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Sparkles,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { AgentEvent, MatchReplay } from '../../core/types.js';
import {
  buildPlaybackTimeline,
  formatCompactDuration,
  type TimelineMode,
} from '../../core/pacing.js';
import { formatActionLogLabel, groupActionLogEvents } from '../../core/actionLog.js';
import { evaluateBattle1v1, type Battle1v1Verdict } from '../../core/battle1v1.js';
import { sfxEngine } from '../audio/sfx.js';
import {
  computeArenaTelemetry,
  eventTypeDisplayTone,
  renderArenaFrame,
} from '../sprites/index.js';
import {
  formatExtraModelsBadge,
  resolveActiveModel,
  resolveDisplayTitle,
  resolveExactModel,
  resolveModelsUsed,
  resolveTotalPrompts,
} from '../utils/displayHelpers.js';
import { battleSoundSince, eventIndexAt } from '../utils/playerNavigation.js';
import { OneShotPromptBadge } from './BadgePill.js';
import { FighterCard, MascotPortraitCanvas } from './FighterCard.js';

export interface Battle1v1ViewProps {
  p1Replay: MatchReplay;
  p2Replay: MatchReplay;
  p1Title?: string;
  p2Title?: string;
  streamerMode: boolean;
  onOpenShareCard: (verdict: Battle1v1Verdict) => void;
  onBack: () => void;
}

const SPEEDS = [1, 2, 4, 8] as const;

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function computeLiveSideMetrics(
  visibleEvents: readonly AgentEvent[],
  replay: MatchReplay,
  finished: boolean,
): { costUsd: number; rounds: number; errors: number } {
  let costUsd = 0;
  let rounds = 0;
  let errors = 0;
  for (const ev of visibleEvents) {
    if (ev.cumulativeCostUsd !== undefined && ev.cumulativeCostUsd > costUsd) {
      costUsd = ev.cumulativeCostUsd;
    } else if (ev.costUsd !== undefined && ev.costUsd > 0 && ev.cumulativeCostUsd === undefined) {
      costUsd += ev.costUsd;
    }
    if (ev.turn > rounds) rounds = ev.turn;
    if (ev.type === 'ERROR' || ev.type === 'TEST_FAIL' || ev.type === 'PANIC_DELETE') {
      errors += 1;
    }
  }
  if (finished) {
    costUsd = Math.max(costUsd, replay.stats.totalCostUsd);
    rounds = Math.max(rounds, replay.stats.turns);
  }
  return { costUsd, rounds, errors };
}

interface BattleLaneProps {
  side: 'P1' | 'P2';
  accentColor: string;
  replay: MatchReplay;
  title: string;
  visibleEvents: AgentEvent[];
  currentTimeMs: number;
  finishedEarlyDeltaMs: number | null;
  streamerMode: boolean;
}

function BattleLane({
  side,
  accentColor,
  replay,
  title,
  visibleEvents,
  currentTimeMs,
  finishedEarlyDeltaMs,
  streamerMode,
}: BattleLaneProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const telemetry = useMemo(
    () => computeArenaTelemetry(replay, visibleEvents, currentTimeMs),
    [replay, visibleEvents, currentTimeMs],
  );
  const activeModel = useMemo(
    () => resolveActiveModel(replay, visibleEvents),
    [replay, visibleEvents],
  );

  const recentLogs = useMemo(() => {
    const grouped = groupActionLogEvents(visibleEvents);
    return grouped.slice(-3);
  }, [visibleEvents]);

  const stateRef = useRef({ replay, visibleEvents, currentTimeMs, streamerMode });
  stateRef.current = { replay, visibleEvents, currentTimeMs, streamerMode };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 480;
    let height = 280;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(180, Math.floor(rect.width));
      height = Math.max(130, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    const draw = (nowMs: number) => {
      const cur = stateRef.current;
      ctx.imageSmoothingEnabled = false;
      renderArenaFrame({
        ctx,
        width,
        height,
        replay: cur.replay,
        visibleEvents: cur.visibleEvents,
        currentTimeMs: cur.currentTimeMs,
        nowMs,
        streamerMode: cur.streamerMode,
        compact: true,
      });
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  return (
    <section
      className="battle-lane chamfer-panel flex h-full min-h-0 flex-col overflow-hidden border bg-[#090D16]"
      style={{ borderColor: `${accentColor}44` }}
    >
      {/* Side Header Strip */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#222B3C] bg-[#121722] px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="font-display shrink-0 px-1.5 py-0.5 text-[10px] font-bold tracking-widest uppercase"
            style={{
              backgroundColor: `${accentColor}22`,
              color: accentColor,
              border: `1px solid ${accentColor}66`,
            }}
          >
            {side}
          </span>
          <span className="font-display truncate text-xs font-bold tracking-wider text-[#F8FAFC] uppercase">
            {title}
          </span>
        </div>

        {finishedEarlyDeltaMs !== null && (
          <span className="font-mono-tech inline-flex shrink-0 items-center gap-1 border border-[#10B981]/60 bg-[#10B981]/18 px-2 py-0.5 text-[10px] font-bold text-[#34D399]">
            <Flag className="h-3 w-3" />
            FINISHED +{(finishedEarlyDeltaMs / 1000).toFixed(1)}s
          </span>
        )}
      </div>

      {/* Dedicated Fighter Card */}
      <div className="shrink-0">
        <FighterCard
          replay={replay}
          telemetry={telemetry}
          streamerMode={streamerMode}
          activeModel={activeModel}
        />
      </div>

      {/* 60 FPS Pixel Art Arena Canvas */}
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#090D16]">
        <canvas ref={canvasRef} className="pixel-canvas absolute inset-0 block h-full w-full" />
      </div>

      {/* Compact 3-Line Mini Action Log */}
      <div className="shrink-0 border-t border-[#222B3C] bg-[#0B0F18] px-3 py-1.5">
        <div className="space-y-1 max-lg:[&>*:not(:last-child)]:hidden">
          {recentLogs.length === 0 ? (
            <div className="font-mono-tech text-[10px] text-[#64748B]">Waiting for first move...</div>
          ) : (
            recentLogs.map((entry, idx) => {
              const isLatest = idx === recentLogs.length - 1;
              const tone = eventTypeDisplayTone(entry.event.type);
              return (
                <div
                  key={entry.id}
                  className={`flex items-center justify-between gap-2 text-[10.5px] ${
                    isLatest ? 'text-[#F8FAFC]' : 'text-[#8B9BB4]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span
                      className="inline-block h-1.5 w-1.5 shrink-0"
                      style={{ backgroundColor: tone }}
                    />
                    <span className="font-mono-tech truncate">
                      {entry.label || formatActionLogLabel(entry.event)}
                    </span>
                    {entry.count > 1 && (
                      <span className="font-mono-tech shrink-0 rounded bg-[#1E293B] px-1 text-[9px] text-[#94A3B8]">
                        ×{entry.count}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-tech shrink-0 text-[9.5px] text-[#64748B]">
                    {formatClock(entry.offsetMs)}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

export function Battle1v1View({
  p1Replay,
  p2Replay,
  p1Title,
  p2Title,
  streamerMode,
  onOpenShareCard,
  onBack,
}: Battle1v1ViewProps) {
  const [timelineMode, setTimelineMode] = useState<TimelineMode>('full');
  const [isPlaying, setIsPlaying] = useState(true);
  const [speed, setSpeed] = useState<number>(1);
  useEffect(() => () => sfxEngine.release(), [p1Replay.id, p2Replay.id]);

  const [muted, setMuted] = useState(() => sfxEngine.isMuted());
  const [elapsedMs, setElapsedMs] = useState(0);
  const [showVerdict, setShowVerdict] = useState(false);

  const p1Paced = useMemo(
    () => buildPlaybackTimeline(p1Replay, { smartPacing: true, mode: timelineMode }),
    [p1Replay, timelineMode],
  );
  const p2Paced = useMemo(
    () => buildPlaybackTimeline(p2Replay, { smartPacing: true, mode: timelineMode }),
    [p2Replay, timelineMode],
  );

  const totalDurationMs = Math.max(1_000, p1Paced.pacedDurationMs, p2Paced.pacedDurationMs);

  const resolvedP1Title = resolveDisplayTitle(p1Replay, streamerMode, p1Title);
  const resolvedP2Title = resolveDisplayTitle(p2Replay, streamerMode, p2Title);

  const verdict = useMemo(
    () =>
      evaluateBattle1v1(p1Replay, p2Replay, {
        p1Title: resolvedP1Title,
        p2Title: resolvedP2Title,
        p1PacedMs: p1Paced.pacedDurationMs,
        p2PacedMs: p2Paced.pacedDurationMs,
      }),
    [p1Replay, p2Replay, resolvedP1Title, resolvedP2Title, p1Paced.pacedDurationMs, p2Paced.pacedDurationMs],
  );

  const elapsedRef = useRef(elapsedMs);
  elapsedRef.current = elapsedMs;
  const lastSfxTimeRef = useRef(0);
  const soundCursor = useRef({ p1: -1, p2: -1 });

  // Reset playback cleanly when switching matches or timeline mode
  useEffect(() => {
    setElapsedMs(0);
    elapsedRef.current = 0;
    soundCursor.current = { p1: -1, p2: -1 };
    setShowVerdict(false);
    setIsPlaying(true);
  }, [p1Replay.id, p2Replay.id, timelineMode]);

  // Synchronized RAF battle clock
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      const next = Math.min(totalDurationMs, elapsedRef.current + dt * speed);
      elapsedRef.current = next;
      setElapsedMs(next);

      // Fire crisp SFX for major events crossed on either side (rate-limited cleanly)
      if (!sfxEngine.isMuted() && now - lastSfxTimeRef.current > 180) {
        const checkSide = (side: 'p1' | 'p2', events: readonly AgentEvent[]) => {
          const event = battleSoundSince(events, soundCursor.current[side], next);
          soundCursor.current[side] = next;
          return event;
        };
        const event = checkSide('p1', p1Paced.replay.events) ?? checkSide('p2', p2Paced.replay.events);
        if (event) {
          sfxEngine.playForEvent(event.type, event.highlight);
          lastSfxTimeRef.current = now;
        }
      }

      if (next >= totalDurationMs) {
        setIsPlaying(false);
        setShowVerdict(true);
        return;
      }

      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, speed, totalDurationMs, p1Paced, p2Paced]);

  const p1TimeMs = Math.min(elapsedMs, p1Paced.pacedDurationMs);
  const p2TimeMs = Math.min(elapsedMs, p2Paced.pacedDurationMs);

  const p1Index = eventIndexAt(p1Paced.replay.events, p1TimeMs);
  const p2Index = eventIndexAt(p2Paced.replay.events, p2TimeMs);
  const p1Visible = useMemo(
    () => p1Paced.replay.events.slice(0, p1Index + 1),
    [p1Paced.replay.events, p1Index],
  );
  const p2Visible = useMemo(
    () => p2Paced.replay.events.slice(0, p2Index + 1),
    [p2Paced.replay.events, p2Index],
  );

  const p1Finished = elapsedMs >= p1Paced.pacedDurationMs;
  const p2Finished = elapsedMs >= p2Paced.pacedDurationMs;

  const p1EarlyDeltaMs =
    p1Finished && p1Paced.pacedDurationMs < totalDurationMs
      ? totalDurationMs - p1Paced.pacedDurationMs
      : null;
  const p2EarlyDeltaMs =
    p2Finished && p2Paced.pacedDurationMs < totalDurationMs
      ? totalDurationMs - p2Paced.pacedDurationMs
      : null;

  const p1Metrics = useMemo(
    () => computeLiveSideMetrics(p1Visible, p1Replay, p1Finished),
    [p1Visible, p1Replay, p1Finished],
  );
  const p2Metrics = useMemo(
    () => computeLiveSideMetrics(p2Visible, p2Replay, p2Finished),
    [p2Visible, p2Replay, p2Finished],
  );
  const p1ActiveModel = useMemo(
    () => resolveActiveModel(p1Paced.replay, p1Visible),
    [p1Paced.replay, p1Visible],
  );
  const p2ActiveModel = useMemo(
    () => resolveActiveModel(p2Paced.replay, p2Visible),
    [p2Paced.replay, p2Visible],
  );
  const p1PromptsTotal = useMemo(() => resolveTotalPrompts(p1Replay), [p1Replay]);
  const p2PromptsTotal = useMemo(() => resolveTotalPrompts(p2Replay), [p2Replay]);

  const liveLeader: 'P1' | 'P2' | 'TIED' = useMemo(() => {
    if (elapsedMs >= totalDurationMs) {
      return verdict.winner === 'p1' ? 'P1' : verdict.winner === 'p2' ? 'P2' : 'TIED';
    }
    const p1Progress = p1TimeMs / Math.max(1, p1Paced.pacedDurationMs);
    const p2Progress = p2TimeMs / Math.max(1, p2Paced.pacedDurationMs);
    const p1Score = p1Progress * 100 - p1Metrics.errors * 8 - p1Metrics.costUsd * 4;
    const p2Score = p2Progress * 100 - p2Metrics.errors * 8 - p2Metrics.costUsd * 4;
    if (Math.abs(p1Score - p2Score) < 3) return 'TIED';
    return p1Score > p2Score ? 'P1' : 'P2';
  }, [elapsedMs, totalDurationMs, verdict.winner, p1TimeMs, p2TimeMs, p1Paced.pacedDurationMs, p2Paced.pacedDurationMs, p1Metrics, p2Metrics]);

  const handleTogglePlay = useCallback(() => {
    sfxEngine.unlock();
    if (elapsedRef.current >= totalDurationMs) {
      setElapsedMs(0);
      elapsedRef.current = 0;
      soundCursor.current = { p1: -1, p2: -1 };
      setShowVerdict(false);
      setIsPlaying(true);
      return;
    }
    setIsPlaying((prev) => !prev);
  }, [totalDurationMs]);

  const handleRestart = useCallback(() => {
    sfxEngine.unlock();
    setElapsedMs(0);
    elapsedRef.current = 0;
    soundCursor.current = { p1: -1, p2: -1 };
    setShowVerdict(false);
    setIsPlaying(true);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      sfxEngine.setMuted(next);
      return next;
    });
  }, []);

  const handleToggleMode = useCallback(() => {
    setTimelineMode((prev) => (prev === 'full' ? 'highlights' : 'full'));
  }, []);

  const handleSeek = useCallback(
    (nextMs: number) => {
      const clamped = Math.max(0, Math.min(totalDurationMs, nextMs));
      elapsedRef.current = clamped;
      setElapsedMs(clamped);
      soundCursor.current = { p1: clamped, p2: clamped };
      if (clamped < totalDurationMs) {
        setShowVerdict(false);
      }
    },
    [totalDurationMs],
  );

  // Keyboard shortcuts (`Space`, `M`, `H`, `Esc`)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleMute();
      } else if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        handleToggleMode();
      } else if (e.key === 'Escape' && showVerdict) {
        e.preventDefault();
        setShowVerdict(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleToggleMute, handleToggleMode, showVerdict]);

  const progressPct = Math.min(100, (elapsedMs / totalDurationMs) * 100);
  const p1FinishPct = Math.min(100, (p1Paced.pacedDurationMs / totalDurationMs) * 100);
  const p2FinishPct = Math.min(100, (p2Paced.pacedDurationMs / totalDurationMs) * 100);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-2.5 overflow-x-hidden overflow-y-auto bg-[#0B0E14] px-3 py-2.5">
      {/* Top Head-to-Head Scoreboard Bar */}
      <header className="chamfer-panel flex shrink-0 flex-wrap items-center justify-between gap-2 border border-[#222B3C] bg-[#121722] px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="chamfer-sm font-display inline-flex items-center gap-1 border border-[#26324A] bg-[#0B0E14] px-2.5 py-1 text-[11px] font-bold tracking-wider text-[#CBD5E1] uppercase hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            BACK
          </button>
          <span className="font-display hidden items-center gap-1 text-xs font-bold tracking-widest text-[#F59E0B] uppercase sm:inline-flex">
            <Swords className="h-3.5 w-3.5" />
            1V1
          </span>
        </div>

        {/* Center Live Head-to-Head Metrics */}
        <div className="flex min-w-0 flex-1 items-center justify-center gap-2 max-lg:order-last max-lg:basis-full sm:gap-4">
          <div className="flex min-w-0 items-center gap-2 text-right">
            <div className="min-w-0">
              <div
                title={p1ActiveModel}
                className="font-mono-tech line-clamp-2 max-w-[230px] break-all text-[11px] leading-tight font-bold text-[#00F0FF]"
              >
                {p1ActiveModel}
              </div>
              <div className="font-mono-tech flex flex-wrap items-center justify-end gap-x-2 text-[10px] text-[#94A3B8]">
                <span className="text-[#10B981]">${p1Metrics.costUsd.toFixed(2)}</span>
                <span>R{p1Metrics.rounds}</span>
                {p1PromptsTotal > 0 && <span>P{p1PromptsTotal}</span>}
                <span className={p1Metrics.errors > 0 ? 'text-[#FF3B5C]' : ''}>
                  {p1Metrics.errors} err
                </span>
              </div>
            </div>
          </div>

          <div
            className={`font-display shrink-0 border px-2.5 py-1 text-[10px] font-bold tracking-widest uppercase ${
              liveLeader === 'P1'
                ? 'border-[#00F0FF]/60 bg-[#00F0FF]/15 text-[#00F0FF]'
                : liveLeader === 'P2'
                  ? 'border-[#10B981]/60 bg-[#10B981]/15 text-[#34D399]'
                  : 'border-[#334155] bg-[#0B0E14] text-[#94A3B8]'
            }`}
          >
            {liveLeader === 'P1'
              ? 'P1 LEADING'
              : liveLeader === 'P2'
                ? 'P2 LEADING'
                : 'TIED'}
          </div>

          <div className="flex min-w-0 items-center gap-2 text-left">
            <div className="min-w-0">
              <div
                title={p2ActiveModel}
                className="font-mono-tech line-clamp-2 max-w-[230px] break-all text-[11px] leading-tight font-bold text-[#10B981]"
              >
                {p2ActiveModel}
              </div>
              <div className="font-mono-tech flex flex-wrap items-center gap-x-2 text-[10px] text-[#94A3B8]">
                <span className="text-[#10B981]">${p2Metrics.costUsd.toFixed(2)}</span>
                <span>R{p2Metrics.rounds}</span>
                {p2PromptsTotal > 0 && <span>P{p2PromptsTotal}</span>}
                <span className={p2Metrics.errors > 0 ? 'text-[#FF3B5C]' : ''}>
                  {p2Metrics.errors} err
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Controls: PRIVATE badge, VERDICT button, SHARE 1V1 CARD */}
        <div className="flex shrink-0 items-center gap-2">
          {streamerMode && (
            <span className="font-mono-tech inline-flex items-center gap-1 border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-2 py-0.5 text-[9.5px] font-bold tracking-wider text-[#00F0FF] uppercase">
              <Lock className="h-2.5 w-2.5" />
              PRIVATE
            </span>
          )}
          {elapsedMs >= totalDurationMs && !showVerdict && (
            <button
              type="button"
              onClick={() => setShowVerdict(true)}
              className="chamfer-sm font-display inline-flex items-center gap-1 border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-2.5 py-1 text-[10.5px] font-bold tracking-wider text-[#FDE68A] uppercase hover:bg-[#F59E0B]/25"
            >
              <Trophy className="h-3 w-3" />
              VERDICT
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenShareCard(verdict)}
            className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#00F0FF]/50 bg-[#00F0FF]/15 px-2.5 py-1 text-[10.5px] font-bold tracking-wider text-[#E0F2FE] uppercase hover:bg-[#00F0FF]/25"
          >
            <Share2 className="h-3.5 w-3.5 text-[#00F0FF]" />
            SHARE 1V1 CARD
          </button>
        </div>
      </header>

      {/* Center 50% / 50% Split Arena */}
      <main className="grid min-h-[300px] flex-1 grid-cols-1 grid-rows-[repeat(2,minmax(274px,1fr))] gap-3 overflow-y-auto lg:grid-cols-2 lg:grid-rows-1">
        <BattleLane
          side="P1"
          accentColor="#00F0FF"
          replay={p1Paced.replay}
          title={resolvedP1Title}
          visibleEvents={p1Visible}
          currentTimeMs={p1TimeMs}
          finishedEarlyDeltaMs={p1EarlyDeltaMs}
          streamerMode={streamerMode}
        />
        <BattleLane
          side="P2"
          accentColor="#10B981"
          replay={p2Paced.replay}
          title={resolvedP2Title}
          visibleEvents={p2Visible}
          currentTimeMs={p2TimeMs}
          finishedEarlyDeltaMs={p2EarlyDeltaMs}
          streamerMode={streamerMode}
        />
      </main>

      {/* Bottom Single Synced Control Bar */}
      <footer className="chamfer-panel flex shrink-0 flex-wrap items-center gap-2.5 border border-[#222B3C] bg-[#121722] px-3 py-2">
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause 1v1 battle' : 'Play 1v1 battle'}
            className="chamfer-sm font-display inline-flex items-center gap-1 bg-[#00F0FF] px-3 py-1.5 text-xs font-bold tracking-wider text-[#06101B] uppercase hover:opacity-90"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? 'PAUSE' : 'PLAY'}
          </button>
          <button
            type="button"
            onClick={handleRestart}
            title="Restart 1v1 battle"
            aria-label="Restart 1v1 battle"
            className="border border-[#26324A] bg-[#0B0E14] p-1.5 text-[#94A3B8] hover:border-[#00F0FF]/50 hover:text-[#F8FAFC]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Speed Selector */}
        <div className="flex shrink-0 items-center border border-[#222B3C] bg-[#0B0E14]">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              className={`font-mono-tech px-2 py-1 text-[10.5px] font-bold transition-colors ${
                speed === s
                  ? 'bg-[#00F0FF]/20 text-[#00F0FF]'
                  : 'text-[#8B9BB4] hover:text-[#F8FAFC]'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        {/* FULL / HIGHLIGHTS Toggle */}
        <button
          type="button"
          onClick={handleToggleMode}
          className={`font-display inline-flex shrink-0 items-center gap-1 border px-2.5 py-1 text-[10.5px] font-bold tracking-wider uppercase ${
            timelineMode === 'highlights'
              ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FDE68A]'
              : 'border-[#26324A] bg-[#0B0E14] text-[#94A3B8] hover:text-[#F8FAFC]'
          }`}
        >
          <Sparkles className="h-3 w-3" />
          {timelineMode === 'highlights' ? 'HIGHLIGHTS' : 'FULL'}
        </button>

        {/* Shared Interactive Timeline Scrubber with P1 & P2 Finish Markers */}
        <div className="flex min-w-[160px] flex-1 items-center gap-2.5">
          <div
            role="slider"
            tabIndex={0}
            aria-label="Shared 1v1 timeline"
            aria-valuemin={0}
            aria-valuemax={totalDurationMs}
            aria-valuenow={Math.round(elapsedMs)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              handleSeek(ratio * totalDurationMs);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') handleSeek(elapsedMs + 2000);
              if (e.key === 'ArrowLeft') handleSeek(elapsedMs - 2000);
            }}
            className="relative h-4 flex-1 cursor-pointer bg-[#0B0E14] border border-[#222B3C]"
          >
            {/* Dual track fill */}
            <div
              className="absolute top-0 left-0 h-1/2 bg-[#00F0FF]/70"
              style={{ width: `${Math.min(progressPct, p1FinishPct)}%` }}
            />
            <div
              className="absolute bottom-0 left-0 h-1/2 bg-[#10B981]/70"
              style={{ width: `${Math.min(progressPct, p2FinishPct)}%` }}
            />
            {/* Finish markers */}
            <div
              title={`P1 finish (${formatClock(p1Paced.pacedDurationMs)})`}
              className="absolute top-0 bottom-0 w-0.5 bg-[#00F0FF]"
              style={{ left: `${p1FinishPct}%` }}
            />
            <div
              title={`P2 finish (${formatClock(p2Paced.pacedDurationMs)})`}
              className="absolute top-0 bottom-0 w-0.5 bg-[#10B981]"
              style={{ left: `${p2FinishPct}%` }}
            />
            {/* Playhead */}
            <div
              className="absolute -top-0.5 -bottom-0.5 w-1 bg-[#F8FAFC] shadow-[0_0_8px_#F8FAFC]"
              style={{ left: `calc(${progressPct}% - 2px)` }}
            />
          </div>

          <span className="font-mono-tech shrink-0 text-[11px] text-[#CBD5E1]">
            {formatClock(elapsedMs)} / {formatClock(totalDurationMs)}
          </span>
        </div>

        {/* Mute SFX */}
        <button
          type="button"
          onClick={handleToggleMute}
          aria-label={muted ? 'Unmute SFX' : 'Mute SFX'}
          className="border border-[#26324A] bg-[#0B0E14] p-1.5 text-[#94A3B8] hover:border-[#00F0FF]/50 hover:text-[#F8FAFC]"
        >
          {muted ? <VolumeX className="h-3.5 w-3.5 text-[#FF3B5C]" /> : <Volume2 className="h-3.5 w-3.5 text-[#00F0FF]" />}
        </button>
      </footer>

      {/* Dismissible 1V1 VERDICT Overlay */}
      {showVerdict && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-[#050810]/82 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="1v1 Battle Verdict"
        >
          <div className="relative w-full max-w-2xl">
            <section className="chamfer-panel overflow-hidden border border-[#F59E0B]/55 bg-[#0D1320] shadow-2xl">
              <div className="flex items-center justify-between border-b border-[#222B3C] bg-[#121722] px-5 py-3">
                <div className="flex items-center gap-2">
                  <Trophy className="h-5 w-5 text-[#FBBF24]" />
                  <h3 className="font-display text-lg font-bold tracking-widest uppercase">
                    <span
                      className={
                        verdict.winner === 'p1'
                          ? 'text-[#00F0FF]'
                          : verdict.winner === 'p2'
                            ? 'text-[#10B981]'
                            : 'text-[#FBBF24]'
                      }
                    >
                      {verdict.winner === 'p1'
                        ? 'P1 WINS!'
                        : verdict.winner === 'p2'
                          ? 'P2 WINS!'
                          : 'DRAW!'}
                    </span>
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowVerdict(false)}
                  aria-label="Dismiss verdict"
                  className="border border-[#26324A] bg-[#0B0E14] p-1.5 text-[#8B9BB4] hover:text-[#F8FAFC]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-5">
                <p className="font-mono-tech mb-4 text-center text-xs text-[#CBD5E1]">
                  {verdict.reason}
                </p>

                {/* Side-by-Side Comparison Cards */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {[
                    {
                      key: 'p1' as const,
                      label: 'P1',
                      side: verdict.p1,
                      replay: p1Replay,
                      accent: '#00F0FF',
                    },
                    {
                      key: 'p2' as const,
                      label: 'P2',
                      side: verdict.p2,
                      replay: p2Replay,
                      accent: '#10B981',
                    },
                  ].map(({ key, label, side, replay: sideReplay, accent }) => {
                    const isWinner = verdict.winner === key;
                    const sideExactModel = resolveExactModel(sideReplay);
                    const sideExtraModels = formatExtraModelsBadge(resolveModelsUsed(sideReplay));
                    return (
                      <div
                        key={key}
                        className="border p-3"
                        style={{
                          borderColor: isWinner ? accent : '#222B3C',
                          backgroundColor: isWinner ? `${accent}14` : '#0A0F1A',
                        }}
                      >
                        <div className="flex items-center gap-2.5">
                          <MascotPortraitCanvas
                            mascotId={side.mascotId}
                            size={44}
                            mood={isWinner ? 'victory' : side.outcome === 'DEFEAT' ? 'defeat' : 'neutral'}
                            className="border border-[#26324A]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="font-display text-[10px] font-bold tracking-wider uppercase"
                                style={{ color: accent }}
                              >
                                {label}
                              </span>
                              {isWinner && (
                                <span className="font-display bg-[#FBBF24] px-1.5 py-0.5 text-[9px] font-bold text-[#0B0E14] uppercase">
                                  WINNER
                                </span>
                              )}
                              {side.isOneShotPrompt && <OneShotPromptBadge compact />}
                            </div>
                            <div className="flex min-w-0 items-center gap-1">
                              <div
                                title={sideExactModel}
                                className="font-mono-tech truncate text-xs font-bold text-[#F8FAFC]"
                              >
                                {sideExactModel}
                              </div>
                              {sideExtraModels && (
                                <span
                                  title={sideExtraModels.tooltip}
                                  className="font-mono-tech shrink-0 border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-1 text-[8.5px] text-[#00F0FF]"
                                >
                                  {sideExtraModels.label}
                                </span>
                              )}
                            </div>
                            <div className="font-mono-tech truncate text-[10px] text-[#8B9BB4]">
                              {side.title}
                            </div>
                          </div>
                        </div>

                        <div className="font-mono-tech mt-3 grid grid-cols-2 gap-1.5 text-[10.5px]">
                          <div className="border border-[#1E293B] bg-[#0B0E14] px-2 py-1">
                            <div className="text-[9px] text-[#64748B]">OUTCOME</div>
                            <div className="font-bold text-[#F8FAFC]">{side.outcome}</div>
                          </div>
                          <div className="border border-[#1E293B] bg-[#0B0E14] px-2 py-1">
                            <div className="text-[9px] text-[#64748B]">COST</div>
                            <div className="font-bold text-[#10B981]">
                              ${side.totalCostUsd.toFixed(2)}
                            </div>
                          </div>
                          <div className="border border-[#1E293B] bg-[#0B0E14] px-2 py-1">
                            <div className="text-[9px] text-[#64748B]">ERRORS · PROMPTS</div>
                            <div className="font-bold text-[#CBD5E1]">
                              <span
                                className={
                                  side.totalErrors > 0 ? 'text-[#FF3B5C]' : 'text-[#34D399]'
                                }
                              >
                                {side.totalErrors}
                              </span>
                              <span className="text-[#64748B]"> · </span>
                              <span className="text-[#00F0FF]">PROMPTS: {side.totalPrompts}</span>
                            </div>
                          </div>
                          <div className="border border-[#1E293B] bg-[#0B0E14] px-2 py-1">
                            <div className="text-[9px] text-[#64748B]">ROUNDS / TIME</div>
                            <div className="font-bold text-[#CBD5E1]">
                              {side.totalRounds} · {formatCompactDuration(side.durationMs)}
                            </div>
                          </div>
                        </div>

                        {side.badges.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1">
                            {side.badges.map((badge) => (
                              <span
                                key={badge}
                                className="font-mono-tech border border-[#F59E0B]/45 bg-[#F59E0B]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#FDE68A] uppercase"
                              >
                                {badge}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Verdict Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowVerdict(false)}
                    className="font-display border border-[#26324A] bg-[#0B0E14] px-3 py-1.5 text-xs font-bold tracking-wider text-[#94A3B8] uppercase hover:text-[#F8FAFC]"
                  >
                    INSPECT
                  </button>
                  <button
                    type="button"
                    onClick={handleRestart}
                    className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#10B981]/60 bg-[#10B981]/15 px-3.5 py-1.5 text-xs font-bold tracking-wider text-[#34D399] uppercase hover:bg-[#10B981]/25"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    REMATCH
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenShareCard(verdict)}
                    className="chamfer-sm font-display inline-flex items-center gap-1.5 bg-[#00F0FF] px-4 py-1.5 text-xs font-bold tracking-widest text-[#06101B] uppercase hover:opacity-90"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    SHARE 1V1 CARD
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
