import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { sanitizeMatchReplay, toMatchSummary, type MatchReplay } from '../core/index.js';
import { DEMO_MATCHES, getDemoMatchById } from '../demos/index.js';
import { detectAndParse, UnrecognizedLogError } from '../parsers/index.js';
import { addCustomFolder, removeCustomFolder } from './config.js';
import { LocalSessionStore } from './discover.js';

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

function isStreamerModeRequested(queryValue: string | undefined): boolean {
  // Privacy Shield is ON by default unless explicitly disabled via ?streamer=false
  return queryValue !== 'false';
}

function applyPrivacyIfEnabled(replay: MatchReplay, streamerMode: boolean): MatchReplay {
  return streamerMode ? sanitizeMatchReplay(replay) : replay;
}

export function createClutchCastApp(options: ServerOptions = {}): Hono {
  const demoOnly = options.demoOnly ?? false;
  const webDistDir = options.webDistDir ?? resolveDefaultWebDistDir();
  const store = new LocalSessionStore(options.projectsDir, demoOnly);

  const app = new Hono();

  app.use('/api/*', cors());

  app.get('/api/health', async (c) => {
    const locals = await store.loadLocalReplays();
    return c.json({
      ok: true,
      version: '1.0.0',
      mode: locals.length > 0 ? 'local' : 'demo',
      localCount: locals.length,
      demoCount: DEMO_MATCHES.length,
      streamerDefault: true,
    });
  });

  app.get('/api/matches', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    if (c.req.query('rescan') === 'true') {
      store.clearCache();
    }
    const locals = await store.loadLocalReplays();
    const uploaded = store.getUploadedReplays();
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
      matches: summaries,
    });
  });

  app.get('/api/matches/:id', async (c) => {
    const id = c.req.param('id');
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));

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
    store.clearCache();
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

    const resolved = path.resolve(folderPath);
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isDirectory()) {
        return c.json({ error: 'Path exists but is not a directory.' }, 400);
      }
    } catch {
      return c.json({ error: 'Folder not found on this machine.' }, 400);
    }

    await addCustomFolder(resolved);
    store.clearCache();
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
    store.clearCache();
    const status = await store.getFoldersStatus(streamerMode);
    return c.json(status, 200);
  });

  app.post('/api/upload', async (c) => {
    const streamerMode = isStreamerModeRequested(c.req.query('streamer'));
    const contentType = c.req.header('content-type') ?? '';

    let rawContent = '';
    let fileName = 'uploaded-session.jsonl';

    if (contentType.includes('application/json')) {
      const body = (await c.req.json()) as { content?: string; fileName?: string };
      rawContent = typeof body.content === 'string' ? body.content : '';
      if (typeof body.fileName === 'string' && body.fileName.trim()) {
        fileName = body.fileName.trim();
      }
    } else {
      rawContent = await c.req.text();
    }

    if (!rawContent.trim()) {
      return c.json({ error: 'Uploaded file is empty' }, 400);
    }

    try {
      const replay = detectAndParse(rawContent, {
        id: `upload-${Date.now().toString(36)}`,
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
        { error: err instanceof Error ? err.message : 'Failed to parse uploaded log file.' },
        400,
      );
    }
  });

  // Serve built frontend static assets with SPA fallback
  app.get('*', async (c) => {
    const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
    const safeRelative = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
    const resolvedPath = path.join(webDistDir, safeRelative);

    // Prevent path traversal outside webDistDir
    if (!resolvedPath.startsWith(webDistDir)) {
      return c.text('Forbidden', 403);
    }

    try {
      const stat = await fs.stat(resolvedPath);
      if (stat.isFile()) {
        const data = await fs.readFile(resolvedPath);
        const ext = path.extname(resolvedPath).toLowerCase();
        const mime = MIME_TYPES[ext] ?? 'application/octet-stream';
        const headers: Record<string, string> = { 'Content-Type': mime };
        if (path.basename(resolvedPath).toLowerCase() === 'sw.js') {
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
      const indexHtml = await fs.readFile(path.join(webDistDir, 'index.html'));
      return new Response(indexHtml, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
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
