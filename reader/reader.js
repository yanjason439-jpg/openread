const { el, link, TYPE_LABELS, LANGS, sendBg } = OR;
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const root = document.documentElement;

(async function main() {
  const prefs = { fs: 19, lh: 1.75, theme: 'light', ...((await chrome.storage.local.get('readerPrefs')).readerPrefs || {}) };
  const apply = () => { root.style.setProperty('--fs', prefs.fs + 'px'); root.style.setProperty('--lh', prefs.lh); root.dataset.theme = prefs.theme; $('lh').value = String(prefs.lh); $('theme').value = prefs.theme; chrome.storage.local.set({ readerPrefs: prefs }); };
  $('fm').onclick = () => { prefs.fs = Math.max(13, prefs.fs - 1); apply(); };
  $('fp').onclick = () => { prefs.fs = Math.min(30, prefs.fs + 1); apply(); };
  $('lh').onchange = (e) => { prefs.lh = +e.target.value; apply(); };
  $('theme').onchange = (e) => { prefs.theme = e.target.value; apply(); };
  apply();
  LANGS.forEach((l) => $('lang').append(el('option', { value: l, text: l })));

  addEventListener('scroll', () => {
    const h = document.documentElement; const max = h.scrollHeight - h.clientHeight;
    $('progress').firstElementChild.style.width = (max > 0 ? (h.scrollTop / max) * 100 : 0) + '%';
  }, { passive: true });

  const key = 'reader:' + params.get('id');
  const data = (await chrome.storage.session.get(key))[key];
  const doc = $('doc');
  if (!data) { doc.replaceChildren(el('p', { text: 'This reading session has expired. Open OpenRead from the article page again.' })); return; }
  const { meta, blocks, sources = [], library = [], paywall } = data;
  document.title = (meta.title || 'Article') + ' · OpenRead';

  const output = el('div');
  const parts = [output];
  if (paywall && paywall.detected) {
    const bn = el('div', { class: 'banner' }, `${TYPE_LABELS[paywall.type] || 'Paywall'} detected. Only the text visible on the original page is shown here. `);
    bn.append(link(meta.canonicalUrl || meta.url, 'Open the publisher’s page for full access options.'));
    parts.push(bn);
  }
  parts.push(el('h1', { text: meta.title || 'Untitled' }));
  parts.push(el('div', { class: 'byline', text: [meta.author, meta.publisher, meta.date && String(meta.date).slice(0, 10)].filter(Boolean).join(' · ') }));
  const toc = [];
  blocks.forEach((b, i) => {
    if (b.t === 'h') { const h = el('h2', { id: 'h' + i, text: b.text }); toc.push({ id: 'h' + i, text: b.text }); parts.push(h); }
    else parts.push(el(b.t === 'q' ? 'blockquote' : 'p', { text: b.text }));
  });
  parts.push(el('div', { class: 'attr' },
    `Source: ${meta.publisher || 'original site'} — `, link(meta.canonicalUrl || meta.url, 'original article'),
    '. Text is displayed from the page you opened in your browser and is not stored on any server. © the original publisher/author; license information appears with each open-access source.'));
  doc.replaceChildren(...parts);

  // Sidebar: contents, sources, library
  const side = $('side');
  if (toc.length) side.append(el('h4', { text: 'Contents' }), ...toc.slice(0, 20).map((t) => el('a', { href: '#' + t.id, text: t.text })));
  side.append(el('h4', { text: 'Authorized full-text sources' }));
  if (sources.length) sources.slice(0, 6).forEach((s) => side.append(link(s.url, s.label + (s.pdf ? ' (PDF)' : ''), ''), el('div', { class: 'm', text: [s.versionLabel, s.license, s.verified].filter(Boolean).join(' · ') })));
  else side.append(el('div', { class: 'm', text: 'None found.' }));
  if (library.length) { side.append(el('h4', { text: 'Library access' })); library.forEach((l) => side.append(link(l.url, l.label))); }
  if (data.match && data.match.doi) side.append(el('h4', { text: 'Record' }), el('div', { class: 'm', text: 'DOI: ' + data.match.doi }));

  const text = () => blocks.map((b) => b.text).join('\n');
  async function runAI(task, target) {
    output.replaceChildren(el('div', { class: 'panel', text: 'Working…' }));
    const r = await sendBg({ type: 'ai', task, text: text(), target });
    output.replaceChildren(el('div', { class: 'panel' }, el('h4', { text: task === 'summarize' ? 'AI summary' : 'AI translation · ' + target }), r.ok ? r.data : 'Error: ' + r.error));
    if (!r.ok && /key/i.test(r.error)) output.append(el('button', { text: 'Open settings', onclick: () => chrome.runtime.openOptionsPage() }));
    scrollTo({ top: 0, behavior: 'smooth' });
  }
  $('sum').onclick = () => runAI('summarize');
  $('tr').onclick = () => runAI('translate', $('lang').value);
  const ai = params.get('ai');
  if (ai === 'summarize') runAI('summarize');
  else if (ai === 'translate') { $('lang').value = params.get('lang') || 'English'; runAI('translate', $('lang').value); }
})();
