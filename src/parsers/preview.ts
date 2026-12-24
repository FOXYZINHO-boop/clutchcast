/** Bounded preview of valid JSONL objects, skipping malformed lines. */
export function* previewJsonl(raw: string, limit: number): Generator<Record<string, unknown>> {
  let remaining = limit;
  for (const [line] of raw.matchAll(/[^\r\n]+/g)) {
    if (!line.trimStart().startsWith('{')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    yield parsed as Record<string, unknown>;
    if (--remaining === 0) break;
  }
}
