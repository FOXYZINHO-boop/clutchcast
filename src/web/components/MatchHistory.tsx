import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Coins,
  EyeOff,
  Filter,
  FolderPlus,
  Layers,
  Lock,
  Pencil,
  Play,
  Search,
  Share2,
  Star,
  Swords,
  Upload,
  X,
} from 'lucide-react';
import { isLiveMatch } from '../../core/liveActivity.js';
import type { MatchOutcome, MatchSummary } from '../../core/index.js';
import { getMascotPalette, type MascotMood } from '../sprites/index.js';
import {
  computeAgentCounts,
  computeAvailableModels,
  computeAvailableProjects,
  computeSourceCounts,
  computeTagCounts,
  filterAndSortMatches,
  isTinyHistoryMatch,
  SOURCE_FILTER_KEYS,
  type AgentFilterKey,
  type MatchFilterContext,
  type MatchFilterState,
  type MatchPeriod,
  type SortOption,
  type SourceFilter,
  type TagFilterKey,
} from '../utils/matchFilters.js';
import {
  formatExtraModelsBadge,
  isOneShotMatch,
  resolveDisplayTitle,
  resolveExactModel,
  resolveModelsUsed,
  resolveTotalPrompts,
} from '../utils/displayHelpers.js';
import { HighlightBadgePill, OneShotPromptBadge, OutcomeBadge } from './BadgePill.js';
import { MascotPortraitCanvas } from './FighterCard.js';

interface MatchHistoryProps {
  matches: MatchSummary[];
  mode: 'local' | 'demo';
  serverAvailable?: boolean;
  loading: boolean;
  streamerMode: boolean;
  customTitles: Record<string, string>;
  favorites: Set<string>;
  hideTinyChatsDefault?: boolean;
  minimumTurns?: 1 | 2 | 3;
  onSelectMatch: (id: string) => void;
  onRenameMatch: (matchId: string, title: string) => void;
  onToggleFavorite: (matchId: string) => void;
  onUploadFile: (file: File) => Promise<void>;
  onOpenBattle1v1: () => void;
  onOpenLogFolders: () => void;
  onShareCard: (match: MatchSummary) => void;
}

const AGENT_FILTER_OPTIONS: Array<{ key: AgentFilterKey; label: string }> = [
  { key: 'all', label: 'All Agents' },
  { key: 'claude', label: 'Claude Code' },
  { key: 'codex', label: 'Codex' },
  { key: 'antigravity', label: 'Antigravity / Gemini' },
  { key: 'cursor', label: 'Cursor' },
  { key: 'deepseek', label: 'DeepSeek' },
  { key: 'muse', label: 'Muse' },
];

const TAG_FILTER_OPTIONS: Array<{ key: TagFilterKey; label: string; activeClass: string }> = [
  { key: 'victory', label: 'Victory', activeClass: 'border-[#10B981] bg-[#10B981]/20 text-[#10B981]' },
  { key: 'defeat', label: 'Defeat', activeClass: 'border-[#FF3B5C] bg-[#FF3B5C]/20 text-[#FF3B5C]' },
  { key: 'clutch', label: 'Clutch', activeClass: 'border-[#00F0FF] bg-[#00F0FF]/20 text-[#00F0FF]' },
  { key: 'loop', label: 'Loop', activeClass: 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#F59E0B]' },
  {
    key: 'token-burn',
    label: 'Token Burn',
    activeClass: 'border-[#FF3B5C] bg-[#FF3B5C]/20 text-[#FF3B5C]',
  },
  {
    key: 'one-shot',
    label: 'One-Shot',
    activeClass: 'border-[#10B981] bg-[#10B981]/20 text-[#10B981]',
  },
  {
    key: 'favorites',
    label: 'Favorites',
    activeClass: 'border-[#FBBF24] bg-[#FBBF24]/20 text-[#FBBF24]',
  },
];

function formatDuration(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return mins > 0 ? `${mins}m ${String(rem).padStart(2, '0')}s` : `${rem}s`;
}

function moodForMatch(match: MatchSummary): MascotMood {
  if (match.badges.includes('ONE-SHOT')) return 'cool';
  if (match.outcome === 'VICTORY') return 'victory';
  if (match.outcome === 'DEFEAT') return 'defeat';
  return 'neutral';
}

function sourcePillClass(source: MatchSummary['source']): string {
  switch (source) {
    case 'local':
      return 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]';
    case 'upload':
      return 'border-[#A78BFA]/50 bg-[#A78BFA]/15 text-[#C4B5FD]';
    case 'demo':
    default:
      return 'border-[#00F0FF]/40 bg-[#00F0FF]/10 text-[#00F0FF]';
  }
}

function outcomeLabelGlow(outcome: MatchOutcome): string {
  if (outcome === 'VICTORY') return 'hover:border-[#10B981]/70';
  if (outcome === 'DEFEAT') return 'hover:border-[#FF3B5C]/70';
  return 'hover:border-[#00F0FF]/70';
}

export function MatchHistory({
  matches,
  mode,
  serverAvailable = true,
  loading,
  streamerMode,
  customTitles,
  favorites,
  hideTinyChatsDefault,
  minimumTurns = 1,
  onSelectMatch,
  onRenameMatch,
  onToggleFavorite,
  onUploadFile,
  onOpenBattle1v1,
  onOpenLogFolders,
  onShareCard,
}: MatchHistoryProps) {
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [agentFilter, setAgentFilter] = useState<AgentFilterKey>('all');
  const [modelFilter, setModelFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('');
  const [periodFilter, setPeriodFilter] = useState<MatchPeriod>('all');
  const [activeTags, setActiveTags] = useState<Set<TagFilterKey>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [tinyOverride, setTinyOverride] = useState<boolean>();
  const [clock, setClock] = useState(Date.now);

  const [editingMatchId, setEditingMatchId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<string>('');

  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setClock(Date.now());
  }, [matches]);

  // Recompute relative dates at local midnight and live badges on timeout.
  useEffect(() => {
    const midnight = new Date(clock);
    midnight.setHours(24, 0, 0, 0);
    const nextExpiry = matches.reduce((earliest, match) => (
      match.liveUntil && isLiveMatch(match, clock) ? Math.min(earliest, match.liveUntil) : earliest
    ), midnight.getTime());
    const timer = window.setTimeout(() => setClock(Date.now()), Math.max(1, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [matches, clock]);

  useEffect(() => {
    setTinyOverride(undefined);
  }, [hideTinyChatsDefault, minimumTurns]);

  const tinyMatchCount = useMemo(
    () => matches.filter((match) => isTinyHistoryMatch(match, minimumTurns, clock)).length,
    [matches, minimumTurns, clock],
  );
  const defaultHideTiny = hideTinyChatsDefault ?? (matches.length > tinyMatchCount);
  const hideTinyChats = tinyOverride ?? defaultHideTiny;
  const availableModels = useMemo(
    () => computeAvailableModels(matches, hideTinyChats, minimumTurns, clock),
    [matches, hideTinyChats, minimumTurns, clock],
  );
  const availableProjects = useMemo(() => computeAvailableProjects(matches), [matches]);

  useEffect(() => {
    if (projectFilter && !availableProjects.includes(projectFilter) && !loading) setProjectFilter('');
  }, [availableProjects, loading, projectFilter]);

  // Reset stale model filter if model list changes and selected model no longer exists
  useEffect(() => {
    if (modelFilter !== 'all' && !availableModels.includes(modelFilter)) {
      setModelFilter('all');
    }
  }, [availableModels, modelFilter]);

  const filterState: MatchFilterState = useMemo(
    () => ({
      sourceFilter,
      agentFilter,
      modelFilter,
      projectFilter,
      periodFilter,
      minimumTurns,
      activeTags,
      searchQuery,
      hideTinyChats,
      sortBy,
    }),
    [
      sourceFilter,
      agentFilter,
      modelFilter,
      projectFilter,
      periodFilter,
      minimumTurns,
      activeTags,
      searchQuery,
      hideTinyChats,
      sortBy,
    ],
  );

  const filterCtx: MatchFilterContext = useMemo(
    () => ({ customTitles, favorites, streamerMode, now: clock }),
    [customTitles, favorites, streamerMode, clock],
  );

  const sourceCounts = useMemo(
    () => computeSourceCounts(matches, filterState, filterCtx),
    [matches, filterState, filterCtx],
  );

  const agentCounts = useMemo(
    () => computeAgentCounts(matches, filterState, filterCtx),
    [matches, filterState, filterCtx],
  );

  const tagCounts = useMemo(
    () => computeTagCounts(matches, filterState, filterCtx),
    [matches, filterState, filterCtx],
  );

  const filtered = useMemo(
    () => filterAndSortMatches(matches, filterState, filterCtx),
    [matches, filterState, filterCtx],
  );

  const toggleTag = (tag: TagFilterKey) => {
    setActiveTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) {
        next.delete(tag);
      } else {
        next.add(tag);
      }
      return next;
    });
  };

  const hasActiveFilters =
    sourceFilter !== 'all' ||
    agentFilter !== 'all' ||
    modelFilter !== 'all' ||
    projectFilter !== '' ||
    periodFilter !== 'all' ||
    sortBy !== 'newest' ||
    hideTinyChats !== defaultHideTiny ||
    activeTags.size > 0 ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    setSourceFilter('all');
    setAgentFilter('all');
    setModelFilter('all');
    setProjectFilter('');
    setPeriodFilter('all');
    setSortBy('newest');
    setTinyOverride(undefined);
    setActiveTags(new Set());
    setSearchQuery('');
  };

  const startRename = (match: MatchSummary) => {
    setEditingMatchId(match.id);
    setEditingDraft(resolveDisplayTitle(match, streamerMode, customTitles[match.id]));
  };

  const commitRename = (matchId: string) => {
    onRenameMatch(matchId, editingDraft);
    setEditingMatchId(null);
    setEditingDraft('');
  };

  const cancelRename = () => {
    setEditingMatchId(null);
    setEditingDraft('');
  };

  const handleFiles = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setUploadError(null);
    try {
      await onUploadFile(file);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to parse log file');
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 px-4 py-6">
      {/* Hero Banner & Drag-and-Drop Multi-Agent Upload Zone */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="chamfer-panel tactical-grid-bg flex flex-col justify-between p-5 lg:col-span-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display border border-[#00F0FF]/50 bg-[#00F0FF]/10 px-2 py-0.5 text-[11px] font-bold tracking-widest text-[#00F0FF] uppercase">
                {mode === 'local' ? 'LOCAL ARENA READY' : 'DEMO ARENA'}
              </span>
              <span className="font-mono-tech text-xs text-[#8B9BB4]">
                100% Local • Zero Cloud • Instant Video Clips
              </span>
              {streamerMode && (
                <span className="inline-flex items-center gap-1 border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[#00F0FF] uppercase">
                  <Lock className="h-2.5 w-2.5" />
                  PRIVATE
                </span>
              )}
            </div>
            <h1 className="font-display mt-3 text-3xl font-bold tracking-wide text-[#F8FAFC] uppercase sm:text-4xl">
              Match History
            </h1>
            <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-[#8B9BB4]">
              Watch AI coding agents battle bugs in a live pixel-art arena. Follow effort, health,
              subagent helpers, and export 16:9 or 9:16 video clips right in your browser.
            </p>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {SOURCE_FILTER_KEYS.map((tab) => {
                const count = sourceCounts[tab];
                return (
                  <button
                    key={tab}
                    type="button"
                    aria-pressed={sourceFilter === tab}
                    onClick={() => setSourceFilter(tab)}
                    className={`chamfer-sm font-display border px-3 py-1 text-xs font-bold tracking-wider uppercase transition-colors ${
                      sourceFilter === tab
                        ? 'border-[#00F0FF] bg-[#00F0FF]/20 text-[#00F0FF]'
                        : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] hover:border-[#00F0FF]/40 hover:text-[#F8FAFC]'
                    }`}
                  >
                    {tab} ({count})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {serverAvailable ? (
                <button
                  type="button"
                  onClick={onOpenLogFolders}
                  className="chamfer-sm font-display inline-flex items-center gap-1.5 border border-[#222B3C] bg-[#0B0E14] px-3 py-1.5 text-xs font-bold tracking-wider text-[#CBD5E1] uppercase transition-colors hover:border-[#00F0FF]/60 hover:text-[#00F0FF]"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-[#00F0FF]" />
                  ADD FOLDER
                </button>
              ) : (
                <span className="font-mono-tech border border-[#222B3C] bg-[#0B0E14]/90 px-2.5 py-1.5 text-[10px] tracking-wide text-[#8B9BB4]">
                  Run locally for auto-discovery
                </span>
              )}
              <button
                type="button"
                onClick={onOpenBattle1v1}
                disabled={matches.length < 2}
                className="chamfer-btn font-display inline-flex items-center gap-1.5 border border-[#F59E0B] bg-[#F59E0B]/15 px-3.5 py-1.5 text-xs font-bold tracking-wider text-[#F59E0B] uppercase transition-colors hover:bg-[#F59E0B] hover:text-[#0B0E14] disabled:opacity-40"
              >
                <Swords className="h-3.5 w-3.5" />
                1V1 BATTLE
              </button>
            </div>
          </div>
        </div>

        {/* Drag-and-Drop Multi-Agent Log Upload Zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
          }}
          className={`chamfer-panel flex cursor-pointer flex-col items-center justify-center border-dashed p-5 text-center transition-colors ${
            dragging
              ? 'border-[#00F0FF] bg-[#00F0FF]/10'
              : 'hover:border-[#00F0FF]/60 hover:bg-[#171E2C]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".jsonl,.json,application/json,text/plain"
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <Upload className="h-7 w-7 text-[#00F0FF]" />
          <div className="font-display mt-2.5 text-sm font-bold tracking-wider text-[#F8FAFC] uppercase">
            Drop any Agent Log
          </div>
          <p className="mt-1 text-[11px] text-[#8B9BB4]">
            Drop any Claude, Codex, Gemini, or Cursor log (.jsonl / .json).{' '}
            {streamerMode ? 'Private mode masks paths & secrets.' : 'Raw mode active.'}
          </p>
          {uploadError && (
            <p className="mt-2 text-[11px] font-semibold text-[#FF3B5C]">{uploadError}</p>
          )}
        </div>
      </div>

      {/* Combinable Filter, Search, Sort & Hide Tiny Chats Bar */}
      <section className="chamfer-panel space-y-3 p-3.5">
        {/* Row 1: Search + Model Select + Sort + Hide Tiny Chats */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8B9BB4]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles, agents, projects, badges…"
              aria-label="Search matches"
              className="font-mono-tech w-full border border-[#222B3C] bg-[#0B0E14] py-1.5 pr-3 pl-8 text-xs text-[#F8FAFC] placeholder-[#8B9BB4]/70 focus:border-[#00F0FF] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by model"
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:border-[#00F0FF] focus:outline-none"
          >
            <option value="all">All Models</option>
            {availableModels.map((modelName) => (
              <option key={modelName} value={modelName}>
                {modelName}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="font-mono-tech max-w-full border border-[#222B3C] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:border-[#00F0FF] focus:outline-none"
          >
            <option value="">All Projects</option>
            {availableProjects.map((project) => (
              <option key={project} value={project}>
                {project}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by date"
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value as MatchPeriod)}
            className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:border-[#00F0FF] focus:outline-none"
          >
            <option value="all">All Time</option>
            <option value="today">Today</option>
            <option value="last-7-days">Last 7 Days</option>
          </select>

          <select
            aria-label="Sort matches"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-[#F8FAFC] focus:border-[#00F0FF] focus:outline-none"
          >
            <option value="newest">Sort: Newest</option>
            <option value="expensive">Sort: Most Expensive</option>
            <option value="longest">Sort: Longest</option>
            <option value="chaotic">Sort: Most Chaotic</option>
          </select>

          <button
            type="button"
            role="switch"
            aria-checked={hideTinyChats}
            onClick={() => setTinyOverride(!hideTinyChats)}
            className={`chamfer-sm font-display inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-[11px] font-bold tracking-wider uppercase transition-colors ${
              hideTinyChats
                ? 'border-[#00F0FF]/60 bg-[#00F0FF]/12 text-[#00F0FF]'
                : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] hover:text-[#F8FAFC]'
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            Hide tiny chats{hideTinyChats && tinyMatchCount > 0 ? ` (${tinyMatchCount} hidden)` : ''}
          </button>
        </div>

        {/* Row 2: Agent Filter Pills (exact faceted counts) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-display mr-1 inline-flex items-center gap-1 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
            <Filter className="h-3 w-3" />
            AGENT:
          </span>
          {AGENT_FILTER_OPTIONS.map((opt) => {
            const count = agentCounts[opt.key];
            const active = agentFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={active}
                onClick={() => setAgentFilter(opt.key)}
                className={`font-display border px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase transition-colors ${
                  active
                    ? 'border-[#00F0FF] bg-[#00F0FF]/20 text-[#00F0FF]'
                    : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] hover:border-[#00F0FF]/40 hover:text-[#F8FAFC]'
                }`}
              >
                {opt.label} ({count})
              </button>
            );
          })}
        </div>

        {/* Row 3: Outcome / Highlight / Favorites Pills (exact faceted counts) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {TAG_FILTER_OPTIONS.map((tag) => {
              const active = activeTags.has(tag.key);
              const count = tagCounts[tag.key];
              return (
                <button
                  key={tag.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(tag.key)}
                  className={`font-display inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase transition-colors ${
                    active
                      ? tag.activeClass
                      : 'border-[#222B3C] bg-[#0B0E14] text-[#8B9BB4] hover:border-[#8B9BB4]/60 hover:text-[#F8FAFC]'
                  }`}
                >
                  {tag.key === 'favorites' && <Star className="h-3 w-3" />}
                  {tag.label} ({count})
                </button>
              );
            })}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="font-display text-[10px] font-bold tracking-wider text-[#00F0FF] uppercase hover:underline"
            >
              Clear all filters
            </button>
          )}
        </div>
      </section>

      {/* Match Cards Grid */}
      {loading ? (
        <div key="match-loading" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="chamfer-panel h-56 animate-pulse bg-[#121722]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div
          key="match-empty"
          className="chamfer-panel flex flex-col items-center justify-center gap-3 p-10 text-center text-sm text-[#8B9BB4]"
        >
          <p className="font-display text-base font-bold tracking-wider text-[#F8FAFC] uppercase">
            No matches found for this filter
          </p>
          <p className="max-w-md text-xs text-[#8B9BB4]">
            Try clearing your active filters, toggling{' '}
            <strong className="text-[#F8FAFC]">Hide tiny chats</strong>, or dropping an agent log
            file above.
          </p>
        </div>
      ) : (
        <div key="match-grid" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {(() => {
            const seenKeyCounts = new Map<string, number>();
            return filtered.map((match) => {
              const seen = seenKeyCounts.get(match.id) ?? 0;
              seenKeyCounts.set(match.id, seen + 1);
              const cardKey = seen === 0 ? match.id : `${match.id}::dup-${seen}`;
              const palette = getMascotPalette(match.mascotId);
              const effectiveTitle = resolveDisplayTitle(match, streamerMode, customTitles[match.id]);
              const exactModel = resolveExactModel(match);
              const extraModels = formatExtraModelsBadge(resolveModelsUsed(match));
              const totalPrompts = resolveTotalPrompts(match);
              const oneShotPrompt = isOneShotMatch(match);
              const isFavorite = favorites.has(match.id);
              const isEditing = editingMatchId === match.id;

              return (
                <article
                  key={cardKey}
                  className={`chamfer-panel group flex flex-col justify-between p-4 transition-all ${outcomeLabelGlow(match.outcome)}`}
                >
                <div>
                  {/* Top Row: Source Pill + Project + Favorite Star + Outcome */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={`font-display shrink-0 border px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase ${sourcePillClass(match.source)}`}
                      >
                        {match.source}
                      </span>
                      {isLiveMatch(match, clock) && (
                        <span
                          title="Recently active · Live Spectator"
                          className="font-display shrink-0 border border-[#FF3B5C]/50 bg-[#FF3B5C]/15 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-[#FF8AA1]"
                        >
                          LIVE
                        </span>
                      )}
                      <span className="font-mono-tech truncate text-[10px] text-[#8B9BB4]">
                        {match.projectName}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(match.id)}
                        aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        title={isFavorite ? 'Remove favorite' : 'Favorite match'}
                        className={`p-1 transition-colors ${
                          isFavorite
                            ? 'text-[#FBBF24]'
                            : 'text-[#8B9BB4]/60 hover:text-[#FBBF24]'
                        }`}
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          fill={isFavorite ? 'currentColor' : 'none'}
                        />
                      </button>
                      <OutcomeBadge outcome={match.outcome} />
                    </div>
                  </div>

                  {/* Fighter Portrait + Exact Model Name + Agent Label */}
                  <div className="mt-3 flex items-center gap-3">
                    <MascotPortraitCanvas
                      mascotId={match.mascotId}
                      size={48}
                      mood={moodForMatch(match)}
                      className="border border-[#222B3C]"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <div
                          title={exactModel}
                          className="font-mono-tech truncate text-xs font-bold tracking-wide text-[#F8FAFC] sm:text-sm"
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
                          className="font-mono-tech inline-block border px-1.5 py-0.5 text-[10px] font-semibold tracking-wider uppercase"
                          style={{
                            borderColor: `${palette.glow}66`,
                            backgroundColor: `${palette.glow}18`,
                            color: palette.accentBright,
                          }}
                        >
                          {match.agentLabel}
                        </span>
                        {totalPrompts > 0 && (
                          <span className="font-mono-tech border border-[#222B3C] bg-[#0B0E14] px-1.5 py-0.5 text-[9.5px] font-semibold text-[#8B9BB4] uppercase">
                            PROMPTS: {totalPrompts}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Title with Inline Rename */}
                  {isEditing ? (
                    <div className="mt-3 flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={editingDraft}
                        onChange={(e) => setEditingDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitRename(match.id);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelRename();
                          }
                        }}
                        placeholder={match.title}
                        aria-label="Rename match title"
                        className="font-display min-w-0 flex-1 border border-[#00F0FF] bg-[#0B0E14] px-2 py-1 text-sm font-bold text-[#F8FAFC] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => commitRename(match.id)}
                        aria-label="Save title"
                        className="border border-[#10B981] bg-[#10B981]/20 p-1 text-[#10B981] hover:bg-[#10B981] hover:text-[#0B0E14]"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={cancelRename}
                        aria-label="Cancel rename"
                        className="border border-[#222B3C] bg-[#0B0E14] p-1 text-[#8B9BB4] hover:text-[#F8FAFC]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="mt-3 flex items-start justify-between gap-2">
                      <h2 className="font-display line-clamp-2 text-base font-bold tracking-wide text-[#F8FAFC] uppercase group-hover:text-[#00F0FF]">
                        {effectiveTitle}
                      </h2>
                      <button
                        type="button"
                        onClick={() => startRename(match)}
                        aria-label={`Rename ${effectiveTitle}`}
                        title="Rename replay"
                        className="mt-0.5 shrink-0 p-1 text-[#8B9BB4]/60 transition-colors hover:text-[#00F0FF]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Highlight Badges */}
                  <div className="mt-2.5 flex min-h-[24px] flex-wrap gap-1.5">
                    {oneShotPrompt && <OneShotPromptBadge />}
                    {match.badges.length > 0 ? (
                      match.badges.map((badge) => <HighlightBadgePill key={badge} badge={badge} />)
                    ) : !oneShotPrompt ? (
                      <span className="font-mono-tech text-[10px] text-[#8B9BB4]/70">
                        STANDARD RUN
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Match Stats Strip + Launch CTA */}
                <div className="mt-4 border-t border-[#222B3C] pt-3">
                  <div className="mb-3 grid grid-cols-3 gap-2 text-center">
                    <div className="bg-[#0B0E14] px-2 py-1.5">
                      <div className="flex items-center justify-center gap-1 text-[10px] text-[#8B9BB4]">
                        <Clock className="h-3 w-3" /> TIME
                      </div>
                      <div className="font-display text-xs font-bold text-[#F8FAFC]">
                        {formatDuration(match.durationMs)}
                      </div>
                    </div>
                    <div className="bg-[#0B0E14] px-2 py-1.5">
                      <div className="flex items-center justify-center gap-1 text-[10px] text-[#8B9BB4]">
                        <Coins className="h-3 w-3" /> COST
                      </div>
                      <div className="font-display text-xs font-bold text-[#F59E0B]">
                        ${match.stats.totalCostUsd.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-[#0B0E14] px-2 py-1.5">
                      <div className="flex items-center justify-center gap-1 text-[10px] text-[#8B9BB4]">
                        <Layers className="h-3 w-3" /> ROUNDS
                      </div>
                      <div className="font-display text-xs font-bold text-[#F8FAFC]">
                        {match.stats.turns}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectMatch(match.id)}
                      className="chamfer-btn font-display flex flex-1 items-center justify-center gap-2 border border-[#00F0FF]/70 bg-[#00F0FF]/12 py-2 text-xs font-bold tracking-widest text-[#00F0FF] uppercase transition-colors hover:bg-[#00F0FF] hover:text-[#0B0E14]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      WATCH REPLAY
                    </button>
                    <button
                      type="button"
                      onClick={() => onShareCard(match)}
                      title="Share PNG Card"
                      aria-label={`Share card for ${effectiveTitle}`}
                      className="chamfer-sm font-display inline-flex shrink-0 items-center gap-1 border border-[#222B3C] bg-[#0B0E14] px-2.5 py-2 text-[11px] font-bold tracking-wider text-[#8B9BB4] uppercase transition-colors hover:border-[#10B981]/60 hover:text-[#10B981]"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">SHARE</span>
                    </button>
                  </div>
                </div>
                </article>
              );
            });
          })()}
        </div>
      )}
    </main>
  );
}
