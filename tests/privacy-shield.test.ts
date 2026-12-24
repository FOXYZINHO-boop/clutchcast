import { describe, expect, it } from 'vitest';
import { PrivacyShield, sanitizeMatchReplay, sanitizeText } from '../src/core/privacy.js';
import { claudeCodeParser } from '../src/parsers/claude-code.js';

describe('Privacy Shield (Streamer Mode)', () => {
  it('deterministically aliases absolute Windows/Unix paths while preserving extensions and graph folders', () => {
    const shield = new PrivacyShield();
    const a1 = shield.aliasPath('C:\\Users\\Alice\\secret-corp\\src\\billing\\stripe_secret.ts');
    const a2 = shield.aliasPath('C:\\Users\\Alice\\secret-corp\\src\\billing\\invoice_tax.ts');
    const a1Repeat = shield.aliasPath(
      'C:\\Users\\Alice\\secret-corp\\src\\billing\\stripe_secret.ts',
    );
    const macPath = shield.aliasPath('/Users/alice/private-repo/tests/billing.test.ts');

    expect(a1).toBe(a1Repeat);
    expect(a1).toMatch(/^src\/sector_01\/module_01\.ts$/);
    expect(a2).toMatch(/^src\/sector_01\/module_02\.ts$/);
    expect(macPath).toMatch(/^tests\/spec_03\.test\.ts$/);

    const combined = `${a1} ${a2} ${macPath}`;
    expect(combined).not.toContain('Alice');
    expect(combined).not.toContain('alice');
    expect(combined).not.toContain('secret-corp');
    expect(combined).not.toContain('stripe_secret');
    expect(combined).not.toContain('billing');
  });

  it('redacts API keys, GitHub tokens, JWTs, .env secrets, URLs, internal hosts, IPs, and emails', () => {
    const raw = [
      'ANTHROPIC_API_KEY=sk-ant-api03-ABCDEF1234567890xyz',
      'token=ghp_1234567890abcdefABCDEF1234567890',
      'jwt=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      'DATABASE_URL="postgres://admin:supersecret@10.0.42.18:5432/prod"',
      'curl https://internal.corp.local/v1/admin?token=abc',
      'fetch api.stealth.internal/v2/payroll',
      'Contact founder@stealthstartup.io from 192.168.1.99',
      'Path C:\\Users\\Alice\\Desktop\\secret.env and /home/deploy/keys.pem',
    ].join('\n');

    const safe = sanitizeText(raw);

    expect(safe).not.toContain('sk-ant-api03');
    expect(safe).not.toContain('ghp_1234567890');
    expect(safe).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(safe).not.toContain('supersecret');
    expect(safe).not.toContain('internal.corp.local');
    expect(safe).not.toContain('api.stealth.internal');
    expect(safe).not.toContain('founder@stealthstartup.io');
    expect(safe).not.toContain('192.168.1.99');
    expect(safe).not.toContain('10.0.42.18');
    expect(safe).not.toContain('Alice');
    expect(safe).not.toContain('/home/deploy');
  });

  it('sanitizes MatchReplay including WEB_SEARCH private URLs, MCP_CALL args, rawError, subagentRole, and concise diff snippet', () => {
    const log = [
      JSON.stringify({
        type: 'user',
        sessionId: 'secret-session-99',
        cwd: 'C:\\Users\\Alice\\acme-fintech',
        timestamp: '2026-12-20T10:00:00.000Z',
        message: {
          role: 'user',
          content: 'Fix STRIPE_SECRET_KEY=sk-live-secret1234567890 in payments.ts',
        },
      }),
      JSON.stringify({
        type: 'assistant',
        sessionId: 'secret-session-99',
        timestamp: '2026-12-20T10:00:02.000Z',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'thinking',
              thinking: 'Checking internal endpoint https://pay.acme.internal/hook',
            },
            {
              type: 'tool_use',
              id: 'ws1',
              name: 'WebFetch',
              input: { url: 'https://wiki.acme.internal/secret-runbook?key=topsecret' },
            },
            {
              type: 'tool_use',
              id: 'ws2',
              name: 'WebSearch',
              input: { query: 'acme-fintech private customer ledger schema' },
            },
            {
              type: 'tool_use',
              id: 'mcp1',
              name: 'mcp__stripe__query_vault',
              input: {
                customerEmail: 'ceo@acme-fintech.com',
                apiKey: 'sk-live-secret1234567890',
                endpoint: 'https://vault.acme.internal/cards',
              },
            },
            {
              type: 'tool_use',
              id: 'e1',
              name: 'Edit',
              input: {
                file_path: 'C:\\Users\\Alice\\acme-fintech\\src\\payments\\cardVault.ts',
                old_string: 'const secret = "sk-live-secret1234567890";',
                new_string: 'const secret = process.env.STRIPE_SECRET_KEY;',
              },
            },
            {
              type: 'tool_use',
              id: 'b1',
              name: 'Bash',
              input: {
                command:
                  'curl -H "Authorization: Bearer supersecrettoken123456" https://pay.acme.internal/health',
              },
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'user',
        sessionId: 'secret-session-99',
        timestamp: '2026-12-20T10:00:05.000Z',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'b1',
              is_error: true,
              content:
                'Error at C:\\Users\\Alice\\acme-fintech\\src\\payments\\cardVault.ts: failed calling https://pay.acme.internal/health for ceo@acme-fintech.com',
            },
          ],
        },
      }),
    ].join('\n');

    const rawReplay = claudeCodeParser.parse(log, { source: 'local' });
    // Inject an event with an unsafe custom subagentRole to verify sanitization
    rawReplay.events.push({
      id: 'ev-custom-sub',
      type: 'SUBAGENT_SPAWN',
      timestamp: Date.now(),
      offsetMs: 6_000,
      turn: 1,
      subagentId: 'sub-99',
      subagentRole: 'AcmeSecretPayrollAuditor',
      summary: 'Summoned helper (AcmeSecretPayrollAuditor)',
      detail: 'Inspecting https://payroll.acme.internal/db',
    });

    const sanitized = sanitizeMatchReplay(rawReplay);
    const serialized = JSON.stringify(sanitized);

    expect(sanitized.sanitized).toBe(true);
    expect(serialized).not.toContain('Alice');
    expect(serialized).not.toContain('acme-fintech');
    expect(serialized).not.toContain('cardVault');
    expect(serialized).not.toContain('sk-live-secret1234567890');
    expect(serialized).not.toContain('supersecrettoken123456');
    expect(serialized).not.toContain('pay.acme.internal');
    expect(serialized).not.toContain('wiki.acme.internal');
    expect(serialized).not.toContain('vault.acme.internal');
    expect(serialized).not.toContain('payroll.acme.internal');
    expect(serialized).not.toContain('ceo@acme-fintech.com');
    expect(serialized).not.toContain('customer ledger schema');
    expect(serialized).not.toContain('AcmeSecretPayrollAuditor');
    expect(serialized).not.toContain('PRIVACY SHIELD ACTIVE');
    expect(serialized).toContain('PRIVATE • +1 / -1 lines');

    const subEv = sanitized.events.find((e) => e.id === 'ev-custom-sub');
    expect(subEv?.subagentRole).toBe('HELPER');
  });
});
