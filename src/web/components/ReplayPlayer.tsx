import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BarChart3, Check, Pencil, Share2, X } from 'lucide-react';
import {
  buildPlaybackTimeline,
  type AgentEvent,
  type HighlightBadgeType,
  type MatchReplay,
  type TimelineMode,
} from '../../core/index.js';
import { usePlayback } from '../hooks/usePlayback.js';
import { computeArenaTelemetry } from '../sprites/index.js';
import { HighlightBadgePill, OutcomeBadge } from './BadgePill.js';
import { ExportClipModal } from './ExportClipModal.js';
import { Killfeed } from './Killfeed.js';
import { MinimapCanvas } from './MinimapCanvas.js';
import { PlayInspector } from './PlayInspector.js';
import { PostMatchStatsModal } from './PostMatchStatsModal.js';
import { ScoreboardBar } from './ScoreboardBar.js';
import { StageViewport } from './StageViewport.js';

interface ReplayPlayerProps {
  replay: MatchReplay;
  streamerMode: boolean;
  customTitle?: string;
  onRenameMatch: (title: string) => void;
  onShareCard: (replay: MatchReplay, customTitle?: string) => void;
  onBack: () => void;
}

export function ReplayPlayer({
  replay,
  streamerMode,
  customTitle,
  onRenameMatch,
  onShareCard,
  onBack,
}: ReplayPlayerProps) {
  const [timelineMode, setTimelineMode] = useState<TimelineMode>('full');
  const [showExportModal, setShowExportModal] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [inspectedEventId, setInspectedEventId] = useState<string | null>(null);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  // Reset timeline mode and overlays when switching replays
  useEffect(() => {
    setTimelineMode('full');
    setInspectedEventId(null);
    setShowStatsModal(false);
    setShowExportModal(false);
    setIsRenaming(false);
  }, [replay.id]);

  // Clear inspected play when switching FULL / HIGHLIGHTS
  useEffect(() => {
    setInspectedEventId(null);
  }, [timelineMode]);

  // Apply Smart Pacing (default ON) + FULL / HIGHLIGHTS timeline projection
  const paced = useMemo(
    () => buildPlaybackTimeline(replay, { smartPacing: true, mode: timelineMode }),
    [replay, timelineMode],
  );

  // Apply custom renamed title onto the paced replay so HUD & Export stay in sync
  const effectivePacedReplay = useMemo(
    () => (customTitle ? { ...paced.replay, title: customTitle } : paced.replay),
    [paced.replay, customTitle],
  );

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
    if (showExportModal) {
      setShowExportModal(false);
      return;
    }
    if (showStatsModal) {
      setShowStatsModal(false);
      return;
    }
    if (inspectedEventId) {
      setInspectedEventId(null);
    }
  }, [isRenaming, showExportModal, showStatsModal, inspectedEventId]);

  const playback = usePlayback(effectivePacedReplay, timelineMode, {
    onToggleHighlights: handleToggleHighlights,
    onToggleStats: handleToggleStats,
    onEscape: handleEscape,
  });

  const arenaTelemetry = useMemo(
    () =>
      computeArenaTelemetry(
        effectivePacedReplay,
        playback.visibleEvents,
        playback.currentTimeMs,
      ),
    [effectivePacedReplay, playback.visibleEvents, playback.currentTimeMs],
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
      playback.pause();
      playback.seekTo(ev.offsetMs);
      setInspectedEventId(ev.id);
    },
    [playback],
  );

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
    setRenameDraft(customTitle ?? paced.replay.title);
    setIsRenaming(true);
  };

  const commitHeaderRename = () => {
    onRenameMatch(renameDraft);
    setIsRenaming(false);
  };

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col gap-2.5 overflow-hidden px-4 py-2.5">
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
            <div className="flex min-w-0 items-center gap-1.5">
              <h1 className="font-display truncate text-lg font-bold tracking-wide text-[#F8FAFC] uppercase">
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
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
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
      <div className="relative grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] gap-3 overflow-hidden lg:grid-cols-12 lg:grid-rows-1">
        {/* Zone 1: Left Map (Canvas 2D with mini-mascot + subagent dots) */}
        <div className="h-full min-h-0 overflow-hidden lg:col-span-3">
          <MinimapCanvas
            files={effectivePacedReplay.files}
            visibleEvents={playback.visibleEvents}
            currentTimeMs={playback.currentTimeMs}
            mascotId={effectivePacedReplay.mascotId}
            activeSubagents={arenaTelemetry.activeSubagents}
          />
        </div>

        {/* Zone 2: Center Live Arena */}
        <div className="h-full min-h-0 overflow-hidden lg:col-span-6">
          <StageViewport
            replay={effectivePacedReplay}
            currentTimeMs={playback.currentTimeMs}
            visibleEvents={playback.visibleEvents}
            activeEvent={playback.activeEvent}
            activeBanner={playback.activeBanner}
            shakeKey={playback.shakeKey}
            streamerMode={streamerMode}
          />
        </div>

        {/* Zone 3: Right Action Log */}
        <div className="h-full min-h-0 overflow-hidden lg:col-span-3">
          <Killfeed
            events={playback.visibleEvents}
            activeEventId={playback.activeEvent?.id}
            isPlaying={playback.isPlaying}
            onSelectEvent={(ms) => playback.seekTo(ms)}
            onInspectEvent={inspectEvent}
          />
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
        onTogglePlay={playback.togglePlay}
        onChangeSpeed={playback.setSpeed}
        onChangeTimelineMode={setTimelineMode}
        onToggleMute={playback.toggleMute}
        onSeek={playback.seekTo}
        onInspectEvent={inspectEvent}
        onRestart={playback.restart}
        onOpenExport={() => setShowExportModal(true)}
      />

      {showStatsModal && (
        <PostMatchStatsModal
          replay={effectivePacedReplay}
          onClose={() => setShowStatsModal(false)}
          onJumpToTurn={(offsetMs) => {
            playback.pause();
            playback.seekTo(offsetMs);
          }}
          onShareCard={() => {
            setShowStatsModal(false);
            onShareCard(effectivePacedReplay, customTitle);
          }}
        />
      )}

      {showExportModal && (
        <ExportClipModal
          replay={effectivePacedReplay}
          currentTimeMs={playback.currentTimeMs}
          streamerMode={streamerMode}
          timelineMode={timelineMode}
          realDurationMs={paced.realDurationMs}
          customTitle={customTitle}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </div>
  );
}
