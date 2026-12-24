import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  CheckCircle2,
  Eye,
  FileEdit,
  FilePlus2,
  Flame,
  Globe,
  Plug,
  Sparkles,
  Terminal,
  Trash2,
  Trophy,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  formatActionLogLabel,
  groupActionLogEvents,
  type AgentEvent,
} from '../../core/index.js';

export { formatActionLogLabel };

interface KillfeedProps {
  events: AgentEvent[];
  activeEventId?: string;
  isPlaying: boolean;
  onSelectEvent: (offsetMs: number) => void;
  onInspectEvent?: (event: AgentEvent) => void;
}

const BOTTOM_THRESHOLD_PX = 32;

function formatOffset(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function iconForEvent(ev: AgentEvent) {
  switch (ev.type) {
    case 'FILE_READ':
      return <Eye className="h-3.5 w-3.5 shrink-0 text-[#00F0FF]" />;
    case 'FILE_EDIT':
      return <FileEdit className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />;
    case 'FILE_CREATE':
      return <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />;
    case 'FILE_DELETE':
      return <Trash2 className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />;
    case 'PANIC_DELETE':
      return <Trash2 className="h-3.5 w-3.5 shrink-0 text-[#FF3B5C]" />;
    case 'WEB_SEARCH':
      return <Globe className="h-3.5 w-3.5 shrink-0 text-[#00F0FF]" />;
    case 'MCP_CALL':
      return <Plug className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />;
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
    case 'SUBAGENT_RETURN':
      return <Users className="h-3.5 w-3.5 shrink-0 text-[#C084FC]" />;
    case 'OVERHEAT':
      return <Flame className="h-3.5 w-3.5 shrink-0 text-[#FF3B5C]" />;
    case 'COMMAND_RUN':
      return <Terminal className="h-3.5 w-3.5 shrink-0 text-[#8B9BB4]" />;
    case 'TEST_PASS':
      return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />;
    case 'BIG_BUILD_WIN':
      return <Trophy className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />;
    case 'TEST_FAIL':
      return <XCircle className="h-3.5 w-3.5 shrink-0 text-[#FF3B5C]" />;
    case 'ERROR':
      return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#FF3B5C]" />;
    case 'TOKEN_UPDATE':
      return <Flame className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />;
    case 'HIGHLIGHT':
      return ev.highlight === 'TOKEN BURN' ? (
        <Flame className="h-3.5 w-3.5 shrink-0 text-[#FF3B5C]" />
      ) : ev.highlight === 'CLUTCH' || ev.highlight === 'ONE-SHOT' ? (
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
      ) : (
        <Zap className="h-3.5 w-3.5 shrink-0 text-[#F59E0B]" />
      );
    default:
      return <Zap className="h-3.5 w-3.5 shrink-0 text-[#00F0FF]" />;
  }
}

function accentBorderForEvent(ev: AgentEvent): string {
  switch (ev.type) {
    case 'FILE_EDIT':
    case 'FILE_CREATE':
    case 'TEST_PASS':
      return 'border-l-[#10B981]';
    case 'BIG_BUILD_WIN':
      return 'border-l-[#10B981] bg-[#10B981]/12';
    case 'TEST_FAIL':
    case 'ERROR':
    case 'PANIC_DELETE':
    case 'OVERHEAT':
      return 'border-l-[#FF3B5C] bg-[#FF3B5C]/10';
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
    case 'SUBAGENT_RETURN':
    case 'MCP_CALL':
      return 'border-l-[#A78BFA] bg-[#A78BFA]/8';
    case 'FILE_DELETE':
      return 'border-l-[#F59E0B]';
    case 'HIGHLIGHT':
      return ev.highlight === 'TOKEN BURN'
        ? 'border-l-[#FF3B5C] bg-[#FF3B5C]/15'
        : ev.highlight === 'CLUTCH' || ev.highlight === 'ONE-SHOT'
          ? 'border-l-[#10B981] bg-[#10B981]/12'
          : 'border-l-[#F59E0B] bg-[#F59E0B]/12';
    default:
      return 'border-l-[#00F0FF]/70';
  }
}

export function Killfeed({
  events,
  activeEventId,
  isPlaying,
  onSelectEvent,
  onInspectEvent,
}: KillfeedProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const programmaticScrollRef = useRef<boolean>(false);
  const programmaticTimerRef = useRef<number | null>(null);
  const [autoScrollPaused, setAutoScrollPaused] = useState<boolean>(false);

  const entries = useMemo(() => groupActionLogEvents(events), [events]);
  const latestEntry = entries[entries.length - 1];
  const latestSignature = latestEntry
    ? `${entries.length}:${latestEntry.id}:${latestEntry.count}`
    : '0';

  // Reset auto-scroll pause cleanly when timeline restarts or switches matches/modes
  useEffect(() => {
    if (entries.length <= 1) {
      setAutoScrollPaused(false);
    }
  }, [entries.length]);

  useEffect(() => {
    return () => {
      if (programmaticTimerRef.current !== null) {
        window.clearTimeout(programmaticTimerRef.current);
      }
    };
  }, []);

  // Auto-scroll smoothly during Play unless the user scrolled up manually
  useEffect(() => {
    if (!isPlaying || autoScrollPaused) return;
    const el = listRef.current;
    if (!el) return;

    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    if (programmaticTimerRef.current !== null) {
      window.clearTimeout(programmaticTimerRef.current);
    }
    programmaticTimerRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
      programmaticTimerRef.current = null;
    }, 80);
  }, [latestSignature, isPlaying, autoScrollPaused]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;

    if (programmaticScrollRef.current) {
      if (distanceFromBottom <= BOTTOM_THRESHOLD_PX) {
        programmaticScrollRef.current = false;
      }
      return;
    }

    if (distanceFromBottom > BOTTOM_THRESHOLD_PX) {
      setAutoScrollPaused(true);
    } else {
      setAutoScrollPaused(false);
    }
  };

  const handleJumpToLive = () => {
    const el = listRef.current;
    setAutoScrollPaused(false);
    if (!el) return;

    programmaticScrollRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    if (programmaticTimerRef.current !== null) {
      window.clearTimeout(programmaticTimerRef.current);
    }
    programmaticTimerRef.current = window.setTimeout(() => {
      programmaticScrollRef.current = false;
      programmaticTimerRef.current = null;
    }, 400);
  };

  return (
    <section className="chamfer-panel flex h-full min-h-0 flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between border-b border-[#222B3C] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 bg-[#FF3B5C]" />
          <h2 className="font-display text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
            ACTION LOG
          </h2>
        </div>
        <span className="font-mono-tech text-[10px] text-[#8B9BB4]">{entries.length}</span>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={listRef}
          onScroll={handleScroll}
          className="action-log-scroll min-h-0 flex-1 space-y-1 overflow-y-auto p-2"
        >
          {entries.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-[#8B9BB4]">
              Waiting for first move…
            </div>
          ) : (
            entries.map((entry) => {
              const isActive = Boolean(activeEventId && entry.eventIds.includes(activeEventId));
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (onInspectEvent) {
                      onInspectEvent(entry.event);
                    } else {
                      onSelectEvent(entry.offsetMs);
                    }
                  }}
                  title="Click to inspect play"
                  className={`flex w-full items-center gap-2 border border-l-2 border-[#222B3C]/80 px-2.5 py-1.5 text-left transition-colors hover:border-[#00F0FF]/50 hover:bg-[#192130] ${accentBorderForEvent(entry.event)} ${
                    isActive ? 'ring-1 ring-[#00F0FF]/70' : 'bg-[#0B0E14]/70'
                  }`}
                >
                  {iconForEvent(entry.event)}
                  <span className="font-mono-tech flex min-w-0 flex-1 items-center gap-1.5 text-[11px] font-medium text-[#F8FAFC]">
                    <span className="truncate">{entry.label}</span>
                    {entry.count > 1 && (
                      <span className="font-display shrink-0 border border-[#00F0FF]/40 bg-[#00F0FF]/12 px-1 py-0 text-[10px] font-bold text-[#00F0FF]">
                        ×{entry.count}
                      </span>
                    )}
                  </span>
                  <span className="font-mono-tech shrink-0 text-[10px] text-[#8B9BB4]">
                    {formatOffset(entry.offsetMs)}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Floating Jump to live button when user scrolls up */}
        {autoScrollPaused && entries.length > 0 && (
          <button
            type="button"
            onClick={handleJumpToLive}
            className="chamfer-sm font-display absolute bottom-2.5 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 border border-[#00F0FF] bg-[#0B0E14]/95 px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#00F0FF] uppercase shadow-[0_0_12px_rgba(0,240,255,0.28)] transition-colors hover:bg-[#00F0FF] hover:text-[#0B0E14]"
          >
            <ArrowDown className="h-3 w-3" />
            Jump to live
          </button>
        )}
      </div>
    </section>
  );
}
