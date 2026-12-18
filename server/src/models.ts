import { CATALOG, PROVIDER_LABELS, type CatalogModel } from './catalog.js';
import type { Config, ProviderId } from './config.js';
import { PROVIDER_IDS } from './config.js';
import type { Db } from './db.js';
import { ADAPTERS, ProviderError, toProviderError, type ProviderAdapter } from './providers.js';
import { LocalModels, hostOf } from './local.js';
import type { Secrets } from './secrets.js';

export class Settings {
  constructor(private db: Db) {}
  async get<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }
  async set(key: string, value: unknown) {
    if (value === undefined || value === null) {
      await this.db.run('DELETE FROM settings WHERE key = ?', [key]);
      return;
    }
    await this.db.run(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [key, JSON.stringify(value)],
    );
  }
}

export interface CustomModel {
  provider: ProviderId;
  id: string;
  label: string;
}

const LIST_TTL = 3600_000;

/** Which providers have a key, and which models those keys can use. */
export class Models {
  private listed = new Map<ProviderId, { ids: Set<string> | null; at: number }>();
  readonly local: LocalModels;

  constructor(
    private config: Config,
    private secrets: Secrets,
    private settings: Settings,
    readonly adapters: Record<ProviderId, ProviderAdapter> = ADAPTERS,
  ) {
    this.local = new LocalModels(settings, secrets);
  }

  async key(provider: ProviderId): Promise<string | null> {
    return this.config.envKeys[provider] ?? (await this.secrets.get(`provider:${provider}`));
  }

  baseUrl(provider: ProviderId) {
    return this.config.baseUrls[provider];
  }

  async providers() {
    return Promise.all(
      PROVIDER_IDS.map(async (id) => ({
        id,
        label: PROVIDER_LABELS[id],
        configured: !!(await this.key(id)),
        fromEnv: !!this.config.envKeys[id],
      })),
    );
  }

  /** Check a key by listing the models it can use. Throws ProviderError (key_invalid, ...). */
  async checkKey(provider: ProviderId, key: string): Promise<string[]> {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 30_000);
    try {
      return await this.adapters[provider].listModels(key, this.baseUrl(provider), ac.signal);
    } catch (e) {
      const err = toProviderError(provider, e);
      if (err.code === 'aborted')
        throw new ProviderError('timeout', `${PROVIDER_LABELS[provider]} did not answer.`);
      throw err;
    } finally {
      clearTimeout(t);
    }
  }

  async setKey(provider: ProviderId, key: string | null) {
    if (key) {
      const ids = await this.checkKey(provider, key);
      this.listed.set(provider, { ids: new Set(ids), at: Date.now() });
    } else {
      this.listed.delete(provider);
    }
    await this.secrets.set(`provider:${provider}`, key);
  }

  private async listedIds(provider: ProviderId, key: string): Promise<Set<string> | null> {
    const hit = this.listed.get(provider);
    if (hit && Date.now() - hit.at < LIST_TTL) return hit.ids;
    let ids: Set<string> | null = null;
    try {
      ids = new Set(await this.checkKey(provider, key));
    } catch {
      // The provider could not be asked (network, outage): offer the whole catalog for now and
      // let a call report the problem, rather than hiding every model. Ask again in 5 minutes.
      this.listed.set(provider, { ids: null, at: Date.now() - LIST_TTL + 300_000 });
      return null;
    }
    this.listed.set(provider, { ids, at: Date.now() });
    return ids;
  }

  async customModels(): Promise<CustomModel[]> {
    return this.settings.get<CustomModel[]>('customModels', []);
  }

  /** The models people can pick: catalog models the keys can use, models an admin added, then
   *  local models (OpenAI-compatible servers). */
  async available(): Promise<CatalogModel[]> {
    const custom = await this.customModels();
    const out: CatalogModel[] = [];
    for (const provider of PROVIDER_IDS) {
      const key = await this.key(provider);
      if (!key) continue;
      const ids = await this.listedIds(provider, key);
      for (const m of CATALOG) if (m.provider === provider && (!ids || ids.has(m.id))) out.push(m);
      for (const c of custom) {
        if (c.provider !== provider || out.some((m) => m.id === c.id)) continue;
        out.push({ id: c.id, provider, label: c.label || c.id, hint: 'added by an admin', custom: true });
      }
    }
    for (const m of await this.local.list())
      out.push({
        id: m.id,
        provider: 'local',
        label: m.name,
        hint: `${m.model} on ${hostOf(m.baseUrl)}`,
        custom: true,
      });
    return out;
  }

  async defaultModel(available?: CatalogModel[]): Promise<CatalogModel | undefined> {
    const list = available ?? (await this.available());
    const chosen = await this.settings.get<string>('defaultModel', '');
    return list.find((m) => m.id === chosen) ?? list.find((m) => m.id === 'claude-sonnet-5-5') ?? list[0];
  }

  /** The model a request names (or an older alias of it), if a key can use it. */
  async resolve(name: string | undefined): Promise<CatalogModel> {
    const list = await this.available();
    if (!list.length)
      throw new ProviderError(
        'not_configured',
        'No model is set up yet. An admin can add a provider key in Settings, or a local model with the cog in the top banner.',
      );
    if (!name) return (await this.defaultModel(list))!;
    const m = list.find((x) => x.id === name || x.aliases?.includes(name));
    if (!m)
      throw new ProviderError('model_unavailable', `The model "${name}" is not available on this server.`);
    return m;
  }
}
