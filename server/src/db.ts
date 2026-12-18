import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import pg from 'pg';

/** One storage interface over SQLite (default, a file in the data folder) and PostgreSQL
 *  (CCA_DATABASE_URL). SQL is written once with `?` placeholders and the subset of SQL both share. */
export interface Db {
  readonly kind: 'sqlite' | 'postgres';
  all<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  get<T = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Returns the number of rows changed. */
  run(sql: string, params?: unknown[]): Promise<number>;
  close(): Promise<void>;
}
export type Row = Record<string, unknown>;

const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      last_login_at BIGINT
    )`,
    `CREATE TABLE sessions (
      id_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      expires_at BIGINT NOT NULL
    )`,
    `CREATE INDEX sessions_user ON sessions (user_id)`,
    `CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )`,
    `CREATE TABLE secrets (
      name TEXT PRIMARY KEY,
      ciphertext TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
    `CREATE TABLE docs (
      path TEXT PRIMARY KEY,
      collection TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      data TEXT NOT NULL,
      created_by TEXT,
      updated_by TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
    `CREATE INDEX docs_collection ON docs (collection)`,
    `CREATE TABLE jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      effort TEXT NOT NULL,
      prompt TEXT NOT NULL,
      result TEXT,
      error_code TEXT,
      error_message TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      usage TEXT,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL
    )`,
    `CREATE INDEX jobs_created ON jobs (created_at)`,
    `CREATE TABLE docs_cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at BIGINT NOT NULL
    )`,
    `CREATE TABLE audit (
      id TEXT PRIMARY KEY,
      at BIGINT NOT NULL,
      user_id TEXT,
      action TEXT NOT NULL,
      detail TEXT
    )`,
    `CREATE INDEX audit_at ON audit (at)`,
  ],
];

const toPg = (sql: string) => {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
};

class SqliteDb implements Db {
  readonly kind = 'sqlite' as const;
  // node:sqlite is loaded at run time so bundlers and test runners leave it alone.
  private db: {
    prepare(sql: string): {
      all(...p: unknown[]): Row[];
      get(...p: unknown[]): Row | undefined;
      run(...p: unknown[]): { changes: number | bigint };
    };
    exec(sql: string): void;
    close(): void;
  };
  constructor(file: string) {
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
      DatabaseSync: new (f: string) => SqliteDb['db'];
    };
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  }
  async all<T>(sql: string, params: unknown[] = []) {
    return this.db.prepare(sql).all(...params) as T[];
  }
  async get<T>(sql: string, params: unknown[] = []) {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }
  async run(sql: string, params: unknown[] = []) {
    return Number(this.db.prepare(sql).run(...params).changes);
  }
  async close() {
    this.db.close();
  }
}

class PostgresDb implements Db {
  readonly kind = 'postgres' as const;
  private pool: pg.Pool;
  constructor(url: string) {
    // BIGINT columns hold millisecond times: read them back as numbers.
    pg.types.setTypeParser(20, (v) => Number(v));
    this.pool = new pg.Pool({ connectionString: url, max: 10 });
  }
  async all<T>(sql: string, params: unknown[] = []) {
    return (await this.pool.query(toPg(sql), params)).rows as T[];
  }
  async get<T>(sql: string, params: unknown[] = []) {
    return (await this.all<T>(sql, params))[0];
  }
  async run(sql: string, params: unknown[] = []) {
    return (await this.pool.query(toPg(sql), params)).rowCount ?? 0;
  }
  async close() {
    await this.pool.end();
  }
  /** Several instances may start together: one migrates at a time, each migration in a transaction. */
  async migrate() {
    const client = await this.pool.connect();
    const q: Exec = {
      run: (sql, params = []) => client.query(toPg(sql), params),
      get: async <T>(sql: string, params: unknown[] = []) =>
        (await client.query(toPg(sql), params)).rows[0] as T,
    };
    try {
      await client.query('SELECT pg_advisory_lock(726354)');
      await client.query('BEGIN');
      try {
        await runMigrations(q);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock(726354)').catch(() => {});
      client.release();
    }
  }
}

export async function openDb(opts: { databaseUrl: string; dataDir: string }): Promise<Db> {
  let db: Db;
  if (opts.databaseUrl) {
    db = new PostgresDb(opts.databaseUrl);
  } else {
    fs.mkdirSync(opts.dataDir, { recursive: true });
    db = new SqliteDb(path.join(opts.dataDir, 'cortex-coverage.db'));
  }
  await migrate(db);
  return db;
}

interface Exec {
  run(sql: string, params?: unknown[]): Promise<unknown>;
  get<T>(sql: string, params?: unknown[]): Promise<T | undefined>;
}

async function runMigrations(q: Exec) {
  await q.run('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = await q.get<{ version: number | null }>('SELECT MAX(version) AS version FROM schema_version');
  const current = Number(row?.version ?? 0);
  for (let v = current; v < MIGRATIONS.length; v++) {
    for (const sql of MIGRATIONS[v]!) await q.run(sql);
    await q.run('INSERT INTO schema_version (version) VALUES (?)', [v + 1]);
  }
}

async function migrate(db: Db) {
  if (db instanceof PostgresDb) return db.migrate();
  await runMigrations(db);
}
