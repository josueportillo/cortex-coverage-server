import type { FastifyBaseLogger } from 'fastify';
import type { CatalogModel } from './catalog.js';
import type { Config } from './config.js';
import { unwrapArray } from './local.js';
import type { Db } from './db.js';
import type { Models } from './models.js';
import { ProviderError, extractJson, toProviderError } from './providers.js';
import { newId } from './secrets.js';

export const SYSTEM =
  'You are the analysis engine of a detection-engineering web app. Follow the user prompt exactly. ' +
  'Reply with only the JSON it asks for: no prose before or after, no code fences.';

/** A job is one model call. The page starts it, then polls until it is done, so a call that
 *  takes minutes never holds an HTTP request open through proxies and load balancers.
 *  Jobs live in the database, so any instance can answer a poll; the instance running a job
 *  writes a heartbeat, and a job whose heartbeat stops (the instance died) reads as failed. */
const HEARTBEAT_MS = 10_000;
const STALE_MS = 90_000;
const KEEP_MS = 7 * 24 * 3600_000;

interface JobRow {
  id: string;
  user_id: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  model: string;
  result: string | null;
  error_code: string | null;
  error_message: string | null;
  cancel_requested: number;
  updated_at: number;
}

export interface JobView {
  id: string;
  status: JobRow['status'];
  model: string;
  value?: unknown;
  error?: { code: string; message: string };
}

class Slots {
  private active = 0;
  private waiting: Array<() => void> = [];
  constructor(private max: number) {}
  acquire(signal: AbortSignal): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const go = () => {
        signal.removeEventListener('abort', stop);
        this.active++;
        resolve();
      };
      const stop = () => {
        this.waiting = this.waiting.filter((w) => w !== go);
        reject(new ProviderError('aborted', 'Stopped.'));
      };
      signal.addEventListener('abort', stop, { once: true });
      this.waiting.push(go);
    });
  }
  release() {
    this.active--;
    this.waiting.shift()?.();
  }
}

export class Jobs {
  private local = new Map<string, AbortController>();
  private closing = false;
  /** Per provider, and per local model (its own concurrency). */
  private slots = new Map<string, Slots>();

  constructor(
    private db: Db,
    private models: Models,
    private config: Config,
    private log: FastifyBaseLogger,
  ) {}

  private slotsFor(name: string, max = this.config.concurrency) {
    let s = this.slots.get(name);
    if (!s) this.slots.set(name, (s = new Slots(max)));
    return s;
  }

  async start(userId: string, model: CatalogModel, effort: string, prompt: string): Promise<string> {
    const id = newId();
    const now = Date.now();
    await this.db.run(
      `INSERT INTO jobs (id, user_id, status, provider, model, effort, prompt, created_at, updated_at)
       VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
      [id, userId, model.provider, model.id, effort, prompt, now, now],
    );
    const ac = new AbortController();
    this.local.set(id, ac);
    void this.run(id, model, effort, prompt, ac).finally(() => this.local.delete(id));
    return id;
  }

  private async run(id: string, model: CatalogModel, effort: string, prompt: string, ac: AbortController) {
    const beat = setInterval(() => {
      this.db
        .get<{ cancel_requested: number }>('SELECT cancel_requested FROM jobs WHERE id = ?', [id])
        .then((r) => {
          if (r?.cancel_requested) ac.abort();
          return this.db.run('UPDATE jobs SET updated_at = ? WHERE id = ?', [Date.now(), id]);
        })
        .catch((e: unknown) => this.log.warn({ err: e, job: id }, 'job heartbeat failed'));
    }, HEARTBEAT_MS);
    beat.unref();
    const local =
      model.provider === 'local'
        ? (await this.models.local.list()).find((m) => m.id === model.id)
        : undefined;
    const slots = local ? this.slotsFor(local.id, local.concurrency) : this.slotsFor(model.provider);
    let acquired = false;
    const started = Date.now();
    try {
      await slots.acquire(ac.signal);
      acquired = true;
      await this.db.run("UPDATE jobs SET status = 'running', updated_at = ? WHERE id = ?", [Date.now(), id]);
      if (model.provider === 'local' && !local)
        throw new ProviderError('model_unavailable', 'This local model is no longer set up.');
      const key = local
        ? ''
        : ((await this.models.key(model.provider as Exclude<typeof model.provider, 'local'>)) ?? '');
      if (!local && !key) throw new ProviderError('key_invalid', 'This provider has no API key any more.');
      const timeout = AbortSignal.timeout(this.config.modelTimeoutMs);
      const signal = AbortSignal.any([ac.signal, timeout]);
      let res;
      try {
        if (local) res = await this.models.local.complete(local, SYSTEM, prompt, signal);
        else
          res = await this.models.adapters[
            model.provider as Exclude<typeof model.provider, 'local'>
          ].complete({
            key,
            baseUrl: this.models.baseUrl(model.provider as Exclude<typeof model.provider, 'local'>),
            model,
            effort,
            system: SYSTEM,
            prompt,
            signal,
            timeoutMs: this.config.modelTimeoutMs,
          });
      } catch (e) {
        if (timeout.aborted && !ac.signal.aborted)
          throw new ProviderError(
            'timeout',
            `The model did not answer within ${this.config.modelTimeoutMs / 1000} s.`,
          );
        throw toProviderError(model.provider, e, ac.signal);
      }
      const value = local ? unwrapArray(extractJson(res.text), prompt) : extractJson(res.text);
      await this.db.run(
        "UPDATE jobs SET status = 'done', result = ?, usage = ?, updated_at = ? WHERE id = ?",
        [JSON.stringify(value), JSON.stringify({ ...res.usage, model: res.model }), Date.now(), id],
      );
      this.log.info(
        { job: id, model: model.id, effort, ms: Date.now() - started, usage: res.usage },
        'model call done',
      );
    } catch (e) {
      let err = e instanceof ProviderError ? e : toProviderError(model.provider, e, ac.signal);
      if (this.closing)
        err = new ProviderError('provider_failed', 'The server restarted while this call was running.');
      const status = err.code === 'aborted' ? 'cancelled' : 'failed';
      await this.db
        .run('UPDATE jobs SET status = ?, error_code = ?, error_message = ?, updated_at = ? WHERE id = ?', [
          status,
          err.code,
          err.message,
          Date.now(),
          id,
        ])
        .catch(() => {});
      if (status === 'failed')
        this.log.warn({ job: id, model: model.id, code: err.code, msg: err.message }, 'model call failed');
    } finally {
      clearInterval(beat);
      if (acquired) slots.release();
    }
  }

  async get(id: string, userId: string): Promise<JobView | null> {
    const r = await this.db.get<JobRow>(
      `SELECT id, user_id, status, model, result, error_code, error_message, cancel_requested, updated_at
       FROM jobs WHERE id = ?`,
      [id],
    );
    if (!r || r.user_id !== userId) return null;
    const view: JobView = { id: r.id, status: r.status, model: r.model };
    if ((r.status === 'queued' || r.status === 'running') && Date.now() - Number(r.updated_at) > STALE_MS) {
      view.status = 'failed';
      view.error = { code: 'provider_failed', message: 'The server restarted while this call was running.' };
    } else if (r.status === 'done') {
      view.value = r.result === null ? null : JSON.parse(r.result);
    } else if (r.status === 'failed' || r.status === 'cancelled') {
      view.error = {
        code: r.error_code ?? 'provider_failed',
        message: r.error_message ?? 'The call failed.',
      };
    }
    return view;
  }

  async cancel(id: string, userId: string): Promise<boolean> {
    const n = await this.db.run('UPDATE jobs SET cancel_requested = 1 WHERE id = ? AND user_id = ?', [
      id,
      userId,
    ]);
    this.local.get(id)?.abort();
    return n > 0;
  }

  /** Prompts and replies are kept 7 days, for troubleshooting. */
  async cleanup() {
    await this.db.run('DELETE FROM jobs WHERE created_at < ?', [Date.now() - KEEP_MS]);
  }

  async shutdown() {
    this.closing = true;
    for (const ac of this.local.values()) ac.abort();
  }
}
