import type { FastifyBaseLogger } from 'fastify';
import { Accounts, LoginLimiter, SetupCodes } from './auth.js';
import type { Config, ProviderId } from './config.js';
import { openDb, type Db } from './db.js';
import { Docs } from './docs.js';
import { Jobs } from './jobs.js';
import { Models, Settings } from './models.js';
import { PdfMaker } from './pdf.js';
import type { ProviderAdapter } from './providers.js';
import { Secrets, newId } from './secrets.js';

export interface Services {
  db: Db;
  secrets: Secrets;
  settings: Settings;
  models: Models;
  accounts: Accounts;
  setup: SetupCodes;
  limiter: LoginLimiter;
  jobs: Jobs;
  docs: Docs;
  pdf: PdfMaker;
  audit(userId: string | null, action: string, detail?: unknown): Promise<void>;
  close(): Promise<void>;
}

export interface ServiceOverrides {
  /** Tests replace the vendor SDK calls. */
  adapters?: Record<ProviderId, ProviderAdapter>;
  /** Tests choose the browser (or none) for PDF export. */
  pdf?: PdfMaker;
}

export async function createServices(
  config: Config,
  log: FastifyBaseLogger,
  overrides: ServiceOverrides = {},
): Promise<Services> {
  const db = await openDb(config);
  try {
    const secrets = await Secrets.open(db, config, log);
    const settings = new Settings(db);
    const models = new Models(config, secrets, settings, overrides.adapters);
    const accounts = new Accounts(db);
    const jobs = new Jobs(db, models, config, log);
    const docs = new Docs(db, config.docsMcpUrl);
    const timer = setInterval(() => {
      Promise.all([
        jobs.cleanup(),
        docs.cleanup(),
        accounts.cleanup(),
        db.run('DELETE FROM audit WHERE at < ?', [Date.now() - 365 * 24 * 3600_000]),
      ]).catch((e: unknown) => log.warn({ err: e }, 'cleanup failed'));
    }, 3600_000);
    timer.unref();
    return {
      db,
      secrets,
      settings,
      models,
      accounts,
      setup: new SetupCodes(db),
      limiter: new LoginLimiter(),
      jobs,
      docs,
      pdf: overrides.pdf ?? new PdfMaker(log),
      async audit(userId, action, detail) {
        await db
          .run('INSERT INTO audit (id, at, user_id, action, detail) VALUES (?, ?, ?, ?, ?)', [
            newId(),
            Date.now(),
            userId,
            action,
            detail === undefined ? null : JSON.stringify(detail),
          ])
          .catch((e: unknown) => log.warn({ err: e }, 'audit write failed'));
      },
      async close() {
        clearInterval(timer);
        await jobs.shutdown();
        await db.close();
      },
    };
  } catch (e) {
    await db.close().catch(() => {});
    throw e;
  }
}
