import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  MIN_PASSWORD,
  SESSION_COOKIE,
  normalizeEmail,
  passwordProblem,
  validEmail,
  type Role,
  type User,
} from './auth.js';
import { PROVIDER_LABELS } from './catalog.js';
import { PROVIDER_IDS, type Config, type ProviderId } from './config.js';
import { DOCS_TOOLS, DocsError } from './docs.js';
import type { LocalModelInput } from './local.js';
import type { CustomModel } from './models.js';
import { PDF_STATUS, PdfError } from './pdf.js';
import { ProviderError } from './providers.js';
import type { Services } from './services.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: User;
  }
}

export function fail(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).header('cache-control', 'no-store').send({ error: { code, message } });
}

const SEG = /^[A-Za-z0-9_-]{1,120}$/;
const GOOGLE_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/;
/** API routes that work without signing in. */
const PUBLIC = new Set(['/api/health', '/api/auth/login', '/api/setup/status', '/api/setup']);

function splitPath(p: unknown): string[] | null {
  const segs = String(p ?? '').split('/');
  if (!segs.length || segs.length % 2 || !segs.every((s) => SEG.test(s))) return null;
  return segs;
}

export function sessionCookie(config: Config, req: FastifyRequest) {
  const secure = config.publicUrl ? config.publicUrl.startsWith('https:') : req.protocol === 'https';
  return { path: '/', httpOnly: true, sameSite: 'lax' as const, secure };
}

/** The address the page was opened at, as the browser sees it. */
/** A write is same-site when its Origin names this server: the host the request was sent to,
 *  or CCA_PUBLIC_URL. Only the host is compared, because behind a proxy that is not trusted for
 *  X-Forwarded-Proto (Cloud Run, Container Apps) the server sees http while the browser says https. */
function sameSite(config: Config, req: FastifyRequest, origin: string): boolean {
  if (config.publicUrl && origin === config.publicUrl) return true;
  try {
    // Through URL on both sides, so default ports compare equal (http://h:80 and Host: h:80).
    const o = new URL(origin);
    return o.host === new URL(`${o.protocol}//${req.host}`).host;
  } catch {
    return false;
  }
}

export function registerApi(app: FastifyInstance, config: Config, svc: Services) {
  const { accounts, models, jobs, settings, db } = svc;

  // Every /api call: same-origin writes only, then who is signed in.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    reply.header('cache-control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !sameSite(config, req, origin))
        return fail(reply, 403, 'bad_origin', 'This request came from another site.');
      // Only JSON: a form on another site cannot send it without the browser asking first (CORS).
      if (req.method === 'POST' && !String(req.headers['content-type'] ?? '').startsWith('application/json'))
        return fail(reply, 415, 'invalid_argument', 'Send JSON.');
    }
    const user = await accounts.userForSession(req.cookies[SESSION_COOKIE]);
    if (user) req.user = user;
    const path = req.url.split('?')[0]!;
    if (!user && !PUBLIC.has(path)) return fail(reply, 401, 'not_signed_in', 'Sign in again.');
    if (path.startsWith('/api/admin/') && user?.role !== 'admin')
      return fail(reply, 403, 'forbidden', 'Only an admin can do this.');
  });

  /* ---------- health, account ---------- */

  app.get('/api/health', async () => {
    const def = await models.defaultModel().catch(() => undefined);
    return { ok: true, edition: 'server', model: def?.id ?? null, setup: (await accounts.count()) === 0 };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: unknown; password?: unknown };
    const email = normalizeEmail(body.email);
    const keys = [`ip:${req.ip}`, `email:${email}`];
    if (svc.limiter.blocked(...keys))
      return fail(reply, 429, 'rate_limited', 'Too many attempts. Wait 15 minutes and try again.');
    const user = await accounts.checkPassword(email, String(body.password ?? ''));
    if (!user) {
      svc.limiter.fail(...keys);
      await svc.audit(null, 'login_failed', { email, ip: req.ip });
      return fail(reply, 401, 'bad_credentials', 'That email and password do not match.');
    }
    svc.limiter.reset(...keys);
    const s = await accounts.createSession(user.id);
    reply.setCookie(SESSION_COOKIE, s.token, { ...sessionCookie(config, req), maxAge: s.maxAge });
    await svc.audit(user.id, 'login', { ip: req.ip });
    return { user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await accounts.endSession(req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, sessionCookie(config, req));
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => ({ user: req.user }));

  app.post('/api/auth/password', async (req, reply) => {
    const body = (req.body ?? {}) as { current?: unknown; password?: unknown };
    const me = req.user!;
    if (!(await accounts.checkPassword(me.email, String(body.current ?? ''))))
      return fail(reply, 400, 'bad_credentials', 'The current password is not right.');
    const problem = passwordProblem(body.password);
    if (problem) return fail(reply, 400, 'invalid_argument', problem);
    await accounts.update(me.id, { password: body.password as string });
    const s = await accounts.createSession(me.id);
    reply.setCookie(SESSION_COOKIE, s.token, { ...sessionCookie(config, req), maxAge: s.maxAge });
    await svc.audit(me.id, 'password_changed');
    return { ok: true };
  });

  /* ---------- first-run setup ---------- */

  app.get('/api/setup/status', async () => ({
    needed: (await accounts.count()) === 0,
    providers: PROVIDER_IDS.map((id) => ({ id, label: PROVIDER_LABELS[id], fromEnv: !!config.envKeys[id] })),
    minPassword: MIN_PASSWORD,
  }));

  app.post('/api/setup', async (req, reply) => {
    if ((await accounts.count()) > 0)
      return fail(reply, 409, 'already_set_up', 'This server is already set up.');
    const b = (req.body ?? {}) as {
      code?: unknown;
      name?: unknown;
      email?: unknown;
      password?: unknown;
      keys?: Partial<Record<ProviderId, unknown>>;
      googleClientId?: unknown;
      localModels?: unknown;
    };
    if (svc.limiter.blocked(`setup:${req.ip}`))
      return fail(reply, 429, 'rate_limited', 'Too many attempts. Wait 15 minutes and try again.');
    if (!(await svc.setup.check(b.code))) {
      svc.limiter.fail(`setup:${req.ip}`);
      return fail(
        reply,
        400,
        'bad_setup_code',
        'That setup code is not right. It is printed in the server log.',
      );
    }
    const email = normalizeEmail(b.email);
    const name = String(b.name ?? '').trim() || email;
    if (!validEmail(email)) return fail(reply, 400, 'invalid_argument', 'Enter a valid email address.');
    const problem = passwordProblem(b.password);
    if (problem) return fail(reply, 400, 'invalid_argument', problem);
    const googleClientId = String(b.googleClientId ?? '').trim();
    if (googleClientId && !GOOGLE_ID.test(googleClientId))
      return fail(
        reply,
        400,
        'invalid_argument',
        'The Google client ID ends in .apps.googleusercontent.com.',
      );

    // Check every key given before saving anything.
    const keys: Array<[ProviderId, string]> = [];
    for (const id of PROVIDER_IDS) {
      const k = String(b.keys?.[id] ?? '').trim();
      if (k && !config.envKeys[id]) keys.push([id, k]);
    }
    const locals = Array.isArray(b.localModels) ? (b.localModels as LocalModelInput[]) : [];
    if (!keys.length && !Object.keys(config.envKeys).length && !locals.length)
      return fail(reply, 400, 'invalid_argument', 'Add at least one provider API key or one local model.');
    for (const [id, k] of keys) {
      try {
        await models.checkKey(id, k);
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError('provider_failed', String(e));
        return fail(reply, 400, err.code, `${PROVIDER_LABELS[id]}: ${err.message}`);
      }
    }
    // A local model is checked the same way: its server must answer and list the model.
    for (const m of locals) {
      const label = String(m?.name || m?.model || 'Local model');
      try {
        const found = await models.local.check(m?.baseUrl, String(m?.apiKey ?? ''));
        m.baseUrl = found.baseUrl;
        if (found.models.length && !found.models.includes(String(m?.model ?? '').trim()))
          throw new ProviderError(
            'model_unavailable',
            `the server does not list a model called "${m?.model}". It offers: ${found.models.slice(0, 10).join(', ')}.`,
          );
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError('provider_failed', String(e));
        return fail(reply, 400, err.code, `${label}: ${err.message}`);
      }
    }
    if ((await accounts.count()) > 0)
      return fail(reply, 409, 'already_set_up', 'This server is already set up.');
    try {
      if (locals.length) await models.local.save(locals);
    } catch (e) {
      return fail(reply, 400, 'invalid_argument', (e as Error).message);
    }
    for (const [id, k] of keys) await models.setKey(id, k);
    if (googleClientId) await settings.set('googleClientId', googleClientId);
    const user = await accounts.create({ email, name, role: 'admin', password: b.password as string });
    await svc.setup.clear();
    const s = await accounts.createSession(user.id);
    reply.setCookie(SESSION_COOKIE, s.token, { ...sessionCookie(config, req), maxAge: s.maxAge });
    await svc.audit(user.id, 'setup', { providers: keys.map(([id]) => id), localModels: locals.length });
    req.log.info({ email }, 'setup finished: first admin created');
    return { user };
  });

  /* ---------- models and model calls ---------- */

  app.get('/api/models', async () => {
    const list = await models.available();
    const def = await models.defaultModel(list);
    return {
      models: list.map((m) => ({ id: m.id, label: m.label, hint: m.hint, provider: m.provider })),
      default: def?.id ?? null,
    };
  });

  app.post('/api/sample', async (req, reply) => {
    const b = (req.body ?? {}) as { prompt?: unknown; model?: unknown; effort?: unknown };
    if (typeof b.prompt !== 'string' || !b.prompt.trim())
      return fail(reply, 400, 'invalid_argument', 'prompt is required');
    let model;
    try {
      model = await models.resolve(typeof b.model === 'string' && b.model ? b.model : undefined);
    } catch (e) {
      const err = e as ProviderError;
      return fail(reply, 400, err.code ?? 'model_unavailable', err.message);
    }
    const effort = typeof b.effort === 'string' ? b.effort : '';
    const id = await jobs.start(req.user!.id, model, effort, b.prompt);
    return reply.code(202).send({ job: id, model: model.id });
  });

  app.get('/api/jobs/:id', async (req, reply) => {
    const job = await jobs.get((req.params as { id: string }).id, req.user!.id);
    if (!job) return fail(reply, 404, 'not_found', 'No such job.');
    return job;
  });

  app.post('/api/jobs/:id/cancel', async (req, reply) => {
    const ok = await jobs.cancel((req.params as { id: string }).id, req.user!.id);
    if (!ok) return fail(reply, 404, 'not_found', 'No such job.');
    return { ok: true };
  });

  /* ---------- Cortex docs ---------- */

  app.post('/api/mcp', async (req, reply) => {
    const { tool, args } = (req.body ?? {}) as { tool?: string; args?: unknown };
    if (!tool || !DOCS_TOOLS.has(tool))
      return fail(reply, 400, 'not_in_manifest', `tool ${tool} is not allowed`);
    try {
      return await svc.docs.call(tool, args);
    } catch (e) {
      if (e instanceof DocsError) return fail(reply, e.code === 'tool_error' ? 200 : 502, e.code, e.message);
      throw e;
    }
  });

  /* ---------- report storage ---------- */

  app.get('/api/db/list', async (req, reply) => {
    const coll = String((req.query as { collection?: string }).collection ?? '');
    const segs = coll.split('/');
    if (segs.length % 2 !== 1 || !segs.every((s) => SEG.test(s)))
      return fail(reply, 400, 'invalid_argument', 'bad collection');
    const rows = await db.all<{ doc_id: string; data: string }>(
      'SELECT doc_id, data FROM docs WHERE collection = ? ORDER BY doc_id',
      [coll],
    );
    return { docs: rows.map((r) => ({ id: r.doc_id, data: JSON.parse(r.data) })) };
  });

  app.get('/api/db/get', async (req, reply) => {
    const p = (req.query as { path?: string }).path;
    if (!splitPath(p)) return fail(reply, 400, 'invalid_argument', 'bad document path');
    const row = await db.get<{ data: string }>('SELECT data FROM docs WHERE path = ?', [p]);
    return row ? { exists: true, data: JSON.parse(row.data) } : { exists: false };
  });

  app.post('/api/db/set', async (req, reply) => {
    const p = (req.query as { path?: string }).path;
    const segs = splitPath(p);
    if (!segs) return fail(reply, 400, 'invalid_argument', 'bad document path');
    const { data } = (req.body ?? {}) as { data?: unknown };
    if (data === undefined) return fail(reply, 400, 'invalid_argument', 'data is required');
    const now = Date.now();
    await db.run(
      `INSERT INTO docs (path, collection, doc_id, data, created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      [
        p,
        segs.slice(0, -1).join('/'),
        segs[segs.length - 1],
        JSON.stringify(data),
        req.user!.id,
        req.user!.id,
        now,
        now,
      ],
    );
    return { ok: true };
  });

  app.post('/api/db/delete', async (req, reply) => {
    const p = (req.query as { path?: string }).path!;
    const segs = splitPath(p);
    if (!segs) return fail(reply, 400, 'invalid_argument', 'bad document path');
    await db.run('DELETE FROM docs WHERE path = ?', [p]);
    // A report takes its chunks and its Markdown copy with it.
    const prefix = p + '/';
    await db.run('DELETE FROM docs WHERE substr(path, 1, ?) = ?', [prefix.length, prefix]);
    if (segs.length === 2 && segs[0] === 'reports')
      await db.run('DELETE FROM docs WHERE path = ?', [`markdown/${segs[1]}`]);
    await svc.audit(req.user!.id, 'doc_deleted', { path: p });
    return { ok: true };
  });

  /** The page keeps a Markdown copy of each report up to date; here it is stored with the report. */
  app.post('/api/markdown', async (req, reply) => {
    const { id, name, md } = (req.body ?? {}) as { id?: unknown; name?: unknown; md?: unknown };
    if (!SEG.test(String(id ?? ''))) return fail(reply, 400, 'invalid_argument', 'bad report id');
    if (typeof md !== 'string' || !md.trim()) return fail(reply, 400, 'invalid_argument', 'empty document');
    const file = `${String(name || 'report')
      .replace(/[^\w-]+/g, '_')
      .slice(0, 100)}_${id}.md`;
    const now = Date.now();
    await db.run(
      `INSERT INTO docs (path, collection, doc_id, data, created_by, updated_by, created_at, updated_at)
       VALUES (?, 'markdown', ?, ?, ?, ?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
      [`markdown/${id}`, id, JSON.stringify({ file, md }), req.user!.id, req.user!.id, now, now],
    );
    return { ok: true, path: `${file} (stored on the server)` };
  });

  /** The infographic and expanded reports as a PDF file, printed by headless Chromium. */
  app.post('/api/pdf', async (req, reply) => {
    const { html } = (req.body ?? {}) as { html?: unknown };
    if (typeof html !== 'string' || !html.trim())
      return fail(reply, 400, 'invalid_argument', 'html is required');
    try {
      const pdf = await svc.pdf.render(html);
      return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').send(pdf);
    } catch (e) {
      if (!(e instanceof PdfError)) throw e;
      return fail(reply, PDF_STATUS[e.code], e.code, e.message);
    }
  });

  /* ---------- settings the page reads (same shape as local mode) ---------- */

  async function pageConfig(req: FastifyRequest) {
    const ds = (await models.providers()).find((p) => p.id === 'deepseek')!;
    return {
      deepseek: ds.configured,
      deepseekFromEnv: ds.fromEnv,
      googleClientId: await settings.get('googleClientId', ''),
      canEdit: req.user!.role === 'admin',
      port: config.port,
      localModels: await models.local.publicList(),
      // First-run setup already offered local models on /setup.
      firstStart: false,
    };
  }
  app.get('/api/config', async (req) => pageConfig(req));

  app.post('/api/config', async (req, reply) => {
    if (req.user!.role !== 'admin')
      return fail(reply, 403, 'forbidden', 'Only an admin can change settings.');
    const b = (req.body ?? {}) as { deepseekKey?: unknown; googleClientId?: unknown; localModels?: unknown };
    if ('deepseekKey' in b) {
      const r = await setProviderKey(req, reply, 'deepseek', b.deepseekKey);
      if (r) return r;
    }
    if ('googleClientId' in b) {
      const id = String(b.googleClientId ?? '').trim();
      if (id && !GOOGLE_ID.test(id))
        return fail(
          reply,
          400,
          'invalid_argument',
          'The Google client ID ends in .apps.googleusercontent.com.',
        );
      await settings.set('googleClientId', id || null);
      await svc.audit(req.user!.id, 'setting_changed', { googleClientId: !!id });
    }
    if ('localModels' in b) {
      try {
        const list = await models.local.save(b.localModels);
        await svc.audit(req.user!.id, 'local_models_changed', { models: list.map((m) => m.id) });
      } catch (e) {
        return fail(reply, 400, 'invalid_argument', (e as Error).message);
      }
    }
    // The same answer as GET, so the page can keep what it shows in step.
    return pageConfig(req);
  });

  /* The settings window: which models does an OpenAI-compatible server offer? Admins only, since
     the server makes the request (it could otherwise be used to probe the server's network). */
  app.post('/api/local-models/check', async (req, reply) => {
    if (req.user!.role !== 'admin')
      return fail(reply, 403, 'forbidden', 'Only an admin can set up local models.');
    const b = (req.body ?? {}) as { baseUrl?: unknown; apiKey?: unknown; id?: unknown };
    const typed = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    const key = typed || (typeof b.id === 'string' && b.id ? await models.local.key(b.id) : '');
    try {
      return await models.local.check(b.baseUrl, key);
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError('provider_failed', String(e));
      return fail(
        reply,
        400,
        err.code === 'key_invalid' ? 'local_key_invalid' : 'local_unreachable',
        err.message,
      );
    }
  });

  async function setProviderKey(req: FastifyRequest, reply: FastifyReply, id: ProviderId, raw: unknown) {
    if (config.envKeys[id])
      return fail(
        reply,
        409,
        'managed_outside',
        `The ${PROVIDER_LABELS[id]} key is set by the server's environment.`,
      );
    const key = String(raw ?? '').trim();
    try {
      await models.setKey(id, key || null);
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError('provider_failed', String(e));
      return fail(reply, 400, err.code === 'key_invalid' ? 'invalid_key' : err.code, err.message);
    }
    await svc.audit(req.user!.id, key ? 'provider_key_set' : 'provider_key_removed', { provider: id });
    return null;
  }

  /* ---------- admin ---------- */

  app.get('/api/admin/settings', async () => {
    const list = await models.available();
    return {
      providers: (await models.providers()).map((p) => ({ ...p })),
      models: list.map((m) => ({
        id: m.id,
        label: m.label,
        hint: m.hint,
        provider: m.provider,
        custom: !!m.custom,
      })),
      defaultModel: (await models.defaultModel(list))?.id ?? null,
      customModels: await models.customModels(),
      googleClientId: await settings.get('googleClientId', ''),
      database: db.kind,
      masterKey: svc.secrets.source,
    };
  });

  app.post('/api/admin/providers/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id as ProviderId;
    if (!PROVIDER_IDS.includes(id)) return fail(reply, 404, 'not_found', 'No such provider.');
    const r = await setProviderKey(req, reply, id, (req.body as { key?: unknown } | undefined)?.key);
    return r ?? { ok: true };
  });

  app.post('/api/admin/settings', async (req, reply) => {
    const b = (req.body ?? {}) as {
      defaultModel?: unknown;
      customModels?: unknown;
      googleClientId?: unknown;
    };
    if (b.customModels !== undefined) {
      if (!Array.isArray(b.customModels) || b.customModels.length > 50)
        return fail(reply, 400, 'invalid_argument', 'customModels must be a list.');
      const clean: CustomModel[] = [];
      for (const c of b.customModels as Array<Partial<CustomModel>>) {
        const id = String(c?.id ?? '').trim();
        if (!PROVIDER_IDS.includes(c?.provider as ProviderId) || !/^[\w.:/-]{1,120}$/.test(id))
          return fail(reply, 400, 'invalid_argument', `Not a valid model: ${id || '(empty)'}`);
        clean.push({
          provider: c.provider as ProviderId,
          id,
          label:
            String(c.label ?? '')
              .trim()
              .slice(0, 80) || id,
        });
      }
      await settings.set('customModels', clean);
    }
    if (b.defaultModel !== undefined) {
      const id = String(b.defaultModel ?? '');
      if (id && !(await models.available()).some((m) => m.id === id))
        return fail(reply, 400, 'invalid_argument', 'That model is not available.');
      await settings.set('defaultModel', id || null);
    }
    if (b.googleClientId !== undefined) {
      const id = String(b.googleClientId ?? '').trim();
      if (id && !GOOGLE_ID.test(id))
        return fail(
          reply,
          400,
          'invalid_argument',
          'The Google client ID ends in .apps.googleusercontent.com.',
        );
      await settings.set('googleClientId', id || null);
    }
    await svc.audit(req.user!.id, 'settings_changed', Object.keys(b));
    return { ok: true };
  });

  app.get('/api/admin/users', async () => ({ users: await accounts.list() }));

  app.post('/api/admin/users', async (req, reply) => {
    const b = (req.body ?? {}) as { email?: unknown; name?: unknown; role?: unknown; password?: unknown };
    const email = normalizeEmail(b.email);
    if (!validEmail(email)) return fail(reply, 400, 'invalid_argument', 'Enter a valid email address.');
    const role = b.role === 'admin' ? 'admin' : 'analyst';
    const problem = passwordProblem(b.password);
    if (problem) return fail(reply, 400, 'invalid_argument', problem);
    if ((await accounts.list()).some((u) => u.email === email))
      return fail(reply, 409, 'exists', 'There is already an account with that email.');
    const user = await accounts.create({
      email,
      name: String(b.name ?? '').trim() || email,
      role,
      password: b.password as string,
    });
    await svc.audit(req.user!.id, 'user_created', { email, role });
    return { user };
  });

  app.post('/api/admin/users/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const target = await accounts.byId(id);
    if (!target) return fail(reply, 404, 'not_found', 'No such account.');
    const b = (req.body ?? {}) as { name?: unknown; role?: unknown; password?: unknown };
    const patch: { name?: string; role?: Role; password?: string } = {};
    if (b.name !== undefined) patch.name = String(b.name).trim() || target.email;
    if (b.role !== undefined) {
      if (b.role !== 'admin' && b.role !== 'analyst')
        return fail(reply, 400, 'invalid_argument', 'Unknown role.');
      if (target.role === 'admin' && b.role !== 'admin' && (await accounts.adminCount()) <= 1)
        return fail(reply, 400, 'last_admin', 'Keep at least one admin.');
      patch.role = b.role;
    }
    if (b.password !== undefined) {
      const problem = passwordProblem(b.password);
      if (problem) return fail(reply, 400, 'invalid_argument', problem);
      patch.password = b.password as string;
    }
    await accounts.update(id, patch);
    await svc.audit(req.user!.id, 'user_changed', { email: target.email, fields: Object.keys(patch) });
    return { ok: true };
  });

  app.delete('/api/admin/users/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const target = await accounts.byId(id);
    if (!target) return fail(reply, 404, 'not_found', 'No such account.');
    if (target.id === req.user!.id)
      return fail(reply, 400, 'invalid_argument', 'You cannot remove your own account.');
    if (target.role === 'admin' && (await accounts.adminCount()) <= 1)
      return fail(reply, 400, 'last_admin', 'Keep at least one admin.');
    await accounts.remove(id);
    await svc.audit(req.user!.id, 'user_removed', { email: target.email });
    return { ok: true };
  });

  app.get('/api/admin/audit', async () => ({
    entries: (
      await db.all<{
        at: number;
        user_id: string | null;
        action: string;
        detail: string | null;
        email: string | null;
      }>(
        `SELECT a.at, a.user_id, a.action, a.detail, u.email FROM audit a LEFT JOIN users u ON u.id = a.user_id
         ORDER BY a.at DESC LIMIT 200`,
      )
    ).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null })),
  }));

  app.all('/api/*', async (_req, reply) => fail(reply, 404, 'not_found', 'Unknown API call.'));
}
