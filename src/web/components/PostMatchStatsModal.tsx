import { useMemo } from 'react';
import {
  BarChart3,
  Coins,
  Cpu,
  FileCode2,
  Flame,
  Globe,
  MessageSquare,
  Plug,
  Share2,
  ShieldCheck,
  Terminal,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  computePostMatchStats,
  type MatchReplay,
  type ReasoningEffort,
  type ToolRankItem,
} from '../../core/index.js';
import { resolveExactModel, resolveModelsUsed } from '../utils/displayHelpers.js';
import { OneShotPromptBadge, OutcomeBadge } from './BadgePill.js';

interface PostMatchStatsModalProps {
  replay: MatchReplay;
  onClose: () => void;
  onJumpToTurn: (offsetMs: number) => void;
  onShareCard?: () => void;
}

function effortColorClass(effort: ReasoningEffort): string {
  switch (effort) {
    case 'max':
      return 'text-[#FF3B5C]';
    case 'high':
      return 'text-[#F59E0B]';
    case 'medium':
      return 'text-[#10B981]';
    case 'low':
    default:
      return 'text-[#22D3EE]';
  }
}

function toolIcon(kind: ToolRankItem['kind']) {
  switch (kind) {
    case 'mcp':
      return <Plug className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />;
    case 'web':
      return <Globe className="h-3.5 w-3.5 shrink-0 text-[#00F0FF]" />;
    case 'subagent':
      return <Users className="h-3.5 w-3.5 shrink-0 text-[#C084FC]" />;
    case 'command':
    default:
      return <Terminal className="h-3.5 w-3.5 shrink-0 text-[#8B9BB4]" />;
  }
}

export function PostMatchStatsModal({
  replay,
  onClose,
  onJumpToTurn,
  onShareCard,
}: PostMatchStatsModalProps) {
  const stats = useMemo(() => computePostMatchStats(replay), [replay]);
  const primaryModel = resolveExactModel(replay);
  const modelsUsed = useMemo(() => resolveModelsUsed(replay), [replay]);
  const maxHotspotTouches = Math.max(1, stats.hotspots[0]?.touches ?? 1);
  const maxToolCount = Math.max(1, stats.topTools[0]?.count ?? 1);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Post-Match Stats"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
    >
      <div className="chamfer-panel flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden border-[#00F0FF]/45 bg-[#0D121D] shadow-2xl">
        {/* Header */}
        <header className="flex shrink-0 items-center justify-between border-b border-[#222B3C] bg-[#121722] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <BarChart3 className="h-4 w-4 text-[#00F0FF]" />
            <h2 className="font-display text-base font-bold tracking-widest text-[#F8FAFC] uppercase">
              POST-MATCH STATS
            </h2>
            <OutcomeBadge outcome={replay.outcome} />
            {stats.isOneShotPrompt && <OneShotPromptBadge />}
            <span
              title={primaryModel}
              className="font-mono-tech hidden max-w-[240px] truncate text-xs text-[#8B9BB4] sm:inline"
            >
              {primaryModel} • {replay.agentLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Post-Match Stats"
            className="border border-[#222B3C] bg-[#0B0E14] p-1.5 text-[#8B9BB4] transition-colors hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Scrollable Scoreboard Content */}
        <div className="action-log-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {/* 1. Efficiency Scoreboard Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                <MessageSquare className="h-3.5 w-3.5 text-[#00F0FF]" />
                PROMPTS
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="font-display text-2xl font-bold text-[#F8FAFC]">
                  {stats.totalPrompts}
                </span>
                {stats.isOneShotPrompt && <OneShotPromptBadge compact />}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">
                {stats.totalPrompts === 1 ? 'Single prompt' : 'Human prompts'}
              </div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                <Users className="h-3.5 w-3.5 text-[#C084FC]" />
                SUBAGENTS
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#F8FAFC]">
                {stats.subagentsSummoned}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">Helpers summoned</div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                <ShieldCheck className="h-3.5 w-3.5 text-[#10B981]" />
                RECOVERIES
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#10B981]">
                {stats.errorsRecovered}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">Errors overcome</div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                <Zap className="h-3.5 w-3.5 text-[#F59E0B]" />
                PEAK EFFORT
              </div>
              <div
                className={`font-display mt-1 text-2xl font-bold uppercase ${effortColorClass(stats.peakEffort)}`}
              >
                {stats.peakEffort}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">Highest gear hit</div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
                <Coins className="h-3.5 w-3.5 text-[#F59E0B]" />
                TOTAL COST
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#F59E0B]">
                ${stats.totalCostUsd.toFixed(2)}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">
                {stats.totalTokens.toLocaleString('en-US')} tokens
              </div>
            </div>
          </div>

          {/* Models Used Strip */}
          <div className="flex flex-wrap items-center gap-2 border border-[#222B3C] bg-[#0B0E14] px-3.5 py-2">
            <span className="font-display inline-flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
              <Cpu className="h-3.5 w-3.5 text-[#00F0FF]" />
              MODELS USED ({modelsUsed.length})
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {modelsUsed.map((modelId) => (
                <span
                  key={modelId}
                  title={modelId}
                  className="font-mono-tech max-w-[220px] truncate border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#E0F2FE]"
                >
                  {modelId}
                </span>
              ))}
            </div>
          </div>

          {/* Clickable Most Expensive Turn Callout */}
          {stats.mostExpensiveTurn && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[#FF3B5C]/45 bg-[#FF3B5C]/10 px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <Flame className="h-4 w-4 shrink-0 text-[#FF3B5C]" />
                <div>
                  <div className="font-display text-[10px] font-bold tracking-widest text-[#FCA5A5] uppercase">
                    MOST EXPENSIVE TURN
                  </div>
                  <div className="font-mono-tech text-xs text-[#F8FAFC]">
                    Round {String(stats.mostExpensiveTurn.turn).padStart(2, '0')} •{' '}
                    <span className="font-bold text-[#FF3B5C]">
                      ${stats.mostExpensiveTurn.costUsd.toFixed(2)}
                    </span>{' '}
                    ({stats.mostExpensiveTurn.tokens.toLocaleString('en-US')} tokens)
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onJumpToTurn(stats.mostExpensiveTurn!.offsetMs);
                  onClose();
                }}
                className="chamfer-sm font-display border border-[#FF3B5C] bg-[#FF3B5C]/20 px-3 py-1 text-xs font-bold tracking-wider text-[#F8FAFC] uppercase transition-colors hover:bg-[#FF3B5C]"
              >
                JUMP TO ROUND {String(stats.mostExpensiveTurn.turn).padStart(2, '0')}
              </button>
            </div>
          )}

          {/* 2. Action Breakdown Segmented Bar */}
          <div className="border border-[#222B3C] bg-[#0B0E14] p-4">
            <div className="font-display mb-2.5 text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
              ACTION BREAKDOWN
            </div>
            <div className="flex h-3.5 w-full overflow-hidden border border-[#222B3C] bg-[#121722]">
              {stats.breakdown.map((slice) =>
                slice.pct > 0 ? (
                  <div
                    key={slice.key}
                    title={`${slice.label}: ${slice.pct}% (${slice.count})`}
                    style={{ width: `${slice.pct}%`, backgroundColor: slice.color }}
                    className="h-full transition-all"
                  />
                ) : null,
              )}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {stats.breakdown.map((slice) => (
                <div key={slice.key} className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="inline-block h-2.5 w-2.5 shrink-0"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span className="text-[#CBD5E1]">{slice.label}</span>
                  <span className="font-mono-tech font-bold text-[#F8FAFC]">{slice.pct}%</span>
                </div>
              ))}
            </div>
          </div>

          {/* 3. Two-Column Detail: Top 5 Hotspots + Top Tools & MCPs */}
          <div className="grid gap-4 md:grid-cols-2">
            {/* Top 5 File Hotspots */}
            <div className="border border-[#222B3C] bg-[#0B0E14] p-4">
              <div className="font-display mb-3 flex items-center gap-1.5 text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
                <FileCode2 className="h-3.5 w-3.5 text-[#00F0FF]" />
                TOP 5 FILE HOTSPOTS
              </div>
              {stats.hotspots.length === 0 ? (
                <p className="text-xs text-[#8B9BB4]">No file touches recorded in this match.</p>
              ) : (
                <div className="space-y-2.5">
                  {stats.hotspots.map((spot) => {
                    const widthPct = Math.max(8, Math.round((spot.touches / maxHotspotTouches) * 100));
                    return (
                      <div key={spot.filePath}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                          <span
                            title={spot.filePath}
                            className="font-mono-tech truncate font-medium text-[#F8FAFC]"
                          >
                            {spot.shortName}
                          </span>
                          <span className="font-mono-tech shrink-0 text-[10px] text-[#8B9BB4]">
                            <strong className="text-[#00F0FF]">{spot.touches}</strong> touches
                            {spot.edits > 0 ? ` • ${spot.edits} edit${spot.edits > 1 ? 's' : ''}` : ''}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#182030]">
                          <div
                            className="h-full bg-[#00F0FF]"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Top Tools & MCPs */}
            <div className="border border-[#222B3C] bg-[#0B0E14] p-4">
              <div className="font-display mb-3 flex items-center gap-1.5 text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
                <Plug className="h-3.5 w-3.5 text-[#A78BFA]" />
                TOP TOOLS & MCPS
              </div>
              {stats.topTools.length === 0 ? (
                <p className="text-xs text-[#8B9BB4]">No external tool or command calls recorded.</p>
              ) : (
                <div className="space-y-2.5">
                  {stats.topTools.map((tool) => {
                    const widthPct = Math.max(8, Math.round((tool.count / maxToolCount) * 100));
                    return (
                      <div key={`${tool.kind}-${tool.name}`}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                          <span className="flex min-w-0 items-center gap-1.5">
                            {toolIcon(tool.kind)}
                            <span className="font-mono-tech truncate text-[#F8FAFC]">
                              {tool.name}
                            </span>
                          </span>
                          <span className="font-display shrink-0 text-xs font-bold text-[#C4B5FD]">
                            ×{tool.count}
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-[#182030]">
                          <div
                            className="h-full bg-[#A78BFA]"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[#222B3C] bg-[#121722] px-5 py-2.5">
          <span className="font-mono-tech text-[10px] text-[#8B9BB4]">
            Press S or Esc to close
          </span>
          <div className="flex items-center gap-2">
            {onShareCard && (
              <button
                type="button"
                onClick={onShareCard}
                className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#10B981] bg-[#10B981]/15 px-3.5 py-1 text-xs font-bold tracking-wider text-[#10B981] uppercase transition-colors hover:bg-[#10B981] hover:text-[#0B0E14]"
              >
                <Share2 className="h-3.5 w-3.5" />
                SHARE CARD
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="chamfer-sm font-display border border-[#00F0FF] bg-[#00F0FF]/15 px-4 py-1 text-xs font-bold tracking-widest text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF] hover:text-[#0B0E14]"
            >
              CLOSE
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
