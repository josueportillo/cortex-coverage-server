import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import crypto from 'node:crypto';
import type { Db } from './db.js';
import { newId, randomToken, sha256 } from './secrets.js';

export type Role = 'admin' | 'analyst';
export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export const SESSION_COOKIE = 'cca_session';
const SESSION_MS = 7 * 24 * 3600_000;
export const MIN_PASSWORD = 12;

/** Argon2id with the library's defaults (memory 19 MiB, 2 passes): OWASP's baseline. */
export const hashPassword = (pw: string) => argonHash(pw);

export function normalizeEmail(e: unknown): string {
  return String(e ?? '')
    .trim()
    .toLowerCase();
}
export function validEmail(e: string) {
  return /^[^\s@]+@[^\s@]+$/.test(e) && e.length <= 254;
}
export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD)
    return `Use a password of at least ${MIN_PASSWORD} characters.`;
  if (pw.length > 256) return 'That password is too long.';
  return null;
}

// A fixed hash to verify against when the email is unknown, so both cases take the same time.
let dummyHash: Promise<string> | null = null;

export class Accounts {
  constructor(private db: Db) {}

  async count(): Promise<number> {
    const r = await this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users');
    return Number(r?.n ?? 0);
  }

  async list(): Promise<Array<User & { created_at: number; last_login_at: number | null }>> {
    return this.db.all('SELECT id, email, name, role, created_at, last_login_at FROM users ORDER BY email');
  }

  async byId(id: string): Promise<User | undefined> {
    return this.db.get<User>('SELECT id, email, name, role FROM users WHERE id = ?', [id]);
  }

  async create(u: { email: string; name: string; role: Role; password: string }): Promise<User> {
    const id = newId();
    await this.db.run(
      'INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, u.email, u.name, u.role, await hashPassword(u.password), Date.now()],
    );
    return { id, email: u.email, name: u.name, role: u.role };
  }

  async update(id: string, patch: { name?: string; role?: Role; password?: string }) {
    if (patch.name !== undefined)
      await this.db.run('UPDATE users SET name = ? WHERE id = ?', [patch.name, id]);
    if (patch.role !== undefined)
      await this.db.run('UPDATE users SET role = ? WHERE id = ?', [patch.role, id]);
    if (patch.password !== undefined) {
      await this.db.run('UPDATE users SET password_hash = ? WHERE id = ?', [
        await hashPassword(patch.password),
        id,
      ]);
      // A new password signs the person out everywhere else.
      await this.db.run('DELETE FROM sessions WHERE user_id = ?', [id]);
    }
  }

  async remove(id: string) {
    await this.db.run('DELETE FROM sessions WHERE user_id = ?', [id]);
    await this.db.run('DELETE FROM users WHERE id = ?', [id]);
  }

  async adminCount(): Promise<number> {
    const r = await this.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
    return Number(r?.n ?? 0);
  }

  async checkPassword(email: string, password: string): Promise<User | null> {
    const row = await this.db.get<User & { password_hash: string }>(
      'SELECT id, email, name, role, password_hash FROM users WHERE email = ?',
      [email],
    );
    if (!row) {
      dummyHash ??= hashPassword(randomToken());
      await argonVerify(await dummyHash, password).catch(() => false);
      return null;
    }
    const ok = await argonVerify(row.password_hash, password).catch(() => false);
    if (!ok) return null;
    await this.db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [Date.now(), row.id]);
    return { id: row.id, email: row.email, name: row.name, role: row.role };
  }

  /** Sessions are random tokens in a cookie; the database keeps only their hash. */
  async createSession(userId: string): Promise<{ token: string; maxAge: number }> {
    const token = randomToken();
    await this.db.run('INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', [
      sha256(token),
      userId,
      Date.now(),
      Date.now() + SESSION_MS,
    ]);
    return { token, maxAge: SESSION_MS / 1000 };
  }

  async userForSession(token: string | undefined): Promise<User | null> {
    if (!token || token.length > 100) return null;
    const row = await this.db.get<User & { expires_at: number }>(
      `SELECT u.id, u.email, u.name, u.role, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id_hash = ?`,
      [sha256(token)],
    );
    if (!row || Number(row.expires_at) < Date.now()) return null;
    return { id: row.id, email: row.email, name: row.name, role: row.role };
  }

  async endSession(token: string | undefined) {
    if (token) await this.db.run('DELETE FROM sessions WHERE id_hash = ?', [sha256(token)]);
  }

  async cleanup() {
    await this.db.run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
  }
}

/** Login attempts per address and per email: 10 failures in 15 minutes locks that key for the rest
 *  of the window. Kept in memory, so each instance counts its own. */
export class LoginLimiter {
  private fails = new Map<string, number[]>();
  private static WINDOW = 15 * 60_000;
  private static MAX = 10;
  blocked(...keys: string[]) {
    const since = Date.now() - LoginLimiter.WINDOW;
    return keys.some((k) => (this.fails.get(k) ?? []).filter((t) => t > since).length >= LoginLimiter.MAX);
  }
  fail(...keys: string[]) {
    const since = Date.now() - LoginLimiter.WINDOW;
    for (const k of keys)
      this.fails.set(k, [...(this.fails.get(k) ?? []).filter((t) => t > since), Date.now()]);
    if (this.fails.size > 10_000) this.fails.clear();
  }
  reset(...keys: string[]) {
    for (const k of keys) this.fails.delete(k);
  }
}

/** First start: no accounts yet. Each instance makes a setup code and prints it in its log
 *  (or uses CCA_SETUP_CODE). Whoever has the log creates the first admin with it. */
export class SetupCodes {
  constructor(private db: Db) {}

  async issue(fixed: string): Promise<string> {
    const code =
      fixed || Array.from({ length: 3 }, () => crypto.randomBytes(3).toString('hex').toUpperCase()).join('-');
    await this.db.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [`setupCode:${sha256(code.toUpperCase())}`, JSON.stringify(Date.now())],
    );
    return code;
  }

  async check(code: unknown): Promise<boolean> {
    const c = String(code ?? '')
      .trim()
      .toUpperCase();
    if (!c) return false;
    const row = await this.db.get('SELECT key FROM settings WHERE key = ?', [`setupCode:${sha256(c)}`]);
    return !!row;
  }

  async clear() {
    await this.db.run("DELETE FROM settings WHERE key LIKE 'setupCode:%'");
  }
}
