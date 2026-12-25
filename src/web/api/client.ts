import {
  sanitizeMatchReplay,
  toMatchSummary,
  type AgentMascotId,
  type MatchReplay,
  type MatchSummary,
} from '../../core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../../demos/index.js';

export interface MatchListPayload {
  mode: 'local' | 'demo';
  localCount: number;
  demoCount: number;
  matches: MatchSummary[];
  serverAvailable?: boolean;
  liveRevision?: string;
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

export interface FoldersPayload {
  folders: FolderEntry[];
  defaultFolders: FolderEntry[];
  customFolders: FolderEntry[];
  streamerMode: boolean;
  agentSummary?: AgentScanSummary[];
}

export interface RescanFoldersPayload extends FoldersPayload {
  ok?: boolean;
  localCount?: number;
}

// In-memory browser store for static Web Demo uploads (GitHub Pages / Vercel)
const browserUploadedReplays = new Map<string, MatchReplay>();

const VITE_ENV = (
  import.meta as ImportMeta & { env?: Record<string, string | undefined> }
).env;

const STATIC_DEMO_BUILD =
  VITE_ENV?.VITE_STATIC_DEMO === 'true' || VITE_ENV?.MODE === 'demo';

let serverConfirmed = false;

export function isStaticDemoBuild(): boolean {
  return STATIC_DEMO_BUILD;
}

/**
 * Probe /api/health with cache: 'no-store'.
 * In static Web Demo builds (VITE_STATIC_DEMO=true), skips network probing to avoid console 404s.
 * Never permanently caches a `false` result so transient startup/network hiccups recover cleanly.
 */
async function checkServerAvailable(forceRecheck = false): Promise<boolean> {
  if (STATIC_DEMO_BUILD) return false;
  if (serverConfirmed && !forceRecheck) return true;
  try {
    const res = await fetch('/api/health', { method: 'GET', cache: 'no-store' });
    if (!res.ok) {
      serverConfirmed = false;
      return false;
    }
    const contentType = res.headers.get('content-type') ?? '';
    const healthy = contentType.includes('application/json');
    serverConfirmed = healthy;
    return healthy;
  } catch {
    serverConfirmed = false;
    return false;
  }
}

export async function isLocalServerAvailable(forceRecheck = false): Promise<boolean> {
  return checkServerAvailable(forceRecheck);
}

export async function fetchMatchList(
  streamerMode: boolean,
  options?: { rescan?: boolean },
): Promise<MatchListPayload> {
  const hasServer = await checkServerAvailable(Boolean(options?.rescan));
  if (hasServer) {
    try {
      const params = new URLSearchParams({
        streamer: streamerMode ? 'true' : 'false',
      });
      if (!streamerMode) {
        params.set('raw', '1');
      }
      if (options?.rescan) {
        params.set('rescan', 'true');
      }
      const res = await fetch(`/api/matches?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as MatchListPayload;
        return { ...data, serverAvailable: true };
      }
    } catch {
      serverConfirmed = false;
      // Fallback cleanly to static demo mode
    }
  }

  const allLocalDemo = [...Array.from(browserUploadedReplays.values()), ...DEMO_MATCHES];
  const processed = allLocalDemo.map((m) =>
    toMatchSummary(streamerMode ? sanitizeMatchReplay(m) : m),
  );

  return {
    mode: 'demo',
    localCount: 0,
    demoCount: DEMO_MATCHES.length,
    matches: processed,
    serverAvailable: false,
  };
}

export async function pollMatchList(
  streamerMode: boolean,
  since: string | undefined,
  signal: AbortSignal,
): Promise<MatchListPayload | null> {
  if (STATIC_DEMO_BUILD) return null;
  const params = new URLSearchParams({ streamer: String(streamerMode) });
  if (!streamerMode) params.set('raw', '1');
  if (since) params.set('since', since);
  const res = await fetch(`/api/matches?${params}`, { cache: 'no-store', signal });
  if (res.status === 204) return null;
  if (!res.ok) throw new Error('Live updates are unavailable.');
  return (await res.json()) as MatchListPayload;
}

export async function fetchMatchReplay(
  id: string,
  streamerMode: boolean,
  signal?: AbortSignal,
): Promise<MatchReplay> {
  const browserUploaded = browserUploadedReplays.get(id);
  if (browserUploaded) {
    return streamerMode ? sanitizeMatchReplay(browserUploaded) : browserUploaded;
  }

  const hasServer = await checkServerAvailable();
  if (hasServer) {
    try {
      const params = new URLSearchParams({
        streamer: streamerMode ? 'true' : 'false',
      });
      if (!streamerMode) params.set('raw', '1');
      const res = await fetch(`/api/matches/${encodeURIComponent(id)}?${params.toString()}`, {
        cache: 'no-store',
        signal,
      });
      if (res.ok) {
        return (await res.json()) as MatchReplay;
      }
    } catch {
      signal?.throwIfAborted();
      serverConfirmed = false;
      // Fallback to static demo lookup
    }
  }

  signal?.throwIfAborted();
  const demo = getDemoMatchById(id);
  if (!demo) {
    throw new Error('Replay not found.');
  }
  return streamerMode ? sanitizeMatchReplay(demo) : demo;
}

export async function uploadJsonlLog(
  rawContent: string,
  fileName: string,
  streamerMode: boolean,
): Promise<MatchReplay> {
  const hasServer = await checkServerAvailable();
  if (hasServer) {
    let res: Response | null = null;
    try {
      const params = new URLSearchParams({
        streamer: streamerMode ? 'true' : 'false',
      });
      if (!streamerMode) params.set('raw', '1');
      res = await fetch(`/api/upload?${params.toString()}`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileName, content: rawContent }),
      });
    } catch {
      serverConfirmed = false;
      res = null;
    }

    if (res) {
      if (res.ok) {
        return (await res.json()) as MatchReplay;
      }
      // Surface server validation/400 errors directly (never swallow unrecognized log errors!)
      let message = `Upload failed (${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) message = body.error;
      } catch {
        // Keep generic message
      }
      throw new Error(message);
    }
  }

  // 100% browser-side auto-detection & parsing for static Web Demo deployments
  const { detectAndParse } = await import('../../parsers/index.js');
  const parsed = detectAndParse(rawContent, {
    id: 'upload-' + crypto.randomUUID(),
    fileName,
    source: 'upload',
  });
  browserUploadedReplays.set(parsed.id, parsed);
  return streamerMode ? sanitizeMatchReplay(parsed) : parsed;
}

export const uploadAgentLog = uploadJsonlLog;

export async function fetchFolders(streamerMode: boolean): Promise<FoldersPayload> {
  const hasServer = await checkServerAvailable(true);
  if (!hasServer) {
    return {
      folders: [],
      defaultFolders: [],
      customFolders: [],
      streamerMode,
    };
  }
  const res = await fetch(`/api/folders?streamer=${streamerMode ? 'true' : 'false'}`, {
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Failed to load log folders (${res.status}).`);
  }
  return (await res.json()) as FoldersPayload;
}

export async function addLogFolder(
  folderPath: string,
  streamerMode: boolean,
): Promise<FoldersPayload> {
  const res = await fetch(`/api/folders?streamer=${streamerMode ? 'true' : 'false'}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: folderPath }),
  });
  if (!res.ok) {
    let message = `Could not add folder (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return (await res.json()) as FoldersPayload;
}

export async function removeLogFolder(
  folderPath: string,
  streamerMode: boolean,
): Promise<FoldersPayload> {
  const res = await fetch(`/api/folders?streamer=${streamerMode ? 'true' : 'false'}`, {
    method: 'DELETE',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: folderPath }),
  });
  if (!res.ok) {
    let message = `Could not remove folder (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return (await res.json()) as FoldersPayload;
}

export async function rescanLogFolders(streamerMode: boolean): Promise<RescanFoldersPayload> {
  const res = await fetch(`/api/folders/rescan?streamer=${streamerMode ? 'true' : 'false'}`, {
    method: 'POST',
    cache: 'no-store',
  });
  if (!res.ok) {
    let message = `Could not rescan log folders (${res.status}).`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return (await res.json()) as RescanFoldersPayload;
}
