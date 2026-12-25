#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { serve } from '@hono/node-server';
import { DEMO_MATCHES } from '../demos/index.js';
import { discoverClaudeSessions } from './discover.js';
import { createClutchCastApp } from './server.js';

interface CliArgs {
  port: number;
  dir?: string;
  openBrowser: boolean;
  demoOnly: boolean;
  showHelp: boolean;
  showVersion: boolean;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    port: 4317,
    openBrowser: true,
    demoOnly: false,
    showHelp: false,
    showVersion: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.showHelp = true;
    } else if (token === '--version' || token === '-v') {
      args.showVersion = true;
    } else if (token === '--no-open') {
      args.openBrowser = false;
    } else if (token === '--demo') {
      args.demoOnly = true;
    } else if (token === '--port' || token === '-p') {
      const next = argv[i + 1];
      if (next && /^\d+$/.test(next)) {
        args.port = Number(next);
        i += 1;
      }
    } else if (token === '--dir' || token === '-d') {
      const next = argv[i + 1];
      if (next) {
        args.dir = next;
        i += 1;
      }
    }
  }

  return args;
}

function openUrlInBrowser(url: string): void {
  const platform = process.platform;
  try {
    if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Non-fatal if running in headless environment
  }
}

function printHelp(): void {
  console.log(`
ClutchCast v1.1.0 — Turn AI coding sessions into esports replays

Usage:
  npx clutchcast [options]

Options:
  -p, --port <port>   Port for local replay server (default: 4317)
  -d, --dir <path>    Custom log directory (default: auto-discover Claude, Codex, Gemini, Cursor)
  --demo              Launch directly in Demo Mode (ignore local logs)
  --no-open           Start server without opening the browser automatically
  -v, --version       Print version
  -h, --help          Show this help message
`);
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  if (args.showHelp) {
    printHelp();
    process.exit(0);
  }
  if (args.showVersion) {
    console.log('clutchcast v1.1.0');
    process.exit(0);
  }

  const localSessions = args.demoOnly ? [] : await discoverClaudeSessions(args.dir);
  const app = createClutchCastApp({
    projectsDir: args.dir,
    demoOnly: args.demoOnly,
  });

  const url = `http://127.0.0.1:${args.port}`;

  const server = serve(
    {
      fetch: app.fetch,
      port: args.port,
      hostname: '127.0.0.1',
    },
    () => {
      console.log('');
      console.log('  ╔══════════════════════════════════════════════════╗');
      console.log('  ║  CLUTCHCAST v1.1.0 // TACTICAL BROADCAST SERVER  ║');
      console.log('  ╚══════════════════════════════════════════════════╝');
      console.log(`  Arena URL     : ${url}`);
      console.log(
        `  Sessions      : ${
          localSessions.length > 0
            ? `${localSessions.length} local session log(s) + ${DEMO_MATCHES.length} demo matches`
            : `Demo Mode active (${DEMO_MATCHES.length} built-in matches — no local agent logs found)`
        }`,
      );
      console.log('  Privacy Shield: STREAMER MODE ON (default)');
      console.log('  Press Ctrl+C to stop.');
      console.log('');

      if (args.openBrowser) {
        openUrlInBrowser(url);
      }
    },
  );

  const shutdown = (): void => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('ClutchCast failed to start:', err);
  process.exit(1);
});
