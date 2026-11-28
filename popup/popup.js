const { el, link, TYPE_LABELS, LANGS, sendBg, getSettings } = OR;
const app = document.getElementById('app');
document.getElementById('opts').addEventListener('click', (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });

const show = (...kids) => { app.replaceChildren(...kids.flat().filter(Boolean)); };
const state = (msg) => show(el('div', { class: 'state', text: msg }));

async function openReader(payload, ai) {
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ ['reader:' + id]: payload });
  let url = chrome.runtime.getURL('reader/reader.html') + '?id=' + id;
  if (ai) url += '&ai=' + encodeURIComponent(ai.task) + (ai.target ? '&lang=' + encodeURIComponent(ai.target) : '');
  chrome.tabs.create({ url });
}

(async function main() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/.test(tab.url || '')) return state('OpenRead works on regular web pages (http/https).');
  let det;
  try {
    const r = await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content/extract.js'] });
    det = r && r[0] && r[0].result;
  } catch (e) { return state('This page can’t be analyzed (' + (e.message || 'restricted') + ').'); }
  if (!det) return state('Couldn’t read this page.');

  const settings = await getSettings();
  if (settings.history && det.isArticle) OR.addHistory({ title: det.title, url: det.canonicalUrl, publisher: det.publisher, paywall: det.paywallType, ts: Date.now() });

  const badge = det.paywallDetected
    ? el('span', { class: 'badge pw', text: `${TYPE_LABELS[det.paywallType] || 'Paywall'} · ${Math.round(det.confidence * 100)}% confidence` })
    : el('span', { class: 'badge', text: 'No paywall detected' });
  const metaLine = [det.publisher, det.author, det.date && String(det.date).slice(0, 10)].filter(Boolean).join(' · ');

  const oaBody = el('div', {}, el('p', { text: 'Searching OpenAlex and Unpaywall…' }));
  const oaTag = el('span', { class: 'tagno', text: '…' });
  const libBody = el('div');
  const metaNote = el('p', { class: 'note' });

  const readable = det.blocks.filter((b) => b.t === 'p').length >= 3;
  const payload = { meta: { title: det.title, author: det.author, publisher: det.publisher, date: det.date, doi: det.doi, url: det.url, canonicalUrl: det.canonicalUrl, lang: det.lang },
    paywall: { detected: det.paywallDetected, type: det.paywallType, confidence: det.confidence }, blocks: det.blocks.slice(0, 400), sources: [], library: [] };

  const readerCard = el('div', { class: 'card' },
    el('h3', { text: 'OpenRead Reader' }),
    el('p', { text: readable ? (det.paywallDetected ? 'Reads only the text visible on your page (what your access already shows).' : 'Distraction-free view of this article.') : 'Not enough article text found on this page.' }),
    el('div', { class: 'actions' }, el('button', { class: 'btn', text: 'Open reader', disabled: !readable, onclick: () => openReader(payload) })));

  const langSel = el('select', {}, LANGS.map((l) => el('option', { value: l, text: l })));
  const aiOff = !readable;
  const aiCard = el('div', { class: 'card' },
    el('h3', { text: 'AI Assistant' }),
    el('p', { text: 'Summarize or translate the text you can already read. Uses your own API key (set in Settings).' }),
    el('div', { class: 'actions' },
      el('button', { class: 'btn alt', text: 'Summarize', disabled: aiOff, onclick: () => openReader(payload, { task: 'summarize' }) }),
      langSel,
      el('button', { class: 'btn alt', text: 'Translate', disabled: aiOff, onclick: () => openReader(payload, { task: 'translate', target: langSel.value }) })));

  show(
    el('h2', { class: 'title', text: det.title || 'Untitled' }),
    el('div', { class: 'sub', text: metaLine }),
    badge,
    det.doi ? el('div', { class: 'sub', text: 'DOI: ' + det.doi }) : null,
    el('div', { class: 'card' }, el('h3', {}, 'Open Access', oaTag), oaBody),
    el('div', { class: 'card' }, el('h3', { text: 'Library Access' }), libBody),
    readerCard, aiCard,
    el('div', { class: 'note', text: `Detected in ${det.detectMs} ms. Confidence reflects detection reliability, not permission to access content.` })
  );

  const res = await sendBg({ type: 'discover', meta: { title: det.title, authors: det.authors, doi: det.doi, url: det.url, canonicalUrl: det.canonicalUrl } });
  if (!res.ok) { oaTag.textContent = 'Error'; oaBody.replaceChildren(el('p', { class: 'err', text: res.error })); return; }
  const d = res.data;
  payload.sources = d.sources; payload.library = d.library; payload.match = d.match;

  if (d.sources.length) {
    oaTag.textContent = 'Found'; oaTag.className = 'tagok';
    oaBody.replaceChildren(...d.sources.slice(0, 4).map((s) => el('div', { class: 'row' },
      el('div', { class: 'l' }, el('b', { text: s.label }), el('span', { text: [s.versionLabel, s.license, s.verified].filter(Boolean).join(' · ') || 'Open-access copy' })),
      link(s.url, s.pdf ? 'PDF' : 'Open', 'btn'))));
  } else {
    oaTag.textContent = 'None found';
    oaBody.replaceChildren(el('p', { text: 'No authorized open-access copy found.' }), ...d.notes.map((n) => el('p', { class: 'note', text: n })));
  }
  libBody.replaceChildren(...d.library.map((x) => el('div', { class: 'row' },
    el('div', { class: 'l' }, el('b', { text: x.label }), el('span', { text: x.note })), link(x.url, 'Open', 'btn alt'))));
  if (det.paywallDetected) libBody.append(el('div', { class: 'row' }, el('div', { class: 'l' }, el('b', { text: 'Publisher subscription options' }), el('span', { text: 'Back to the original article' })), link(det.canonicalUrl, 'Visit', 'btn alt')));
})();
