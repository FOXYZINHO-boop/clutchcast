import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import type { AgentEvent, MatchReplay } from '../../core/types.js';
import type { ActiveBanner } from '../hooks/usePlayback.js';
import { computeArenaTelemetry, eventTypeDisplayTone, renderArenaFrame } from '../sprites/index.js';
import { resolveActiveModel } from '../utils/displayHelpers.js';
import { FighterCard } from './FighterCard.js';

/**
 * Isolated modular Center Stage: LIVE ARENA.
 * Embeds the FighterCard above the full-bleed 60 FPS Pixel Art Canvas renderer.
 */
export interface StageViewportProps {
  replay: MatchReplay;
  currentTimeMs: number;
  visibleEvents: AgentEvent[];
  activeEvent: AgentEvent | null;
  activeBanner: ActiveBanner | null;
  shakeKey: number;
  streamerMode: boolean;
  compact?: boolean;
}

function bannerStyle(tone: ActiveBanner['tone']): { bg: string; border: string; accent: string } {
  switch (tone) {
    case 'emerald':
      return {
        bg: 'bg-[#0B0E14]/94',
        border: 'border-[#10B981]',
        accent: 'text-[#10B981]',
      };
    case 'crimson':
      return {
        bg: 'bg-[#0B0E14]/94',
        border: 'border-[#FF3B5C]',
        accent: 'text-[#FF3B5C]',
      };
    case 'amber':
      return {
        bg: 'bg-[#0B0E14]/94',
        border: 'border-[#F59E0B]',
        accent: 'text-[#F59E0B]',
      };
    default:
      return {
        bg: 'bg-[#0B0E14]/94',
        border: 'border-[#00F0FF]',
        accent: 'text-[#00F0FF]',
      };
  }
}

export function StageViewport({
  replay,
  currentTimeMs,
  visibleEvents,
  activeEvent,
  activeBanner,
  shakeKey,
  streamerMode,
  compact = false,
}: StageViewportProps) {
  const [showDetails, setShowDetails] = useState(false);
  const [isShaking, setIsShaking] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Trigger subtle 3px screen shake cleanly without remounting the 60 FPS canvas
  useEffect(() => {
    if (shakeKey <= 0) return;
    setIsShaking(false);
    const raf = window.requestAnimationFrame(() => setIsShaking(true));
    const timer = window.setTimeout(() => setIsShaking(false), 380);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [shakeKey]);

  const telemetry = useMemo(
    () => (compact ? null : computeArenaTelemetry(replay, visibleEvents, currentTimeMs)),
    [compact, replay, visibleEvents, currentTimeMs],
  );
  const activeModel = useMemo(
    () => resolveActiveModel(replay, visibleEvents),
    [replay, visibleEvents],
  );

  const stateRef = useRef({
    replay,
    visibleEvents,
    currentTimeMs,
    streamerMode,
  });
  stateRef.current = { replay, visibleEvents, currentTimeMs, streamerMode };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const view = canvas?.ownerDocument.defaultView;
    if (!canvas || !container || !view) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = 640;
    let height = 360;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(200, Math.floor(rect.width));
      height = Math.max(140, Math.floor(rect.height));
      const dpr = Math.min(2, view.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
    };

    resize();
    const observer = new view.ResizeObserver(resize);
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
        compact,
      });
      rafId = view.requestAnimationFrame(draw);
    };

    rafId = view.requestAnimationFrame(draw);
    return () => {
      view.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [compact]);

  const accent = activeEvent ? eventTypeDisplayTone(activeEvent.type) : '#00F0FF';

  return (
    <section
      className={`chamfer-panel relative flex h-full min-h-0 flex-col overflow-hidden bg-[#090D16] ${
        isShaking ? 'animate-tactical-shake' : ''
      }`}
    >
      {/* Clean LIVE ARENA Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-[#222B3C] bg-[#121722]/95 px-4 py-2">
        <div className="flex items-center gap-2.5">
          <span
            className="h-2.5 w-2.5 animate-pulse"
            style={{ backgroundColor: accent, boxShadow: `0 0 8px ${accent}` }}
          />
          <h2 className="font-display text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
            LIVE ARENA
          </h2>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-[#8B9BB4]">
          {activeEvent && (
            <span className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-2 py-0.5 text-[#8B9BB4]">
              ROUND {String(activeEvent.turn).padStart(2, '0')}
            </span>
          )}
        </div>
      </header>

      {/* Fighter Card at the top of LIVE ARENA */}
      {telemetry && (
        <div className="shrink-0">
          <FighterCard
            replay={replay}
            telemetry={telemetry}
            streamerMode={streamerMode}
            activeModel={activeModel}
          />
        </div>
      )}

      {/* Full-bleed 60 FPS Pixel Art Arena Canvas */}
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden bg-[#090D16]">
        <canvas ref={canvasRef} className="pixel-canvas absolute inset-0 block h-full w-full" />

        {/* Optional Collapsed "Details" Toggle at Bottom-Right Corner (collapsed by default) */}
        {!compact && (
          <div className="absolute right-2.5 bottom-2.5 z-10 flex flex-col items-end">
            <button
              type="button"
              onClick={() => setShowDetails((prev) => !prev)}
              aria-expanded={showDetails}
              className="chamfer-sm font-display inline-flex items-center gap-1 border border-[#222B3C] bg-[#0B0E14]/90 px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase backdrop-blur-xs transition-colors hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
            >
              <Info className="h-3 w-3 text-[#00F0FF]" />
              Details
              {showDetails ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronUp className="h-3 w-3" />
              )}
            </button>
          </div>
        )}

        {/* Expandable Technical Details Drawer (hidden by default so Arena stays clean) */}
        {!compact && showDetails && activeEvent && (
          <div className="absolute right-2.5 bottom-11 left-2.5 z-10 max-h-40 overflow-y-auto border border-[#222B3C] bg-[#0B0E14]/95 p-3 text-[11px] shadow-2xl backdrop-blur-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#222B3C] pb-1.5">
              <span className="font-display font-bold tracking-wider text-[#00F0FF] uppercase">
                {activeEvent.summary}
              </span>
              {activeEvent.filePath && (
                <span className="font-mono-tech text-[10px] text-[#8B9BB4]">
                  {activeEvent.filePath}
                </span>
              )}
            </div>

            {activeEvent.command && (
              <div className="font-mono-tech mt-2 border border-[#222B3C] bg-[#121722] px-2.5 py-1.5 text-[11px] text-[#F8FAFC]">
                <span className="mr-1.5 text-[#00F0FF]">$</span>
                {activeEvent.command}
              </div>
            )}

            {activeEvent.diff && (
              <div className="font-mono-tech mt-2 flex items-center gap-2 text-[11px]">
                <span className="text-[#10B981]">+{activeEvent.diff.added}</span>
                <span className="text-[#FF3B5C]">-{activeEvent.diff.removed}</span>
                {activeEvent.diff.snippet && (
                  <span className="truncate text-[#8B9BB4]">
                    {activeEvent.diff.snippet.split('\n')[0]}
                  </span>
                )}
              </div>
            )}

            {activeEvent.detail && !(streamerMode && activeEvent.type === 'USER_PROMPT') && (
              <p className="font-mono-tech mt-2 text-[11px] leading-relaxed text-[#8B9BB4]">
                {activeEvent.detail}
              </p>
            )}

            {activeEvent.rawError && !streamerMode && (
              <pre className="font-mono-tech mt-2 overflow-x-auto border border-[#FF3B5C]/40 bg-[#FF3B5C]/10 p-2 text-[10px] text-[#FCA5A5]">
                {activeEvent.rawError}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* Diagonal Esports Highlight Banner (~1.5s sweep, non-blocking, zero word duplication) */}
      {activeBanner && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-hidden">
          <div
            key={activeBanner.id}
            className={`animate-banner-sweep w-[112%] border-y-2 py-3.5 text-center shadow-2xl ${bannerStyle(activeBanner.tone).bg} ${bannerStyle(activeBanner.tone).border}`}
          >
            <div className="skew-x-12 px-6">
              <div className="font-display text-[10px] font-bold tracking-[0.35em] text-[#8B9BB4] uppercase">
                {activeBanner.eyebrow}
              </div>
              <div
                className={`font-display mt-0.5 text-2xl font-bold tracking-widest uppercase sm:text-3xl ${bannerStyle(activeBanner.tone).accent}`}
              >
                {activeBanner.label}
              </div>
              {activeBanner.sublabel && (
                <div className="font-mono-tech mt-1 text-xs text-[#F8FAFC]">
                  {activeBanner.sublabel}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
