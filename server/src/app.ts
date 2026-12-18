import cookie from '@fastify/cookie';
import fs from 'node:fs/promises';
import path from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { registerApi } from './api.js';
import { SESSION_COOKIE, type User } from './auth.js';
import { PROVIDER_LABELS, type CatalogModel } from './catalog.js';
import { LOCAL_LABEL } from './local.js';
import type { Config } from './config.js';
import { createServices, type ServiceOverrides, type Services } from './services.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

/** web/ is a byte-for-byte copy of cortex-reports/webapp. Two files differ at serve time:
 *  - index.html gets the flag that tells the page it is served by a capability server, the signed-in
 *    person, and a model picker built from the providers this server has keys for;
 *  - local-claude.js (the Claude Code shim) is answered with public/server-shim.js. */
const SHIM_NAME = 'local-claude.js';
/** The server's own pages (sign-in, setup, settings) and their files. */
const PAGES: Record<string, string> = {
  '/login': 'login.html',
  '/setup': 'setup.html',
  '/admin': 'admin.html',
};
const ASSET_PREFIX = '/_cca/';

/** app.js keeps its settings inside a block, out of the shim's reach. Two small changes at serve
 *  time let the shim name the server's models and say which errors stop a run. A test checks that
 *  every anchor is still in web/app.js after each upstream sync. */
export const APP_PATCHES: Array<[string, string]> = [
  [
    'const modelLabel=m=>MODEL_LABELS[m]||m;',
    'const modelLabel=m=>MODEL_LABELS[m]||(window.CCA_LABELS||{})[m]||m;',
  ],
  ['const FATAL_CODES=new Set([', 'const FATAL_CODES=new Set([...(window.CCA_FATAL||[]),'],
];

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const jsonForScript = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

export function modelSelect(models: CatalogModel[], def: string | undefined): string {
  if (!models.length)
    return '<select id="model"><option value="" disabled selected>No model is set up yet: an admin adds a provider key in Settings or a local model in Settings</option></select>';
  const groups = new Map<string, CatalogModel[]>();
  for (const m of models) groups.set(m.provider, [...(groups.get(m.provider) ?? []), m]);
  const html = [...groups]
    .map(
      ([p, list]) =>
        (p === 'local'
          ? `<optgroup label="${esc(LOCAL_LABEL)}" data-local="1">`
          : `<optgroup label="${esc(PROVIDER_LABELS[p as keyof typeof PROVIDER_LABELS])}">`) +
        list
          .map(
            (m) =>
              `<option value="${esc(m.id)}"${m.id === def ? ' selected' : ''}>${esc(m.label)}: ${esc(m.hint)}</option>`,
          )
          .join('') +
        '</optgroup>',
    )
    .join('');
  return `<select id="model">${html}</select>`;
}

export function buildApp(config: Config, overrides: ServiceOverrides = {}): FastifyInstance {
  const app = Fastify({
    trustProxy: config.trustProxy,
    // Reports are saved in chunks and prompts can carry large samples.
    bodyLimit: 60 * 1024 * 1024,
    logger: {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie', '*.apiKey', '*.key', '*.password'],
    },
  });

  app.get('/healthz', async () => ({ ok: true }));

  app.addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'same-origin');
    reply.header('x-frame-options', 'SAMEORIGIN');
  });

  app.register(cookie);
  app.register(async (instance) => {
    const svc = await createServices(config, instance.log, overrides);
    instance.addHook('onClose', () => svc.close());

    instance.get('/readyz', async (_req, reply) => {
      try {
        await svc.db.get('SELECT 1 AS ok');
        return {
          ok: true,
          checks: { database: svc.db.kind, masterKey: svc.secrets.source, pdf: svc.pdf.available },
        };
      } catch (e) {
        return reply.code(503).send({ ok: false, error: (e as Error).message });
      }
    });

    registerApi(instance, config, svc);
    registerPages(instance, config, svc);

    if ((await svc.accounts.count()) === 0) {
      const code = await svc.setup.issue(config.setupCode);
      const where = config.publicUrl || `http://<this server>:${config.port}`;
      instance.log.warn(
        `First start: open ${where}/setup and enter the setup code ${config.setupCode ? '(from CCA_SETUP_CODE)' : code}`,
      );
    }
  });

  return app;
}

function registerPages(app: FastifyInstance, config: Config, svc: Services) {
  const send = (reply: FastifyReply, file: string, body: Buffer | string) =>
    reply
      .header('cache-control', 'no-cache')
      .type(TYPES[path.extname(file)] ?? 'application/octet-stream')
      .send(body);

  async function readOr404(reply: FastifyReply, file: string) {
    try {
      return await fs.readFile(file);
    } catch {
      reply.code(404).type('text/plain').send('not found');
      return null;
    }
  }

  async function signedIn(cookieValue: string | undefined): Promise<User | null> {
    return svc.accounts.userForSession(cookieValue);
  }

  async function renderIndex(user: User, reply: FastifyReply) {
    const raw = await readOr404(reply, path.join(config.webDir, 'index.html'));
    if (!raw) return reply;
    const models = await svc.models.available();
    const def = (await svc.models.defaultModel(models))?.id;
    const boot = {
      user: { name: user.name, email: user.email, role: user.role },
      models: models.map((m) => ({ id: m.id, label: m.label, provider: m.provider })),
      defaultModel: def ?? null,
    };
    const flag = `<script>window.CCA_LOCAL=1;window.CCA_SERVER_EDITION=1;window.CCA_SERVER=${jsonForScript(boot)}</script>\n`;
    const html = raw
      .toString('utf8')
      .replace(/<select id="model">[\s\S]*?<\/select>/, modelSelect(models, def))
      .replace(`<script src="${SHIM_NAME}">`, `${flag}<script src="${SHIM_NAME}">`);
    return send(reply, 'index.html', html);
  }

  app.get('/*', async (req, reply) => {
    const url = req.url.split('?')[0]!;
    const user = await signedIn(req.cookies[SESSION_COOKIE]);

    if (url in PAGES) {
      const needsSetup = (await svc.accounts.count()) === 0;
      if (url === '/setup' && !needsSetup) return reply.redirect('/login');
      if (url !== '/setup' && needsSetup) return reply.redirect('/setup');
      if (url === '/login' && user) return reply.redirect('/');
      if (url === '/admin' && user?.role !== 'admin')
        return reply.redirect(user ? '/' : '/login?next=/admin');
      const file = path.join(config.publicDir, PAGES[url]!);
      const body = await readOr404(reply, file);
      return body ? send(reply, file, body) : reply;
    }
    if (url.startsWith(ASSET_PREFIX)) {
      const rel = decodeURIComponent(url.slice(ASSET_PREFIX.length));
      const file = path.resolve(config.publicDir, rel);
      if (!file.startsWith(config.publicDir + path.sep))
        return reply.code(404).type('text/plain').send('not found');
      const body = await readOr404(reply, file);
      return body ? send(reply, file, body) : reply;
    }

    let rel = decodeURIComponent((req.params as { '*': string })['*'] || '');
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    if (rel === 'index.html') {
      if (!user) {
        const needsSetup = (await svc.accounts.count()) === 0;
        return reply.redirect(needsSetup ? '/setup' : '/login');
      }
      return renderIndex(user, reply);
    }
    const file =
      rel === SHIM_NAME ? path.join(config.publicDir, 'server-shim.js') : path.resolve(config.webDir, rel);
    if (rel !== SHIM_NAME && !file.startsWith(config.webDir + path.sep)) {
      return reply.code(404).type('text/plain').send('not found');
    }
    const body = await readOr404(reply, file);
    if (body && rel === 'app.js') {
      let js = body.toString('utf8');
      for (const [from, to] of APP_PATCHES) js = js.replace(from, to);
      return send(reply, file, js);
    }
    return body ? send(reply, file, body) : reply;
  });
}
