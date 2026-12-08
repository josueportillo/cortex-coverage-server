import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let dir: string;
let app: ReturnType<typeof buildApp>;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-test-'));
  fs.mkdirSync(path.join(dir, 'web'));
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(
    path.join(dir, 'web', 'index.html'),
    '<html><script src="local-claude.js"></script><script src="app.js"></script></html>',
  );
  fs.writeFileSync(path.join(dir, 'web', 'local-claude.js'), '/* upstream claude code shim */');
  fs.writeFileSync(path.join(dir, 'public', 'server-shim.js'), '/* server shim */');
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'outside web');
  app = buildApp({
    ...loadConfig({}),
    webDir: path.join(dir, 'web'),
    publicDir: path.join(dir, 'public'),
    logLevel: 'silent',
  });
});

afterAll(async () => {
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('server skeleton', () => {
  it('answers health checks', async () => {
    expect((await app.inject('/healthz')).json()).toEqual({ ok: true });
    expect((await app.inject('/readyz')).statusCode).toBe(200);
  });

  it('flags index.html as served by the server edition', async () => {
    const res = await app.inject('/');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('window.CCA_SERVER_EDITION=1');
    expect(res.body.indexOf('CCA_SERVER_EDITION')).toBeLessThan(res.body.indexOf('local-claude.js'));
  });

  it('serves the server shim in place of the Claude Code shim', async () => {
    const res = await app.inject('/local-claude.js');
    expect(res.body).toBe('/* server shim */');
  });

  it('does not serve files outside web/', async () => {
    expect((await app.inject('/..%2Fsecret.txt')).statusCode).toBe(404);
    expect((await app.inject('/missing.js')).statusCode).toBe(404);
  });

  it('reports the API as not implemented yet', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/sample', payload: {} });
    expect(res.statusCode).toBe(501);
    expect(res.json().error.code).toBe('not_implemented');
  });

  it('rejects a bad port', () => {
    expect(() => loadConfig({ CCA_PORT: 'abc' })).toThrow(/CCA_PORT/);
  });
});
