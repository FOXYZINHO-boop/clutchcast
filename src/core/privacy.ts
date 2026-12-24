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

    const { ext } = splitExtension(fileName);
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
    default:
      return 'Executed agent step (details hidden in Streamer Mode)';
  }
}

export function sanitizeText(input: string): string {
  const shield = new PrivacyShield();
  return shield.redactText(input);
}

/**
 * Applies deterministic Privacy Shield masking across an entire MatchReplay.
 * Safe to invoke multiple times (idempotent if already sanitized).
 */
export function sanitizeMatchReplay(replay: MatchReplay): MatchReplay {
  if (replay.sanitized) {
    return replay;
  }

  const shield = new PrivacyShield();

  // Pre-register all touched files in deterministic order so aliases match everywhere
  const sanitizedFiles = replay.files.map((filePath) => shield.aliasPath(filePath));
  for (const event of replay.events) {
    if (event.filePath) {
      shield.aliasPath(event.filePath);
    }
  }

  const sanitizedEvents: AgentEvent[] = replay.events.map((event) => {
    const aliasedFilePath = event.filePath ? shield.aliasPath(event.filePath) : undefined;
    const baseAlias = event.filePath ? shield.getBaseAlias(event.filePath) : undefined;
    const sanitizedSubagentRole = shield.sanitizeSubagentRole(event.subagentRole);
    const sanitizedToolName = shield.sanitizeToolName(event.toolName);

    let sanitizedSummary = shield.redactText(event.summary);
    if (baseAlias) {
      if (event.type === 'FILE_READ') {
        sanitizedSummary = `Reading ${baseAlias}`;
      } else if (event.type === 'FILE_EDIT') {
        sanitizedSummary = event.diff
          ? `Writing code (${baseAlias}, +${event.diff.added}/-${event.diff.removed})`
          : `Writing code (${baseAlias})`;
      } else if (event.type === 'FILE_CREATE') {
        sanitizedSummary = event.diff
          ? `Creating ${baseAlias} (+${event.diff.added})`
          : `Creating ${baseAlias}`;
      } else if (event.type === 'FILE_DELETE') {
        sanitizedSummary = `Removing ${baseAlias}`;
      }
    } else if (event.type === 'WEB_SEARCH') {
      sanitizedSummary = 'Searching web';
    } else if (event.type === 'MCP_CALL') {
      sanitizedSummary = 'Using MCP tool';
    } else if (
      sanitizedSubagentRole &&
      event.subagentRole &&
      sanitizedSubagentRole !== event.subagentRole.trim().toUpperCase()
    ) {
      const roleLabel =
        sanitizedSubagentRole.charAt(0) + sanitizedSubagentRole.slice(1).toLowerCase();
      if (event.type === 'SUBAGENT_SPAWN') {
        sanitizedSummary = `Summoned helper (${roleLabel})`;
      } else if (event.type === 'SUBAGENT_WORK') {
        sanitizedSummary = `Helper working (${roleLabel})`;
      } else if (event.type === 'SUBAGENT_RETURN') {
        sanitizedSummary = `Helper finished (${roleLabel})`;
      }
    }

    const sanitizedDiff = event.diff
      ? {
          added: event.diff.added,
          removed: event.diff.removed,
          snippet: shield.buildSafeDiffSnippet(
            aliasedFilePath ?? 'module_01',
            event.diff.added,
            event.diff.removed,
          ),
        }
      : undefined;

    let sanitizedDetail: string | undefined;
    if (event.detail !== undefined) {
      if (event.type === 'THINKING') {
        sanitizedDetail = 'Private reasoning step hidden in Streamer Mode.';
      } else if (event.type === 'WEB_SEARCH') {
        sanitizedDetail = 'Web search query & URL hidden in Streamer Mode.';
      } else if (event.type === 'MCP_CALL') {
        sanitizedDetail = 'External tool arguments hidden in Streamer Mode.';
      } else {
        sanitizedDetail = shield.redactText(event.detail);
      }
    }

    const sanitizedCommand =
      event.command !== undefined ? shield.redactText(event.command) : undefined;

    const sanitizedRawError =
      event.rawError !== undefined ? shield.redactText(event.rawError) : undefined;

    const sanitizedDecision =
      event.decision !== undefined
        ? replay.source === 'demo'
          ? shield.redactText(stripCodeForDecision(event.decision))
          : buildSafeDecisionSummary(event)
        : undefined;

    let sanitizedMetadata: Record<string, string | number | boolean> | undefined;
    if (event.metadata) {
      sanitizedMetadata = {};
      for (const [k, v] of Object.entries(event.metadata)) {
        sanitizedMetadata[k] = typeof v === 'string' ? shield.redactText(v) : v;
      }
    }

    return {
      ...event,
      filePath: aliasedFilePath,
      summary: sanitizedSummary,
      detail: sanitizedDetail,
      command: sanitizedCommand,
      diff: sanitizedDiff,
      subagentRole: sanitizedSubagentRole,
      toolName: sanitizedToolName,
      decision: sanitizedDecision,
      rawError: sanitizedRawError,
      metadata: sanitizedMetadata,
    };
  });

  const sanitizedHighlights: HighlightMoment[] = replay.highlights.map((h) => ({
    ...h,
    title: shield.redactText(h.title),
    description: shield.redactText(h.description),
  }));

  const projectAlias =
    replay.source === 'demo'
      ? replay.projectName
      : `workspace-${replay.id.slice(0, 6).toLowerCase()}`;

  const sanitizedTitle =
    replay.source === 'demo'
      ? shield.redactText(replay.title)
      : generateMatchTitle(replay, { streamerMode: true });

  return {
    ...replay,
    title: sanitizedTitle,
    projectName: projectAlias,
    firstPrompt: undefined,
    files: Array.from(new Set(sanitizedFiles)),
    events: sanitizedEvents,
    highlights: sanitizedHighlights,
    sanitized: true,
  };
}
