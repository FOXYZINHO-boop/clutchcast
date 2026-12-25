import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  formatHighlightLabel,
  type AgentEvent,
  type HighlightBadgeType,
  type MatchReplay,
} from '../../core/index.js';
import { sfxEngine } from '../audio/sfx.js';
import {
  eventIndexAt,
  liveEdgeOffset,
  remapReplayOffset,
  type ReplayJump,
} from '../utils/playerNavigation.js';

export type PlaybackSpeed = 1 | 2 | 4 | 8;

export interface ActiveBanner {
  id: string;
  eyebrow: string;
  label: string;
  sublabel: string;
  tone: 'cyan' | 'emerald' | 'crimson' | 'amber';
}

export interface PlaybackShortcutHandlers {
  onToggleHighlights?: () => void;
  onToggleStats?: () => void;
  onEscape?: () => void;
  onJump?: (kind: ReplayJump) => void;
  onSetTrim?: (edge: 'in' | 'out') => void;
  onPlayPause?: () => void;
  onManualStep?: () => void;
  disabled?: boolean;
}

export interface PlaybackState {
  currentTimeMs: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  muted: boolean;
  visibleEvents: AgentEvent[];
  activeEvent: AgentEvent | null;
  liveCostUsd: number;
  liveTokens: number;
  liveTurn: number;
  activeBanner: ActiveBanner | null;
  shakeKey: number;
  isAtEnd: boolean;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setSpeed: (speed: PlaybackSpeed) => void;
  toggleMute: () => void;
  seekTo: (offsetMs: number) => void;
  stepEvent: (delta: -1 | 1) => void;
  restart: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(el.closest('[contenteditable="true"]'));
}

function bannerToneForBadge(badge: HighlightBadgeType): ActiveBanner['tone'] {
  switch (badge) {
    case 'ONE-SHOT':
    case 'CLUTCH':
      return 'emerald';
    case 'TOKEN BURN':
      return 'crimson';
    case 'LOOP DETECTED':
      return 'amber';
  }
}

function cleanBannerSublabel(label: string, raw?: string): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/^HIGHLIGHT\s*\/\/\s*/i, '')
    .replace(/\bTS\d{3,5}\b.*$/i, '')
    .trim();
  if (!cleaned) return '';
  const normLabel = label.replace(/[!?.]/g, '').trim().toUpperCase();
  const normSub = cleaned.replace(/[!?.]/g, '').trim().toUpperCase();
  if (normSub === normLabel) return '';
  return cleaned.length > 72 ? `${cleaned.slice(0, 69)}…` : cleaned;
}

function defaultSublabelForBadge(badge: HighlightBadgeType): string {
  switch (badge) {
    case 'CLUTCH':
      return 'Comeback recovery from the brink';
    case 'ONE-SHOT':
      return 'Clean pass with zero errors';
    case 'TOKEN BURN':
      return 'Heavy spend spike detected';
    case 'LOOP DETECTED':
      return 'Stuck retrying the same spot';
  }
}

export function usePlayback(
  replay: MatchReplay,
  timelineMode = 'full',
  shortcuts?: PlaybackShortcutHandlers,
  options: { defaultSpeed?: PlaybackSpeed; followLive?: boolean } = {},
): PlaybackState {
  const { defaultSpeed = 2, followLive = false } = options;
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<PlaybackSpeed>(defaultSpeed);
  const [muted, setMuted] = useState(() => sfxEngine.isMuted());
  const [activeBanner, setActiveBanner] = useState<ActiveBanner | null>(null);
  const [shakeKey, setShakeKey] = useState<number>(0);

  const lastTriggeredIndexRef = useRef<number>(-1);
  const bannerTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const shortcutsRef = useRef<PlaybackShortcutHandlers | undefined>(shortcuts);
  shortcutsRef.current = shortcuts;
  const previousTimelineRef = useRef({ id: replay.id, mode: timelineMode, events: replay.events });
  const liveOffsetMs = useMemo(() => liveEdgeOffset(replay.events), [replay.events]);
  const playheadMs = followLive ? liveOffsetMs : currentTimeMs;

  const triggerBanner = useCallback((banner: ActiveBanner) => {
    setActiveBanner(banner);
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
    }
    bannerTimerRef.current = window.setTimeout(() => {
      setActiveBanner(null);
      bannerTimerRef.current = null;
    }, 1550);
  }, []);

  // Reset timeline cleanly when switching to a different replay ID or timeline mode
  useLayoutEffect(() => {
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setCurrentTimeMs(0);
    setIsPlaying(true);
    setActiveBanner(null);
    lastTriggeredIndexRef.current = -1;
    lastFrameRef.current = null;
  }, [replay.id, timelineMode]);

  useLayoutEffect(() => {
    const previous = previousTimelineRef.current;
    previousTimelineRef.current = { id: replay.id, mode: timelineMode, events: replay.events };
    if (followLive) {
      setCurrentTimeMs(liveOffsetMs);
      setIsPlaying(false);
      lastTriggeredIndexRef.current = eventIndexAt(replay.events, liveOffsetMs);
    } else if (
      previous.id === replay.id &&
      previous.mode === timelineMode &&
      previous.events !== replay.events
    ) {
      setCurrentTimeMs((offsetMs) =>
        remapReplayOffset(previous.events, replay.events, offsetMs, replay.durationMs),
      );
    }
  }, [replay.id, replay.events, replay.durationMs, timelineMode, followLive, liveOffsetMs]);

  // Cleanup banner timer on unmount
  useEffect(() => {
    return () => {
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, []);

  useEffect(() => () => sfxEngine.release(), [replay.id]);

  // 60 FPS requestAnimationFrame playback loop
  useEffect(() => {
    if (!isPlaying || followLive) {
      lastFrameRef.current = null;
      return;
    }

    const tick = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const deltaMs = Math.min(100, now - lastFrameRef.current);
      lastFrameRef.current = now;

      setCurrentTimeMs((prev) => {
        const next = prev + deltaMs * speed;
        if (next >= replay.durationMs) {
          setIsPlaying(false);
          return replay.durationMs;
        }
        return next;
      });

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      lastFrameRef.current = null;
    };
  }, [isPlaying, speed, replay.durationMs, followLive]);

  const activeIndex = eventIndexAt(replay.events, playheadMs);
  const visibleEvents = useMemo(() => {
    return replay.events.slice(0, activeIndex + 1);
  }, [replay.events, activeIndex]);

  const activeEvent =
    visibleEvents.length > 0 ? (visibleEvents[visibleEvents.length - 1] ?? null) : null;

  // Fire SFX, diagonal highlight banners, and screen shake as playback crosses event boundaries
  useEffect(() => {
    const newIndex = visibleEvents.length - 1;
    if (newIndex <= lastTriggeredIndexRef.current) {
      return;
    }

    const startIdx = Math.max(0, lastTriggeredIndexRef.current + 1);
    const newlyCrossed = visibleEvents.slice(startIdx, newIndex + 1);
    lastTriggeredIndexRef.current = newIndex;

    if (!isPlaying || followLive) return;

    for (const ev of newlyCrossed) {
      sfxEngine.playForEvent(ev.type, ev.highlight);

      if (
        ev.type === 'TEST_FAIL' ||
        ev.type === 'ERROR' ||
        ev.type === 'PANIC_DELETE' ||
        ev.type === 'OVERHEAT' ||
        ev.highlight === 'TOKEN BURN'
      ) {
        setShakeKey((k) => k + 1);
      }

      if (ev.type === 'HIGHLIGHT' && ev.highlight) {
        const label = formatHighlightLabel(ev.highlight);
        const sublabel =
          cleanBannerSublabel(label, ev.detail ?? ev.summary) ||
          defaultSublabelForBadge(ev.highlight);
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'CLUTCHCAST',
          label,
          sublabel,
          tone: bannerToneForBadge(ev.highlight),
        });
      } else if (ev.type === 'BIG_BUILD_WIN') {
        const label = 'BIG BUILD!';
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'CLUTCHCAST',
          label,
          sublabel: cleanBannerSublabel(label, ev.detail) || 'Major multi-file build passed',
          tone: 'emerald',
        });
      } else if (ev.type === 'PANIC_DELETE') {
        const label = 'PANIC ROLLBACK!';
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'ALERT',
          label,
          sublabel: cleanBannerSublabel(label, ev.detail) || 'Emergency rollback after errors',
          tone: 'crimson',
        });
      } else if (ev.type === 'OVERHEAT') {
        const label = 'OVERHEATING!';
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'WARNING',
          label,
          sublabel: cleanBannerSublabel(label, ev.detail) || 'Max reasoning load under pressure',
          tone: 'amber',
        });
      } else if (ev.type === 'SUBAGENT_SPAWN') {
        const role = (ev.subagentRole ?? 'HELPER').toUpperCase();
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'BACKUP',
          label: 'HELPER DEPLOYED!',
          sublabel: `${role} agent joined the arena`,
          tone: 'cyan',
        });
      } else if (ev.type === 'USER_PROMPT' && (ev.isFollowUp || (ev.promptIndex ?? 0) >= 2)) {
        const promptNum = ev.promptIndex ?? 2;
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'NEW PROMPT',
          label: `FOLLOW-UP #${promptNum}`,
          sublabel: 'Next round incoming',
          tone: 'cyan',
        });
      } else if (ev.type === 'SESSION_END') {
        const endLabel =
          replay.outcome === 'VICTORY'
            ? 'VICTORY!'
            : replay.outcome === 'DEFEAT'
              ? 'DEFEAT'
              : 'MATCH STOPPED';
        triggerBanner({
          id: `${ev.id}-${Date.now()}`,
          eyebrow: 'FINAL RESULT',
          label: endLabel,
          sublabel: `${replay.stats.turns} rounds • $${replay.stats.totalCostUsd.toFixed(2)}`,
          tone:
            replay.outcome === 'VICTORY'
              ? 'emerald'
              : replay.outcome === 'DEFEAT'
                ? 'crimson'
                : 'amber',
        });
      }
    }
  }, [
    visibleEvents,
    isPlaying,
    followLive,
    replay.outcome,
    replay.stats.totalCostUsd,
    replay.stats.turns,
    triggerBanner,
  ]);

  const liveMetrics = useMemo(() => {
    let cost = 0;
    let tokens = 0;
    let turn = 1;
    for (const ev of visibleEvents) {
      if (ev.cumulativeCostUsd !== undefined) cost = ev.cumulativeCostUsd;
      if (ev.cumulativeTokens !== undefined) tokens = ev.cumulativeTokens;
      if (ev.turn > turn) turn = ev.turn;
    }
    return { cost, tokens, turn };
  }, [visibleEvents]);

  const play = useCallback(() => {
    sfxEngine.unlock();
    if (playheadMs >= replay.durationMs) {
      lastTriggeredIndexRef.current = -1;
      setCurrentTimeMs(0);
    }
    setIsPlaying(true);
  }, [playheadMs, replay.durationMs]);

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    sfxEngine.unlock();
    setIsPlaying((prev) => {
      if (!prev && playheadMs >= replay.durationMs) {
        lastTriggeredIndexRef.current = -1;
        setCurrentTimeMs(0);
      }
      return !prev;
    });
  }, [playheadMs, replay.durationMs]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      sfxEngine.setMuted(next);
      return next;
    });
  }, []);

  const seekTo = useCallback(
    (offsetMs: number) => {
      const clamped = Math.max(0, Math.min(replay.durationMs, offsetMs));
      lastTriggeredIndexRef.current = eventIndexAt(replay.events, clamped);
      setCurrentTimeMs(clamped);
    },
    [replay.durationMs, replay.events],
  );

  const stepEvent = useCallback(
    (delta: -1 | 1) => {
      if (replay.events.length === 0) return;
      const nextIdx = Math.max(0, Math.min(replay.events.length - 1, activeIndex + delta));
      const targetEv = replay.events[nextIdx];
      if (!targetEv) return;
      setIsPlaying(false);
      lastTriggeredIndexRef.current = nextIdx;
      setCurrentTimeMs(targetEv.offsetMs);
    },
    [activeIndex, replay.events],
  );

  const restart = useCallback(() => {
    sfxEngine.unlock();
    lastTriggeredIndexRef.current = -1;
    setCurrentTimeMs(0);
    setIsPlaying(true);
  }, []);

  // Keep transport shortcuts out of text inputs and open dialogs.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (shortcutsRef.current?.onEscape) {
          shortcutsRef.current.onEscape();
        }
        return;
      }

      const handlers = shortcutsRef.current;
      if (handlers?.disabled || isEditableTarget(e.target)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        (handlers?.onPlayPause ?? togglePlay)();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlers?.onManualStep?.();
        stepEvent(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handlers?.onManualStep?.();
        stepEvent(1);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
      } else if (
        e.key === 'e' ||
        e.key === 'E' ||
        e.key === 'c' ||
        e.key === 'C' ||
        e.key === 'u' ||
        e.key === 'U' ||
        e.key === 'p' ||
        e.key === 'P'
      ) {
        if (handlers?.onJump) {
          const key = e.key.toLowerCase();
          e.preventDefault();
          handlers.onJump(
            key === 'e' ? 'error' : key === 'c' ? 'clutch' : key === 'p' ? 'prompt' : 'subagent',
          );
        }
      } else if (e.key === '[' || e.key === ']') {
        if (handlers?.onSetTrim) {
          e.preventDefault();
          handlers.onSetTrim(e.key === '[' ? 'in' : 'out');
        }
      } else if (e.key === 'h' || e.key === 'H') {
        if (shortcutsRef.current?.onToggleHighlights) {
          e.preventDefault();
          shortcutsRef.current.onToggleHighlights();
        }
      } else if (e.key === 's' || e.key === 'S') {
        if (shortcutsRef.current?.onToggleStats) {
          e.preventDefault();
          shortcutsRef.current.onToggleStats();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, stepEvent, toggleMute]);

  const isAtEnd = !followLive && replay.durationMs > 0 && playheadMs >= replay.durationMs;

  return {
    currentTimeMs: playheadMs,
    isPlaying: followLive || isPlaying,
    speed,
    muted,
    visibleEvents,
    activeEvent,
    liveCostUsd: liveMetrics.cost,
    liveTokens: liveMetrics.tokens,
    liveTurn: liveMetrics.turn,
    activeBanner,
    shakeKey,
    isAtEnd,
    play,
    pause,
    togglePlay,
    setSpeed,
    toggleMute,
    seekTo,
    stepEvent,
    restart,
  };
}
