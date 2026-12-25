export interface LiveMatchActivity {
  source: 'local' | 'demo' | 'upload';
  liveRevision?: string;
  liveUntil?: number;
}

export function isLiveMatch(match: LiveMatchActivity, now = Date.now()): boolean {
  return match.source === 'local' && Boolean(match.liveRevision) && (match.liveUntil ?? 0) > now;
}
