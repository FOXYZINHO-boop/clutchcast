import {
  ArrowRight,
  Cpu,
  FileCode2,
  GitCompareArrows,
  Lock,
  Play,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  extractBeforeAfterContext,
  formatActionLogLabel,
  type AgentEvent,
  type MatchReplay,
  type ReasoningEffort,
} from '../../core/index.js';
import { resolveActiveModel } from '../utils/displayHelpers.js';

interface PlayInspectorProps {
  replay: MatchReplay;
  event: AgentEvent;
  streamerMode: boolean;
  onClose: () => void;
  onResumePlay: () => void;
  onJumpToEventId?: (eventId: string) => void;
}

function formatOffset(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function effortBadgeClass(effort: ReasoningEffort): string {
  switch (effort) {
    case 'max':
      return 'border-[#FF3B5C]/60 bg-[#FF3B5C]/15 text-[#FF3B5C]';
    case 'high':
      return 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]';
    case 'medium':
      return 'border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981]';
    case 'low':
    default:
      return 'border-[#22D3EE]/60 bg-[#22D3EE]/15 text-[#22D3EE]';
  }
}

function formatSafeDiffSummary(ev: AgentEvent): string | null {
  if (!ev.diff) return null;
  const verb = ev.type === 'FILE_CREATE' ? 'Created' : ev.type === 'FILE_DELETE' ? 'Removed' : 'Modified';
  return `${verb} code block (+${ev.diff.added} / -${ev.diff.removed})`;
}

export function PlayInspector({
  replay,
  event,
  streamerMode,
  onClose,
  onResumePlay,
  onJumpToEventId,
}: PlayInspectorProps) {
  const actionLabel = formatActionLogLabel(event);
  const effort: ReasoningEffort = event.reasoningEffort ?? 'low';
  const beforeAfter = extractBeforeAfterContext(replay, event);
  const isUserPrompt = event.type === 'USER_PROMPT';
  const rawPromptText = !streamerMode && isUserPrompt ? (event.detail ?? '').trim() : '';
  const decisionText = isUserPrompt
    ? streamerMode
      ? 'User prompt hidden while Streamer Mode is ON.'
      : rawPromptText || 'Human prompt received.'
    : (event.decision ?? event.detail ?? '').trim();
  const safeDiffSummary = formatSafeDiffSummary(event);
  const turnCost = event.costUsd ?? 0;
  const activeEventModel = event.model?.trim() ||
    resolveActiveModel(replay, replay.events.slice(0, replay.events.indexOf(event) + 1));

  return (
    <div className="absolute inset-y-0 right-0 z-30 flex w-full max-w-md">
      <aside
        role="dialog"
        aria-label="Play X-Ray Inspector"
        className="chamfer-panel flex h-full w-full flex-col overflow-hidden border-l-2 border-[#00F0FF]/60 bg-[#0D121D]/98 shadow-2xl backdrop-blur-sm"
      >
      {/* Top Header */}
      <header className="flex shrink-0 items-center justify-between border-b border-[#222B3C] bg-[#121722] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#00F0FF]" />
          <h3 className="font-display text-xs font-bold tracking-widest text-[#F8FAFC] uppercase">
            PLAY X-RAY
          </h3>
          {streamerMode && (
            <span className="inline-flex items-center gap-1 border border-[#00F0FF]/35 bg-[#00F0FF]/10 px-1.5 py-0.5 text-[9px] font-bold tracking-widest text-[#00F0FF] uppercase">
              <Lock className="h-2.5 w-2.5" />
              PRIVATE
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Play Inspector"
          className="border border-[#222B3C] bg-[#0B0E14] p-1 text-[#8B9BB4] transition-colors hover:border-[#00F0FF]/60 hover:text-[#F8FAFC]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </header>

      {/* Scrollable Inspector Body (stays strictly inside locked 100dvh container) */}
      <div className="action-log-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
        {/* 1. What Happened */}
        <div className="border border-[#222B3C] bg-[#0B0E14]/90 p-3">
          <div className="font-display text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
            WHAT HAPPENED
          </div>
          <div className="font-display mt-1 text-base font-bold tracking-wide text-[#F8FAFC]">
            {actionLabel}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[#8B9BB4]">
            <span>Model:</span>
            <span
              title={activeEventModel}
              className="font-mono-tech truncate font-semibold text-[#CBD5E1]"
            >
              {activeEventModel}
            </span>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="border border-[#222B3C]/80 bg-[#121722] px-2 py-1.5">
              <div className="font-display text-[9px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                TIME
              </div>
              <div className="font-mono-tech text-xs font-semibold text-[#F8FAFC]">
                {formatOffset(event.offsetMs)}
              </div>
            </div>

            <div className="border border-[#222B3C]/80 bg-[#121722] px-2 py-1.5">
              <div className="font-display text-[9px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                ROUND
              </div>
              <div className="font-mono-tech text-xs font-semibold text-[#F8FAFC]">
                {String(event.turn).padStart(2, '0')}
              </div>
            </div>

            <div className="border border-[#222B3C]/80 bg-[#121722] px-2 py-1.5">
              <div className="font-display text-[9px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                TURN COST
              </div>
              <div className="font-mono-tech text-xs font-semibold text-[#F59E0B]">
                ${turnCost.toFixed(2)}
              </div>
            </div>

            <div className="border border-[#222B3C]/80 bg-[#121722] px-2 py-1.5">
              <div className="font-display text-[9px] font-bold tracking-wider text-[#8B9BB4] uppercase">
                EFFORT
              </div>
              <span
                className={`font-display mt-0.5 inline-block border px-1.5 py-0 text-[10px] font-bold tracking-wider uppercase ${effortBadgeClass(effort)}`}
              >
                {effort}
              </span>
            </div>
          </div>
        </div>

        {/* 2. Files / Tools Affected */}
        {(event.filePath || event.toolName || event.command || event.subagentRole || event.diff) && (
          <div className="border border-[#222B3C] bg-[#0B0E14]/90 p-3">
            <div className="font-display mb-2 flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
              {event.command ? (
                <Terminal className="h-3 w-3 text-[#00F0FF]" />
              ) : event.toolName ? (
                <Wrench className="h-3 w-3 text-[#A78BFA]" />
              ) : (
                <FileCode2 className="h-3 w-3 text-[#10B981]" />
              )}
              FILES & TOOLS AFFECTED
            </div>

            {event.filePath && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tech break-all text-xs text-[#00F0FF]">
                  {event.filePath}
                </span>
                {event.diff && (
                  <span className="font-mono-tech flex shrink-0 items-center gap-2 text-xs font-bold">
                    <span className="text-[#10B981]">+{event.diff.added}</span>
                    <span className="text-[#FF3B5C]">-{event.diff.removed}</span>
                  </span>
                )}
              </div>
            )}

            {event.toolName && (
              <div className="mt-1.5 flex items-center gap-2">
                <span className="font-display border border-[#A78BFA]/50 bg-[#A78BFA]/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#C4B5FD] uppercase">
                  {event.toolName}
                </span>
              </div>
            )}

            {event.subagentRole && (
              <div className="mt-1.5 flex items-center gap-2">
                <span className="font-display border border-[#C084FC]/50 bg-[#C084FC]/15 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#E9D5FF] uppercase">
                  HELPER: {event.subagentRole}
                </span>
              </div>
            )}

            {event.command && (
              <div className="font-mono-tech mt-2 border border-[#222B3C] bg-[#121722] px-2.5 py-1.5 text-[11px] break-all text-[#F8FAFC]">
                <span className="mr-1.5 text-[#00F0FF]">$</span>
                {event.command}
              </div>
            )}

            {/* Strict Privacy Shield on diff snippets */}
            {streamerMode ? (
              safeDiffSummary && (
                <div className="font-mono-tech mt-2 border border-[#00F0FF]/25 bg-[#121722]/80 px-2.5 py-1.5 text-[11px] text-[#8B9BB4]">
                  {safeDiffSummary}
                </div>
              )
            ) : event.diff?.snippet ? (
              <pre className="action-log-scroll font-mono-tech mt-2 max-h-40 overflow-auto border border-[#222B3C] bg-[#080B11] p-2.5 text-[10.5px] leading-relaxed">
                {event.diff.snippet.split('\n').map((line, i) => {
                  const tone = line.startsWith('+')
                    ? 'text-[#10B981]'
                    : line.startsWith('-')
                      ? 'text-[#FF3B5C]'
                      : 'text-[#8B9BB4]';
                  return (
                    <div key={`${event.id}-diff-${i}`} className={tone}>
                      {line}
                    </div>
                  );
                })}
              </pre>
            ) : (
              safeDiffSummary && (
                <div className="font-mono-tech mt-2 text-[11px] text-[#8B9BB4]">
                  {safeDiffSummary}
                </div>
              )
            )}
          </div>
        )}

        {/* 3. Agent Decision / User Prompt */}
        <div className="border border-[#222B3C] bg-[#0B0E14]/90 p-3">
          <div className="font-display mb-1.5 flex items-center gap-1.5 text-[10px] font-bold tracking-widest text-[#8B9BB4] uppercase">
            <Cpu className="h-3 w-3 text-[#00F0FF]" />
            {isUserPrompt ? 'USER PROMPT' : 'AGENT DECISION'}
          </div>
          {decisionText ? (
            <p className="font-mono-tech text-[11.5px] leading-relaxed text-[#E2E8F0]">
              {decisionText}
            </p>
          ) : (
            <p className="font-mono-tech text-[11px] text-[#8B9BB4]">
              Executed {actionLabel.toLowerCase()} during Round {event.turn}.
            </p>
          )}

          {!streamerMode && event.rawError && (
            <pre className="action-log-scroll font-mono-tech mt-2 max-h-28 overflow-auto border border-[#FF3B5C]/40 bg-[#FF3B5C]/10 p-2 text-[10px] text-[#FCA5A5]">
              {event.rawError}
            </pre>
          )}
        </div>

        {/* 4. Before vs. After Card (CLUTCH & LOOP DETECTED) */}
        {beforeAfter && (
          <div className="border border-[#00F0FF]/40 bg-[#0B0E14]/95 p-3">
            <div className="font-display mb-2 flex items-center justify-between text-[10px] font-bold tracking-widest uppercase">
              <span className="inline-flex items-center gap-1.5 text-[#00F0FF]">
                <GitCompareArrows className="h-3.5 w-3.5" />
                BEFORE VS. AFTER
              </span>
              <span
                className={
                  beforeAfter.kind === 'CLUTCH' ? 'text-[#10B981]' : 'text-[#F59E0B]'
                }
              >
                {beforeAfter.kind === 'CLUTCH' ? 'CLUTCH RECOVERY' : 'LOOP BREAK'}
              </span>
            </div>

            <div className="space-y-2">
              <div className="border-l-2 border-[#FF3B5C] bg-[#FF3B5C]/10 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-[10px] font-bold tracking-wider text-[#FF3B5C] uppercase">
                    BEFORE — {beforeAfter.beforeTitle}
                  </span>
                  {beforeAfter.beforeEventId && onJumpToEventId && (
                    <button
                      type="button"
                      onClick={() => onJumpToEventId(beforeAfter.beforeEventId!)}
                      className="font-display text-[9px] font-bold tracking-wider text-[#FCA5A5] uppercase underline hover:text-[#F8FAFC]"
                    >
                      Inspect
                    </button>
                  )}
                </div>
                <p className="font-mono-tech mt-1 text-[11px] leading-relaxed text-[#E2E8F0]">
                  {beforeAfter.beforeDetail}
                </p>
              </div>

              <div className="flex justify-center text-[#8B9BB4]">
                <ArrowRight className="h-3.5 w-3.5 rotate-90" />
              </div>

              <div className="border-l-2 border-[#10B981] bg-[#10B981]/10 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-[10px] font-bold tracking-wider text-[#10B981] uppercase">
                    AFTER — {beforeAfter.afterTitle}
                  </span>
                  {beforeAfter.afterEventId && onJumpToEventId && (
                    <button
                      type="button"
                      onClick={() => onJumpToEventId(beforeAfter.afterEventId!)}
                      className="font-display text-[9px] font-bold tracking-wider text-[#6EE7B7] uppercase underline hover:text-[#F8FAFC]"
                    >
                      Inspect
                    </button>
                  )}
                </div>
                <p className="font-mono-tech mt-1 text-[11px] leading-relaxed text-[#E2E8F0]">
                  {beforeAfter.afterDetail}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer CTA: Resume Play */}
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[#222B3C] bg-[#121722] px-4 py-2.5">
        <span className="font-mono-tech text-[10px] text-[#8B9BB4]">Esc to close</span>
        <button
          type="button"
          onClick={onResumePlay}
          className="chamfer-btn font-display inline-flex items-center gap-1.5 border border-[#00F0FF] bg-[#00F0FF] px-4 py-1.5 text-xs font-bold tracking-widest text-[#0B0E14] uppercase transition-opacity hover:opacity-90"
        >
          <Play className="h-3.5 w-3.5" />
          RESUME PLAY
        </button>
      </footer>
      </aside>
    </div>
  );
}
