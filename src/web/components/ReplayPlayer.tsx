import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BarChart3, Check, Pencil, Share2, X } from 'lucide-react';
import {
  buildPlaybackTimeline,
  type AgentEvent,
  type HighlightBadgeType,
  type MatchReplay,
  type TimelineMode,
} from '../../core/index.js';
import { useClipTrim } from '../hooks/useClipTrim.js';
import { useCompactArena } from '../hooks/useCompactArena.js';
import { usePlayback, type PlaybackSpeed } from '../hooks/usePlayback.js';
import { computeArenaTelemetry } from '../sprites/index.js';
import type { ClipTrimRange } from '../utils/clipTrim.js';
import {
  formatExtraModelsBadge,
  isOneShotMatch,
  resolveActiveModel,
  resolveDisplayTitle,
  resolveLivePromptProgress,
  resolveModelsUsed,
} from '../utils/displayHelpers.js';
import { findNextReplayEvent, type ReplayJump } from '../utils/playerNavigation.js';
import { HighlightBadgePill, OneShotPromptBadge, OutcomeBadge } from './BadgePill.js';
import { Killfeed } from './Killfeed.js';
import { MinimapCanvas } from './MinimapCanvas.js';
import { PlayInspector } from './PlayInspector.js';
import { PostMatchStatsModal } from './PostMatchStatsModal.js';
import { ScoreboardBar } from './ScoreboardBar.js';
import { StageViewport } from './StageViewport.js';

const ExportClipModal = lazy(() =>
  import('./ExportClipModal.js').then(({ ExportClipModal }) => ({ default: ExportClipModal })),
);

interface ReplayPlayerProps {
  replay: MatchReplay;
  streamerMode: boolean;
  customTitle?: string;
  onRenameMatch: (title: string) => void;
  onShareCard: (replay: MatchReplay, customTitle?: string) => void;
  onBack: () => void;
  defaultSpeed?: PlaybackSpeed;
  defaultMode?: TimelineMode;
}

interface ExportSnapshot {
  replay: MatchReplay;
  timeMs: number;
  trim?: ClipTrimRange;
}

export function ReplayPlayer({
  replay,
  streamerMode,
  customTitle,
  onRenameMatch,
  onShareCard,
  onBack,
  defaultSpeed = 2,
  defaultMode = 'full',
}: ReplayPlayerProps) {
  const [timelineMode, setTimelineMode] = useState<TimelineMode>(defaultMode);
  const [exportSnapshot, setExportSnapshot] = useState<ExportSnapshot | null>(null);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [inspectedEventId, setInspectedEventId] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [followEnabled, setFollowEnabled] = useState(true);
  const [, expireLive] = useState(0);
  const liveUntil = replay.liveUntil ?? 0;
  const isLive = liveUntil > Date.now();
  const following = isLive && followEnabled;
  const { compact, pipWindow, open: openCompact, close: closeCompact } = useCompactArena();

  // Refresh the live controls even when no further log updates arrive.
  useEffect(() => {
    const remainingMs = liveUntil - Date.now();
    if (remainingMs <= 0) return;
    const timer = window.setTimeout(() => expireLive((tick) => tick + 1), remainingMs + 1);
    return () => window.clearTimeout(timer);
  }, [liveUntil]);

  // Clear inspected play when switching FULL / HIGHLIGHTS
  useEffect(() => {
    setInspectedEventId(null);
  }, [timelineMode]);

  // Apply Smart Pacing (default ON) + FULL / HIGHLIGHTS timeline projection
  const paced = useMemo(
    () => buildPlaybackTimeline(replay, { smartPacing: true, mode: timelineMode }),
    [replay, timelineMode],
  );

  // Resolve display title (custom > conversationTitle when !streamerMode > safe event title)
  const displayTitle = useMemo(
    () => resolveDisplayTitle(paced.replay, streamerMode, customTitle),
    [paced.replay, streamerMode, customTitle],
  );

  // Apply resolved title onto paced replay so HUD & Export stay in sync
  const effectivePacedReplay = useMemo(
    () =>
      displayTitle !== paced.replay.title
        ? { ...paced.replay, title: displayTitle }
        : paced.replay,
    [paced.replay, displayTitle],
  );
  const trim = useClipTrim(`${replay.id}:${timelineMode}`, effectivePacedReplay.durationMs);

  const handleToggleHighlights = useCallback(() => {
    setTimelineMode((prev) => (prev === 'full' ? 'highlights' : 'full'));
  }, []);

  const handleToggleStats = useCallback(() => {
    setShowStatsModal((prev) => !prev);
  }, []);

  const handleEscape = useCallback(() => {
    if (isRenaming) {
      setIsRenaming(false);
      return;
    }
    if (exportSnapshot) {
      setExportSnapshot(null);
      return;
    }
    if (showStatsModal) {
      setShowStatsModal(false);
      return;
    }
    if (inspectedEventId) {
      setInspectedEventId(null);
      return;
    }
    if (compact) closeCompact();
  }, [isRenaming, exportSnapshot, showStatsModal, inspectedEventId, compact, closeCompact]);

  const playback = usePlayback(
    effectivePacedReplay,
    timelineMode,
    {
      onToggleHighlights: handleToggleHighlights,
      onToggleStats: handleToggleStats,
      onEscape: handleEscape,
      onJump: (kind) => jumpTo(kind),
      onSetTrim: (edge) => markTrim(edge),
      onPlayPause: () => togglePlayback(),
      onManualStep: () => setFollowEnabled(false),
      disabled: Boolean(showStatsModal || exportSnapshot),
    },
    { defaultSpeed, followLive: following },
  );

  const arenaTelemetry = useMemo(
    () =>
      compact
        ? null
        : computeArenaTelemetry(
            effectivePacedReplay,
            playback.visibleEvents,
            playback.currentTimeMs,
          ),
    [compact, effectivePacedReplay, playback.visibleEvents, playback.currentTimeMs],
  );

  const inspectedEvent = useMemo(
    () =>
      inspectedEventId
        ? (effectivePacedReplay.events.find((e) => e.id === inspectedEventId) ?? null)
        : null,
    [effectivePacedReplay.events, inspectedEventId],
  );

  const inspectEvent = useCallback(
    (ev: AgentEvent) => {
      setFollowEnabled(false);
      playback.pause();
      playback.seekTo(ev.offsetMs);
      setInspectedEventId(ev.id);
    },
    [playback],
  );

  const jumpTo = (kind: ReplayJump) => {
    const event = findNextReplayEvent(effectivePacedReplay.events, playback.currentTimeMs, kind);
    if (!event) return;
    setFollowEnabled(false);
    playback.pause();
    playback.seekTo(event.offsetMs);
  };

  const availableJumps = useMemo(
    () => ({
      error: Boolean(findNextReplayEvent(effectivePacedReplay.events, -1, 'error')),
      clutch: Boolean(findNextReplayEvent(effectivePacedReplay.events, -1, 'clutch')),
      subagent: Boolean(findNextReplayEvent(effectivePacedReplay.events, -1, 'subagent')),
      prompt: Boolean(findNextReplayEvent(effectivePacedReplay.events, -1, 'prompt')),
    }),
    [effectivePacedReplay.events],
  );

  const activeModel = useMemo(
    () => resolveActiveModel(effectivePacedReplay, playback.visibleEvents),
    [effectivePacedReplay, playback.visibleEvents],
  );
  const extraModelsBadge = useMemo(
    () => formatExtraModelsBadge(resolveModelsUsed(effectivePacedReplay)),
    [effectivePacedReplay],
  );
  const promptProgress = useMemo(
    () => resolveLivePromptProgress(effectivePacedReplay, playback.visibleEvents),
    [effectivePacedReplay, playback.visibleEvents],
  );
  const oneShotPrompt = useMemo(
    () => isOneShotMatch(effectivePacedReplay),
    [effectivePacedReplay],
  );

  const seek = (offsetMs: number) => {
    if (offsetMs !== playback.currentTimeMs) setFollowEnabled(false);
    playback.seekTo(offsetMs);
  };

  const markTrim = (edge: 'in' | 'out') => {
    if (edge === 'in') trim.setIn(playback.currentTimeMs);
    else trim.setOut(playback.currentTimeMs);
  };

  const togglePlayback = () => {
    if (following) {
      setFollowEnabled(false);
      playback.pause();
    } else {
      playback.togglePlay();
    }
  };

  const followControl = isLive && (
    <button
      type="button"
      aria-pressed={following}
      onClick={() => {
        setFollowEnabled(!following);
        if (!following) setInspectedEventId(null);
      }}
      className={`border px-2 py-1 text-[10px] font-bold ${
        following
          ? 'border-[#10B981] bg-[#10B981]/20 text-[#10B981]'
          : 'border-[#222B3C] text-[#CBD5E1]'
      }`}
    >
      FOLLOW LIVE
    </button>
  );

  const stageProps = {
    replay: effectivePacedReplay,
    currentTimeMs: playback.currentTimeMs,
    visibleEvents: playback.visibleEvents,
    activeEvent: playback.activeEvent,
    activeBanner: playback.activeBanner,
    shakeKey: playback.shakeKey,
    streamerMode,
  };

  const inspectEventById = useCallback(
    (eventId: string) => {
      const target = effectivePacedReplay.events.find((e) => e.id === eventId);
      if (target) {
        inspectEvent(target);
      }
    },
    [effectivePacedReplay.events, inspectEvent],
  );

  const inspectHighlightBadge = useCallback(
    (badge: HighlightBadgeType) => {
      const hl = effectivePacedReplay.highlights.find((h) => h.badge === badge);
      const target =
        (hl ? effectivePacedReplay.events.find((e) => e.id === hl.eventId) : undefined) ??
        effectivePacedReplay.events.find((e) => e.type === 'HIGHLIGHT' && e.highlight === badge);
      if (target) {
        inspectEvent(target);
      }
    },
    [effectivePacedReplay.highlights, effectivePacedReplay.events, inspectEvent],
  );

  const startHeaderRename = () => {
    setRenameDraft(displayTitle);
    setIsRenaming(true);
  };

  const commitHeaderRename = () => {
    onRenameMatch(renameDraft);
    setIsRenaming(false);
  };

  if (compact) {
    const controls = (
      <div className="flex shrink-0 flex-wrap items-center gap-2 text-[11px]">
        <button
          type="button"
          onClick={togglePlayback}
          className="border border-[#00F0FF]/60 px-2 py-1 font-bold text-[#00F0FF]"
        >
          {playback.isPlaying ? 'PAUSE' : 'PLAY'}
        </button>
        {followControl}
        <button
          type="button"
          onClick={playback.toggleMute}
          className="border border-[#222B3C] px-2 py-1 text-[#CBD5E1]"
        >
          {playback.muted ? 'UNMUTE SFX' : 'MUTE SFX'}
        </button>
        <button
          type="button"
          onClick={closeCompact}
          className="border border-[#222B3C] px-2 py-1 text-[#CBD5E1]"
        >
          EXIT COMPACT
        </button>
        <span className="ml-auto text-[#8B9BB4]">
          Round {playback.liveTurn} · ${playback.liveCostUsd.toFixed(2)}
        </span>
      </div>
    );
    const miniArena = (
      <>
        <div className="min-h-0 flex-1">
          <StageViewport {...stageProps} compact />
        </div>
        {controls}
      </>
    );
    return pipWindow ? (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
        <p className="text-sm text-[#CBD5E1]">Mini arena is open in Picture-in-Picture.</p>
        <button
          type="button"
          onClick={closeCompact}
          className="border border-[#00F0FF] px-2 py-1 text-xs text-[#00F0FF]"
        >
          EXIT COMPACT
        </button>
        {createPortal(
          <div className="flex h-dvh flex-col gap-2 overflow-hidden bg-[#0B0E14] p-2">
            {miniArena}
          </div>,
          pipWindow.document.body,
        )}
      </div>
    ) : (
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2">{miniArena}</div>
    );
  }

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col gap-2.5 overflow-x-hidden overflow-y-auto px-4 py-2.5">
      {/* Compact Match Meta Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#222B3C] pb-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#222B3C] bg-[#121722] px-2.5 py-1 text-xs font-bold tracking-wider text-[#8B9BB4] uppercase transition-colors hover:border-[#00F0FF] hover:text-[#00F0FF]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            MATCHES
          </button>

          {isRenaming ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitHeaderRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setIsRenaming(false);
                  }
                }}
                placeholder={paced.replay.title}
                aria-label="Rename replay title"
                className="font-display w-56 border border-[#00F0FF] bg-[#0B0E14] px-2 py-0.5 text-sm font-bold text-[#F8FAFC] focus:outline-none sm:w-72"
              />
              <button
                type="button"
                onClick={commitHeaderRename}
                aria-label="Save replay title"
                className="border border-[#10B981] bg-[#10B981]/20 p-1 text-[#10B981] hover:bg-[#10B981] hover:text-[#0B0E14]"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsRenaming(false)}
                aria-label="Cancel rename"
                className="border border-[#222B3C] bg-[#0B0E14] p-1 text-[#8B9BB4] hover:text-[#F8FAFC]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5 max-sm:basis-[calc(100%-112px)]">
              <h1 title={effectivePacedReplay.title} className="font-display truncate text-lg font-bold tracking-wide text-[#F8FAFC] uppercase">
                {effectivePacedReplay.title}
              </h1>
              <button
                type="button"
                onClick={startHeaderRename}
                aria-label="Rename replay"
                title="Rename replay"
                className="shrink-0 p-1 text-[#8B9BB4]/70 transition-colors hover:text-[#00F0FF]"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <OutcomeBadge outcome={effectivePacedReplay.outcome} />
          {oneShotPrompt && <OneShotPromptBadge />}
          <span
            title={activeModel}
            className="font-mono-tech hidden max-w-[265px] truncate border border-[#222B3C] bg-[#0B0E14] px-2 py-0.5 text-[10.5px] font-semibold text-[#CBD5E1] xl:inline-block"
          >
            {activeModel}
          </span>
          {extraModelsBadge && (
            <span
              title={extraModelsBadge.tooltip}
              className="font-mono-tech hidden shrink-0 border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-[#00F0FF] xl:inline-block"
            >
              {extraModelsBadge.label}
            </span>
          )}
          {promptProgress.total > 0 && (
            <span
              title="Human prompts in this match"
              className="font-display shrink-0 border border-[#00F0FF]/45 bg-[#00F0FF]/12 px-2 py-0.5 text-[10.5px] font-bold tracking-wider text-[#00F0FF] uppercase"
            >
              PROMPT {promptProgress.current}/{promptProgress.total}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isLive && (
            <span className="border border-[#10B981]/60 px-2 py-1 text-[10px] font-bold text-[#10B981]">
              LIVE
            </span>
          )}
          {followControl}
          <button
            type="button"
            onClick={() => {
              setInspectedEventId(null);
              void openCompact();
            }}
            className="border border-[#222B3C] px-2 py-1 text-[10px] font-bold text-[#CBD5E1] hover:text-[#00F0FF]"
          >
            COMPACT
          </button>
          {effectivePacedReplay.badges.map((badge) => (
            <button
              key={badge}
              type="button"
              onClick={() => inspectHighlightBadge(badge)}
              title={`Inspect ${badge} highlight`}
              className="transition-transform hover:scale-105"
            >
              <HighlightBadgePill badge={badge} />
            </button>
          ))}

          {playback.isAtEnd && !showStatsModal && (
            <button
              type="button"
              onClick={() => setShowStatsModal(true)}
              className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#10B981] bg-[#10B981]/20 px-2.5 py-1 text-xs font-bold tracking-wider text-[#10B981] uppercase transition-colors hover:bg-[#10B981] hover:text-[#0B0E14]"
            >
              <BarChart3 className="h-3.5 w-3.5" />
              VIEW POST-MATCH STATS
            </button>
          )}

          <button
            type="button"
            onClick={() => onShareCard(effectivePacedReplay, customTitle)}
            title="Share PNG Match Card"
            className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#10B981]/50 bg-[#10B981]/10 px-2.5 py-1 text-xs font-bold tracking-wider text-[#10B981] uppercase transition-colors hover:bg-[#10B981]/25"
          >
            <Share2 className="h-3.5 w-3.5" />
            SHARE CARD
          </button>

          <button
            type="button"
            onClick={() => setShowStatsModal(true)}
            title="Post-Match Stats (S)"
            className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#00F0FF]/50 bg-[#00F0FF]/10 px-2.5 py-1 text-xs font-bold tracking-wider text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF]/20"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            STATS
          </button>
        </div>
      </div>

      {/* 4-Zone Tactical Broadcast Grid locked cleanly inside 100dvh (zero outer scroll):
          Left Map | Center Live Arena (Fighter Card + 60 FPS Pixel Art Canvas) | Right Action Log
          PlayInspector slides over the right side inside this locked relative container */}
      <div className="relative min-h-[320px] flex-1 overflow-hidden">
        <div className="grid h-full grid-cols-1 grid-rows-[minmax(320px,1fr)_220px_210px] gap-3 overflow-y-auto lg:grid-cols-12 lg:grid-rows-1">
          {/* Zone 1: Left Map (Canvas 2D with mini-mascot + subagent dots) */}
          <div className="order-3 h-full min-h-0 overflow-hidden lg:order-none lg:col-span-3">
            <MinimapCanvas
              files={effectivePacedReplay.files}
              visibleEvents={playback.visibleEvents}
              currentTimeMs={playback.currentTimeMs}
              mascotId={effectivePacedReplay.mascotId}
              activeSubagents={arenaTelemetry?.activeSubagents ?? []}
            />
          </div>

          {/* Zone 2: Center Live Arena */}
          <div className="order-1 h-full min-h-0 overflow-hidden lg:order-none lg:col-span-6">
            <StageViewport {...stageProps} />
          </div>

          {/* Zone 3: Right Action Log */}
          <div className="order-2 h-full min-h-0 overflow-hidden lg:order-none lg:col-span-3">
            <Killfeed
              key={timelineMode}
              events={playback.visibleEvents}
              searchableEvents={effectivePacedReplay.events}
              activeEventId={playback.activeEvent?.id}
              isPlaying={playback.isPlaying}
              onSelectEvent={(offsetMs) => {
                setFollowEnabled(false);
                playback.pause();
                playback.seekTo(offsetMs);
              }}
              onInspectEvent={inspectEvent}
            />
          </div>
        </div>

        {/* Play X-Ray Slide-Over Drawer (stays strictly inside locked 100dvh grid) */}
        {inspectedEvent && (
          <PlayInspector
            replay={effectivePacedReplay}
            event={inspectedEvent}
            streamerMode={streamerMode}
            onClose={() => setInspectedEventId(null)}
            onResumePlay={() => {
              setInspectedEventId(null);
              playback.play();
            }}
            onJumpToEventId={inspectEventById}
          />
        )}
      </div>

      {/* Zone 4: Bottom Scoreboard & Timeline */}
      <ScoreboardBar
        replay={effectivePacedReplay}
        currentTimeMs={playback.currentTimeMs}
        isPlaying={playback.isPlaying}
        speed={playback.speed}
        muted={playback.muted}
        liveCostUsd={playback.liveCostUsd}
        liveTokens={playback.liveTokens}
        liveTurn={playback.liveTurn}
        timelineMode={timelineMode}
        realDurationMs={paced.realDurationMs}
        isCompressed={paced.isCompressed}
        streamerMode={streamerMode}
        onTogglePlay={togglePlayback}
        onChangeSpeed={playback.setSpeed}
        onChangeTimelineMode={setTimelineMode}
        onToggleMute={playback.toggleMute}
        onSeek={seek}
        onInspectEvent={inspectEvent}
        onRestart={() => {
          setFollowEnabled(false);
          playback.restart();
        }}
        onOpenExport={() =>
          setExportSnapshot({
            replay: effectivePacedReplay,
            timeMs: playback.currentTimeMs,
            trim: trim.range ?? undefined,
          })
        }
        availableJumps={availableJumps}
        onJump={jumpTo}
        trimRange={trim.range ?? undefined}
        onSetTrim={markTrim}
        onClearTrim={trim.clear}
      />

      {showStatsModal && (
        <PostMatchStatsModal
          replay={effectivePacedReplay}
          onClose={() => setShowStatsModal(false)}
          onJumpToTurn={(offsetMs) => {
            setFollowEnabled(false);
            playback.pause();
            playback.seekTo(offsetMs);
          }}
          onShareCard={() => {
            setShowStatsModal(false);
            onShareCard(effectivePacedReplay, customTitle);
          }}
        />
      )}

      {exportSnapshot && (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed inset-0 z-50 grid place-items-center bg-[#0B0E14]/80 text-sm text-[#F8FAFC]"
            >
              Loading export controls…
            </div>
          }
        >
          <ExportClipModal
            replay={exportSnapshot.replay}
            currentTimeMs={exportSnapshot.timeMs}
            streamerMode={streamerMode}
            timelineMode={timelineMode}
            realDurationMs={paced.realDurationMs}
            customTitle={customTitle}
            trimRange={exportSnapshot.trim}
            onClose={() => setExportSnapshot(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
