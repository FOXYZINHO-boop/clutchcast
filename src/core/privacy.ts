import { formatActionLogLabel } from './actionLog.js';
import { formatCleanModelName } from './models.js';
import { generateMatchTitle } from './titleGenerator.js';
import type { AgentEvent, HighlightMoment, MatchReplay } from './types.js';

const GENERIC_DIRS = new Set([
  'src',
  'lib',
  'app',
  'core',
  'api',
  'web',
  'cli',
  'ui',
  'tests',
  'test',
  'spec',
  'specs',
  'components',
  'hooks',
  'utils',
  'config',
  'scripts',
  'public',
  'docs',
  'parsers',
  'services',
  'models',
  'routes',
  'pages',
  'styles',
  'assets',
  'shared',
  'types',
  'packages',
  'server',
  'client',
]);

const SAFE_FILE_EXTENSION = /^(?:\.(?:test|spec|d))?\.(?:[cm]?[jt]sx?|jsonl?|css|scss|html|mdx?|py|rb|go|rs|java|kt|swift|cs|cpp|c|h|hpp|sql|sh|ps1|ya?ml|toml|txt|svg|png|env|xml)$/i;
const CLAUDE_FAMILY = '(?:sonnet|opus|haiku|instant)';
const MODEL_VERSION = '\\d{1,2}(?:[-.]\\d{1,2})?';
const RELEASE_MONTH = '(?:0[1-9]|1[0-2])';
const RELEASE_DAY = '(?:0[1-9]|[12]\\d|3[01])';
const MODEL_RELEASE = '(?:(?:20\\d{2}-?)?' + RELEASE_MONTH + '-?' + RELEASE_DAY +
  '|' + RELEASE_MONTH + '-20\\d{2}|00[1-9])';
const MODEL_TAG = '(?:latest|preview)';

export const PUBLIC_MODEL = new RegExp(
  '^(?:(?:models|anthropic|openai|google|deepseek|cursor|xai)/)?(?:' +
    'claude(?:-' + CLAUDE_FAMILY + '(?:-' + MODEL_VERSION + ')?|-' + MODEL_VERSION + '(?:-' + CLAUDE_FAMILY + ')?)?' +
    '|gemini(?:-' + MODEL_VERSION + ')?(?:-(?:flash(?:-lite|-thinking)?|lite|pro|ultra|exp|neon|hydrogen|carbon|tiered))?' +
    '|gpt-\\d{1,2}(?:\\.\\d{1,2})?o?(?:-(?:mini|nano|pro|turbo|codex(?:-mini|-max)?|chat))?' +
    '|o[134](?:-(?:mini|pro))?' +
    '|(?:codex|cursor|composer|deepseek|antigravity|muse)(?:-(?:mini|small|fast|slow|agent|chat|r1|v?\\d{1,2}(?:\\.\\d{1,2})?|reasoner|coder|pro|flash))?' +
    ')(?:-' + MODEL_TAG + '(?:-' + MODEL_RELEASE + ')?|-' + MODEL_RELEASE + '(?:-' +
    MODEL_TAG + ')?)?(?:-(?:high|medium|low))?$',
  'i',
);

export function isPublicModelId(model: string): boolean {
  return PUBLIC_MODEL.test(model.trim());
}

export function privateModelName(model: string): string {
  return isPublicModelId(model) ? formatCleanModelName(model) : 'AI MODEL';
}

export const TEST_VALIDATION_RE =
  /\b(test|vitest|jest|pytest|mocha|ava|rspec|unittest|lint|eslint|prettier|typecheck|tsc|mypy|pyright|check|verify)\b/i;

export function getSafeCommandLabel(event: Pick<AgentEvent, 'toolName' | 'command' | 'summary'>) {
  if (TEST_VALIDATION_RE.test([event.toolName, event.command, event.summary].join(' '))) {
    return 'Test command';
  }
  if (/^(?:Search command|rg|grep|find|fd|ls|cat|head|tail)\b/i.test(event.command?.trim() ?? '')) {
    return 'Search command';
  }
  return 'Terminal command';
}

const SAFE_SUBAGENT_ROLES = new Set(['SEARCH', 'EXPLORE', 'TEST', 'CODE', 'HELPER']);

const ABSOLUTE_PATH_PATTERNS: RegExp[] = [
  /(?:^|[\s"'`(=])([A-Za-z]:\\(?:[^\\\s"'`<>|]+\\)*[^\\\s"'`<>|]*)/g,
  /(?:^|[\s"'`(=])([A-Za-z]:\/(?:[^/\s"'`<>|]+\/)*[^/\s"'`<>|]*)/g,
  /(?:^|[\s"'`(=])(\/(?:Users|home|var|etc|opt|mnt|Volumes|root|tmp|private)\/[^\s"'`<>|),;]+)/g,
];

const SECRET_RULES: Array<{ pattern: RegExp; replacement: string }> = [
  // JWTs (3 dot-separated base64url segments starting with eyJ)
  {
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    replacement: '[REDACTED_JWT]',
  },
  // Anthropic / OpenAI / Stripe / generic sk- keys
  {
    pattern: /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  // GitHub tokens
  {
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g,
    replacement: '[REDACTED_GH_TOKEN]',
  },
  {
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: '[REDACTED_GH_TOKEN]',
  },
  // Slack / Google / AWS keys
  {
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: '[REDACTED_TOKEN]',
  },
  {
    pattern: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
    replacement: '[REDACTED_API_KEY]',
  },
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED_AWS_KEY]',
  },
  // Bearer tokens (including truncated tokens in short summaries)
  {
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{4,}=*…?/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  // .env style secret assignments
  {
    pattern:
      /\b([A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASS|PASSWORD|PWD|DSN|URI|URL|AUTH|CREDENTIAL|COOKIE|PRIVATE)[A-Z0-9_]*)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s;,]+)/g,
    replacement: '$1=[REDACTED_ENV]',
  },
  // Private / authenticated / internal URLs (http, https, postgres, mysql, redis, mongodb, amqp, ws, wss)
  {
    pattern:
      /\b(?:https?|wss?|postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?|amqps?):\/\/[^\s"'`<>)]+/gi,
    replacement: '[REDACTED_URL]',
  },
  // Internal / private hostnames without scheme (e.g. api.internal.corp/v1, staging.acme.local)
  {
    pattern: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|local|corp|lan|intranet|private)(?::\d+)?(?:\/[^\s"'`<>)]*)?/gi,
    replacement: '[REDACTED_URL]',
  },
  // Emails
  {
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED_EMAIL]',
  },
  // IPv4 addresses (strictly 4 octets)
  {
    pattern: /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
    replacement: '[REDACTED_IP]',
  },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function splitExtension(fileName: string): { stem: string; ext: string } {
  const multiExts = [
    '.test.ts',
    '.spec.ts',
    '.test.tsx',
    '.spec.tsx',
    '.test.js',
    '.spec.js',
    '.d.ts',
  ];
  const lower = fileName.toLowerCase();
  for (const multi of multiExts) {
    if (lower.endsWith(multi) && fileName.length > multi.length) {
      return {
        stem: fileName.slice(0, -multi.length),
        ext: fileName.slice(-multi.length),
      };
    }
  }
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx > 0) {
    return {
      stem: fileName.slice(0, dotIdx),
      ext: fileName.slice(dotIdx),
    };
  }
  return { stem: fileName, ext: '' };
}

/**
 * Strips OS user/root prefixes and normalizes slashes so paths stay relative and graph-friendly.
 */
export function stripAbsolutePrefix(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').trim();
  if (!normalized) return '';

  // Remove Windows drive letter (e.g. C:/...)
  let cleaned = normalized.replace(/^[A-Za-z]:\//, '');
  // Remove leading slashes
  cleaned = cleaned.replace(/^\/+/, '');

  const segments = cleaned.split('/').filter((s) => s.length > 0 && s !== '.');

  // If the path begins with OS home directories (Users/<name>/... or home/<name>/...), drop up to project root
  if (segments.length >= 3 && (segments[0] === 'Users' || segments[0] === 'home')) {
    const afterUser = segments.slice(2);
    const knownRootIdx = afterUser.findIndex((seg) => GENERIC_DIRS.has(seg.toLowerCase()));
    if (knownRootIdx >= 0) {
      return afterUser.slice(knownRootIdx).join('/');
    }
    return afterUser.slice(Math.min(1, afterUser.length - 1)).join('/');
  }

  // Handle /var/..., /opt/..., /Volumes/...
  if (
    segments.length >= 2 &&
    ['var', 'opt', 'Volumes', 'mnt', 'private', 'tmp', 'root'].includes(segments[0] ?? '')
  ) {
    const knownRootIdx = segments.findIndex((seg) => GENERIC_DIRS.has(seg.toLowerCase()));
    if (knownRootIdx >= 0) {
      return segments.slice(knownRootIdx).join('/');
    }
    return segments.slice(Math.max(0, segments.length - 2)).join('/');
  }

  return segments.join('/');
}

/**
 * Deterministic Privacy Shield mapper scoped to a single replay.
 * Guarantees consistent directory & filename aliases while preserving folder graph topology.
 */
export class PrivacyShield {
  private readonly dirMap = new Map<string, string>();
  private readonly fileMap = new Map<string, string>();
  private readonly rawToAlias = new Map<string, string>();
  private readonly baseNameToAlias = new Map<string, string>();
  private dirCounter = 0;
  private fileCounter = 0;

  public aliasPath(rawPath: string): string {
    const trimmed = rawPath.trim();
    if (!trimmed) return '';

    const existing = this.rawToAlias.get(trimmed);
    if (existing) return existing;

    const relative = stripAbsolutePrefix(trimmed);
    if (!relative) return 'module_01';

    const existingRel = this.fileMap.get(relative);
    if (existingRel) {
      this.rawToAlias.set(trimmed, existingRel);
      return existingRel;
    }

    const parts = relative.split('/').filter(Boolean);
    const fileName = parts.pop() ?? 'file';
    const aliasedDirs = parts.map((dir) => {
      const lower = dir.toLowerCase();
      if (GENERIC_DIRS.has(lower)) {
        return lower;
      }
      const mapped = this.dirMap.get(dir);
      if (mapped) return mapped;
      this.dirCounter += 1;
      const alias = `sector_${pad2(this.dirCounter)}`;
      this.dirMap.set(dir, alias);
      return alias;
    });

    const { ext: suffix } = splitExtension(fileName);
    const ext = SAFE_FILE_EXTENSION.test(suffix) ? suffix.toLowerCase() : '';
    this.fileCounter += 1;
    const isTest = /\.test\.|\.spec\./i.test(ext);
    const aliasedFile = `${isTest ? 'spec' : 'module'}_${pad2(this.fileCounter)}${ext}`;
    const fullAlias =
      aliasedDirs.length > 0 ? `${aliasedDirs.join('/')}/${aliasedFile}` : aliasedFile;

    this.fileMap.set(relative, fullAlias);
    this.rawToAlias.set(trimmed, fullAlias);
    this.baseNameToAlias.set(fileName, aliasedFile);
    return fullAlias;
  }

  public getBaseAlias(rawPath: string): string {
    const aliased = this.aliasPath(rawPath);
    const idx = aliased.lastIndexOf('/');
    return idx >= 0 ? aliased.slice(idx + 1) : aliased;
  }

  public redactText(input: string): string {
    let text = input;

    // 1. Redact secrets, tokens, JWTs, .env values, URLs, emails, and IPs first
    for (const rule of SECRET_RULES) {
      text = text.replace(rule.pattern, rule.replacement);
    }

    // 2. Replace known raw paths (longest first to prevent partial replacements)
    const knownPaths = Array.from(this.rawToAlias.entries()).sort(
      (a, b) => b[0].length - a[0].length,
    );
    for (const [raw, alias] of knownPaths) {
      if (raw.length >= 3 && text.includes(raw)) {
        text = text.split(raw).join(alias);
      }
    }

    // 3. Replace any remaining absolute OS paths
    for (const regex of ABSOLUTE_PATH_PATTERNS) {
      text = text.replace(regex, (match: string, ...args: unknown[]) => {
        const captured = typeof args[0] === 'string' ? args[0] : undefined;
        if (captured && !match.startsWith(captured)) {
          const prefix = match.slice(0, match.length - captured.length);
          return `${prefix}${this.aliasPath(captured)}`;
        }
        return this.aliasPath(captured ?? match);
      });
    }

    // 4. Replace known sensitive basenames (e.g. "secret_billing.ts" -> "module_01.ts")
    const knownBaseNames = Array.from(this.baseNameToAlias.entries()).sort(
      (a, b) => b[0].length - a[0].length,
    );
    for (const [rawBase, aliasBase] of knownBaseNames) {
      if (rawBase.length >= 3 && rawBase !== aliasBase && text.includes(rawBase)) {
        text = text.split(rawBase).join(aliasBase);
      }
    }

    return text;
  }

  public sanitizeSubagentRole(role: string | undefined): string | undefined {
    if (role === undefined) return undefined;
    const upper = role.trim().toUpperCase();
    if (SAFE_SUBAGENT_ROLES.has(upper)) {
      return upper;
    }
    return 'HELPER';
  }

  public sanitizeToolName(toolName: string | undefined): string | undefined {
    if (toolName === undefined) return undefined;
    const redacted = this.redactText(toolName).trim();
    if (!redacted) return 'external-tool';
    return redacted;
  }

  public buildSafeDiffSnippet(fileAlias: string, added: number, removed: number): string {
    const plusBars = '+'.repeat(Math.min(18, Math.max(added > 0 ? 1 : 0, Math.ceil(added / 4))));
    const minusBars = '-'.repeat(
      Math.min(18, Math.max(removed > 0 ? 1 : 0, Math.ceil(removed / 4))),
    );
    return [
      `PRIVATE • +${added} / -${removed} lines`,
      `FILE    ${fileAlias}`,
      `SHAPE   ${plusBars} ${minusBars}`.trimEnd(),
    ].join('\n');
  }
}

function stripCodeForDecision(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/`[^`]+`/g, '[code]')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSafeDecisionSummary(event: AgentEvent): string {
  switch (event.type) {
    case 'FILE_EDIT':
      return event.diff
        ? `Modified code block (+${event.diff.added}/-${event.diff.removed})`
        : 'Modified code block';
    case 'FILE_CREATE':
      return event.diff
        ? `Created code module (+${event.diff.added} lines)`
        : 'Created code module';
    case 'FILE_DELETE':
      return 'Removed project file';
    case 'PANIC_DELETE':
      return 'Rolled back recent changes after hitting errors';
    case 'FILE_READ':
      return 'Inspected project module';
    case 'COMMAND_RUN':
      return 'Ran terminal verification command';
    case 'WEB_SEARCH':
      return 'Looked up web documentation (hidden in Streamer Mode)';
    case 'MCP_CALL':
      return 'Invoked external MCP tool (hidden in Streamer Mode)';
    case 'SUBAGENT_SPAWN':
    case 'SUBAGENT_WORK':
    case 'SUBAGENT_RETURN':
      return 'Delegated subtask to helper agent';
    case 'THINKING':
    case 'OVERHEAT':
      return 'Evaluated next move (hidden in Streamer Mode)';
    case 'TEST_PASS':
    case 'BIG_BUILD_WIN':
      return 'Verified changes with passing checks';
    case 'TEST_FAIL':
    case 'ERROR':
      return 'Encountered an error and investigated recovery';
    case 'USER_PROMPT':
      return 'User prompt received (hidden in Streamer Mode)';
    default:
      return 'Executed agent step (details hidden in Streamer Mode)';
  }
}

export function sanitizeText(input: string): string {
  const shield = new PrivacyShield();
  return shield.redactText(input);
}

// Keep project aliases stable for one running server or demo and out of match identifiers.
const projectAliases = new Map<string, string>();

function privateProjectName(name: string): string {
  const key = name.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!key) return 'Private workspace';
  const existing = projectAliases.get(key);
  if (existing) return existing;
  const label = 'PROJECT-' + (projectAliases.size + 1).toString(36).toUpperCase().padStart(2, '0');
  projectAliases.set(key, label);
  return label;
}

export function privateMatchTitle(match: Pick<MatchReplay, 'id' | 'outcome' | 'badges' | 'stats'>): string {
  return generateMatchTitle({ ...match, events: [] }, { streamerMode: true });
}

/**
 * Applies deterministic Privacy Shield masking across an entire MatchReplay.
 * Log text can contain arbitrary source code and credentials, so private replays
 * build descriptions from event types and numeric telemetry.
 */
export function sanitizeMatchReplay(replay: MatchReplay): MatchReplay {
  if (replay.sanitized) return replay;

  const shield = new PrivacyShield();
  const files = replay.files.map((filePath) => shield.aliasPath(filePath));
  const isDemo = replay.source === 'demo';
  const events = replay.events.map((event): AgentEvent => {
    const filePath = event.filePath ? shield.aliasPath(event.filePath) : undefined;
    const subagentRole = shield.sanitizeSubagentRole(event.subagentRole);
    const decision = buildSafeDecisionSummary(event);
    const diff = event.diff
      ? {
          added: event.diff.added,
          removed: event.diff.removed,
          snippet: shield.buildSafeDiffSnippet(filePath ?? 'module_01', event.diff.added, event.diff.removed),
        }
      : undefined;

    const safeEventModel =
      event.model === undefined
        ? undefined
        : isDemo
          ? event.model
          : isPublicModelId(event.model)
            ? event.model.trim()
            : 'Unknown model';

    if (event.type === 'USER_PROMPT') {
      const promptIdx = event.promptIndex ?? (event.isFollowUp ? 2 : 1);
      return {
        ...event,
        filePath,
        subagentRole: undefined,
        diff: undefined,
        command: undefined,
        toolName: undefined,
        model: safeEventModel,
        promptIndex: promptIdx,
        isFollowUp: promptIdx >= 2,
        summary: promptIdx <= 1 ? 'Prompt #1' : `Follow-up #${promptIdx}`,
        detail: undefined,
        decision: event.decision === undefined ? undefined : decision,
        rawError: undefined,
        metadata: undefined,
      };
    }

    return {
      ...event,
      filePath,
      subagentRole,
      diff,
      model: safeEventModel,
      summary: isDemo
        ? shield.redactText(event.summary)
        : event.type === 'SESSION_END'
          ? 'Match finished'
          : event.type === 'THINKING'
            ? 'Evaluated next move'
            : event.type === 'TEST_FAIL'
              ? 'Code broke (tests failed)'
              : formatActionLogLabel({ ...event, subagentRole }),
      detail: event.detail === undefined
        ? undefined
        : isDemo ? shield.redactText(event.detail) : decision,
      command: event.command === undefined
        ? undefined
        : isDemo ? shield.redactText(event.command) : getSafeCommandLabel(event),
      toolName: event.toolName === undefined
        ? undefined
        : isDemo
          ? shield.sanitizeToolName(event.toolName)
          : event.type === 'WEB_SEARCH' ? 'Web Search' : event.type === 'MCP_CALL' ? 'MCP Tool' : 'Agent Tool',
      decision: event.decision === undefined
        ? undefined
        : isDemo ? shield.redactText(stripCodeForDecision(event.decision)) : decision,
      rawError: undefined,
      metadata: event.metadata?.malformedLines === undefined
        ? undefined
        : { malformedLines: Number(event.metadata.malformedLines) || 0 },
    };
  });

  const highlights: HighlightMoment[] = replay.highlights.map((highlight) => ({
    ...highlight,
    title: isDemo ? shield.redactText(highlight.title) : highlight.badge,
    description: isDemo ? shield.redactText(highlight.description) : highlight.badge,
  }));

  const trimmedModel = replay.model.trim();
  const model = isPublicModelId(trimmedModel) ? trimmedModel : 'Unknown model';
  const rawModelsUsed =
    replay.modelsUsed && replay.modelsUsed.length > 0 ? replay.modelsUsed : [replay.model];
  const modelsUsed = isDemo
    ? replay.modelsUsed
    : Array.from(
        new Set(
          rawModelsUsed.map((m) => (isPublicModelId(m) ? m.trim() : 'Unknown model')),
        ),
      );

  return {
    ...replay,
    title: isDemo ? shield.redactText(replay.title) : generateMatchTitle(replay, { streamerMode: true }),
    projectName: privateProjectName(replay.projectName),
    model: isDemo ? replay.model : model,
    modelsUsed,
    cleanModelName: isDemo ? replay.cleanModelName : privateModelName(replay.model),
    firstPrompt: undefined,
    conversationTitle: undefined,
    files: Array.from(new Set(files)),
    events,
    highlights,
    sanitized: true,
  };
}
