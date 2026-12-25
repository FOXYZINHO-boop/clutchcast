import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sanitizeMatchReplay, toMatchSummary, type MatchReplay } from '../core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../demos/index.js';
import { detectAndParse, UnrecognizedLogError } from '../parsers/index.js';
import { addCustomFolder, removeCustomFolder } from './config.js';
import { LocalSessionStore, MAX_FILE_SIZE_BYTES, publicMatchId } from './discover.js';
import { getLiveMatchRevision } from './liveSessions.js';

export interface ServerOptions {
  projectsDir?: string;
  demoOnly?: boolean;
  webDistDir?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function resolveDefaultWebDistDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidateFromDist = path.resolve(currentDir, '../web');
  const candidateFromSrc = path.resolve(currentDir, '../../dist/web');
  if (currentDir.includes(`${path.sep}dist${path.sep}`) || currentDir.endsWith(`${path.sep}dist`)) {
    return candidateFromDist;
  }
  return candidateFromSrc;
}

function isStreamerModeRequested(
  streamerParam: string | undefined,
  rawParam?: string | undefined,
): boolean {
  // Prefer the explicit mode. Keep raw=1 for clients that do not send a mode.
  return streamerParam === undefined ? rawParam !== '1' : streamerParam !== 'false';
}

function applyPrivacyIfEnabled(replay: MatchReplay, streamerMode: boolean): MatchReplay {
  const match = replay.source === 'local' ? { ...replay, id: publicMatchId(replay.id) } : replay;
  return streamerMode ? sanitizeMatchReplay(match) : match;
}

export function createClutchCastApp(options: ServerOptions = {}): Hono {
  const demoOnly = options.demoOnly ?? false;
  const webDistDir = options.webDistDir ?? resolveDefaultWebDistDir();
  const store = new LocalSessionStore(options.projectsDir, demoOnly);

  const app = new Hono();

  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const origin = c.req.header('origin');
    const site = c.req.header('sec-fetch-site');
    const requestUrl = new URL(c.req.url);
    const host = c.req.header('host') ?? requestUrl.host;
    if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) ||
        (origin && origin !== requestUrl.origin) ||
        (site && site !== 'same-origin' && site !== 'none')) {
      return c.json({ error: 'Only same-origin local requests are allowed.' }, 403);
    }
    await next();
  });

  const rejectLargeBody = bodyLimit({
    // JSON encoding can expand a log beyond the decoded file size.
    maxSize: 2 * MAX_FILE_SIZE_BYTES + 4096,
    onError: (c) => c.json({ error: 'Uploaded log exceeds the size limit.' }, 413),
  });
  app.post('/api/upload', rejectLargeBody);
  app.on(['POST', 'DELETE'], '/api/folders', bodyLimit({ maxSize: 64 * 1024 }));

  app.get('/api/health', async (c) => {
    const locals = await store.loadLocalReplays();
    return c.json({
      ok: true,
      version: '1.1.0',
      mode: locals.length > 0 ? 'local' : 'demo',
      localCount: locals.length,
      demoCount: DEMO_MATCHES.length,
      streamerDefault: true,
    });
  });

  app.get('/api/matches', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'), c.req.query('raw'));
    if (c.req.query('rescan') === 'true') {
      await store.clearCache();
    }
    const locals = await store.loadLiveReplays();
    const uploaded = store.getUploadedReplays();
    const liveRevision = (streamerMode ? 'private-' : 'raw-') + getLiveMatchRevision([...uploaded, ...locals]);
    if (c.req.query('since') === liveRevision && c.req.query('rescan') !== 'true') {
      return c.body(null, 204);
    }
    const allReplays = [...uploaded, ...locals, ...DEMO_MATCHES];

    const summaries = allReplays.map((replay) =>
      toMatchSummary(applyPrivacyIfEnabled(replay, streamerMode)),
    );

    return c.json({
      mode: locals.length > 0 ? 'local' : 'demo',
      localCount: locals.length,
      uploadedCount: uploaded.length,
      demoCount: DEMO_MATCHES.length,
      streamerMode,
      liveRevision,
      matches: summaries,
    });
  });

  app.get('/api/matches/:id', async (c) => {
    const id = c.req.param('id');
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'), c.req.query('raw'));

    const match = (await store.findReplayById(id)) ?? getDemoMatchById(id);
    if (!match) {
      return c.json({ error: 'Match not found' }, 404);
    }

    return c.json(applyPrivacyIfEnabled(match, streamerMode));
  });

  app.get('/api/folders', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    const status = await store.getFoldersStatus(streamerMode);
    return c.json(status);
  });

  app.post('/api/folders/rescan', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    await store.clearCache();
    const locals = await store.loadLocalReplays();
    const status = await store.getFoldersStatus(streamerMode);
    return c.json({
      ok: true,
      localCount: locals.length,
      ...status,
    });
  });

  app.post('/api/folders', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    let folderPath = '';
    try {
      const body = (await c.req.json()) as { path?: unknown };
      folderPath = typeof body.path === 'string' ? body.path.trim() : '';
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    if (!folderPath) {
      return c.json({ error: 'Please provide a folder path.' }, 400);
    }

    if (!path.isAbsolute(folderPath) || (process.platform === 'win32' && !/^[a-z]:[/\\\\]/i.test(folderPath))) {
      return c.json({ error: 'Please provide an absolute local folder path.' }, 400);
    }
    let resolved: string;
    try {
      resolved = await fs.realpath(folderPath);
      const stat = await fs.stat(resolved);
      if (!stat.isDirectory()) {
        return c.json({ error: 'Path exists but is not a directory.' }, 400);
      }
    } catch {
      return c.json({ error: 'Folder not found on this machine.' }, 400);
    }

    await addCustomFolder(resolved);
    await store.clearCache();
    const status = await store.getFoldersStatus(streamerMode);
    return c.json(status, 201);
  });

  app.delete('/api/folders', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    let target = '';
    try {
      const body = (await c.req.json()) as { path?: unknown };
      target = typeof body.path === 'string' ? body.path.trim() : '';
    } catch {
      return c.json({ error: 'Invalid JSON request body' }, 400);
    }

    if (!target) {
      return c.json({ error: 'Please specify a folder path to remove.' }, 400);
    }

    const resolvedTarget = await store.resolveCustomFolderIdentifier(target);
    await removeCustomFolder(resolvedTarget);
    await store.clearCache();
    const status = await store.getFoldersStatus(streamerMode);
    return c.json(status, 200);
  });

  app.post('/api/upload', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    const contentType = c.req.header('content-type') ?? '';

    let rawContent = '';
    let fileName = 'uploaded-session.jsonl';

    try {
      if (contentType.includes('application/json')) {
        const body = (await c.req.json()) as { content?: unknown; fileName?: unknown } | null;
        rawContent = typeof body?.content === 'string' ? body.content : '';
        if (typeof body?.fileName === 'string' && body.fileName.trim()) {
          fileName = body.fileName.trim();
        }
      } else {
        rawContent = await c.req.text();
      }
    } catch {
      return c.json({ error: 'Invalid upload body.' }, 400);
    }

    if (Buffer.byteLength(rawContent) > MAX_FILE_SIZE_BYTES) {
      return c.json({ error: 'Uploaded logs must be 25 MB or smaller.' }, 413);
    }

    if (!rawContent.trim()) {
      return c.json({ error: 'Uploaded file is empty' }, 400);
    }

    try {
      const replay = detectAndParse(rawContent, {
        id: `upload-${randomUUID()}`,
        fileName,
        source: 'upload',
      });

      store.addUploadedReplay(replay);
      return c.json(applyPrivacyIfEnabled(replay, streamerMode), 201);
    } catch (err) {
      if (err instanceof UnrecognizedLogError) {
        return c.json({ error: err.message }, 400);
      }
      return c.json(
        { error: 'Failed to parse uploaded log file.' },
        400,
      );
    }
  });

  app.all('/api/*', (c) => c.json({ error: 'API route not found.' }, 404));

  // Serve built frontend static assets with SPA fallback.
  app.get('*', async (c) => {
    let reqPath: string;
    try {
      reqPath = decodeURIComponent(c.req.path);
    } catch {
      return c.text('Invalid path', 400);
    }

    const root = path.resolve(webDistDir);
    const resolvedPath = path.resolve(root, '.' + (reqPath === '/' ? '/index.html' : reqPath));
    const inside = (base: string, file: string) => {
      const relative = path.relative(base, file);
      return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
    };
    if (!inside(root, resolvedPath)) return c.text('Forbidden', 403);

    try {
      const realRoot = await fs.realpath(root);
      const realFile = await fs.realpath(resolvedPath);
      if (!inside(realRoot, realFile)) return c.text('Forbidden', 403);
      const stat = await fs.stat(realFile);
      if (stat.isFile()) {
        const data = await fs.readFile(realFile);
        const ext = path.extname(resolvedPath).toLowerCase();
        const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
        const headers: Record<string, string> = { 'Content-Type': mime };
        if (ext === '.html' || path.basename(resolvedPath).toLowerCase() === 'sw.js') {
          headers['Cache-Control'] = 'no-cache';
        }
        return new Response(data, {
          status: 200,
          headers,
        });
      }
    } catch {
      // Fall through to SPA index.html
    }

    try {
      const realRoot = await fs.realpath(root);
      const index = await fs.realpath(path.join(realRoot, 'index.html'));
      if (!inside(realRoot, index)) return c.text('Forbidden', 403);
      const indexHtml = await fs.readFile(index);
      return new Response(indexHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
      });
    } catch {
      return c.text(
        'ClutchCast UI build not found. Run "npm run build" before starting the CLI server.',
        503,
      );
    }
  });

  return app;
}
