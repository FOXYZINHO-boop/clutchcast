import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AgentMascotId, MatchReplay } from '../core/types.js';
import { detectParser, parseAgentLog } from '../parsers/index.js';
import { loadCustomFolders } from './config.js';
import { liveUntilForMtime, LIVE_SCAN_INTERVAL_MS } from './liveSessions.js';

export interface DiscoveredSessionFile {
  id: string;
  filePath: string;
  projectLabel: string;
  mtimeMs: number;
  sizeBytes: number;
}

export interface FolderEntry {
  id: string;
  path: string;
  displayPath: string;
  agent: string;
  kind: 'default' | 'custom';
  exists: boolean;
}

export interface AgentScanSummary {
  agent: string;
  mascotId: AgentMascotId;
  foldersFound: number;
  matchesLoaded: number;
}

export interface FoldersStatus {
  folders: FolderEntry[];
  defaultFolders: FolderEntry[];
  customFolders: FolderEntry[];
  agentSummary: AgentScanSummary[];
  streamerMode: boolean;
}

interface DefaultFolderSpec {
  id: string;
  path: string;
  safeDisplayPath: string;
  agent: string;
  mascotId: AgentMascotId;
  /** When set, only files matching this basename (e.g. `transcript.jsonl`) are collected */
  exactFileName?: string;
}

const MAX_SESSION_FILES = 120;
const MAX_PER_SOURCE_FILES = 35;
export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;
const MAX_WALK_DEPTH = 5;

const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '__pycache__',
  'Cache',
  'GPUCache',
  'Code Cache',
  'scratch',
]);

const SKIPPED_FILENAMES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'settings.json',
  'config.json',
  'manifest.json',
  'workspace.json',
  'storage.json',
  'globalstorage.json',
  'extensions.json',
  'keybindings.json',
  'launch.json',
  'tasks.json',
  'transcript_full.jsonl',
]);

export function getDefaultClaudeProjectsDir(): string {
  return path.join(os.homedir(), '.claude', 'projects');
}

function getCursorWorkspaceStorageDir(): { fullPath: string; safeDisplay: string } {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return {
      fullPath: path.join(appData, 'Cursor', 'User', 'workspaceStorage'),
      safeDisplay: '%APPDATA%/Cursor/User/workspaceStorage',
    };
  }
  if (process.platform === 'darwin') {
    return {
      fullPath: path.join(home, 'Library', 'Application Support', 'Cursor', 'User', 'workspaceStorage'),
      safeDisplay: '~/Library/Application Support/Cursor/User/workspaceStorage',
    };
  }
  return {
    fullPath: path.join(home, '.config', 'Cursor', 'User', 'workspaceStorage'),
    safeDisplay: '~/.config/Cursor/User/workspaceStorage',
  };
}

export function getDefaultAgentFolderSpecs(): DefaultFolderSpec[] {
  const home = os.homedir();
  const cursorWs = getCursorWorkspaceStorageDir();
  return [
    {
      id: 'default-claude',
      path: path.join(home, '.claude', 'projects'),
      safeDisplayPath: '~/.claude/projects',
      agent: 'Claude Code',
      mascotId: 'claude',
    },
    {
      id: 'default-antigravity',
      path: path.join(home, '.gemini', 'antigravity', 'brain'),
      safeDisplayPath: '~/.gemini/antigravity/brain',
      agent: 'Antigravity',
      mascotId: 'antigravity',
      exactFileName: 'transcript.jsonl',
    },
    {
      id: 'default-codex',
      path: path.join(home, '.codex', 'sessions'),
      safeDisplayPath: '~/.codex/sessions',
      agent: 'Codex',
      mascotId: 'codex',
    },
    {
      id: 'default-gemini',
      path: path.join(home, '.gemini', 'tmp'),
      safeDisplayPath: '~/.gemini/tmp',
      agent: 'Gemini CLI',
      mascotId: 'antigravity',
    },
    {
      id: 'default-cursor-ws',
      path: cursorWs.fullPath,
      safeDisplayPath: cursorWs.safeDisplay,
      agent: 'Cursor',
      mascotId: 'cursor',
    },
    {
      id: 'default-cursor-chats',
      path: path.join(home, '.cursor', 'chats'),
      safeDisplayPath: '~/.cursor/chats',
      agent: 'Cursor',
      mascotId: 'cursor',
    },
    {
      id: 'default-cursor-projects',
      path: path.join(home, '.cursor', 'projects'),
      safeDisplayPath: '~/.cursor/projects',
      agent: 'Cursor',
      mascotId: 'cursor',
    },
  ];
}

async function isDirectory(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

const DEFAULT_PROJECT_NAMES = new Set([
  'workspace',
  'claude-workspace',
  'codex-workspace',
  'cursor-workspace',
  'gemini-workspace',
  'antigravity-workspace',
]);

function cleanProjectLabel(value: string): string {
  return value.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1)?.trim().replace(/\s+/g, ' ') || '';
}

function resolveProjectLabel(parsed: MatchReplay, fallback: string): string {
  const name = cleanProjectLabel(parsed.projectName);
  if (name && !DEFAULT_PROJECT_NAMES.has(name.toLowerCase())) return name;
  return cleanProjectLabel(fallback) || name || 'Unknown project';
}

function shortPathHash(inputPath: string): string {
  const normalized = inputPath.replace(/\\/g, '/').toLowerCase();
  return crypto.createHash('sha1').update(normalized).digest('hex').slice(0, 6);
}

export function publicMatchId(id: string): string {
  return 'match-' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 32);
}

function deriveSessionId(rootDir: string, fullPath: string, fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower === 'transcript.jsonl') {
    const rel = path.relative(rootDir, fullPath).split(path.sep).filter(Boolean);
    const convId = rel[0];
    if (convId && convId !== '.system_generated') {
      return `local-agy-${convId}`;
    }
    return `local-agy-${shortPathHash(fullPath)}`;
  }
  const ext = lower.endsWith('.jsonl') ? '.jsonl' : '.json';
  const stem = path.basename(fileName, ext);
  const relDir = path.relative(rootDir, path.dirname(fullPath));
  if (relDir && relDir !== '.') {
    return `local-${stem}-${shortPathHash(fullPath)}`;
  }
  return `local-${stem}`;
}

async function walkSessionFiles(
  rootDir: string,
  currentDir: string,
  depth: number,
  out: DiscoveredSessionFile[],
  seenPaths: Set<string>,
  exactFileName?: string,
  useFolderAsProject = true,
): Promise<void> {
  if (depth > MAX_WALK_DEPTH) return;
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      await walkSessionFiles(
        rootDir, fullPath, depth + 1, out, seenPaths, exactFileName, useFolderAsProject,
      );
    } else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (exactFileName) {
        if (lower !== exactFileName.toLowerCase()) continue;
      } else {
        if (!lower.endsWith('.jsonl') && !lower.endsWith('.json')) continue;
        if (SKIPPED_FILENAMES.has(lower)) continue;
      }

      const dedupKey = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
      if (seenPaths.has(dedupKey)) continue;
      seenPaths.add(dedupKey);

      try {
        const stat = await fs.stat(fullPath);
        if (stat.size === 0 || stat.size > MAX_FILE_SIZE_BYTES) continue;
        const relParent = path.relative(rootDir, path.dirname(fullPath));
        const topFolder = relParent.split(path.sep)[0] ?? '';
        out.push({
          id: deriveSessionId(rootDir, fullPath, entry.name),
          filePath: fullPath,
          projectLabel: useFolderAsProject && lower !== 'transcript.jsonl'
            ? topFolder || path.basename(rootDir)
            : '',
          mtimeMs: stat.mtimeMs,
          sizeBytes: stat.size,
        });
      } catch {
        // Skip unreadable files gracefully
      }
    }
  }
}

interface ScanSource {
  dir: string;
  exactFileName?: string;
  useFolderAsProject?: boolean;
}

async function discoverFromSources(sources: readonly ScanSource[]): Promise<DiscoveredSessionFile[]> {
  const combined: DiscoveredSessionFile[] = [];
  const seenPaths = new Set<string>();

  for (const source of sources) {
    if (!(await isDirectory(source.dir))) continue;
    const batch: DiscoveredSessionFile[] = [];
    const canonical = await fs.realpath(source.dir).catch(() => undefined);
    if (!canonical) continue;
    await walkSessionFiles(
      canonical, canonical, 0, batch, seenPaths, source.exactFileName, source.useFolderAsProject,
    );
    batch.sort((a, b) => b.mtimeMs - a.mtimeMs);
    combined.push(...batch.slice(0, MAX_PER_SOURCE_FILES));
  }

  combined.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return combined.slice(0, MAX_SESSION_FILES);
}

export async function discoverSessionsInDirs(dirs: readonly string[]): Promise<DiscoveredSessionFile[]> {
  return discoverFromSources(dirs.map((dir) => ({ dir })));
}

/**
 * Backwards-compatible session discovery helper (scans a single directory or all default agent folders).
 */
export async function discoverClaudeSessions(
  projectsDir?: string,
): Promise<DiscoveredSessionFile[]> {
  if (projectsDir) {
    return discoverFromSources([{ dir: projectsDir }]);
  }
  const defaultSources: ScanSource[] = getDefaultAgentFolderSpecs().map((s) => ({
    dir: s.path,
    exactFileName: s.exactFileName,
    useFolderAsProject: false,
  }));
  const customDirs = await loadCustomFolders();
  return discoverFromSources([...defaultSources, ...customDirs.map((dir) => ({ dir }))]);
}

function canonicalSummaryAgent(agentLabel: string): { agent: string; mascotId: AgentMascotId } {
  const upper = agentLabel.trim().toUpperCase();
  if (upper.includes('CLAUDE')) return { agent: 'Claude Code', mascotId: 'claude' };
  if (upper.includes('ANTIGRAVITY')) return { agent: 'Antigravity', mascotId: 'antigravity' };
  if (upper.includes('GEMINI')) return { agent: 'Gemini CLI', mascotId: 'antigravity' };
  if (upper.includes('CODEX')) return { agent: 'Codex', mascotId: 'codex' };
  if (upper.includes('CURSOR')) return { agent: 'Cursor', mascotId: 'cursor' };
  return { agent: agentLabel || 'Other', mascotId: 'generic' };
}

export class LocalSessionStore {
  private readonly cache = new Map<
    string,
    { mtimeMs: number; sizeBytes: number; replay: MatchReplay }
  >();
  private readonly liveInstanceId = crypto.randomUUID();
  private liveSequence = 0;
  private liveSnapshot: { checkedAt: number; replays: MatchReplay[] } | undefined;
  private readonly uploaded = new Map<string, MatchReplay>();

  constructor(
    private readonly projectsDir?: string,
    private readonly demoOnly: boolean = false,
  ) {}

  public async clearCache(): Promise<void> {
    await this.loading;
    this.cache.clear();
    this.liveSnapshot = undefined;
  }

  public addUploadedReplay(replay: MatchReplay): void {
    this.uploaded.set(replay.id, replay);
  }

  public getUploadedReplays(): MatchReplay[] {
    return Array.from(this.uploaded.values());
  }

  public async resolveCustomFolderIdentifier(pathOrId: string): Promise<string> {
    const customPaths = await loadCustomFolders();
    const stablePath = customPaths.find((folder) => 'custom-' + publicMatchId(folder) === pathOrId);
    if (stablePath) return stablePath;
    const idMatch = pathOrId.match(/^custom-(\d+)$/);
    if (idMatch?.[1]) {
      const idx = Number(idMatch[1]) - 1;
      const found = customPaths[idx];
      if (found) return found;
    }
    return pathOrId;
  }

  public async getFoldersStatus(streamerMode: boolean): Promise<FoldersStatus> {
    const specs = getDefaultAgentFolderSpecs();
    const defaultFolders: FolderEntry[] = await Promise.all(
      specs.map(async (spec) => ({
        id: spec.id,
        path: streamerMode ? spec.safeDisplayPath : spec.path,
        displayPath: streamerMode ? spec.safeDisplayPath : spec.path,
        agent: spec.agent,
        kind: 'default' as const,
        exists: await isDirectory(spec.path),
      })),
    );

    const customPaths = await loadCustomFolders();
    const customFolders: FolderEntry[] = await Promise.all(
      customPaths.map(async (folderPath, index) => {
        const id = 'custom-' + publicMatchId(folderPath);
        return {
          id,
          path: streamerMode ? id : folderPath,
          displayPath: streamerMode ? `Custom Folder #${index + 1}` : folderPath,
          agent: 'Custom',
          kind: 'custom' as const,
          exists: await isDirectory(folderPath),
        };
      }),
    );

    // Build per-agent scan summary combining folder existence + loaded local replays
    const locals = await this.loadLocalReplays();
    const summaryOrder: Array<{ agent: string; mascotId: AgentMascotId }> = [
      { agent: 'Claude Code', mascotId: 'claude' },
      { agent: 'Antigravity', mascotId: 'antigravity' },
      { agent: 'Codex', mascotId: 'codex' },
      { agent: 'Gemini CLI', mascotId: 'antigravity' },
      { agent: 'Cursor', mascotId: 'cursor' },
    ];
    const summaryMap = new Map<string, AgentScanSummary>(
      summaryOrder.map((item) => [
        item.agent,
        { agent: item.agent, mascotId: item.mascotId, foldersFound: 0, matchesLoaded: 0 },
      ]),
    );

    for (const df of defaultFolders) {
      if (df.exists) {
        const row = summaryMap.get(df.agent);
        if (row) row.foldersFound += 1;
      }
    }

    for (const replay of locals) {
      const keyInfo = canonicalSummaryAgent(replay.agentLabel || replay.agent);
      const row = summaryMap.get(keyInfo.agent);
      if (row) {
        row.matchesLoaded += 1;
      }
    }

    return {
      folders: [...defaultFolders, ...customFolders],
      defaultFolders,
      customFolders,
      agentSummary: Array.from(summaryMap.values()),
      streamerMode,
    };
  }

  private loading: Promise<MatchReplay[]> | undefined;

  public loadLiveReplays(): Promise<MatchReplay[]> {
    if (this.loading) return this.loading;
    const snapshot = this.liveSnapshot;
    if (snapshot && Date.now() - snapshot.checkedAt < LIVE_SCAN_INTERVAL_MS) {
      return Promise.resolve(snapshot.replays);
    }
    return this.loadLocalReplays();
  }

  public loadLocalReplays(): Promise<MatchReplay[]> {
    if (!this.loading) {
      this.loading = this.scanLocalReplays()
        .then((replays) => {
          this.liveSnapshot = { checkedAt: Date.now(), replays };
          return replays;
        })
        .finally(() => {
          this.loading = undefined;
        });
    }
    return this.loading;
  }

  private async scanLocalReplays(): Promise<MatchReplay[]> {
    if (this.demoOnly) return [];

    const customDirs = await loadCustomFolders();
    const scanSources: ScanSource[] = this.projectsDir
      ? [{ dir: this.projectsDir }, ...customDirs.map((dir) => ({ dir }))]
      : [
          ...getDefaultAgentFolderSpecs().map((s) => ({
            dir: s.path,
            exactFileName: s.exactFileName,
            useFolderAsProject: false,
          })),
          ...customDirs.map((dir) => ({ dir })),
        ];

    const files = await discoverFromSources(scanSources);
    const activePaths = new Set(files.map((f) => f.filePath));
    // Evict stale cache entries for removed files/folders
    for (const cachedPath of this.cache.keys()) {
      if (!activePaths.has(cachedPath)) {
        this.cache.delete(cachedPath);
      }
    }

    const parsedFiles: Array<{ filePath: string; replay: MatchReplay }> = [];
    const usedIds = new Set<string>();

    const ensureUniqueReplay = (replay: MatchReplay, filePath: string): MatchReplay => {
      if (!usedIds.has(replay.id)) {
        usedIds.add(replay.id);
        return replay;
      }
      const baseHash = shortPathHash(filePath);
      let candidate = `${replay.id}-${baseHash}`;
      let suffix = 2;
      while (usedIds.has(candidate)) {
        candidate = `${replay.id}-${baseHash}-${suffix}`;
        suffix += 1;
      }
      usedIds.add(candidate);
      return { ...replay, id: candidate };
    };

    for (const item of files) {
      const cached = this.cache.get(item.filePath);
      if (cached && cached.mtimeMs === item.mtimeMs && cached.sizeBytes === item.sizeBytes) {
        parsedFiles.push({ filePath: item.filePath, replay: cached.replay });
        continue;
      }

      let parsedReplay: MatchReplay | undefined;
      try {
        const canonical = await fs.realpath(item.filePath);
        const sameFile = process.platform === 'win32'
          ? canonical.toLowerCase() === item.filePath.toLowerCase()
          : canonical === item.filePath;
        if (!sameFile) continue;
        const file = await fs.open(canonical, 'r');
        let raw: string;
        try {
          const stat = await file.stat();
          if (!stat.isFile() || stat.size === 0 || stat.size > MAX_FILE_SIZE_BYTES) continue;
          const buffer = Buffer.alloc(stat.size);
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          raw = buffer.toString('utf8', 0, offset);
        } finally {
          await file.close();
        }
        const fileName = path.basename(item.filePath);
        const parser = detectParser(raw, fileName);
        if (parser) {
          const parsed = parseAgentLog(raw, {
            id: item.id,
            source: 'local',
            fileName,
            parserId: parser.id,
          });
          const liveUntil = liveUntilForMtime(item.mtimeMs);
          // A recent, one-turn session can be opened before its first substantive action.
          if (parsed.events.length > 2 || (parsed.stats.turns > 0 && liveUntil > Date.now())) {
            parsedReplay = {
              ...parsed,
              projectName: resolveProjectLabel(parsed, item.projectLabel),
              liveRevision: this.liveInstanceId + '-' + ++this.liveSequence,
              liveUntil,
            };
            this.cache.set(item.filePath, {
              mtimeMs: item.mtimeMs,
              sizeBytes: item.sizeBytes,
              replay: parsedReplay,
            });
          }
        }
      } catch {
        // A file in use can temporarily be unreadable. Retry on the next scan.
      }
      // Keep the last readable snapshot when a writer has only partially saved the new version.
      const retainPrevious = cached && liveUntilForMtime(item.mtimeMs) > Date.now();
      const replay = parsedReplay ?? (retainPrevious ? cached.replay : undefined);
      if (replay) parsedFiles.push({ filePath: item.filePath, replay });
      else this.cache.delete(item.filePath);
    }

    // Resolve collisions in path order so a log's ID cannot change as files are updated.
    const uniqueByPath = new Map<string, MatchReplay>();
    for (const item of [...parsedFiles].sort((a, b) => a.filePath.localeCompare(b.filePath))) {
      uniqueByPath.set(item.filePath, ensureUniqueReplay(item.replay, item.filePath));
    }
    return parsedFiles.map((item) => uniqueByPath.get(item.filePath)!);
  }

  public async findReplayById(id: string): Promise<MatchReplay | undefined> {
    const uploaded = this.uploaded.get(id);
    if (uploaded) return uploaded;

    const locals = await this.loadLocalReplays();
    return locals.find((r) => r.id === id || publicMatchId(r.id) === id);
  }
}
