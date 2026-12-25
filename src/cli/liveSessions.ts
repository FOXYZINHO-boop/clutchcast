import { createHash } from 'node:crypto';
import { isLiveMatch, type LiveMatchActivity } from '../core/liveActivity.js';

const LIVE_WINDOW_MS = 60_000;
export const LIVE_SCAN_INTERVAL_MS = 2_500;

export function liveUntilForMtime(mtimeMs: number, now = Date.now()): number {
  if (!Number.isFinite(mtimeMs) || mtimeMs <= 0 || mtimeMs > now + 1_000) return 0;
  return Math.floor(mtimeMs) + LIVE_WINDOW_MS;
}

export function getLiveMatchRevision(
  replays: readonly (LiveMatchActivity & { id: string })[],
  now = Date.now(),
): string {
  const liveState = replays.map((replay) => [
    replay.id,
    replay.liveRevision,
    isLiveMatch(replay, now),
  ]);
  return createHash('sha256').update(JSON.stringify(liveState)).digest('hex');
}
