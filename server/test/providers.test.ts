import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { describe, expect, it } from 'vitest';
import { CATALOG, mapEffort } from '../src/catalog.js';
import { extractJson, toProviderError } from '../src/providers.js';

const model = (id: string) => CATALOG.find((m) => m.id === id)!;

describe('effort mapping', () => {
  it('passes Claude and OpenAI effort levels through, default means none', () => {
    expect(mapEffort(model('claude-opus-5-5'), 'xhigh')).toBe('xhigh');
    expect(mapEffort(model('claude-opus-5-5'), '')).toBeUndefined();
    expect(mapEffort(model('gpt-6.2-sol'), 'max')).toBe('max');
    expect(mapEffort(model('gpt-6.2-sol'), 'off')).toBeUndefined();
  });
  it('rounds Gemini levels to what the model offers', () => {
    expect(mapEffort(model('gemini-4-neon'), 'xhigh')).toBe('xhigh');
    expect(mapEffort(model('gemini-4-carbon'), 'xhigh')).toBe('high');
    expect(mapEffort(model('gemini-4-carbon'), 'max')).toBe('high');
    expect(mapEffort(model('gemini-4-hydrogen'), 'low')).toBe('low');
  });
  it('maps DeepSeek levels like local mode', () => {
    expect(mapEffort(model('deepseek-flash'), 'off')).toBe('off');
    expect(mapEffort(model('deepseek-flash'), 'medium')).toBe('high');
    expect(mapEffort(model('deepseek-v4-pro'), 'max')).toBe('max');
  });
});

describe('extractJson', () => {
  it('reads plain JSON, fenced JSON and JSON inside prose', () => {
    expect(extractJson('[1,2]')).toEqual([1, 2]);
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here: {"a":[1,{"b":2}]} done. {')).toEqual({ a: [1, { b: 2 }] });
  });
  it('fails with invalid_json', () => {
    expect(() => extractJson('no json here')).toThrow(expect.objectContaining({ code: 'invalid_json' }));
  });
});

describe('provider errors', () => {
  const h = new Headers();
  it('maps HTTP failures to shared codes without leaking the key', () => {
    expect(
      toProviderError(
        'anthropic',
        new Anthropic.AuthenticationError(401, undefined, 'bad x-api-key sk-123', h),
      ).code,
    ).toBe('key_invalid');
    expect(
      toProviderError('anthropic', new Anthropic.AuthenticationError(401, undefined, 'sk-123', h)).message,
    ).not.toContain('sk-123');
    expect(toProviderError('anthropic', new Anthropic.RateLimitError(429, undefined, 'slow', h)).code).toBe(
      'rate_limited',
    );
    expect(
      toProviderError('anthropic', new Anthropic.InternalServerError(529, undefined, 'overloaded', h)).code,
    ).toBe('rate_limited');
    expect(
      toProviderError(
        'openai',
        new OpenAI.RateLimitError(429, { code: 'insufficient_quota' }, 'You exceeded your current quota', h),
      ).code,
    ).toBe('no_balance');
    expect(
      toProviderError('deepseek', new OpenAI.APIError(402, undefined, 'Insufficient Balance', h)).code,
    ).toBe('no_balance');
    expect(
      toProviderError('openai', new OpenAI.NotFoundError(404, undefined, 'model not found', h)).code,
    ).toBe('model_unavailable');
    const ac = new AbortController();
    ac.abort();
    expect(toProviderError('gemini', new Error('x'), ac.signal).code).toBe('aborted');
  });
});
