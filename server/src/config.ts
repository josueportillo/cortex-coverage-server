import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export type ProviderId = 'anthropic' | 'openai' | 'gemini' | 'deepseek';
export const PROVIDER_IDS: ProviderId[] = ['anthropic', 'openai', 'gemini', 'deepseek'];

export interface Config {
  host: string;
  port: number;
  /** Folder with the browser app, synced from cortex-reports/webapp. */
  webDir: string;
  /** Folder with files that replace or extend web/ (the server shim, sign-in and admin pages). */
  publicDir: string;
  logLevel: string;
  /** Folder for the SQLite database and, when CCA_MASTER_KEY is not set, the generated master key. */
  dataDir: string;
  /** postgres://... to use PostgreSQL; empty means SQLite in dataDir. */
  databaseUrl: string;
  /** 32 bytes, base64 or hex. Encrypts provider keys stored in the database. */
  masterKey: string;
  /** The address people open, such as https://coverage.example.com. Used for the origin check. */
  publicUrl: string;
  /** Fixed setup code instead of a random one printed in the log. */
  setupCode: string;
  /** Which proxies to trust for X-Forwarded-* headers (proxy-addr syntax). */
  trustProxy: string;
  /** Provider keys from the environment. They win over keys stored in the database. */
  envKeys: Partial<Record<ProviderId, string>>;
  /** Base URL overrides, for proxies and gateways. */
  baseUrls: Partial<Record<ProviderId, string>>;
  /** Model calls running at once, per provider, per server instance. */
  concurrency: number;
  /** Longest a single model call may take. */
  modelTimeoutMs: number;
  /** Cortex documentation MCP server. */
  docsMcpUrl: string;
}

export const KEY_ENV_NAMES: Record<ProviderId, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  gemini: 'GEMINI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
};
const BASE_VARS: Record<ProviderId, string> = {
  anthropic: 'CCA_ANTHROPIC_BASE_URL',
  openai: 'CCA_OPENAI_BASE_URL',
  gemini: 'CCA_GEMINI_BASE_URL',
  deepseek: 'CCA_DEEPSEEK_BASE_URL',
};

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive whole number, got "${raw}"`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.CCA_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`CCA_PORT must be a port number, got "${env.CCA_PORT}"`);
  }
  const databaseUrl = (env.CCA_DATABASE_URL ?? '').trim();
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl)) {
    throw new Error('CCA_DATABASE_URL must start with postgres:// or postgresql://');
  }
  const publicUrl = (env.CCA_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');
  if (publicUrl && !/^https?:\/\/[^/]+$/.test(publicUrl)) {
    throw new Error('CCA_PUBLIC_URL must be an address like https://coverage.example.com, with no path');
  }
  const envKeys: Config['envKeys'] = {};
  const baseUrls: Config['baseUrls'] = {};
  for (const id of PROVIDER_IDS) {
    const key = (env[KEY_ENV_NAMES[id]] ?? '').trim();
    if (key) envKeys[id] = key;
    const base = (env[BASE_VARS[id]] ?? '').trim();
    if (base) baseUrls[id] = base.replace(/\/+$/, '');
  }
  return {
    host: env.CCA_HOST ?? '0.0.0.0',
    port,
    webDir: path.resolve(env.CCA_WEB_DIR ?? path.join(here, '..', '..', 'web')),
    publicDir: path.resolve(env.CCA_PUBLIC_DIR ?? path.join(here, '..', 'public')),
    logLevel: env.CCA_LOG_LEVEL ?? 'info',
    dataDir: path.resolve(env.CCA_DATA_DIR ?? (process.platform === 'win32' ? 'data' : '/data')),
    databaseUrl,
    masterKey: (env.CCA_MASTER_KEY ?? '').trim(),
    publicUrl,
    setupCode: (env.CCA_SETUP_CODE ?? '').trim(),
    trustProxy: env.CCA_TRUST_PROXY ?? 'loopback,linklocal,uniquelocal',
    envKeys,
    baseUrls,
    concurrency: positiveInt(env, 'CCA_CONCURRENCY', 4),
    modelTimeoutMs: positiveInt(env, 'CCA_MODEL_TIMEOUT_S', 900) * 1000,
    docsMcpUrl: (env.CCA_DOCS_MCP_URL ?? 'https://cortex-docs.paloaltonetworks.com/~gitbook/mcp').trim(),
  };
}
