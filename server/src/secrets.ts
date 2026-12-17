import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Db } from './db.js';

/** Provider keys entered in the app are stored encrypted (AES-256-GCM) with the master key.
 *  The master key never goes into the database: it comes from CCA_MASTER_KEY or, for a single
 *  instance on SQLite, from a file the server creates next to the database on first start. */
export class Secrets {
  private constructor(
    private db: Db,
    private key: Buffer,
    readonly source: 'env' | 'file',
  ) {}

  static async open(
    db: Db,
    opts: { masterKey: string; dataDir: string; databaseUrl: string },
    log: { warn(msg: string): void },
  ): Promise<Secrets> {
    let key: Buffer;
    let source: 'env' | 'file';
    if (opts.masterKey) {
      key = parseKey(opts.masterKey);
      source = 'env';
    } else if (opts.databaseUrl) {
      throw new Error(
        'CCA_MASTER_KEY is required with CCA_DATABASE_URL: every instance must use the same key. ' +
          'Make one with: openssl rand -base64 32',
      );
    } else {
      const file = path.join(opts.dataDir, 'master.key');
      if (!fs.existsSync(file)) {
        fs.mkdirSync(opts.dataDir, { recursive: true });
        fs.writeFileSync(file, crypto.randomBytes(32).toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
        log.warn(
          `Created a master key in ${file}. Back it up, or set CCA_MASTER_KEY instead: ` +
            'without it the provider keys stored in the database cannot be read.',
        );
      }
      key = parseKey(fs.readFileSync(file, 'utf8').trim());
      source = 'file';
    }
    const s = new Secrets(db, key, source);
    await s.checkCanary();
    return s;
  }

  /** A known value encrypted with the key on first start. If it no longer decrypts, the key changed. */
  private async checkCanary() {
    const row = await this.db.get<{ ciphertext: string }>('SELECT ciphertext FROM secrets WHERE name = ?', [
      'canary',
    ]);
    if (!row) {
      await this.db.run(
        'INSERT INTO secrets (name, ciphertext, updated_at) VALUES (?, ?, ?) ON CONFLICT (name) DO NOTHING',
        ['canary', this.encrypt('cortex-coverage'), Date.now()],
      );
      return;
    }
    if (this.tryDecrypt(row.ciphertext) !== 'cortex-coverage') {
      throw new Error(
        'The master key does not match the one this database was set up with. ' +
          'Restore the original CCA_MASTER_KEY (or master.key file).',
      );
    }
  }

  encrypt(plain: string): string {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join(
      '.',
    );
  }

  private tryDecrypt(blob: string): string | null {
    try {
      const [v, iv, tag, body] = blob.split('.');
      if (v !== 'v1' || !iv || !tag || body === undefined) return null;
      const d = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }

  async get(name: string): Promise<string | null> {
    const row = await this.db.get<{ ciphertext: string }>('SELECT ciphertext FROM secrets WHERE name = ?', [
      name,
    ]);
    return row ? this.tryDecrypt(row.ciphertext) : null;
  }

  async set(name: string, value: string | null) {
    if (value === null) {
      await this.db.run('DELETE FROM secrets WHERE name = ?', [name]);
      return;
    }
    await this.db.run(
      `INSERT INTO secrets (name, ciphertext, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (name) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
      [name, this.encrypt(value), Date.now()],
    );
  }
}

export function parseKey(raw: string): Buffer {
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('The master key must be 32 bytes, base64 or hex. Make one with: openssl rand -base64 32');
  }
  return key;
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const newId = () => crypto.randomUUID();
