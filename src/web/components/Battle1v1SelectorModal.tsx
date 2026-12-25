import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Check, Search, Swords, X, Zap } from 'lucide-react';
import type { MatchOutcome, MatchSummary } from '../../core/types.js';
import { formatCompactDuration } from '../../core/pacing.js';
import {
  formatExtraModelsBadge,
  resolveDisplayTitle,
  resolveExactModel,
  resolveModelsUsed,
} from '../utils/displayHelpers.js';
import { MascotPortraitCanvas } from './FighterCard.js';

export interface Battle1v1SelectorModalProps {
  matches: readonly MatchSummary[];
  customTitles: Record<string, string>;
  streamerMode?: boolean;
  onStartBattle: (p1Id: string, p2Id: string) => void;
  onClose: () => void;
}

function outcomePillClass(outcome: MatchOutcome): string {
  switch (outcome) {
    case 'VICTORY':
      return 'border-[#10B981]/50 bg-[#10B981]/15 text-[#34D399]';
    case 'DEFEAT':
      return 'border-[#FF3B5C]/50 bg-[#FF3B5C]/15 text-[#FB7185]';
    default:
      return 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#FBBF24]';
  }
}

function findDemoPair(matches: readonly MatchSummary[]): [string, string] | null {
  if (matches.length < 2) return null;

  const demos = matches.filter((m) => m.source === 'demo');
  const pool = demos.length >= 2 ? demos : matches;

  const claude =
    pool.find((m) => m.id === 'demo-claude-clutch') ??
    pool.find((m) => m.mascotId === 'claude');
  const codex =
    pool.find((m) => m.id === 'demo-codex-speedrun' && m.id !== claude?.id) ??
    pool.find((m) => m.mascotId === 'codex' && m.id !== claude?.id);

  if (claude && codex) {
    return [claude.id, codex.id];
  }

  const first = claude ?? pool[0];
  const second = pool.find((m) => m.id !== first?.id);
  if (first && second) {
    return [first.id, second.id];
  }
  return null;
}

export function Battle1v1SelectorModal({
  matches,
  customTitles,
  streamerMode = true,
  onStartBattle,
  onClose,
}: Battle1v1SelectorModalProps) {
  const defaultPair = useMemo(() => findDemoPair(matches), [matches]);
  const [p1Id, setP1Id] = useState<string>(() => defaultPair?.[0] ?? matches[0]?.id ?? '');
  const [p2Id, setP2Id] = useState<string>(() => defaultPair?.[1] ?? matches[1]?.id ?? '');
  const [query, setQuery] = useState('');

  // Keep selections valid if matches list updates
  useEffect(() => {
    if (matches.length < 2) return;
    const validP1 = matches.some((m) => m.id === p1Id);
    const validP2 = matches.some((m) => m.id === p2Id);
    if (!validP1) {
      const nextP1 = matches.find((m) => m.id !== p2Id)?.id ?? matches[0]?.id ?? '';
      setP1Id(nextP1);
    }
    if (!validP2 || p2Id === p1Id) {
      const nextP2 = matches.find((m) => m.id !== p1Id)?.id ?? matches[1]?.id ?? '';
      setP2Id(nextP2);
    }
  }, [matches, p1Id, p2Id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const filteredMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return matches;
    return matches.filter((m) => {
      const title = resolveDisplayTitle(m, streamerMode, customTitles[m.id]).toLowerCase();
      return (
        title.includes(q) ||
        resolveExactModel(m).toLowerCase().includes(q) ||
        m.cleanModelName.toLowerCase().includes(q) ||
        m.agentLabel.toLowerCase().includes(q) ||
        m.source.toLowerCase().includes(q)
      );
    });
  }, [matches, customTitles, streamerMode, query]);

  const p1Match = useMemo(() => matches.find((m) => m.id === p1Id), [matches, p1Id]);
  const p2Match = useMemo(() => matches.find((m) => m.id === p2Id), [matches, p2Id]);

  const canStart = Boolean(p1Id && p2Id && p1Id !== p2Id);

  const handleSelectP1 = (id: string) => {
    if (id === p2Id) {
      setP2Id(p1Id);
    }
    setP1Id(id);
  };

  const handleSelectP2 = (id: string) => {
    if (id === p1Id) {
      setP1Id(p2Id);
    }
    setP2Id(id);
  };

  const handleSwap = () => {
    setP1Id(p2Id);
    setP2Id(p1Id);
  };

  const handleQuickDemo = () => {
    if (defaultPair) {
      onStartBattle(defaultPair[0], defaultPair[1]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#050810]/85 p-3 backdrop-blur-xs sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="1v1 Battle Arena Selector"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative flex max-h-[90dvh] w-full max-w-4xl flex-col">
        <section className="chamfer-panel flex min-h-0 flex-1 flex-col overflow-hidden border border-[#222B3C] bg-[#0D1320] shadow-2xl">
          {/* Header */}
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#222B3C] bg-[#121722] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center border border-[#00F0FF]/40 bg-[#00F0FF]/15 text-[#00F0FF]">
                <Swords className="h-4 w-4" />
              </div>
              <div>
                <h2 className="font-display text-sm font-bold tracking-widest text-[#F8FAFC] uppercase">
                  1V1 BATTLE ARENA
                </h2>
                <p className="font-mono-tech text-[10px] text-[#8B9BB4]">
                  Race any two AI replays side-by-side in real time
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {defaultPair && (
                <button
                  type="button"
                  onClick={handleQuickDemo}
                  className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-3 py-1.5 text-[11px] font-bold tracking-wider text-[#FDE68A] uppercase transition-colors hover:bg-[#F59E0B]/25"
                >
                  <Zap className="h-3.5 w-3.5 text-[#FBBF24]" />
                  DEMO 1V1: CLAUDE VS. CODEX
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close 1v1 selector"
                className="border border-[#26324A] bg-[#0B0E14] p-1.5 text-[#8B9BB4] transition-colors hover:border-[#00F0FF]/50 hover:text-[#F8FAFC]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          {/* Search bar */}
          {matches.length > 6 && (
            <div className="shrink-0 border-b border-[#222B3C] bg-[#0B0E14]/70 px-4 py-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter replays by title, agent, or model..."
                  className="font-mono-tech w-full border border-[#222B3C] bg-[#0D1320] py-1.5 pr-3 pl-8 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:border-[#00F0FF]/60 focus:outline-none"
                />
              </div>
            </div>
          )}

          {/* Dual Fighter Columns */}
          {matches.length < 2 ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <Swords className="mb-3 h-10 w-10 text-[#475569]" />
              <p className="font-display text-sm font-bold tracking-wider text-[#F8FAFC] uppercase">
                NEED AT LEAST 2 REPLAYS
              </p>
              <p className="font-mono-tech mt-1 text-xs text-[#8B9BB4]">
                Load or discover another agent session to start a 1v1 showdown.
              </p>
            </div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3.5 md:grid-cols-2">
              {/* PLAYER 1 (LEFT) */}
              <div className="flex min-h-0 flex-col overflow-hidden border border-[#00F0FF]/35 bg-[#0A0F1A]">
                <div className="flex shrink-0 items-center justify-between border-b border-[#00F0FF]/25 bg-[#00F0FF]/10 px-3 py-2">
                  <span className="font-display text-xs font-bold tracking-widest text-[#00F0FF] uppercase">
                    PLAYER 1 (LEFT)
                  </span>
                  {p1Match && (
                    <span
                      title={resolveExactModel(p1Match)}
                      className="font-mono-tech max-w-[180px] truncate text-[10px] text-[#E0F2FE]"
                    >
                      {resolveExactModel(p1Match)}
                    </span>
                  )}
                </div>
                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
                  {filteredMatches.map((m) => {
                    const isSelected = m.id === p1Id;
                    const isOther = m.id === p2Id;
                    const title = resolveDisplayTitle(m, streamerMode, customTitles[m.id]);
                    const exactModel = resolveExactModel(m);
                    const extraModels = formatExtraModelsBadge(resolveModelsUsed(m));
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleSelectP1(m.id)}
                        className={`flex w-full items-center gap-2.5 border p-2 text-left transition-colors ${
                          isSelected
                            ? 'border-[#00F0FF] bg-[#00F0FF]/12'
                            : isOther
                              ? 'border-[#1E293B] bg-[#0D1320]/50 opacity-75 hover:border-[#334155]'
                              : 'border-[#1E293B] bg-[#0E1524] hover:border-[#00F0FF]/45'
                        }`}
                      >
                        <MascotPortraitCanvas
                          mascotId={m.mascotId}
                          size={36}
                          mood={m.outcome === 'VICTORY' ? 'happy' : m.outcome === 'DEFEAT' ? 'defeat' : 'neutral'}
                          className="border border-[#26324A]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-display truncate text-xs font-bold text-[#F8FAFC] uppercase">
                              {title}
                            </span>
                            {isSelected ? (
                              <span className="font-mono-tech inline-flex shrink-0 items-center gap-0.5 bg-[#00F0FF] px-1.5 py-0.5 text-[9px] font-bold text-[#06101B]">
                                <Check className="h-2.5 w-2.5" /> P1
                              </span>
                            ) : isOther ? (
                              <span className="font-mono-tech shrink-0 border border-[#10B981]/50 bg-[#10B981]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#34D399]">
                                P2 (SWAP)
                              </span>
                            ) : null}
                          </div>
                          <div className="font-mono-tech mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[#8B9BB4]">
                            <span
                              title={exactModel}
                              className="max-w-[140px] truncate font-semibold text-[#CBD5E1]"
                            >
                              {exactModel}
                            </span>
                            {extraModels && (
                              <span
                                title={extraModels.tooltip}
                                className="border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-1 text-[8.5px] text-[#00F0FF]"
                              >
                                {extraModels.label}
                              </span>
                            )}
                            <span className="border border-[#26324A] bg-[#0B0E14] px-1 py-0.2 text-[9px] uppercase">
                              {m.agentLabel}
                            </span>
                            <span className={`border px-1 text-[9px] font-bold ${outcomePillClass(m.outcome)}`}>
                              {m.outcome}
                            </span>
                            <span className="ml-auto text-[#10B981]">
                              ${m.stats.totalCostUsd.toFixed(2)}
                            </span>
                            <span>{formatCompactDuration(m.durationMs)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* PLAYER 2 (RIGHT) */}
              <div className="flex min-h-0 flex-col overflow-hidden border border-[#10B981]/35 bg-[#0A0F1A]">
                <div className="flex shrink-0 items-center justify-between border-b border-[#10B981]/25 bg-[#10B981]/10 px-3 py-2">
                  <span className="font-display text-xs font-bold tracking-widest text-[#10B981] uppercase">
                    PLAYER 2 (RIGHT)
                  </span>
                  {p2Match && (
                    <span
                      title={resolveExactModel(p2Match)}
                      className="font-mono-tech max-w-[180px] truncate text-[10px] text-[#D1FAE5]"
                    >
                      {resolveExactModel(p2Match)}
                    </span>
                  )}
                </div>
                <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
                  {filteredMatches.map((m) => {
                    const isSelected = m.id === p2Id;
                    const isOther = m.id === p1Id;
                    const title = resolveDisplayTitle(m, streamerMode, customTitles[m.id]);
                    const exactModel = resolveExactModel(m);
                    const extraModels = formatExtraModelsBadge(resolveModelsUsed(m));
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => handleSelectP2(m.id)}
                        className={`flex w-full items-center gap-2.5 border p-2 text-left transition-colors ${
                          isSelected
                            ? 'border-[#10B981] bg-[#10B981]/12'
                            : isOther
                              ? 'border-[#1E293B] bg-[#0D1320]/50 opacity-75 hover:border-[#334155]'
                              : 'border-[#1E293B] bg-[#0E1524] hover:border-[#10B981]/45'
                        }`}
                      >
                        <MascotPortraitCanvas
                          mascotId={m.mascotId}
                          size={36}
                          mood={m.outcome === 'VICTORY' ? 'happy' : m.outcome === 'DEFEAT' ? 'defeat' : 'neutral'}
                          className="border border-[#26324A]"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-display truncate text-xs font-bold text-[#F8FAFC] uppercase">
                              {title}
                            </span>
                            {isSelected ? (
                              <span className="font-mono-tech inline-flex shrink-0 items-center gap-0.5 bg-[#10B981] px-1.5 py-0.5 text-[9px] font-bold text-[#051B12]">
                                <Check className="h-2.5 w-2.5" /> P2
                              </span>
                            ) : isOther ? (
                              <span className="font-mono-tech shrink-0 border border-[#00F0FF]/50 bg-[#00F0FF]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#00F0FF]">
                                P1 (SWAP)
                              </span>
                            ) : null}
                          </div>
                          <div className="font-mono-tech mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[#8B9BB4]">
                            <span
                              title={exactModel}
                              className="max-w-[140px] truncate font-semibold text-[#CBD5E1]"
                            >
                              {exactModel}
                            </span>
                            {extraModels && (
                              <span
                                title={extraModels.tooltip}
                                className="border border-[#00F0FF]/40 bg-[#00F0FF]/10 px-1 text-[8.5px] text-[#00F0FF]"
                              >
                                {extraModels.label}
                              </span>
                            )}
                            <span className="border border-[#26324A] bg-[#0B0E14] px-1 py-0.2 text-[9px] uppercase">
                              {m.agentLabel}
                            </span>
                            <span className={`border px-1 text-[9px] font-bold ${outcomePillClass(m.outcome)}`}>
                              {m.outcome}
                            </span>
                            <span className="ml-auto text-[#10B981]">
                              ${m.stats.totalCostUsd.toFixed(2)}
                            </span>
                            <span>{formatCompactDuration(m.durationMs)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Footer Bar */}
          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#222B3C] bg-[#121722] px-4 py-3">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              {p1Match && p2Match ? (
                <>
                  <span
                    title={resolveExactModel(p1Match)}
                    className="font-mono-tech max-w-[160px] truncate font-bold text-[#00F0FF]"
                  >
                    {resolveExactModel(p1Match)}
                  </span>
                  <span className="font-display border border-[#26324A] bg-[#0B0E14] px-1.5 py-0.5 text-[10px] font-bold text-[#F59E0B]">
                    VS
                  </span>
                  <span
                    title={resolveExactModel(p2Match)}
                    className="font-mono-tech max-w-[160px] truncate font-bold text-[#10B981]"
                  >
                    {resolveExactModel(p2Match)}
                  </span>
                  <button
                    type="button"
                    onClick={handleSwap}
                    title="Swap Player 1 and Player 2"
                    className="font-mono-tech ml-1 inline-flex items-center gap-1 border border-[#26324A] bg-[#0B0E14] px-2 py-0.5 text-[10px] text-[#94A3B8] hover:border-[#00F0FF]/50 hover:text-[#F8FAFC]"
                  >
                    <ArrowLeftRight className="h-3 w-3" />
                    SWAP
                  </button>
                </>
              ) : (
                <span className="font-mono-tech text-[11px] text-[#8B9BB4]">
                  Select two different matches to battle
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="font-display border border-[#26324A] bg-[#0B0E14] px-3 py-1.5 text-xs font-bold tracking-wider text-[#94A3B8] uppercase hover:text-[#F8FAFC]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canStart}
                onClick={() => canStart && onStartBattle(p1Id, p2Id)}
                className="chamfer-sm font-display inline-flex items-center gap-1.5 bg-[#00F0FF] px-4 py-1.5 text-xs font-bold tracking-widest text-[#06101B] uppercase shadow-[0_0_16px_rgba(0,240,255,0.35)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Swords className="h-3.5 w-3.5" />
                START 1V1 BATTLE
              </button>
            </div>
          </footer>
        </section>
      </div>
    </div>
  );
}
