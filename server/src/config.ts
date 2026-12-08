import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export interface Config {
  host: string;
  port: number;
  /** Folder with the browser app, synced from cortex-reports/webapp. */
  webDir: string;
  /** Folder with files that replace or extend web/ (the server shim). */
  publicDir: string;
  logLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.CCA_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`CCA_PORT must be a port number, got "${env.CCA_PORT}"`);
  }
  return {
    host: env.CCA_HOST ?? '0.0.0.0',
    port,
    webDir: path.resolve(env.CCA_WEB_DIR ?? path.join(here, '..', '..', 'web')),
    publicDir: path.resolve(env.CCA_PUBLIC_DIR ?? path.join(here, '..', 'public')),
    logLevel: env.CCA_LOG_LEVEL ?? 'info',
  };
}
