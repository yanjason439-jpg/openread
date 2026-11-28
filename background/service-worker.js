/* OpenRead background service worker: full-text discovery pipeline, caching, optional AI. */
const API = {
  openalex: 'https://api.openalex.org',
  crossref: 'https://api.crossref.org',
  unpaywall: 'https://api.unpaywall.org/v2'
};
const TTL = 24 * 60 * 60 * 1000;
const DEFAULTS = { email: '', proxyPrefix: '', aiProvider: 'openai', aiKey: '', aiModel: '', history: false };
const VERSION_LABEL = { publishedVersion: 'Published version', acceptedVersion: 'Accepted manuscript', submittedVersion: 'Preprint' };
const VERSION_RANK = { publishedVersion: 0, acceptedVersion: 1, submittedVersion: 2 };

const getSettings = async () => ({ ...DEFAULTS, ...((await chrome.storage.local.get('settings')).settings || {}) });
const safeUrl = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };

async function fj(url, opts = {}, ms = 8000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: c.signal });
    if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.status = r.status; throw e; }
    return await r.json();
  } finally { clearTimeout(t); }
}
const soft = async (p) => { try { return await p; } catch { return null; } };

// ---- matching helpers ----
const toks = (s) => new Set(String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1));
const sim = (a, b) => {
  a = toks(a); b = toks(b);
  if (!a.size || !b.size) return 0;
  let i = 0; a.forEach((w) => b.has(w) && i++);
  return i / (a.size + b.size - i);
};
const surname = (n) => String(n).trim().split(/\s+/).pop().toLowerCase();
const authorOverlap = (want, got) => {
  if (!want.length || !got.length) return null;
  const g = got.map(surname);
  return want.some((w) => g.includes(surname(w)));
};
const normDoi = (d) => String(d || '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').trim();

// ---- discovery ----
async function discover(meta) {
  const s = await getSettings();
  const key = 'cache:' + (meta.doi ? 'doi:' + meta.doi.toLowerCase() : 'title:' + [...toks(meta.title)].join('-').slice(0, 150));
  const hit = (await chrome.storage.local.get(key))[key];
  if (hit && Date.now() - hit.t < TTL) return { ...hit.data, cached: true, library: buildLibrary(meta, hit.data.match, s) };

  const mailto = s.email ? `mailto=${encodeURIComponent(s.email)}` : '';
  const sources = [];
  const seen = new Set();
  const notes = [];
  let match = null;
  let record = null;
  let via = null;
  let doi = meta.doi ? normDoi(meta.doi) : '';

  // 1. Resolve a scholarly record (by DOI, else by title search)
  if (doi) {
    record = await soft(fj(`${API.openalex}/works/doi:${encodeURI(doi)}${mailto ? '?' + mailto : ''}`));
    via = 'doi';
  }
  if (!record && meta.title && meta.title.length > 12) {
    const q = `${API.openalex}/works?search=${encodeURIComponent(meta.title)}&per-page=5${mailto ? '&' + mailto : ''}`;
    const res = await soft(fj(q));
    let best = null, bestScore = 0;
    for (const w of (res && res.results) || []) {
      const sc = sim(meta.title, w.display_name);
      const ao = authorOverlap(meta.authors || [], (w.authorships || []).map((a) => a.author && a.author.display_name).filter(Boolean));
      if (sc >= 0.85 && ao !== false && sc > bestScore) { best = w; bestScore = sc; }
    }
    if (best) { record = best; via = 'title'; match = { score: +bestScore.toFixed(2) }; }
  }
  // Crossref fallback: only to find a DOI when OpenAlex has nothing
  if (!record && !doi && meta.title && meta.title.length > 12) {
    const res = await soft(fj(`${API.crossref}/works?query.bibliographic=${encodeURIComponent(meta.title)}&rows=3&select=DOI,title,author${mailto ? '&' + mailto : ''}`));
    for (const it of (res && res.message && res.message.items) || []) {
      const sc = sim(meta.title, (it.title || [])[0]);
      const ao = authorOverlap(meta.authors || [], (it.author || []).map((a) => `${a.given || ''} ${a.family || ''}`));
      if (sc >= 0.85 && ao !== false) {
        doi = it.DOI; via = 'title';
        match = { score: +sc.toFixed(2) };
        record = await soft(fj(`${API.openalex}/works/doi:${encodeURI(doi)}${mailto ? '?' + mailto : ''}`));
        break;
      }
    }
  }
  if (record && record.doi && !doi) doi = normDoi(record.doi);

  const verified = via === 'doi' ? 'DOI match' : match ? `Title match (${Math.round(match.score * 100)}%)` : null;
  const addSource = (url, o) => {
    const u = safeUrl(url);
    if (!u || seen.has(u)) return;
    seen.add(u);
    sources.push({ url: u, label: o.label || new URL(u).hostname.replace(/^www\./, ''), version: o.version || null,
      versionLabel: VERSION_LABEL[o.version] || null, license: o.license || null, pdf: !!o.pdf, verified });
  };

  if (record) {
    for (const l of record.locations || []) {
      if (!l.is_oa) continue;
      const label = (l.source && l.source.display_name) || undefined;
      if (l.pdf_url) addSource(l.pdf_url, { label, version: l.version, license: l.license, pdf: true });
      if (l.landing_page_url) addSource(l.landing_page_url, { label, version: l.version, license: l.license });
    }
    if (record.open_access && record.open_access.oa_url) addSource(record.open_access.oa_url, { label: 'Open access (OpenAlex)' });
  }
  // 2. Unpaywall (requires an email per its terms)
  if (doi && s.email) {
    const up = await soft(fj(`${API.unpaywall}/${encodeURI(doi)}?email=${encodeURIComponent(s.email)}`));
    for (const l of (up && up.oa_locations) || []) {
      const label = l.repository_institution || l.host_type || undefined;
      if (l.url_for_pdf) addSource(l.url_for_pdf, { label, version: l.version, license: l.license, pdf: true });
      if (l.url) addSource(l.url, { label, version: l.version, license: l.license });
    }
  } else if (doi) {
    notes.push('Add an email in OpenRead options to also check Unpaywall.');
  }

  sources.sort((a, b) => (VERSION_RANK[a.version] ?? 3) - (VERSION_RANK[b.version] ?? 3) || Number(b.pdf) - Number(a.pdf));

  const result = {
    match: record ? {
      title: record.display_name, doi: doi || null, year: record.publication_year || null,
      authors: (record.authorships || []).slice(0, 6).map((a) => a.author && a.author.display_name).filter(Boolean),
      oaStatus: record.open_access ? record.open_access.oa_status : null, via, verified
    } : (doi ? { title: meta.title, doi, year: null, authors: [], oaStatus: null, via: 'doi', verified: null } : null),
    sources: sources.slice(0, 8),
    notes
  };
  if (!record) notes.push(doi ? 'No open-access record found for this DOI.' : 'No scholarly record found. For news and magazines, check library access or the publisher\'s own free-access options.');
  else if (!sources.length) notes.push('A record exists but no open-access copy is listed. Try library access.');

  await chrome.storage.local.set({ [key]: { t: Date.now(), data: result } });
  return { ...result, library: buildLibrary(meta, result.match, s) };
}

function buildLibrary(meta, match, s) {
  const q = encodeURIComponent(meta.title || '');
  const out = [];
  const url = safeUrl(meta.canonicalUrl || meta.url);
  if (s.proxyPrefix && url) {
    const p = s.proxyPrefix.trim();
    out.push({ label: 'Open via your library proxy', url: safeUrl(p + url) || null, note: 'Uses the proxy prefix from your options; you sign in with your library credentials.' });
  }
  const doi = match && match.doi;
  if (doi) out.push({ label: 'Publisher page via DOI', url: safeUrl('https://doi.org/' + doi), note: 'Official landing page; may offer institutional login.' });
  out.push({ label: 'Find in libraries (WorldCat)', url: `https://search.worldcat.org/search?q=${q}`, note: 'See which libraries hold this publication.' });
  out.push({ label: 'Google Scholar (library links)', url: `https://scholar.google.com/scholar?q=${q}`, note: 'Shows "library access" links if you set up your institution.' });
  out.push({ label: 'Public library digital magazines (Libby)', url: 'https://libbyapp.com/', note: 'Many public libraries lend magazines and some newspapers free with a card.' });
  return out.filter((x) => x.url);
}

// ---- AI (bring your own key; calls the provider directly from the browser) ----
const chunk = (t, n = 5000) => {
  const out = []; let cur = '';
  for (const p of t.split(/\n+/)) {
    if ((cur + p).length > n && cur) { out.push(cur); cur = ''; }
    cur += p + '\n';
  }
  if (cur.trim()) out.push(cur);
  return out;
};

async function llm(s, system, user) {
  const origin = s.aiProvider === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com';
  if (!(await chrome.permissions.contains({ origins: [origin + '/*'] }))) throw new Error('Permission for ' + origin + ' not granted. Open OpenRead options and save your AI settings.');
  let r, j;
  if (s.aiProvider === 'anthropic') {
    r = await fetch(origin + '/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': s.aiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: s.aiModel || 'claude-haiku-5-5', max_tokens: 1500, system, messages: [{ role: 'user', content: user }] })
    });
    j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || 'AI request failed');
    return (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  r = await fetch(origin + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.aiKey },
    body: JSON.stringify({ model: s.aiModel || 'gpt-4o-mini', messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
  });
  j = await r.json();
  if (!r.ok) throw new Error((j.error && j.error.message) || 'AI request failed');
  return j.choices[0].message.content;
}

async function runAI({ task, text, target }) {
  const s = await getSettings();
  if (!s.aiKey) throw new Error('Add an AI API key in OpenRead options first.');
  const body = String(text || '').slice(0, 24000);
  if (!body.trim()) throw new Error('No text to process.');
  if (task === 'summarize') {
    return llm(s, 'You summarize articles. Use only the provided text; do not add outside facts. Output 4-6 short bullet points, then a one-sentence takeaway.', body);
  }
  if (task === 'translate') {
    const parts = [];
    for (const c of chunk(body)) parts.push(await llm(s, `Translate the user's text into ${target || 'English'}. Keep paragraph breaks. Output only the translation.`, c));
    return parts.join('\n\n');
  }
  throw new Error('Unknown AI task');
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  (async () => {
    try {
      if (msg.type === 'discover') send({ ok: true, data: await discover(msg.meta) });
      else if (msg.type === 'ai') send({ ok: true, data: await runAI(msg) });
      else send({ ok: false, error: 'Unknown message' });
    } catch (e) { send({ ok: false, error: e.message || String(e) }); }
  })();
  return true;
});
