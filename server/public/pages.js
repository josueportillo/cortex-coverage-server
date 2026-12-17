/* Shared by the sign-in, setup and settings pages. */
window.CCA = (function () {
  async function api(path, body, method) {
    const opts = { credentials: 'same-origin', method: method || (body === undefined ? 'GET' : 'POST') };
    if (body !== undefined) {
      opts.headers = { 'content-type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    let r;
    try {
      r = await fetch('/api/' + path, opts);
    } catch {
      throw new Error('The server could not be reached.');
    }
    let j = null;
    try {
      j = await r.json();
    } catch {
      /* not JSON */
    }
    if (r.status === 401 && path !== 'auth/login') {
      location.href = '/login?next=' + encodeURIComponent(location.pathname);
      throw new Error('Sign in again.');
    }
    if (!j) throw new Error('HTTP ' + r.status);
    if (j.error) throw Object.assign(new Error(j.error.message), { code: j.error.code });
    return j;
  }
  const $ = (s, el) => (el || document).querySelector(s);
  const esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  function say(el, text, kind) {
    el.className = 'msg' + (kind ? ' ' + kind : '');
    el.textContent = text || '';
  }
  /** Run an action from a button, showing progress and the outcome next to it. */
  async function busy(btn, msgEl, fn, okText) {
    btn.disabled = true;
    say(msgEl, 'Working…');
    try {
      await fn();
      say(msgEl, okText || '', 'ok');
    } catch (e) {
      say(msgEl, e.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }
  return { api, $, esc, say, busy };
})();
