/* Server edition shim: replaces cortex-reports' local-claude.js at serve time.
   It provides the claude.use(...) capabilities the page expects (sample, mcp, db, downloads),
   backed by this server's /api. M0 is a placeholder: every capability reports that the
   server core is not built yet, so the page falls back the same way it does without Claude.
   M1 replaces this with the real shim (sign-in, job polling, provider catalog). */
(function () {
  if (typeof window.claude !== 'undefined') return;
  if (!window.CCA_SERVER_EDITION) return;
  const notYet = () =>
    Promise.reject(Object.assign(new Error('The server core arrives in M1.'), { code: 'not_implemented' }));
  window.claude = { use: notYet };
})();
