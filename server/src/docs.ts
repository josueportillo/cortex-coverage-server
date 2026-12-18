import type { Db } from './db.js';
import { sha256 } from './secrets.js';

/** The page reads the Cortex documentation through two tools of the public Cortex docs MCP server.
 *  The server calls them for the page and keeps answers for 6 hours, shared by everyone. */
export const DOCS_TOOLS = new Set(['getPage', 'searchDocumentation']);
const TTL = 6 * 3600_000;

export class DocsError extends Error {
  constructor(
    readonly code: 'tool_error' | 'server_unavailable',
    message: string,
  ) {
    super(message);
  }
}

export class Docs {
  constructor(
    private db: Db,
    private url: string,
  ) {}

  async call(tool: string, args: unknown): Promise<unknown> {
    const key = sha256(tool + ' ' + JSON.stringify(args ?? {}));
    const hit = await this.db.get<{ value: string; expires_at: number }>(
      'SELECT value, expires_at FROM docs_cache WHERE key = ?',
      [key],
    );
    if (hit && Number(hit.expires_at) > Date.now()) return JSON.parse(hit.value);

    let r: Response;
    try {
      r = await fetch(this.url, {
        method: 'POST',
        signal: AbortSignal.timeout(60_000),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: tool, arguments: args ?? {} },
        }),
      });
    } catch (e) {
      throw new DocsError('server_unavailable', 'Could not reach the Cortex docs: ' + (e as Error).message);
    }
    const text = await r.text();
    if (!r.ok) throw new DocsError('server_unavailable', `Cortex docs answered HTTP ${r.status}`);
    let msg: {
      error?: { message?: string };
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
    } | null = null;
    try {
      msg = JSON.parse(text);
    } catch {
      // Streamable HTTP: the answer comes as server-sent events.
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        try {
          const m = JSON.parse(line.slice(5));
          if (m.id === 1) msg = m;
        } catch {
          /* not JSON */
        }
      }
    }
    if (!msg) throw new DocsError('server_unavailable', 'Unreadable answer from the Cortex docs');
    if (msg.error) throw new DocsError('tool_error', msg.error.message || 'docs error');
    if (msg.result?.isError)
      throw new DocsError(
        'tool_error',
        (msg.result.content ?? []).map((b) => b.text).join('\n') || 'docs tool error',
      );
    await this.db.run(
      `INSERT INTO docs_cache (key, value, expires_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
      [key, JSON.stringify(msg.result), Date.now() + TTL],
    );
    return msg.result;
  }

  async cleanup() {
    await this.db.run('DELETE FROM docs_cache WHERE expires_at < ?', [Date.now()]);
  }
}
