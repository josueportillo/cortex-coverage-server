import type { Settings } from './models.js';
import { ProviderError } from './providers.js';
import type { Secrets } from './secrets.js';

/** Local models: models people run themselves behind any OpenAI-compatible API (Ollama, LM Studio,
 *  vLLM, llama.cpp server, LocalAI...). An admin adds them at first-run setup or later in the app's
 *  settings window (the cog in the top banner). The page picks them by id ("local:<slug>"), next to
 *  the provider models; the server never switches to one by itself.
 *  The list lives in settings; an optional API key per model is stored encrypted like provider keys. */
export interface LocalModel {
  id: string;
  name: string;
  /** Ends in /v1 for most servers. Reached from the server, not from the browser. */
  baseUrl: string;
  /** The name the model server knows it by. */
  model: string;
  /** Ask for a JSON reply (response_format json_object); dropped for a call the server refuses. */
  jsonMode: boolean;
  /** Calls at once, per server instance. */
  concurrency: number;
}
export interface LocalModelInput extends Partial<LocalModel> {
  /** A string replaces the saved key ('' removes it); left out, the saved key is kept. */
  apiKey?: string;
}

export const LOCAL_LABEL = 'Local models (OpenAI-compatible API)';
const ID = /^local:[a-z0-9][a-z0-9._-]{0,60}$/;
const SETTING = 'localModels';
const secretName = (id: string) => `local:${id}`;
export const isLocalId = (id: unknown): id is string => typeof id === 'string' && id.startsWith('local:');

export function cleanBaseUrl(raw: unknown): string {
  let u: URL;
  try {
    u = new URL(String(raw ?? '').trim());
  } catch {
    throw new ProviderError(
      'model_unavailable',
      'Enter the server address, such as http://localhost:11434/v1.',
    );
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new ProviderError('model_unavailable', 'The address must start with http:// or https://.');
  if (u.username || u.password)
    throw new ProviderError('model_unavailable', 'Put the API key in its own field, not in the address.');
  u.search = '';
  u.hash = '';
  return u.toString().replace(/\/+$/, '');
}

export function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** JSON mode makes a server return one object, while most prompts ask for an array. */
export function unwrapArray(value: unknown, prompt: string): unknown {
  if (Array.isArray(value) || !value || typeof value !== 'object' || !/JSON array/i.test(prompt))
    return value;
  const arrays = Object.values(value).filter(Array.isArray);
  return arrays.length === 1 ? arrays[0] : value;
}

export class LocalModels {
  constructor(
    private settings: Settings,
    private secrets: Secrets,
  ) {}

  async list(): Promise<LocalModel[]> {
    const raw = await this.settings.get<LocalModel[]>(SETTING, []);
    return Array.isArray(raw) ? raw.filter((m) => m && ID.test(m.id) && m.baseUrl && m.model) : [];
  }

  async publicList() {
    const list = await this.list();
    return Promise.all(
      list.map(async (m) => ({ ...m, hasKey: !!(await this.secrets.get(secretName(m.id))) })),
    );
  }

  async key(id: string): Promise<string> {
    return (await this.secrets.get(secretName(id))) ?? '';
  }

  /** Validate a whole new list, then save it with its keys. Throws ProviderError on a bad entry. */
  async save(raw: unknown): Promise<LocalModel[]> {
    if (!Array.isArray(raw) || raw.length > 50)
      throw new ProviderError('model_unavailable', 'localModels must be a list (at most 50).');
    const saved = await this.list();
    const out: LocalModel[] = [];
    const keys = new Map<string, string | null>();
    const ids = new Set<string>();
    for (const m of raw as LocalModelInput[]) {
      const name = String(m?.name ?? '')
        .trim()
        .slice(0, 80);
      const model = String(m?.model ?? '').trim();
      if (!model || model.length > 200)
        throw new ProviderError(
          'model_unavailable',
          'Each local model needs the model name its server knows it by.',
        );
      const baseUrl = cleanBaseUrl(m.baseUrl);
      let id = typeof m.id === 'string' && ID.test(m.id) ? m.id : '';
      if (!id) {
        const slug =
          (name || model)
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 50) || 'model';
        id = 'local:' + slug;
        for (
          let i = 2;
          ids.has(id) ||
          (saved.some((s) => s.id === id) && !(raw as LocalModelInput[]).some((r) => r?.id === id));
          i++
        )
          id = `local:${slug}-${i}`;
      }
      if (ids.has(id))
        throw new ProviderError('model_unavailable', `Two local models have the same id: ${id}`);
      ids.add(id);
      if (typeof m.apiKey === 'string') keys.set(id, m.apiKey.trim() || null);
      out.push({
        id,
        name: name || model,
        baseUrl,
        model,
        jsonMode: m.jsonMode !== false,
        concurrency: Math.min(16, Math.max(1, Math.round(Number(m.concurrency) || 2))),
      });
    }
    await this.settings.set(SETTING, out.length ? out : null);
    for (const [id, k] of keys) await this.secrets.set(secretName(id), k);
    for (const s of saved) if (!ids.has(s.id)) await this.secrets.set(secretName(s.id), null);
    return out;
  }

  /** Which models the server at this address offers. Adds a missing /v1 when that is what answers. */
  async check(baseUrlRaw: unknown, apiKey: string): Promise<{ baseUrl: string; models: string[] }> {
    const baseUrl = cleanBaseUrl(baseUrlRaw);
    const tryList = async (base: string) => {
      const r = await fetch(base + '/models', {
        headers: apiKey ? { authorization: 'Bearer ' + apiKey } : {},
        signal: AbortSignal.timeout(15_000),
      });
      const t = await r.text();
      let j: { data?: Array<{ id?: unknown }> } | null = null;
      try {
        j = JSON.parse(t);
      } catch {
        /* not JSON */
      }
      return { r, j };
    };
    let used = baseUrl;
    let out;
    try {
      out = await tryList(baseUrl);
      if ((out.r.status === 404 || !Array.isArray(out.j?.data)) && !/\/v1$/.test(baseUrl)) {
        const alt = await tryList(baseUrl + '/v1').catch(() => null);
        if (alt?.r.ok && Array.isArray(alt.j?.data)) {
          out = alt;
          used = baseUrl + '/v1';
        }
      }
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message;
      throw new ProviderError(
        'provider_failed',
        `Could not reach ${baseUrl} from the server: ${cause}. Check that the model server is running and the address and port are right (inside Docker, localhost is the container itself).`,
      );
    }
    if (out.r.status === 401 || out.r.status === 403)
      throw new ProviderError('key_invalid', `The server refused the API key (HTTP ${out.r.status}).`);
    if (!out.r.ok || !Array.isArray(out.j?.data))
      throw new ProviderError(
        'provider_failed',
        `The server answered, but not like an OpenAI-compatible API (HTTP ${out.r.status} on ${used}/models). The address usually ends in /v1.`,
      );
    const models = out
      .j!.data!.map((x) => x?.id)
      .filter((x): x is string => typeof x === 'string')
      .slice(0, 500);
    return { baseUrl: used, models };
  }

  /** One chat completion. Errors come back as ProviderError with the shared codes. */
  async complete(
    m: LocalModel,
    system: string,
    prompt: string,
    signal: AbortSignal,
  ): Promise<{ text: string; model: string; usage: { input?: number; output?: number } }> {
    const key = await this.key(m.id);
    const body = {
      model: m.model,
      stream: false,
      temperature: 0,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
    };
    const call = async (json: boolean) => {
      try {
        return await fetch(m.baseUrl + '/chat/completions', {
          method: 'POST',
          signal,
          headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
          body: JSON.stringify(json ? { ...body, response_format: { type: 'json_object' } } : body),
        });
      } catch (e) {
        if (signal.aborted) throw e;
        const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message;
        throw new ProviderError(
          'provider_failed',
          `Could not reach ${m.name} at ${m.baseUrl}: ${cause}. Is the model server running?`,
        );
      }
    };
    let r = await call(m.jsonMode);
    let text = await r.text();
    // Some servers (LM Studio, older llama.cpp) refuse json_object: ask again without it.
    if (
      !r.ok &&
      m.jsonMode &&
      (r.status === 400 || r.status === 422) &&
      /response_format|json_object|json_schema|grammar/i.test(text)
    ) {
      r = await call(false);
      text = await r.text();
    }
    let j: {
      error?: { message?: string } | string;
      detail?: string;
      model?: string;
      choices?: Array<{ finish_reason?: string; message?: { content?: unknown } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    } | null = null;
    try {
      j = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    if (!r.ok) {
      const msg = String(
        (typeof j?.error === 'object' ? j.error?.message : j?.error) ||
          j?.detail ||
          text ||
          `HTTP ${r.status}`,
      )
        .replace(/\s+/g, ' ')
        .slice(0, 400);
      if (r.status === 401 || r.status === 403)
        throw new ProviderError(
          'key_invalid',
          `${m.name}: the server refused the API key. An admin can change it in Settings.`,
        );
      if (r.status === 404)
        throw new ProviderError(
          'model_unavailable',
          `${m.name}: the server at ${m.baseUrl} does not know the model "${m.model}" (${msg}).`,
        );
      if (r.status === 429 || r.status === 503)
        throw new ProviderError('rate_limited', `${m.name} is busy: ${msg}`);
      throw new ProviderError('provider_failed', `${m.name} (HTTP ${r.status}): ${msg}`);
    }
    const choice = j?.choices?.[0];
    if (choice?.finish_reason === 'length')
      throw new ProviderError(
        'output_too_long',
        `${m.name} stopped before finishing its answer (output or context too long). Give the model a larger context window on its server.`,
      );
    const content = choice?.message?.content;
    const out = Array.isArray(content)
      ? content
          .map((p) =>
            p && typeof p === 'object' && 'text' in p ? String((p as { text: unknown }).text) : '',
          )
          .join('')
      : String(content ?? '');
    return {
      text: out,
      model: j?.model ?? m.model,
      usage: { input: j?.usage?.prompt_tokens, output: j?.usage?.completion_tokens },
    };
  }
}
