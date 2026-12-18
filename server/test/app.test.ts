import Anthropic from '@anthropic-ai/sdk';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_PATCHES, buildApp } from '../src/app.js';
import { CATALOG } from '../src/catalog.js';
import { loadConfig, type ProviderId } from '../src/config.js';
import { ProviderError, type ProviderAdapter } from '../src/providers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(here, '..', 'public');
const ORIGIN = 'http://localhost:80';

/** Stands in for the vendor SDKs. The prompt decides what happens. */
function fakeAdapter(provider: ProviderId): ProviderAdapter {
  return {
    async listModels(key) {
      if (key === 'bad-key') throw new ProviderError('key_invalid', 'rejected');
      return CATALOG.filter((m) => m.provider === provider).map((m) => m.id);
    },
    async complete(r) {
      if (r.prompt === 'slow')
        return new Promise((_, reject) =>
          r.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
        );
      if (r.prompt === 'busy') throw new Anthropic.RateLimitError(429, undefined, 'slow down', new Headers());
      if (r.prompt === 'prose') return { text: 'Sure! I cannot help.', model: r.model.id };
      return {
        text:
          'Here you go:\n```json\n' +
          JSON.stringify({ echo: r.prompt, model: r.model.id, effort: r.effort }) +
          '\n```',
        model: r.model.id,
      };
    },
  };
}
const adapters = {
  anthropic: fakeAdapter('anthropic'),
  openai: fakeAdapter('openai'),
  gemini: fakeAdapter('gemini'),
  deepseek: fakeAdapter('deepseek'),
};

const backends: Array<[string, string]> = [['sqlite', '']];
if (process.env.CCA_TEST_DATABASE_URL) backends.push(['postgres', process.env.CCA_TEST_DATABASE_URL]);

describe.each(backends)('server on %s', (_kind, databaseUrl) => {
  let dir: string;
  let app: ReturnType<typeof buildApp>;
  let admin = '';
  const masterKey = crypto.randomBytes(32).toString('base64');

  const config = () => ({
    ...loadConfig({}),
    webDir: path.join(dir, 'web'),
    publicDir: PUBLIC_DIR,
    dataDir: path.join(dir, 'data'),
    databaseUrl,
    masterKey,
    setupCode: 'TEST-SETUP-CODE',
    logLevel: 'silent',
  });

  const call = (method: string, url: string, body?: unknown, cookie = admin) =>
    app.inject({
      method: method as 'GET',
      url,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { payload: JSON.stringify(body) } : {}),
    });
  const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }) =>
    `cca_session=${res.cookies.find((c) => c.name === 'cca_session')!.value}`;

  async function waitJob(id: string, cookie = admin) {
    for (let i = 0; i < 100; i++) {
      const j = (await call('GET', `/api/jobs/${id}`, undefined, cookie)).json();
      if (j.status !== 'queued' && j.status !== 'running') return j;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('job did not finish');
  }

  beforeAll(async () => {
    if (databaseUrl) {
      const c = new pg.Client({ connectionString: databaseUrl });
      await c.connect();
      await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
      await c.end();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-test-'));
    fs.mkdirSync(path.join(dir, 'web'));
    fs.writeFileSync(
      path.join(dir, 'web', 'index.html'),
      '<html><select id="model"><option value="sonnet">Sonnet</option></select>' +
        '<script src="local-claude.js"></script><script src="app.js"></script></html>',
    );
    fs.writeFileSync(path.join(dir, 'web', 'app.js'), '/* app */');
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'outside web');
    app = buildApp(config(), { adapters });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('answers health checks', async () => {
    expect((await app.inject('/healthz')).json()).toEqual({ ok: true });
    const ready = await app.inject('/readyz');
    expect(ready.statusCode).toBe(200);
    expect(ready.json().checks.database).toBe(databaseUrl ? 'postgres' : 'sqlite');
  });

  it('sends everyone to setup on first start', async () => {
    expect((await app.inject('/')).headers.location).toBe('/setup');
    expect((await app.inject('/login')).headers.location).toBe('/setup');
    expect((await app.inject('/setup')).statusCode).toBe(200);
    expect((await app.inject('/api/health')).json().setup).toBe(true);
    expect((await app.inject('/api/db/list?collection=reports')).statusCode).toBe(401);
  });

  it('refuses a wrong setup code and a key the provider rejects', async () => {
    const base = { name: 'JP', email: 'JP@example.com', password: 'correct horse battery' };
    let res = await call('POST', '/api/setup', { ...base, code: 'nope', keys: { anthropic: 'k' } });
    expect(res.json().error.code).toBe('bad_setup_code');
    res = await call('POST', '/api/setup', {
      ...base,
      code: 'test-setup-code',
      keys: { anthropic: 'bad-key' },
    });
    expect(res.json().error.code).toBe('key_invalid');
    res = await call('POST', '/api/setup', { ...base, code: 'test-setup-code', password: 'short', keys: {} });
    expect(res.json().error.code).toBe('invalid_argument');
  });

  it('creates the first admin, then locks setup', async () => {
    const res = await call(
      'POST',
      '/api/setup',
      {
        code: 'test-setup-code',
        name: 'JP',
        email: 'JP@example.com',
        password: 'correct horse battery',
        keys: { anthropic: 'sk-test-anthropic', deepseek: 'sk-test-deepseek' },
      },
      '',
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email: 'jp@example.com', role: 'admin' });
    admin = cookieOf(res);
    const again = await call('POST', '/api/setup', { code: 'test-setup-code' }, '');
    expect(again.statusCode).toBe(409);
    expect((await app.inject('/setup')).headers.location).toBe('/login');
  });

  it('stores provider keys encrypted', async () => {
    const file = path.join(dir, 'data', 'cortex-coverage.db');
    if (!databaseUrl) expect(fs.readFileSync(file).includes('sk-test-anthropic')).toBe(false);
    const s = (await call('GET', '/api/admin/settings')).json();
    expect(JSON.stringify(s)).not.toContain('sk-test');
    expect(s.providers.find((p: { id: string }) => p.id === 'anthropic').configured).toBe(true);
    expect(s.providers.find((p: { id: string }) => p.id === 'openai').configured).toBe(false);
  });

  it('serves the page with the server flag and a picker of the models the keys can use', async () => {
    const res = await call('GET', '/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('window.CCA_SERVER_EDITION=1');
    expect(res.body.indexOf('CCA_SERVER_EDITION')).toBeLessThan(res.body.indexOf('local-claude.js'));
    expect(res.body).toContain('<option value="claude-sonnet-5-5" selected>');
    expect(res.body).toContain('value="deepseek-flash"');
    expect(res.body).not.toContain('gpt-');
    expect(res.body).not.toContain('<option value="sonnet">');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('serves the server shim and its own pages, nothing outside', async () => {
    expect((await app.inject('/local-claude.js')).body).toContain('Server edition shim');
    expect((await app.inject('/_cca/pages.css')).statusCode).toBe(200);
    expect((await app.inject('/..%2Fsecret.txt')).statusCode).toBe(404);
    expect((await app.inject('/_cca/..%2F..%2Fpackage.json')).statusCode).toBe(404);
    expect((await app.inject('/missing.js')).statusCode).toBe(404);
  });

  it('blocks writes from other sites and non-JSON posts', async () => {
    const evil = await app.inject({
      method: 'POST',
      url: '/api/db/set?path=reports/x',
      headers: { cookie: admin, origin: 'https://evil.example', 'content-type': 'application/json' },
      payload: '{"data":1}',
    });
    expect(evil.statusCode).toBe(403);
    const same = await app.inject({
      method: 'POST',
      url: '/api/db/set?path=reports/x',
      headers: { cookie: admin, origin: ORIGIN, host: 'localhost:80', 'content-type': 'application/json' },
      payload: '{"data":1}',
    });
    expect(same.statusCode).toBe(200);
    // Behind a TLS proxy the server is not told about: the browser says https, the server sees http.
    const proxied = await app.inject({
      method: 'POST',
      url: '/api/db/set?path=reports/x',
      headers: {
        cookie: admin,
        origin: 'https://localhost:80',
        host: 'localhost:80',
        'content-type': 'application/json',
      },
      payload: '{"data":1}',
    });
    expect(proxied.statusCode).toBe(200);
    const lookalike = await app.inject({
      method: 'POST',
      url: '/api/db/set?path=reports/x',
      headers: {
        cookie: admin,
        origin: 'https://localhost:80.evil.example',
        host: 'localhost:80',
        'content-type': 'application/json',
      },
      payload: '{"data":1}',
    });
    expect(lookalike.statusCode).toBe(403);
    const form = await app.inject({
      method: 'POST',
      url: '/api/db/set?path=reports/x',
      headers: { cookie: admin, 'content-type': 'text/plain' },
      payload: '{"data":1}',
    });
    expect(form.statusCode).toBe(415);
  });

  it('runs a model call as a job and returns the JSON value', async () => {
    const start = await call('POST', '/api/sample', { prompt: 'hello', model: 'sonnet', effort: 'high' });
    expect(start.statusCode).toBe(202);
    expect(start.json().model).toBe('claude-sonnet-5-5');
    const job = await waitJob(start.json().job);
    expect(job.status).toBe('done');
    expect(job.value).toEqual({ echo: 'hello', model: 'claude-sonnet-5-5', effort: 'high' });
  });

  it('uses the default model when none is named and refuses models without a key', async () => {
    const start = await call('POST', '/api/sample', { prompt: 'x' });
    expect(start.json().model).toBe('claude-sonnet-5-5');
    const res = await call('POST', '/api/sample', { prompt: 'x', model: 'gpt-6.2-sol' });
    expect(res.json().error.code).toBe('model_unavailable');
  });

  it('reports provider errors with shared codes', async () => {
    let job = await waitJob((await call('POST', '/api/sample', { prompt: 'busy' })).json().job);
    expect(job.error.code).toBe('rate_limited');
    job = await waitJob((await call('POST', '/api/sample', { prompt: 'prose' })).json().job);
    expect(job.error.code).toBe('invalid_json');
  });

  it('cancels a running call', async () => {
    const id = (await call('POST', '/api/sample', { prompt: 'slow' })).json().job;
    await new Promise((r) => setTimeout(r, 50));
    expect((await call('POST', `/api/jobs/${id}/cancel`, {})).statusCode).toBe(200);
    const job = await waitJob(id);
    expect(job.status).toBe('cancelled');
  });

  it('stores reports with their chunks and deletes them together', async () => {
    expect(
      (await call('POST', '/api/db/set?path=reports/r1', { data: { name: 'One', at: 2 } })).statusCode,
    ).toBe(200);
    await call('POST', '/api/db/set?path=reports/r1/chunks/0', { data: { rows: [1, 2] } });
    await call('POST', '/api/db/set?path=reports/r_2', { data: { name: 'Two', at: 1 } });
    await call('POST', '/api/markdown', { id: 'r1', name: 'One', md: '# One' });
    const list = (await call('GET', '/api/db/list?collection=reports')).json().docs;
    expect(list.map((d: { id: string }) => d.id).sort()).toEqual(['r1', 'r_2', 'x']);
    expect((await call('GET', '/api/db/get?path=reports/r1/chunks/0')).json()).toEqual({
      exists: true,
      data: { rows: [1, 2] },
    });
    expect((await call('GET', '/api/db/get?path=../etc')).statusCode).toBe(400);
    await call('POST', '/api/db/delete?path=reports/r1', {});
    expect((await call('GET', '/api/db/get?path=reports/r1/chunks/0')).json().exists).toBe(false);
    expect((await call('GET', '/api/db/get?path=markdown/r1')).json().exists).toBe(false);
    // r_2 must survive: "_" is not a wildcard here.
    expect((await call('GET', '/api/db/get?path=reports/r_2')).json().exists).toBe(true);
  });

  it('answers the page settings call like local mode', async () => {
    const c = (await call('GET', '/api/config')).json();
    expect(c).toMatchObject({ deepseek: true, deepseekFromEnv: false, canEdit: true });
  });

  it('manages people, roles and passwords', async () => {
    let res = await call('POST', '/api/admin/users', {
      name: 'Ana',
      email: 'ana@example.com',
      role: 'analyst',
      password: 'analyst password 1',
    });
    expect(res.statusCode).toBe(200);
    const anaId = res.json().user.id;
    res = await call(
      'POST',
      '/api/auth/login',
      { email: 'ANA@example.com', password: 'analyst password 1' },
      '',
    );
    expect(res.statusCode).toBe(200);
    const ana = cookieOf(res);
    expect((await call('GET', '/api/admin/settings', undefined, ana)).statusCode).toBe(403);
    expect((await call('GET', '/admin', undefined, ana)).headers.location).toBe('/');
    expect((await call('GET', '/api/config', undefined, ana)).json().canEdit).toBe(false);
    expect((await call('POST', '/api/config', { googleClientId: '' }, ana)).statusCode).toBe(403);
    // Analysts read and write reports.
    expect((await call('GET', '/api/db/list?collection=reports', undefined, ana)).statusCode).toBe(200);
    // Jobs belong to whoever started them.
    const id = (await call('POST', '/api/sample', { prompt: 'mine' })).json().job;
    expect((await call('GET', `/api/jobs/${id}`, undefined, ana)).statusCode).toBe(404);

    const me = (await call('GET', '/api/auth/me')).json().user;
    expect((await call('POST', `/api/admin/users/${me.id}`, { role: 'analyst' })).json().error.code).toBe(
      'last_admin',
    );
    expect((await call('DELETE', `/api/admin/users/${me.id}`)).statusCode).toBe(400);

    // A new password ends the person's sessions.
    await call('POST', `/api/admin/users/${anaId}`, { password: 'another password 2' });
    expect((await call('GET', '/api/auth/me', undefined, ana)).statusCode).toBe(401);
    expect((await call('DELETE', `/api/admin/users/${anaId}`)).statusCode).toBe(200);
  });

  it('signs out, refuses a wrong password and slows down guessing', async () => {
    const login = await call(
      'POST',
      '/api/auth/login',
      { email: 'jp@example.com', password: 'correct horse battery' },
      '',
    );
    const other = cookieOf(login);
    await call('POST', '/api/auth/logout', {}, other);
    expect((await call('GET', '/api/auth/me', undefined, other)).statusCode).toBe(401);
    for (let i = 0; i < 10; i++) {
      const r = await call(
        'POST',
        '/api/auth/login',
        { email: 'jp@example.com', password: 'wrong password!' },
        '',
      );
      expect(r.statusCode).toBe(401);
    }
    const blocked = await call(
      'POST',
      '/api/auth/login',
      { email: 'jp@example.com', password: 'correct horse battery' },
      '',
    );
    expect(blocked.statusCode).toBe(429);
  });

  it('lets an admin add a custom model and pick the default', async () => {
    let res = await call('POST', '/api/admin/settings', {
      customModels: [{ provider: 'anthropic', id: 'claude-fable-5-2', label: 'Claude Fable 5.2' }],
    });
    expect(res.statusCode).toBe(200);
    res = await call('POST', '/api/admin/settings', { defaultModel: 'claude-fable-5-2' });
    expect(res.statusCode).toBe(200);
    expect((await call('GET', '/api/models')).json().default).toBe('claude-fable-5-2');
    expect((await call('POST', '/api/admin/settings', { defaultModel: 'gpt-6.2-sol' })).statusCode).toBe(400);
  });

  it('refuses to start with a different master key', async () => {
    if (databaseUrl) return; // one SQLite file is enough to show it
    const other = buildApp(
      { ...config(), masterKey: crypto.randomBytes(32).toString('base64') },
      { adapters },
    );
    await expect(other.ready()).rejects.toThrow(/master key does not match/);
  });
});

describe('serve-time changes to the page', () => {
  it('finds every anchor exactly once in web/app.js', () => {
    const js = fs.readFileSync(path.resolve(here, '..', '..', 'web', 'app.js'), 'utf8');
    for (const [from] of APP_PATCHES) expect(js.split(from).length - 1, from).toBe(1);
    expect(fs.readFileSync(path.resolve(here, '..', '..', 'web', 'index.html'), 'utf8')).toMatch(
      /<select id="model">[\s\S]*?<\/select>/,
    );
  });
});

describe('config', () => {
  it('rejects bad values', () => {
    expect(() => loadConfig({ CCA_PORT: 'abc' })).toThrow(/CCA_PORT/);
    expect(() => loadConfig({ CCA_DATABASE_URL: 'mysql://x' })).toThrow(/CCA_DATABASE_URL/);
    expect(() => loadConfig({ CCA_PUBLIC_URL: 'https://x.example/app' })).toThrow(/CCA_PUBLIC_URL/);
  });
  it('reads provider keys from the environment', () => {
    const c = loadConfig({ ANTHROPIC_API_KEY: ' k1 ', GEMINI_API_KEY: 'k2' });
    expect(c.envKeys).toEqual({ anthropic: 'k1', gemini: 'k2' });
  });
});
