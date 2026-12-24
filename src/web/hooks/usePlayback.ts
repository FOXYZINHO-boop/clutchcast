import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  formatHighlightLabel,
  type AgentEvent,
  type HighlightBadgeType,
  type MatchReplay,
} from '../../core/index.js';
import { sfxEngine } from '../audio/sfx.js';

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
): PlaybackState {
  const [currentTimeMs, setCurrentTimeMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<PlaybackSpeed>(2);
  const [muted, setMuted] = useState<boolean>(false);
  const [activeBanner, setActiveBanner] = useState<ActiveBanner | null>(null);
  const [shakeKey, setShakeKey] = useState<number>(0);

  const lastTriggeredIndexRef = useRef<number>(-1);
  const bannerTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number | null>(null);
  const shortcutsRef = useRef<PlaybackShortcutHandlers | undefined>(shortcuts);
  shortcutsRef.current = shortcuts;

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
  useEffect(() => {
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
    if (!isPlaying) {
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
  }, [isPlaying, speed, replay.durationMs]);

  const visibleEvents = useMemo(() => {
    return replay.events.filter((e) => e.offsetMs <= currentTimeMs);
  }, [replay.events, currentTimeMs]);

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

    if (!isPlaying) return;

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
    if (currentTimeMs >= replay.durationMs) {
      lastTriggeredIndexRef.current = -1;
      setCurrentTimeMs(0);
    }
    setIsPlaying(true);
  }, [currentTimeMs, replay.durationMs]);

  const pause = useCallback(() => {
    setIsPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    sfxEngine.unlock();
    setIsPlaying((prev) => {
      if (!prev && currentTimeMs >= replay.durationMs) {
        lastTriggeredIndexRef.current = -1;
        setCurrentTimeMs(0);
      }
      return !prev;
    });
  }, [currentTimeMs, replay.durationMs]);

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
      let idx = -1;
      for (let i = 0; i < replay.events.length; i += 1) {
        if ((replay.events[i]?.offsetMs ?? Infinity) <= clamped) {
          idx = i;
        } else {
          break;
        }
      }
      lastTriggeredIndexRef.current = idx;
      setCurrentTimeMs(clamped);
    },
    [replay.durationMs, replay.events],
  );

  const stepEvent = useCallback(
    (delta: -1 | 1) => {
      if (replay.events.length === 0) return;
      let currentIdx = -1;
      for (let i = 0; i < replay.events.length; i += 1) {
        if ((replay.events[i]?.offsetMs ?? Infinity) <= currentTimeMs) {
          currentIdx = i;
        } else {
          break;
        }
      }
      const nextIdx = Math.max(0, Math.min(replay.events.length - 1, currentIdx + delta));
      const targetEv = replay.events[nextIdx];
      if (!targetEv) return;
      setIsPlaying(false);
      lastTriggeredIndexRef.current = nextIdx;
      setCurrentTimeMs(targetEv.offsetMs);
    },
    [currentTimeMs, replay.events],
  );

  const restart = useCallback(() => {
    sfxEngine.unlock();
    lastTriggeredIndexRef.current = -1;
    setCurrentTimeMs(0);
    setIsPlaying(true);
  }, []);

  // Player Keyboard Shortcuts (Space, ArrowLeft/ArrowRight, M, H, S, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (shortcutsRef.current?.onEscape) {
          shortcutsRef.current.onEscape();
        }
        return;
      }

      if (isEditableTarget(e.target)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepEvent(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepEvent(1);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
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

  const isAtEnd = replay.durationMs > 0 && currentTimeMs >= replay.durationMs;

  return {
    currentTimeMs,
    isPlaying,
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
