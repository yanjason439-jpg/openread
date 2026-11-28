/* Shared helpers for popup, reader and options pages (classic script, global OR). */
var OR = (() => {
  const DEFAULTS = { email: '', proxyPrefix: '', aiProvider: 'openai', aiKey: '', aiModel: '', history: false };
  const getSettings = async () => ({ ...DEFAULTS, ...((await chrome.storage.local.get('settings')).settings || {}) });
  const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach((c) => c != null && e.append(c));
    return e;
  };
  const link = (href, text, cls = '') => {
    const u = safeUrl(href);
    return u ? el('a', { href: u, target: '_blank', rel: 'noopener noreferrer', class: cls, text }) : el('span', { text });
  };
  const TYPE_LABELS = {
    hard: 'Hard paywall', soft: 'Soft paywall', metered: 'Metered paywall',
    registration: 'Registration wall', institutional: 'Institutional access', unknown: 'Paywall (type unclear)'
  };
  const LANGS = ['English', 'Spanish', 'French', 'German', 'Chinese (Simplified)', 'Japanese', 'Korean', 'Portuguese', 'Arabic', 'Hindi'];
  const sendBg = (msg) => new Promise((res) => chrome.runtime.sendMessage(msg, (r) => res(r || { ok: false, error: chrome.runtime.lastError?.message || 'No response' })));
  const addHistory = async (entry) => {
    const { history = [] } = await chrome.storage.local.get('history');
    const next = [entry, ...history.filter((h) => h.url !== entry.url)].slice(0, 200);
    await chrome.storage.local.set({ history: next });
  };
  return { DEFAULTS, getSettings, safeUrl, el, link, TYPE_LABELS, LANGS, sendBg, addHistory };
})();
