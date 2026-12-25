const MAX_TIMESTAMP_MS = 8.64e15;

export function parseTimestamp(raw: unknown, fallbackMs: number): number {
  const parsed =
    typeof raw === 'number'
      ? Math.round(Math.abs(raw) < 1e12 ? raw * 1000 : raw)
      : typeof raw === 'string' && raw.trim()
        ? Date.parse(raw)
        : NaN;
  return Number.isFinite(parsed) && Math.abs(parsed) <= MAX_TIMESTAMP_MS ? parsed : fallbackMs;
}

export function initialTimestamp<T>(
  entries: Iterable<T>,
  readTimestamp: (entry: T) => unknown,
  fallbackMs: number,
): number {
  for (const entry of entries) {
    const parsed = parseTimestamp(readTimestamp(entry), NaN);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}
