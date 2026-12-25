export interface ClipTrimRange {
  startMs: number;
  endMs: number;
}

export const MIN_CLIP_TRIM_MS = 500;

export function isValidClipTrim(range: ClipTrimRange, durationMs: number): boolean {
  return (
    Number.isFinite(durationMs) &&
    Number.isFinite(range.startMs) &&
    Number.isFinite(range.endMs) &&
    range.startMs >= 0 &&
    range.endMs <= durationMs &&
    range.endMs - range.startMs >= MIN_CLIP_TRIM_MS
  );
}

export function setClipTrimMarker(
  range: ClipTrimRange | null,
  marker: 'in' | 'out',
  timeMs: number,
  durationMs: number,
): ClipTrimRange | null {
  if (!Number.isFinite(durationMs) || durationMs < MIN_CLIP_TRIM_MS) return null;
  const current = range && isValidClipTrim(range, durationMs) ? range : null;
  if (!Number.isFinite(timeMs)) return current;

  const startMs = current?.startMs ?? 0;
  const endMs = current?.endMs ?? durationMs;
  if (marker === 'in') {
    return { startMs: Math.max(0, Math.min(timeMs, endMs - MIN_CLIP_TRIM_MS)), endMs };
  }
  return { startMs, endMs: Math.max(startMs + MIN_CLIP_TRIM_MS, Math.min(timeMs, durationMs)) };
}

export function resolveExportClipRange(
  requested: ClipTrimRange,
  durationMs: number,
  trimRange?: ClipTrimRange,
): ClipTrimRange {
  if (trimRange) {
    if (!isValidClipTrim(trimRange, durationMs)) throw new Error('Invalid clip trim range.');
    return trimRange;
  }

  const startMs = Math.max(0, Math.min(requested.startMs, durationMs - MIN_CLIP_TRIM_MS));
  return {
    startMs,
    endMs: Math.min(durationMs, Math.max(startMs + MIN_CLIP_TRIM_MS, requested.endMs)),
  };
}
