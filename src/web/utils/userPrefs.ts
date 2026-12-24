const CUSTOM_TITLES_KEY = 'clutchcast:customTitles:v1';
const FAVORITES_KEY = 'clutchcast:favorites:v1';

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') {
    return fallback;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota or storage restriction errors cleanly
  }
}

export function loadCustomTitles(): Record<string, string> {
  const parsed = safeReadJson<unknown>(CUSTOM_TITLES_KEY, {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) {
      result[k] = v.trim();
    }
  }
  return result;
}

/**
 * Save or clear (when blank) a custom title for a match ID.
 * Returns the updated Record<string, string>.
 */
export function saveCustomTitle(
  matchId: string,
  title: string,
  current?: Record<string, string>,
): Record<string, string> {
  const next = { ...(current ?? loadCustomTitles()) };
  const cleaned = title.trim();
  if (cleaned) {
    next[matchId] = cleaned;
  } else {
    delete next[matchId];
  }
  safeWriteJson(CUSTOM_TITLES_KEY, next);
  return next;
}

export function loadFavorites(): Set<string> {
  const parsed = safeReadJson<unknown>(FAVORITES_KEY, []);
  if (!Array.isArray(parsed)) {
    return new Set<string>();
  }
  return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
}

/**
 * Toggle a match ID in the favorites set and persist to localStorage.
 * Returns a fresh Set<string>.
 */
export function toggleFavoriteId(matchId: string, current?: Set<string>): Set<string> {
  const next = new Set(current ?? loadFavorites());
  if (next.has(matchId)) {
    next.delete(matchId);
  } else {
    next.add(matchId);
  }
  safeWriteJson(FAVORITES_KEY, Array.from(next));
  return next;
}

export async function migrateLocalMatchPrefs(): Promise<{
  titles: Record<string, string>;
  favorites: Set<string>;
} | undefined> {
  if (!globalThis.crypto?.subtle) return undefined;
  const ids = new Set([...Object.keys(loadCustomTitles()), ...loadFavorites()]);
  const legacy = [...ids].filter((id) => id.startsWith('local-'));
  if (!legacy.length) return undefined;

  const replacements = await Promise.all(legacy.map(async (id) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
    const hex = Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return [id, 'match-' + hex] as const;
  }));
  const titles = loadCustomTitles();
  const favorites = loadFavorites();
  for (const [previous, next] of replacements) {
    const title = titles[previous];
    if (title) titles[next] ??= title;
    delete titles[previous];
    if (favorites.delete(previous)) favorites.add(next);
  }
  safeWriteJson(CUSTOM_TITLES_KEY, titles);
  safeWriteJson(FAVORITES_KEY, [...favorites]);
  return { titles, favorites };
}
