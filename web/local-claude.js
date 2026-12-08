/* Local mode: when this page is served by local/server.mjs (not inside a Claude artifact),
   provide the same claude.use(...) capabilities the app expects, backed by the local server:
   sample -> Claude Code CLI, mcp -> Cortex docs, db -> JSON files, downloads -> browser download. */
(function () {
  if (typeof window.claude !== 'undefined') return;
  if (!window.CCA_LOCAL) return; // set by local/server.mjs; absent inside a Claude artifact

  const err = (code, message) => Object.assign(new Error(message || code), { code });
  async function api(path, body, signal) {
    let r;
    try {
      r = await fetch('/api/' + path, body === undefined ? { signal } : { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw err('server_unavailable', 'The local server is not running. Start it with local\\start.cmd.');
    }
    let j = null; try { j = await r.json(); } catch {}
    if (!j) throw err('server_error', 'HTTP ' + r.status);
    if (j.error) { const e = err(j.error.code, j.error.message); if (j.error.code === 'tool_error') e.result = j.error.message; throw e; }
    return j;
  }

  const health = fetch('/api/health').then(r => r.ok ? r.json() : null).catch(() => null);

  const sample = {
    async json(prompt, opts) { return (await api('sample', { prompt, model: opts && opts.model, effort: opts && opts.effort }, opts && opts.signal)).value; },
  };
  const mcp = {
    async callTool(_server, tool, args) { return api('mcp', { tool, args }); },
  };

  function snap(id, j) { return { id, exists: !!j.exists, data: () => j.data }; }
  const db = {
    doc(p) {
      const q = '?path=' + encodeURIComponent(p);
      return {
        async get() { return snap(p.split('/').pop(), await api('db/get' + q)); },
        async set(data) { await api('db/set' + q, { data }); },
        async delete() { await api('db/delete' + q, {}); },
      };
    },
    collection(name) {
      const state = { field: null, dir: 'asc', n: Infinity };
      const q = {
        orderBy(field, dir) { state.field = field; state.dir = dir || 'asc'; return q; },
        limit(n) { state.n = n; return q; },
        async get() {
          let docs = (await api('db/list?collection=' + encodeURIComponent(name))).docs;
          if (state.field) docs.sort((a, b) => { const x = String(a.data[state.field] ?? ''), y = String(b.data[state.field] ?? ''); return state.dir === 'desc' ? y.localeCompare(x) : x.localeCompare(y); });
          docs = docs.slice(0, state.n);
          return { docs: docs.map(d => ({ id: d.id, exists: true, data: () => d.data })) };
        },
      };
      return q;
    },
  };
  const downloads = {
    async save({ filename, data }) {
      const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
  };
  const user = { async can() { return true; } };

  const caps = { sample, mcp, db, downloads, user };
  window.claude = {
    local: true,
    async use(name) {
      const h = await health;
      if (!h && name !== 'downloads') throw err('capability_disabled', 'local server not available');
      if (!(name in caps)) throw err('capability_disabled', name + ' is not available in local mode');
      return caps[name];
    },
  };
})();
