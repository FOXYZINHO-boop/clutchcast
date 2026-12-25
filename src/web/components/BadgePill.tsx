import type { HighlightBadgeType, MatchOutcome } from '../../core/types.js';

export function HighlightBadgePill({ badge }: { badge: HighlightBadgeType }) {
  const styles: Record<HighlightBadgeType, string> = {
    'ONE-SHOT': 'border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981]',
    CLUTCH: 'border-[#00F0FF]/60 bg-[#00F0FF]/15 text-[#00F0FF]',
    'TOKEN BURN': 'border-[#FF3B5C]/60 bg-[#FF3B5C]/15 text-[#FF3B5C]',
    'LOOP DETECTED': 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]',
  };

  return (
    <span
      className={`chamfer-sm font-display inline-flex items-center border px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase ${styles[badge]}`}
    >
      {badge}
    </span>
  );
}

export function OneShotPromptBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      title="Solved in a single human prompt"
      className={`chamfer-sm font-display inline-flex items-center border border-[#00F0FF]/70 bg-[#10B981]/20 font-bold tracking-wider text-[#6EE7B7] uppercase ${
        compact ? 'px-1.5 py-0 text-[9.5px]' : 'px-2 py-0.5 text-[10.5px]'
      }`}
    >
      1-SHOT
    </span>
  );
}

export function OutcomeBadge({ outcome }: { outcome: MatchOutcome }) {
  const styles: Record<MatchOutcome, string> = {
    VICTORY: 'border-[#10B981] bg-[#10B981]/15 text-[#10B981]',
    DEFEAT: 'border-[#FF3B5C] bg-[#FF3B5C]/15 text-[#FF3B5C]',
    ABORTED: 'border-[#F59E0B] bg-[#F59E0B]/15 text-[#F59E0B]',
  };

  return (
    <span
      className={`chamfer-sm font-display inline-flex items-center border px-2.5 py-0.5 text-xs font-bold tracking-widest uppercase ${styles[outcome]}`}
    >
      {outcome}
    </span>
  );
}
