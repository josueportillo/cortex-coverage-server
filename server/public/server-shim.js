/* Server edition shim: replaces cortex-reports' local-claude.js at serve time.
   It gives the page the claude.use(...) capabilities it expects, backed by this server's /api:
   sample -> a model call run as a job on the server (the page waits while this polls it),
   mcp -> the Cortex docs through the server, db -> reports in the server's database,
   downloads -> a browser download. It also adds the account menu and teaches the page the
   server's model names. The page itself (web/) is never edited. */
(function () {
  if (typeof window.claude !== 'undefined') return;
  if (!window.CCA_SERVER_EDITION) return;
  const BOOT = window.CCA_SERVER || { user: null, models: [] };

  const err = (code, message) => Object.assign(new Error(message || code), { code });
  let leaving = false;
  function toLogin() {
    if (leaving) return;
    leaving = true;
    location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
  }

  async function api(path, body, signal) {
    let r;
    try {
      r = await fetch(
        '/api/' + path,
        body === undefined
          ? { signal, credentials: 'same-origin' }
          : {
              method: 'POST',
              signal,
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            },
      );
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw err(
        'server_unavailable',
        'The server could not be reached. Check your connection and try again.',
      );
    }
    let j = null;
    try {
      j = await r.json();
    } catch {
      /* not JSON */
    }
    if (r.status === 401) {
      toLogin();
      throw err('not_signed_in', 'Your session ended. Sign in again.');
    }
    if (!j) throw err('server_error', 'HTTP ' + r.status);
    if (j.error) {
      const e = err(j.error.code, j.error.message);
      if (j.error.code === 'tool_error') e.result = j.error.message;
      throw e;
    }
    return j;
  }

  const health = fetch('/api/health', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

  const sleep = (ms, signal) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      if (signal)
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(t);
            reject(signal.reason || new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
    });

  const sample = {
    /* Start the call, then poll it. Stopping the page's run cancels the call on the server too. */
    async json(prompt, opts) {
      const signal = opts && opts.signal;
      const started = await api(
        'sample',
        { prompt, model: opts && opts.model, effort: opts && opts.effort },
        signal,
      );
      const id = started.job;
      const cancel = () => api('jobs/' + encodeURIComponent(id) + '/cancel', {}).catch(() => {});
      if (signal) signal.addEventListener('abort', cancel, { once: true });
      try {
        let wait = 700;
        for (;;) {
          await sleep(wait, signal);
          wait = Math.min(wait * 1.5, 3000);
          let job;
          try {
            job = await api('jobs/' + encodeURIComponent(id), undefined, signal);
          } catch (e) {
            // A dropped connection while waiting is not the model's failure: keep polling.
            if (e.code === 'server_unavailable' || e.code === 'server_error') continue;
            throw e;
          }
          if (job.status === 'done') return job.value;
          if (job.status === 'failed' || job.status === 'cancelled')
            throw err(job.error.code, job.error.message);
        }
      } finally {
        if (signal) signal.removeEventListener('abort', cancel);
      }
    },
  };
  const mcp = {
    async callTool(_server, tool, args) {
      return api('mcp', { tool, args });
    },
  };

  function snap(id, j) {
    return { id, exists: !!j.exists, data: () => j.data };
  }
  const db = {
    doc(p) {
      const q = '?path=' + encodeURIComponent(p);
      return {
        async get() {
          return snap(p.split('/').pop(), await api('db/get' + q));
        },
        async set(data) {
          await api('db/set' + q, { data });
        },
        async delete() {
          await api('db/delete' + q, {});
        },
      };
    },
    collection(name) {
      const state = { field: null, dir: 'asc', n: Infinity };
      const q = {
        orderBy(field, dir) {
          state.field = field;
          state.dir = dir || 'asc';
          return q;
        },
        limit(n) {
          state.n = n;
          return q;
        },
        async get() {
          let docs = (await api('db/list?collection=' + encodeURIComponent(name))).docs;
          if (state.field)
            docs.sort((a, b) => {
              const x = String(a.data[state.field] ?? ''),
                y = String(b.data[state.field] ?? '');
              return state.dir === 'desc' ? y.localeCompare(x) : x.localeCompare(y);
            });
          docs = docs.slice(0, state.n);
          return { docs: docs.map((d) => ({ id: d.id, exists: true, data: () => d.data })) };
        },
      };
      return q;
    },
  };
  const downloads = {
    async save({ filename, data }) {
      const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
  };
  const user = {
    async can() {
      return true;
    },
  };

  const caps = { sample, mcp, db, downloads, user };
  window.claude = {
    local: true,
    async use(name) {
      const h = await health;
      if (!h && name !== 'downloads') throw err('capability_disabled', 'The server is not available.');
      if (!(name in caps)) throw err('capability_disabled', name + ' is not available on the server');
      return caps[name];
    },
  };

  /* Read by app.js (patched at serve time): the server's model names, and the errors that stop a
     run instead of failing one use case after another. */
  window.CCA_LABELS = Object.fromEntries((BOOT.models || []).map((m) => [m.id, m.label]));
  window.CCA_FATAL = ['key_invalid', 'no_balance', 'not_configured', 'not_signed_in', 'model_unavailable'];

  /* The account menu, once the page is there. */
  document.addEventListener('DOMContentLoaded', () => {
    const top = document.querySelector('header.top');
    if (!top || !BOOT.user) return;
    const box = document.createElement('div');
    box.className = 'ccaAccount';
    box.innerHTML =
      '<span class="ccaWho"></span>' +
      (BOOT.user.role === 'admin' ? '<a class="tbtn" href="/admin">Settings</a>' : '') +
      '<button class="tbtn" type="button">Sign out</button>';
    box.querySelector('.ccaWho').textContent = BOOT.user.name || BOOT.user.email;
    box.querySelector('.ccaWho').title = BOOT.user.email + (BOOT.user.role === 'admin' ? ' (admin)' : '');
    box.querySelector('button').addEventListener('click', async () => {
      try {
        await api('auth/logout', {});
      } catch {
        /* signed out anyway */
      }
      location.href = '/login';
    });
    const style = document.createElement('style');
    style.textContent =
      '.ccaAccount{display:flex;align-items:center;gap:8px;margin-left:auto;font-size:13px}' +
      '.ccaAccount .ccaWho{opacity:.85;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.ccaAccount a.tbtn{text-decoration:none;color:inherit}' +
      '.ccaAccount + .tbtn{margin-left:0}' +
      // Local models are managed on the Settings page here, so the app's own cog is not needed.
      '#settingsBtn{display:none!important}';
    document.head.appendChild(style);
    const theme = document.getElementById('themeBtn');
    top.insertBefore(box, theme || null);
  });
})();
