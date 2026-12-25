import type { AgentMascotId, ReasoningEffort } from './types.js';

export interface AgentIdentity {
  mascotId: AgentMascotId;
  agentLabel: string;
  cleanModelName: string;
}

/**
 * Formats raw model identifiers (e.g. `claude-sonnet-4-20250514`, `gemini-2.5-pro`, `deepseek-r1`)
 * into clean broadcast-ready uppercase labels.
 */
export function formatCleanModelName(rawModel: string): string {
  const trimmed = rawModel.trim();
  if (!trimmed) return 'AI MODEL';

  const normalized = trimmed
    .toLowerCase()
    .replace(/^models\//, '')
    .replace(/^(anthropic|openai|google|deepseek|xai|cursor)\//, '');

  // Claude family
  if (normalized.includes('claude')) {
    const family = normalized.includes('opus')
      ? 'OPUS'
      : normalized.includes('haiku')
        ? 'HAIKU'
        : normalized.includes('sonnet')
          ? 'SONNET'
          : '';

    // Strip 8-digit release dates (e.g. -20250514) and preview/latest tags before version extraction
    const withoutDate = normalized
      .replace(/[-_]?20\d{6}\b/g, '')
      .replace(/[-_]?(preview|latest|beta|alpha|exp|v\d+:\d+)\b/g, '');

    // Match versions like 4, 4-5, 3-7, 3.5 (avoid picking up minor patch like -1 if major is 4 and followed by date)
    const afterFamily = family ? withoutDate.split(family.toLowerCase())[1] ?? '' : withoutDate;
    const beforeFamily = family ? withoutDate.split(family.toLowerCase())[0] ?? '' : '';

    // claude-sonnet-4-20250514 -> 4; claude-3-5-sonnet -> 3.5; claude-opus-4-1 -> 4
    const majorAfter = afterFamily.match(/(?:^|[-_.])(\d)(?:[-_.](\d))?(?:$|[-_])/);
    const majorBefore = beforeFamily.match(/(?:^|[-_.])(\d)(?:[-_.](\d))?(?:$|[-_])/);

    let version = '';
    if (majorAfter?.[1]) {
      version = majorAfter[1];
    } else if (majorBefore?.[1]) {
      version = majorBefore[2] ? `${majorBefore[1]}.${majorBefore[2]}` : majorBefore[1];
    }

    if (family && version) return `CLAUDE ${family} ${version}`;
    if (family) return `CLAUDE ${family}`;
    return 'CLAUDE';
  }

  // Gemini family
  if (normalized.includes('gemini')) {
    if (normalized.includes('ultra')) return 'GEMINI ULTRA';
    if (normalized.includes('flash')) return 'GEMINI FLASH';
    if (normalized.includes('pro')) return 'GEMINI PRO';
    return 'GEMINI';
  }

  // DeepSeek family
  if (normalized.includes('deepseek')) {
    if (/(?:^|[-_.\s])r1(?:$|[-_.\s])|reasoner/.test(normalized)) return 'DEEPSEEK R1';
    if (/(?:^|[-_.\s])v3(?:$|[-_.\s])/.test(normalized)) return 'DEEPSEEK V3';
    if (normalized.includes('coder')) return 'DEEPSEEK CODER';
    return 'DEEPSEEK';
  }

  // Codex family
  if (normalized.includes('codex')) {
    return 'CODEX';
  }

  // Muse family
  if (normalized.includes('muse')) {
    return 'MUSE';
  }

  // Cursor family
  if (normalized.includes('cursor')) {
    return 'CURSOR';
  }

  // Antigravity
  if (normalized.includes('antigravity')) {
    return 'ANTIGRAVITY';
  }

  // Graceful fallback: strip release date suffixes & punctuation noise
  const cleaned = normalized
    .replace(/[-_]?20\d{2}[-_]?\d{2}[-_]?\d{2}\b/g, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  return cleaned || 'AI MODEL';
}

/**
 * Resolves mascot artwork ID, broadcast agent label, and clean model name.
 * Antigravity and Gemini both map to `mascotId: 'antigravity'` with their respective label.
 */
export function resolveAgentIdentity(agent: string, model: string): AgentIdentity {
  const cleanModelName = formatCleanModelName(model);
  const agentLower = agent.trim().toLowerCase();
  const modelLower = model.trim().toLowerCase();

  // Check explicit agent identity first
  if (agentLower.includes('antigravity')) {
    return { mascotId: 'antigravity', agentLabel: 'ANTIGRAVITY', cleanModelName };
  }
  if (agentLower.includes('gemini')) {
    return { mascotId: 'antigravity', agentLabel: 'GEMINI', cleanModelName };
  }
  if (agentLower.includes('cursor')) {
    return { mascotId: 'cursor', agentLabel: 'CURSOR', cleanModelName };
  }
  if (agentLower.includes('deepseek')) {
    return { mascotId: 'deepseek', agentLabel: 'DEEPSEEK', cleanModelName };
  }
  if (agentLower.includes('codex')) {
    return { mascotId: 'codex', agentLabel: 'CODEX', cleanModelName };
  }
  if (agentLower.includes('muse')) {
    return { mascotId: 'muse', agentLabel: 'MUSE', cleanModelName };
  }
  if (agentLower.includes('claude')) {
    return { mascotId: 'claude', agentLabel: 'CLAUDE CODE', cleanModelName };
  }

  // Fall back to model string when agent is generic or empty
  if (modelLower.includes('antigravity')) {
    return { mascotId: 'antigravity', agentLabel: 'ANTIGRAVITY', cleanModelName };
  }
  if (modelLower.includes('gemini')) {
    return { mascotId: 'antigravity', agentLabel: 'GEMINI', cleanModelName };
  }
  if (modelLower.includes('deepseek')) {
    return { mascotId: 'deepseek', agentLabel: 'DEEPSEEK', cleanModelName };
  }
  if (modelLower.includes('codex')) {
    return { mascotId: 'codex', agentLabel: 'CODEX', cleanModelName };
  }
  if (modelLower.includes('muse')) {
    return { mascotId: 'muse', agentLabel: 'MUSE', cleanModelName };
  }
  if (modelLower.includes('cursor')) {
    return { mascotId: 'cursor', agentLabel: 'CURSOR', cleanModelName };
  }
  if (modelLower.includes('claude')) {
    return { mascotId: 'claude', agentLabel: 'CLAUDE CODE', cleanModelName };
  }

  const fallbackLabel = agent.trim() ? agent.trim().toUpperCase() : 'AI AGENT';
  return {
    mascotId: 'generic',
    agentLabel: fallbackLabel,
    cleanModelName,
  };
}

/**
 * Estimates per-step reasoning effort tier from that isolated step's thinking text length,
 * output tokens, and active consecutive failure streak.
 *
 * When a step has NO explicit thinking block (`thinkingChars === 0`), normal code/tool
 * outputs stay in `'low'` or `'medium'`; `'high'` / `'max'` are reserved for genuine
 * deep thinking blocks or severe active multi-failure crunch.
 */
export function estimateReasoningEffort(
  thinkingChars: number,
  outputTokens: number,
  consecutiveFails = 0,
): ReasoningEffort {
  const chars = Math.max(0, Number.isFinite(thinkingChars) ? thinkingChars : 0);
  const tokens = Math.max(0, Number.isFinite(outputTokens) ? outputTokens : 0);
  const fails = Math.max(0, Number.isFinite(consecutiveFails) ? consecutiveFails : 0);

  if (chars > 0) {
    if (chars >= 2_400 || (chars >= 1_200 && fails >= 2) || (chars >= 600 && fails >= 3)) {
      return 'max';
    }
    if (chars >= 900 || (chars >= 300 && fails >= 2)) {
      return 'high';
    }
    if (chars >= 250 || tokens >= 1_000 || fails >= 1) {
      return 'medium';
    }
    return 'low';
  }

  // No explicit thinking block in this step
  if (fails >= 4) {
    return 'max';
  }
  if (fails >= 3) {
    return 'high';
  }
  if (fails >= 1 || tokens >= 1_200) {
    return 'medium';
  }
  return 'low';
}

/**
 * Tracks exact model identifiers seen across turns in a session,
 * resolving primary model (most frequent, tie-broken by last active)
 * and deduplicated `modelsUsed` (primary model first).
 */
export class SessionModelTracker {
  private readonly counts = new Map<string, number>();
  private readonly order: string[] = [];
  private readonly lastSeen = new Map<string, number>();
  private sequence = 0;
  private active?: string;

  public record(rawModel: string | undefined): string | undefined {
    const trimmed = rawModel?.trim();
    if (!trimmed) return this.active;
    this.active = trimmed;
    this.lastSeen.set(trimmed, ++this.sequence);
    if (!this.counts.has(trimmed)) {
      this.order.push(trimmed);
    }
    this.counts.set(trimmed, (this.counts.get(trimmed) ?? 0) + 1);
    return trimmed;
  }

  public current(): string | undefined {
    return this.active;
  }

  public resolve(fallback = 'Unknown model'): { primaryModel: string; modelsUsed: string[] } {
    if (this.order.length === 0) {
      return { primaryModel: fallback, modelsUsed: [] };
    }
    let primary = this.active ?? this.order[0]!;
    let bestCount = -1;
    for (const m of this.order) {
      const c = this.counts.get(m) ?? 0;
      if (c > bestCount || (c === bestCount && this.lastSeen.get(m)! > this.lastSeen.get(primary)!)) {
        bestCount = c;
        primary = m;
      }
    }
    const others = this.order.filter((m) => m !== primary);
    return {
      primaryModel: primary,
      modelsUsed: [primary, ...others],
    };
  }
}
