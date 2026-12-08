import fs from 'node:fs/promises';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Config } from './config.js';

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
 *  - index.html gets the flag that tells the page it is served by a capability server;
 *  - local-claude.js (the Claude Code shim) is answered with public/server-shim.js. */
const SHIM_NAME = 'local-claude.js';
const FLAG = '<script>window.CCA_LOCAL=1;window.CCA_SERVER_EDITION=1</script>\n';

export function buildApp(config: Config): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie', '*.apiKey', '*.key'],
    },
  });

  app.get('/healthz', async () => ({ ok: true }));

  // M0: nothing to be ready for yet. M1 adds the database and master-key checks.
  app.get('/readyz', async () => ({ ok: true, checks: {} }));

  app.all('/api/*', async (_req, reply) =>
    reply.code(501).send({
      error: { code: 'not_implemented', message: 'The API arrives in M1 (server core).' },
    }),
  );

  app.get('/*', async (req, reply) => {
    let rel = decodeURIComponent((req.params as { '*': string })['*'] || '');
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file =
      rel === SHIM_NAME ? path.join(config.publicDir, 'server-shim.js') : path.resolve(config.webDir, rel);
    if (rel !== SHIM_NAME && !file.startsWith(config.webDir + path.sep)) {
      return reply.code(404).type('text/plain').send('not found');
    }
    let body: Buffer | string;
    try {
      body = await fs.readFile(file);
    } catch {
      return reply.code(404).type('text/plain').send('not found');
    }
    if (path.basename(file) === 'index.html') {
      body = body
        .toString('utf8')
        .replace(`<script src="${SHIM_NAME}">`, `${FLAG}<script src="${SHIM_NAME}">`);
    }
    return reply
      .header('cache-control', 'no-cache')
      .type(TYPES[path.extname(file)] ?? 'application/octet-stream')
      .send(body);
  });

  return app;
}
