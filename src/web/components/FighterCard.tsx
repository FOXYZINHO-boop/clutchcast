import { useEffect, useRef } from 'react';
import { Heart, Lock, Sparkles, Zap } from 'lucide-react';
import type { AgentMascotId, MatchReplay, ReasoningEffort } from '../../core/types.js';
import {
  drawMascotPortrait,
  getMascotPalette,
  type ArenaTelemetry,
  type MascotMood,
} from '../sprites/index.js';
import {
  formatExtraModelsBadge,
  resolveExactModel,
  resolveModelsUsed,
} from '../utils/displayHelpers.js';

interface MascotPortraitCanvasProps {
  mascotId: AgentMascotId;
  size?: number;
  mood?: MascotMood;
  className?: string;
}

/**
 * Crisp integer-scaled pixel art mascot portrait canvas (shared by FighterCard & MatchHistory).
 */
export function MascotPortraitCanvas({
  mascotId,
  size = 48,
  mood = 'neutral',
  className = '',
}: MascotPortraitCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const s = Math.max(24, Math.round(size));
    canvas.width = s;
    canvas.height = s;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, s, s);
    drawMascotPortrait(ctx, mascotId, 0, 0, s, mood);
  }, [mascotId, size, mood]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={`pixel-canvas shrink-0 ${className}`}
      aria-label={`${mascotId} mascot portrait`}
    />
  );
}

interface EffortVisualSpec {
  bars: number;
  label: string;
  barColor: string;
  textColor: string;
  glow: string;
  pulse: boolean;
}

function getEffortSpec(effort: ReasoningEffort): EffortVisualSpec {
  switch (effort) {
    case 'max':
      return {
        bars: 4,
        label: 'MAX',
        barColor: '#FF3B5C',
        textColor: 'text-[#FF3B5C]',
        glow: '0 0 10px rgba(255, 59, 92, 0.75)',
        pulse: true,
      };
    case 'high':
      return {
        bars: 3,
        label: 'HIGH',
        barColor: '#F59E0B',
        textColor: 'text-[#F59E0B]',
        glow: '0 0 8px rgba(245, 158, 11, 0.55)',
        pulse: false,
      };
    case 'medium':
      return {
        bars: 2,
        label: 'MEDIUM',
        barColor: '#10B981',
        textColor: 'text-[#10B981]',
        glow: '0 0 8px rgba(16, 185, 129, 0.45)',
        pulse: false,
      };
    case 'low':
    default:
      return {
        bars: 1,
        label: 'LOW',
        barColor: '#22D3EE',
        textColor: 'text-[#22D3EE]',
        glow: '0 0 6px rgba(34, 211, 238, 0.45)',
        pulse: false,
      };
  }
}

export interface FighterCardProps {
  replay: MatchReplay;
  telemetry: ArenaTelemetry;
  streamerMode: boolean;
  activeModel?: string;
}

export function FighterCard({ replay, telemetry, streamerMode, activeModel }: FighterCardProps) {
  const palette = getMascotPalette(replay.mascotId);
  const effortSpec = getEffortSpec(telemetry.effort);
  const health = Math.max(0, Math.min(100, Math.round(telemetry.health)));
  const exactModel = activeModel?.trim() || resolveExactModel(replay);
  const modelsUsed = resolveModelsUsed(replay);
  const extraModels = formatExtraModelsBadge(modelsUsed);

  const isCriticalHealth = health <= 32;
  const isAmberHealth = health > 32 && health <= 65;
  const isRecoveringWin =
    telemetry.mascotState === 'TEST_PASS' ||
    telemetry.mascotState === 'BIG_BUILD_WIN' ||
    telemetry.mascotState === 'CLUTCH' ||
    telemetry.mascotState === 'ONE_SHOT';

  const healthColor = isCriticalHealth ? '#FF3B5C' : isAmberHealth ? '#F59E0B' : '#10B981';
  const healthTextClass = isCriticalHealth
    ? 'text-[#FF3B5C]'
    : isAmberHealth
      ? 'text-[#F59E0B]'
      : 'text-[#10B981]';

  return (
    <div className="fighter-card relative border-b border-[#222B3C] bg-[#0D121D]/95 px-3.5 py-2.5">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
        <div className="fighter-meters grid min-w-0 flex-1 grid-cols-2 items-center gap-2 sm:grid-cols-12 sm:gap-3">
          {/* Left Block: Crisp Pixel Portrait + Clean Model Name + Agent Tag */}
          <div className="col-span-2 flex min-w-0 items-center gap-2.5 sm:col-span-5">
            <MascotPortraitCanvas
              mascotId={replay.mascotId}
              size={46}
              mood={telemetry.mood}
              className="border border-[#222B3C]"
            />
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <div
                  title={exactModel}
                  className="font-mono-tech line-clamp-2 break-all text-[11px] leading-tight font-bold tracking-wide text-[#F8FAFC] sm:text-sm"
                >
                  {exactModel}
                </div>
                {extraModels && (
                  <span
                    title={extraModels.tooltip}
                    className="font-mono-tech shrink-0 border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-1 py-0 text-[9px] font-semibold text-[#00F0FF]"
                  >
                    {extraModels.label}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <span
                  className="font-mono-tech inline-flex items-center border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                  style={{
                    borderColor: `${palette.glow}66`,
                    backgroundColor: `${palette.glow}18`,
                    color: palette.accentBright,
                  }}
                >
                  {replay.agentLabel}
                </span>
                {telemetry.activeSubagents.length > 0 && (
                  <span className="font-mono-tech border border-[#A78BFA]/50 bg-[#A78BFA]/15 px-1.5 py-0.5 text-[9px] font-semibold text-[#C4B5FD] uppercase">
                    +{telemetry.activeSubagents.length} HELPER
                    {telemetry.activeSubagents.length > 1 ? 'S' : ''}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Middle Block: 4-Bar EFFORT Visual Meter */}
          <div className="flex flex-col justify-center sm:col-span-3">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-display text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                EFFORT
              </span>
              <span
                className={`font-display inline-flex items-center gap-0.5 text-[10px] font-bold tracking-wider uppercase ${effortSpec.textColor}`}
              >
                {telemetry.effort === 'max' && (
                  <Sparkles className="h-3 w-3 animate-pulse text-[#F472B6]" />
                )}
                {telemetry.effort === 'high' && <Zap className="h-2.5 w-2.5 text-[#F59E0B]" />}
                {effortSpec.label}
              </span>
            </div>
            <div
              className="grid grid-cols-4 gap-1"
              role="meter"
              aria-label="Reasoning effort"
              aria-valuemin={1}
              aria-valuemax={4}
              aria-valuenow={effortSpec.bars}
            >
              {[1, 2, 3, 4].map((step) => {
                const active = step <= effortSpec.bars;
                const isMaxBar = telemetry.effort === 'max';
                const barBg = active
                  ? isMaxBar && step === 4
                    ? '#F43F5E'
                    : effortSpec.barColor
                  : '#1B2333';
                return (
                  <div
                    key={step}
                    className={`h-2.5 border transition-all duration-200 ${
                      active && effortSpec.pulse ? 'animate-effort-max' : ''
                    }`}
                    style={{
                      backgroundColor: barBg,
                      borderColor: active ? barBg : '#26324A',
                      boxShadow: active ? effortSpec.glow : 'none',
                    }}
                  />
                );
              })}
            </div>
          </div>

          {/* Right Block: Live HEALTH Bar */}
          <div className="flex flex-col justify-center sm:col-span-4">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-display inline-flex items-center gap-1 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                <Heart
                  className={`h-3 w-3 ${isCriticalHealth ? 'animate-pulse text-[#FF3B5C]' : ''}`}
                  style={{ color: healthColor }}
                />
                HEALTH
              </span>
              <span className={`font-display text-[11px] font-bold ${healthTextClass}`}>
                {health}%
              </span>
            </div>
            <div
              className={`relative h-2.5 w-full overflow-hidden border border-[#26324A] bg-[#141B29] ${
                isRecoveringWin ? 'shadow-[0_0_12px_rgba(16,185,129,0.55)]' : ''
              }`}
              role="progressbar"
              aria-label="Agent health"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={health}
            >
              <div
                className={`h-full transition-all duration-300 ${
                  isCriticalHealth ? 'animate-health-danger' : ''
                }`}
                style={{
                  width: `${health}%`,
                  backgroundColor: healthColor,
                  boxShadow: isRecoveringWin
                    ? '0 0 14px rgba(16,185,129,0.85)'
                    : !isCriticalHealth && !isAmberHealth
                      ? '0 0 8px rgba(16,185,129,0.35)'
                      : undefined,
                }}
              />
            </div>
          </div>
        </div>

        {/* Discrete corner PRIVATE lock badge in dedicated flex slot (never overlaps HEALTH) */}
        {streamerMode && (
          <div
            title="Streamer Mode ON — private paths, URLs, and code are masked"
            className="hidden shrink-0 items-center gap-1 self-end sm:inline-flex border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-[#00F0FF] uppercase sm:self-start"
          >
            <Lock className="h-2.5 w-2.5" />
            PRIVATE
          </div>
        )}
      </div>
    </div>
  );
}
