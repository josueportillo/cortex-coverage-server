import Anthropic from '@anthropic-ai/sdk';
import { ApiError as GeminiApiError, GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import type { CatalogModel } from './catalog.js';
import { mapEffort } from './catalog.js';
import type { ProviderId } from './config.js';

/** What every vendor adapter does: one prompt in, the model's text out. The page asks for JSON in
 *  the prompt itself; the server parses the reply (see extractJson) and never switches models. */
export interface CompleteRequest {
  key: string;
  baseUrl?: string;
  model: CatalogModel;
  effort: string;
  system: string;
  prompt: string;
  signal: AbortSignal;
  timeoutMs: number;
}
export interface CompleteResult {
  text: string;
  /** The model that answered (a refusal fallback can change it). */
  model: string;
  usage?: { input?: number; output?: number };
}
export interface ProviderAdapter {
  complete(req: CompleteRequest): Promise<CompleteResult>;
  /** The model IDs the key can use. Also how a key is checked. */
  listModels(key: string, baseUrl: string | undefined, signal: AbortSignal): Promise<string[]>;
}

/** Error codes shared by every provider; the page shows the message. */
export type ErrorCode =
  | 'rate_limited'
  | 'key_invalid'
  | 'no_balance'
  | 'timeout'
  | 'refused'
  | 'output_too_long'
  | 'model_unavailable'
  | 'not_configured'
  | 'aborted'
  | 'invalid_json'
  | 'provider_failed';

export class ProviderError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const NAMES: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
};

/** Map an SDK error (all three SDKs expose an HTTP status) to a shared code and a message
 *  that never includes the key. */
export function toProviderError(
  provider: ProviderId | 'local',
  e: unknown,
  signal?: AbortSignal,
): ProviderError {
  if (e instanceof ProviderError) return e;
  const name = provider === 'local' ? 'The local model' : NAMES[provider];
  if (signal?.aborted || (e as Error)?.name === 'AbortError' || e instanceof Anthropic.APIUserAbortError)
    return new ProviderError('aborted', 'Stopped.');
  if (e instanceof Anthropic.APIConnectionTimeoutError || e instanceof OpenAI.APIConnectionTimeoutError)
    return new ProviderError('timeout', `${name} did not answer in time.`);
  if (e instanceof Anthropic.APIConnectionError || e instanceof OpenAI.APIConnectionError)
    return new ProviderError('provider_failed', `Could not reach ${name}: ${(e as Error).message}`);
  const status =
    e instanceof Anthropic.APIError || e instanceof OpenAI.APIError
      ? e.status
      : e instanceof GeminiApiError
        ? e.status
        : undefined;
  const raw = String((e as Error)?.message ?? e).replace(/\s+/g, ' ');
  const detail = raw.length > 400 ? raw.slice(0, 400) + '…' : raw;
  const quota = /insufficient_quota|credit balance|billing|exceeded your current quota/i.test(raw);
  if (status === 402 || quota)
    return new ProviderError('no_balance', `${name}: the account has no credit or quota left. ${detail}`);
  if (status === 401 || status === 403 || /API_KEY_INVALID|invalid x-api-key|Incorrect API key/i.test(raw))
    return new ProviderError(
      'key_invalid',
      `${name} rejected the API key. An admin can replace it in Settings.`,
    );
  if (status === 404)
    return new ProviderError('model_unavailable', `${name} does not offer this model: ${detail}`);
  if (status === 429 || status === 503 || status === 529)
    return new ProviderError('rate_limited', `${name} is busy or rate limited: ${detail}`);
  return new ProviderError('provider_failed', `${name}${status ? ` (HTTP ${status})` : ''}: ${detail}`);
}

const anthropic: ProviderAdapter = {
  async complete(r) {
    const client = new Anthropic({ apiKey: r.key, baseURL: r.baseUrl, timeout: r.timeoutMs, maxRetries: 2 });
    const effort = mapEffort(r.model, r.effort) as 'low' | 'medium' | 'high' | 'xhigh' | 'max' | undefined;
    // Streaming keeps long answers from hitting HTTP idle timeouts; finalMessage() collects it.
    const stream = client.beta.messages.stream(
      {
        model: r.model.id,
        max_tokens: 64000,
        system: r.system,
        messages: [{ role: 'user', content: r.prompt }],
        ...(effort ? { output_config: { effort } } : {}),
        // Detection content can trip a safety classifier; the API then retries on a fallback model.
        ...(r.model.fallback
          ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
          : {}),
      },
      { signal: r.signal },
    );
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') {
      const why = msg.stop_details?.category ? ` (${msg.stop_details.category})` : '';
      throw new ProviderError('refused', `Claude declined this request${why}. Try another model.`);
    }
    if (msg.stop_reason === 'max_tokens')
      throw new ProviderError(
        'output_too_long',
        'Claude stopped before finishing its answer (output too long).',
      );
    const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
    return {
      text,
      model: msg.model,
      usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens },
    };
  },
  async listModels(key, baseUrl, signal) {
    const client = new Anthropic({ apiKey: key, baseURL: baseUrl, timeout: 20_000, maxRetries: 1 });
    const ids: string[] = [];
    for await (const m of client.models.list({ limit: 100 }, { signal })) ids.push(m.id);
    return ids;
  },
};

const openai: ProviderAdapter = {
  async complete(r) {
    const client = new OpenAI({ apiKey: r.key, baseURL: r.baseUrl, timeout: r.timeoutMs, maxRetries: 2 });
    const effort = mapEffort(r.model, r.effort) as 'low' | 'medium' | 'high' | 'xhigh' | 'max' | undefined;
    const res = await client.responses.create(
      {
        model: r.model.id,
        instructions: r.system,
        input: r.prompt,
        // JSON mode: the reply is one JSON value. The prompt says which shape.
        text: { format: { type: 'json_object' } },
        store: false,
        ...(effort ? { reasoning: { effort } } : {}),
      } as OpenAI.Responses.ResponseCreateParamsNonStreaming,
      { signal: r.signal },
    );
    if (res.status === 'incomplete') {
      const reason = res.incomplete_details?.reason;
      if (reason === 'content_filter')
        throw new ProviderError('refused', 'OpenAI declined this request. Try another model.');
      throw new ProviderError(
        'output_too_long',
        'OpenAI stopped before finishing its answer (output too long).',
      );
    }
    if (res.status === 'failed')
      throw new ProviderError('provider_failed', `OpenAI: ${res.error?.message ?? 'the request failed'}`);
    return {
      text: res.output_text,
      model: res.model,
      usage: { input: res.usage?.input_tokens, output: res.usage?.output_tokens },
    };
  },
  async listModels(key, baseUrl, signal) {
    const client = new OpenAI({ apiKey: key, baseURL: baseUrl, timeout: 20_000, maxRetries: 1 });
    const ids: string[] = [];
    for await (const m of client.models.list({ signal })) ids.push(m.id);
    return ids;
  },
};

const gemini: ProviderAdapter = {
  async complete(r) {
    const ai = new GoogleGenAI({
      apiKey: r.key,
      httpOptions: { timeout: r.timeoutMs, ...(r.baseUrl ? { baseUrl: r.baseUrl } : {}) },
    });
    const level = mapEffort(r.model, r.effort);
    const res = await ai.models.generateContent({
      model: r.model.id,
      contents: r.prompt,
      config: {
        systemInstruction: r.system,
        responseMimeType: 'application/json',
        abortSignal: r.signal,
        ...(level ? { thinkingConfig: { thinkingLevel: level as never } } : {}),
      },
    });
    if (res.promptFeedback?.blockReason)
      throw new ProviderError('refused', `Gemini blocked this request (${res.promptFeedback.blockReason}).`);
    const finish = String(res.candidates?.[0]?.finishReason ?? '');
    if (finish === 'MAX_TOKENS')
      throw new ProviderError(
        'output_too_long',
        'Gemini stopped before finishing its answer (output too long).',
      );
    if (/SAFETY|PROHIBITED|BLOCKLIST|RECITATION/.test(finish))
      throw new ProviderError('refused', `Gemini declined this request (${finish}). Try another model.`);
    return {
      text: res.text ?? '',
      model: res.modelVersion ?? r.model.id,
      usage: { input: res.usageMetadata?.promptTokenCount, output: res.usageMetadata?.candidatesTokenCount },
    };
  },
  async listModels(key, baseUrl, signal) {
    const ai = new GoogleGenAI({
      apiKey: key,
      httpOptions: { timeout: 20_000, ...(baseUrl ? { baseUrl } : {}) },
    });
    const ids: string[] = [];
    const pager = await ai.models.list({ config: { pageSize: 100, abortSignal: signal } });
    for await (const m of pager) if (m.name) ids.push(m.name.replace(/^models\//, ''));
    return ids;
  },
};

/** DeepSeek speaks the OpenAI Chat Completions protocol at its own address. */
const DEEPSEEK_URL = 'https://api.deepseek.com';
const deepseek: ProviderAdapter = {
  async complete(r) {
    const client = new OpenAI({
      apiKey: r.key,
      baseURL: r.baseUrl ?? DEEPSEEK_URL,
      timeout: r.timeoutMs,
      maxRetries: 2,
    });
    const effort = mapEffort(r.model, r.effort);
    const body = {
      model: r.model.id,
      max_tokens: 32000,
      messages: [
        { role: 'system', content: r.system },
        { role: 'user', content: r.prompt },
      ],
      ...(effort === 'off'
        ? { thinking: { type: 'disabled' } }
        : effort
          ? { thinking: { type: 'enabled' }, reasoning_effort: effort }
          : {}),
    };
    const res = await client.chat.completions.create(
      body as unknown as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
      { signal: r.signal },
    );
    const choice = res.choices[0];
    if (choice?.finish_reason === 'length')
      throw new ProviderError(
        'output_too_long',
        'DeepSeek stopped before finishing its answer (output too long).',
      );
    if (choice?.finish_reason === 'content_filter')
      throw new ProviderError('refused', 'DeepSeek declined this request. Try another model.');
    return {
      text: choice?.message?.content ?? '',
      model: res.model,
      usage: { input: res.usage?.prompt_tokens, output: res.usage?.completion_tokens },
    };
  },
  async listModels(key, baseUrl, signal) {
    const client = new OpenAI({
      apiKey: key,
      baseURL: baseUrl ?? DEEPSEEK_URL,
      timeout: 20_000,
      maxRetries: 1,
    });
    const ids: string[] = [];
    for await (const m of client.models.list({ signal })) ids.push(m.id);
    return ids;
  },
};

export const ADAPTERS: Record<ProviderId, ProviderAdapter> = { anthropic, openai, gemini, deepseek };

/** The reply should be only JSON; models sometimes wrap it in a code fence or a sentence. */
export function extractJson(text: string): unknown {
  // Reasoning models served locally often put their thinking in <think>...</think> before the answer.
  let t = String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*<\/think>/i, '')
    .trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1]!.trim();
  try {
    return JSON.parse(t);
  } catch {
    /* look for the outermost array or object below */
  }
  const starts = [t.indexOf('['), t.indexOf('{')].filter((i) => i >= 0).sort((a, b) => a - b);
  for (const s of starts) {
    const close = t[s] === '[' ? ']' : '}';
    for (let e = t.lastIndexOf(close); e > s; e = t.lastIndexOf(close, e - 1)) {
      try {
        return JSON.parse(t.slice(s, e + 1));
      } catch {
        /* try a shorter span */
      }
    }
  }
  throw new ProviderError('invalid_json', 'The model did not return valid JSON.');
}
