import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Coins,
  Cpu,
  Crown,
  Flame,
  Play,
  Sparkles,
  Trophy,
  Users,
  Zap,
} from 'lucide-react';
import {
  computeCareerStats,
  type HallOfFameEntry,
  type MatchSummary,
} from '../../core/index.js';
import { getMascotPalette } from '../sprites/index.js';
import { MascotPortraitCanvas } from './FighterCard.js';

export interface CareerStatsViewProps {
  matches: readonly MatchSummary[];
  customTitles: Record<string, string>;
  onSelectMatch: (matchId: string) => void;
}

interface HallCardSpec {
  key: string;
  title: string;
  accent: string;
  entry: HallOfFameEntry | null;
}

export function CareerStatsView({
  matches,
  customTitles,
  onSelectMatch,
}: CareerStatsViewProps) {
  const hasRealSessions = useMemo(
    () => matches.some((m) => m.source !== 'demo'),
    [matches],
  );
  const [includeDemos, setIncludeDemos] = useState<boolean>(() => !hasRealSessions);
  const [userToggledDemos, setUserToggledDemos] = useState<boolean>(false);

  // Default Include Demos OFF when local/uploaded sessions exist; ON when only demos exist
  useEffect(() => {
    if (!userToggledDemos) {
      setIncludeDemos(!hasRealSessions);
    }
  }, [hasRealSessions, userToggledDemos]);

  const stats = useMemo(
    () => computeCareerStats(matches, { includeDemos, customTitles }),
    [matches, includeDemos, customTitles],
  );

  const hallCards: HallCardSpec[] = [
    {
      key: 'mostExpensive',
      title: 'MOST EXPENSIVE MATCH',
      accent: '#FF3B5C',
      entry: stats.hallOfFame.mostExpensive,
    },
    {
      key: 'biggestClutch',
      title: 'BIGGEST CLUTCH',
      accent: '#00F0FF',
      entry: stats.hallOfFame.biggestClutch,
    },
    {
      key: 'longestGrind',
      title: 'LONGEST GRIND',
      accent: '#F59E0B',
      entry: stats.hallOfFame.longestGrind,
    },
    {
      key: 'cleanestOneShot',
      title: 'CLEANEST ONE-SHOT',
      accent: '#10B981',
      entry: stats.hallOfFame.cleanestOneShot,
    },
  ];

  const mvpPalette = stats.mvpAgent ? getMascotPalette(stats.mvpAgent.mascotId) : null;

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 px-4 py-6">
      {/* Header Strip + Include Demos Toggle */}
      <div className="chamfer-panel tactical-grid-bg flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-[#FBBF24]" />
            <span className="font-display text-xs font-bold tracking-widest text-[#00F0FF] uppercase">
              MULTI-AGENT ESPORTS PROFILE
            </span>
          </div>
          <h1 className="font-display mt-1.5 text-3xl font-bold tracking-wide text-[#F8FAFC] uppercase sm:text-4xl">
            Career Stats
          </h1>
          <p className="mt-1 text-xs text-[#8B9BB4]">
            Lifetime record across your coding agents, highlight medals, agent leaderboard, and
            all-time Hall of Fame matches.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={includeDemos}
          onClick={() => {
            setUserToggledDemos(true);
            setIncludeDemos((prev) => !prev);
          }}
          className={`chamfer-btn font-display inline-flex items-center gap-2 border px-3.5 py-2 text-xs font-bold tracking-widest uppercase transition-colors ${
            includeDemos
              ? 'border-[#00F0FF] bg-[#00F0FF]/15 text-[#00F0FF]'
              : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] hover:border-[#00F0FF]/50 hover:text-[#F8FAFC]'
          }`}
        >
          INCLUDE DEMOS: {includeDemos ? 'ON' : 'OFF'}
        </button>
      </div>

      {/* Top Row: Agent MVP Card + Overall Career Totals */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Agent MVP Card */}
        <section className="chamfer-panel flex flex-col justify-between p-5 lg:col-span-4">
          <div className="flex items-center justify-between">
            <span className="font-display inline-flex items-center gap-1.5 text-xs font-bold tracking-widest text-[#FBBF24] uppercase">
              <Crown className="h-4 w-4" />
              AGENT MVP
            </span>
            {stats.mvpAgent && (
              <span className="font-display border border-[#FBBF24]/50 bg-[#FBBF24]/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#FBBF24] uppercase">
                {stats.mvpAgent.winRatePct}% WIN RATE
              </span>
            )}
          </div>

          {stats.mvpAgent && mvpPalette ? (
            <div className="mt-4 flex items-center gap-4">
              <MascotPortraitCanvas
                mascotId={stats.mvpAgent.mascotId}
                size={68}
                mood="victory"
                className="border-2 border-[#FBBF24]/60 shadow-[0_0_18px_rgba(251,191,36,0.2)]"
              />
              <div className="min-w-0 flex-1">
                <div className="font-display truncate text-xl font-bold tracking-wider text-[#F8FAFC] uppercase">
                  {stats.mvpAgent.displayName}
                </div>
                <div
                  className="font-mono-tech mt-0.5 inline-block border px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                  style={{
                    borderColor: `${mvpPalette.glow}66`,
                    backgroundColor: `${mvpPalette.glow}18`,
                    color: mvpPalette.accentBright,
                  }}
                >
                  {stats.mvpAgent.topModel}
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="bg-[#0B0E14] px-2 py-1">
                    <div className="text-[9px] text-[#8B9BB4] uppercase">MATCHES</div>
                    <div className="font-display font-bold text-[#F8FAFC]">
                      {stats.mvpAgent.matches} ({stats.mvpAgent.wins}W)
                    </div>
                  </div>
                  <div className="bg-[#0B0E14] px-2 py-1">
                    <div className="text-[9px] text-[#8B9BB4] uppercase">AVG COST</div>
                    <div className="font-display font-bold text-[#F59E0B]">
                      ${stats.mvpAgent.avgCostUsd.toFixed(2)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-4 text-xs text-[#8B9BB4]">
              Play or load matches to crown your MVP coding agent.
            </div>
          )}
        </section>

        {/* Overall Career Totals + Badge Tally */}
        <section className="chamfer-panel flex flex-col justify-between gap-4 p-5 lg:col-span-8">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                <Award className="h-3 w-3 text-[#00F0FF]" />
                MATCHES
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#F8FAFC]">
                {stats.totalMatches}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">
                {stats.wins}W • {stats.defeats}L
              </div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                <Trophy className="h-3 w-3 text-[#10B981]" />
                WIN RATE
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#10B981]">
                {stats.winRatePct}%
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">
                {stats.aborted} aborted
              </div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                <Coins className="h-3 w-3 text-[#F59E0B]" />
                API COST
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#F59E0B]">
                ${stats.totalCostUsd.toFixed(2)}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">Total spend</div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                <Cpu className="h-3 w-3 text-[#00F0FF]" />
                TOKENS
              </div>
              <div className="font-display mt-1 text-xl font-bold text-[#F8FAFC]">
                {stats.totalTokens >= 1_000_000
                  ? `${(stats.totalTokens / 1_000_000).toFixed(1)}M`
                  : stats.totalTokens >= 1_000
                    ? `${Math.round(stats.totalTokens / 1_000)}K`
                    : stats.totalTokens.toLocaleString('en-US')}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">Processed</div>
            </div>

            <div className="border border-[#222B3C] bg-[#0B0E14] p-3">
              <div className="font-display flex items-center gap-1 text-[10px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                <Users className="h-3 w-3 text-[#C084FC]" />
                HELPERS
              </div>
              <div className="font-display mt-1 text-2xl font-bold text-[#C084FC]">
                {stats.totalSubagents}
              </div>
              <div className="font-mono-tech text-[10px] text-[#8B9BB4]">Subagents</div>
            </div>
          </div>

          {/* Highlight Badge Tally */}
          <div className="grid grid-cols-2 gap-2.5 border-t border-[#222B3C] pt-3 sm:grid-cols-4">
            <div className="flex items-center justify-between border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-3 py-1.5">
              <span className="font-display inline-flex items-center gap-1.5 text-[11px] font-bold text-[#00F0FF] uppercase">
                <Sparkles className="h-3.5 w-3.5" />
                CLUTCHES
              </span>
              <span className="font-display text-sm font-bold text-[#F8FAFC]">
                {stats.badgeCounts.CLUTCH}
              </span>
            </div>

            <div className="flex items-center justify-between border border-[#10B981]/35 bg-[#10B981]/10 px-3 py-1.5">
              <span className="font-display inline-flex items-center gap-1.5 text-[11px] font-bold text-[#10B981] uppercase">
                <Zap className="h-3.5 w-3.5" />
                ONE-SHOTS
              </span>
              <span className="font-display text-sm font-bold text-[#F8FAFC]">
                {stats.badgeCounts['ONE-SHOT']}
              </span>
            </div>

            <div className="flex items-center justify-between border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-3 py-1.5">
              <span className="font-display inline-flex items-center gap-1.5 text-[11px] font-bold text-[#F59E0B] uppercase">
                <Zap className="h-3.5 w-3.5" />
                LOOPS
              </span>
              <span className="font-display text-sm font-bold text-[#F8FAFC]">
                {stats.badgeCounts['LOOP DETECTED']}
              </span>
            </div>

            <div className="flex items-center justify-between border border-[#FF3B5C]/35 bg-[#FF3B5C]/10 px-3 py-1.5">
              <span className="font-display inline-flex items-center gap-1.5 text-[11px] font-bold text-[#FF3B5C] uppercase">
                <Flame className="h-3.5 w-3.5" />
                TOKEN BURNS
              </span>
              <span className="font-display text-sm font-bold text-[#F8FAFC]">
                {stats.badgeCounts['TOKEN BURN']}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Agents Leaderboard */}
      <section className="chamfer-panel p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-sm font-bold tracking-widest text-[#F8FAFC] uppercase">
            AGENTS LEADERBOARD
          </h2>
          <span className="font-mono-tech text-[11px] text-[#8B9BB4]">
            {stats.leaderboard.length} agent{stats.leaderboard.length === 1 ? '' : 's'} ranked
          </span>
        </div>

        {stats.leaderboard.length === 0 ? (
          <div className="border border-[#222B3C] bg-[#0B0E14] p-6 text-center text-xs text-[#8B9BB4]">
            No matches in this filter. Toggle <strong>Include Demos</strong> or load local logs to
            populate the leaderboard.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#222B3C] text-[10px] text-[#8B9BB4] uppercase">
                  <th className="font-display py-2 pr-3 font-bold tracking-wider">RANK</th>
                  <th className="font-display py-2 pr-3 font-bold tracking-wider">AGENT</th>
                  <th className="font-display py-2 pr-3 font-bold tracking-wider">TOP MODEL</th>
                  <th className="font-display py-2 pr-3 font-bold tracking-wider">RECORD</th>
                  <th className="font-display py-2 pr-3 font-bold tracking-wider">WIN RATE</th>
                  <th className="font-display py-2 text-right font-bold tracking-wider">
                    AVG COST
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#222B3C]/60">
                {stats.leaderboard.map((row, idx) => (
                  <tr key={row.agentKey} className="hover:bg-[#161D2B]">
                    <td className="font-display py-2.5 pr-3 font-bold text-[#00F0FF]">
                      #{idx + 1}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2.5">
                        <MascotPortraitCanvas
                          mascotId={row.mascotId}
                          size={32}
                          mood={idx === 0 ? 'victory' : 'neutral'}
                          className="border border-[#222B3C]"
                        />
                        <span className="font-display font-bold tracking-wider text-[#F8FAFC] uppercase">
                          {row.displayName}
                        </span>
                      </div>
                    </td>
                    <td className="font-mono-tech py-2.5 pr-3 text-[11px] text-[#CBD5E1]">
                      {row.topModel}
                    </td>
                    <td className="font-mono-tech py-2.5 pr-3 text-[11px] text-[#8B9BB4]">
                      <strong className="text-[#F8FAFC]">{row.matches}</strong> ({row.wins}W /{' '}
                      {row.defeats}L)
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden bg-[#0B0E14]">
                          <div
                            className="h-full bg-[#10B981]"
                            style={{ width: `${row.winRatePct}%` }}
                          />
                        </div>
                        <span className="font-display font-bold text-[#10B981]">
                          {row.winRatePct}%
                        </span>
                      </div>
                    </td>
                    <td className="font-display py-2.5 text-right font-bold text-[#F59E0B]">
                      ${row.avgCostUsd.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Hall of Fame (Records) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-bold tracking-widest text-[#F8FAFC] uppercase">
            HALL OF FAME — ALL-TIME RECORDS
          </h2>
          <span className="font-mono-tech text-[11px] text-[#8B9BB4]">
            Click any record to watch the replay
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {hallCards.map((card) => (
            <div
              key={card.key}
              className="chamfer-panel flex flex-col justify-between p-4"
              style={{ borderTopColor: card.accent, borderTopWidth: '2px' }}
            >
              <div>
                <div
                  className="font-display text-[10px] font-bold tracking-widest uppercase"
                  style={{ color: card.accent }}
                >
                  {card.title}
                </div>

                {card.entry ? (
                  <>
                    <div className="mt-3 flex items-center gap-2.5">
                      <MascotPortraitCanvas
                        mascotId={card.entry.mascotId}
                        size={40}
                        mood="happy"
                        className="border border-[#222B3C]"
                      />
                      <div className="min-w-0">
                        <div className="font-display text-lg font-bold text-[#F8FAFC]">
                          {card.entry.metric}
                        </div>
                        <div className="font-mono-tech truncate text-[10px] text-[#8B9BB4]">
                          {card.entry.model}
                        </div>
                      </div>
                    </div>
                    <div className="font-display mt-3 line-clamp-2 text-xs font-bold tracking-wide text-[#E2E8F0] uppercase">
                      {card.entry.title}
                    </div>
                  </>
                ) : (
                  <div className="mt-4 text-xs text-[#8B9BB4]">No qualifying match yet.</div>
                )}
              </div>

              {card.entry && (
                <button
                  type="button"
                  onClick={() => onSelectMatch(card.entry!.matchId)}
                  className="chamfer-sm font-display mt-4 inline-flex w-full items-center justify-center gap-1.5 border border-[#222B3C] bg-[#0B0E14] py-1.5 text-[11px] font-bold tracking-wider text-[#00F0FF] uppercase transition-colors hover:border-[#00F0FF] hover:bg-[#00F0FF]/15"
                >
                  <Play className="h-3 w-3" />
                  WATCH RECORD
                </button>
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
