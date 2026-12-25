import { isLiveMatch } from '../../core/liveActivity.js';
import type { MatchSummary } from '../../core/types.js';

export type LiveAlertKind = 'VICTORY' | 'LOOP DETECTED' | 'TOKEN BURN';

export interface LiveAlert {
  matchId: string;
  kind: LiveAlertKind;
  title: string;
  body: string;
}

const BODIES: Record<LiveAlertKind, string> = {
  VICTORY: 'A live session completed a task.',
  'LOOP DETECTED': 'A live session repeated the same failure.',
  'TOKEN BURN': 'A live session reached a spending threshold.',
};

export function collectLiveAlerts(
  previous: readonly MatchSummary[],
  current: readonly MatchSummary[],
  now = Date.now(),
): LiveAlert[] {
  const previousById = new Map(previous.map((match) => [match.id, match]));
  const alerts: LiveAlert[] = [];
  for (const match of current) {
    if (!isLiveMatch(match, now)) continue;
    const prior = previousById.get(match.id);
    if (prior?.liveRevision === match.liveRevision) continue;
    const add = (kind: LiveAlertKind) => {
      alerts.push({ matchId: match.id, kind, title: 'ClutchCast · ' + kind, body: BODIES[kind] });
    };
    if (match.outcome === 'VICTORY' && prior?.outcome !== 'VICTORY') add('VICTORY');
    for (const badge of ['LOOP DETECTED', 'TOKEN BURN'] as const) {
      if (match.badges.includes(badge) && !prior?.badges.includes(badge)) add(badge);
    }
  }
  return alerts;
}
