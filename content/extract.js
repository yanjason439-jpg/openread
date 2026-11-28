/* Injected on demand (activeTab + scripting) when the user opens the popup.
   Detects access restrictions, extracts metadata and visible article text.
   It reads only what the page already shows; it never modifies the page or requests anything. */
(() => {
  const t0 = performance.now();
  const txt = (n) => ((n && (n.innerText || n.textContent)) || '').replace(/\s+/g, ' ').trim();
  const meta = (...names) => {
    for (const n of names) {
      const e = document.querySelector(`meta[name="${n}" i],meta[property="${n}" i],meta[itemprop="${n}" i]`);
      const v = e && e.content && e.content.trim();
      if (v) return v;
    }
  };
  const metaAll = (n) => [...document.querySelectorAll(`meta[name="${n}" i]`)].map((e) => e.content.trim()).filter(Boolean);

  // ---- JSON-LD ----
  const ld = [];
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === 'object') { ld.push(o); if (o['@graph']) walk(o['@graph']); }
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => { try { walk(JSON.parse(s.textContent)); } catch {} });
  const art = ld.find((o) => /Article|Report|BlogPosting|ScholarlyArticle/.test([].concat(o['@type'] || []).join(',')));
  const names = (v) => [].concat(v || []).map((a) => (typeof a === 'string' ? a : a && a.name)).filter(Boolean);

  // ---- Metadata ----
  const publisher = names(art && art.publisher)[0] || meta('og:site_name', 'citation_journal_title', 'citation_publisher', 'publisher') || location.hostname.replace(/^www\./, '');
  let title = (art && art.headline) || meta('citation_title', 'og:title', 'twitter:title') || txt(document.querySelector('h1')) || document.title;
  const sfx = title.match(/\s[|–—-]\s([^|–—-]+)$/);
  if (sfx && publisher && sfx[1].trim().toLowerCase().includes(publisher.toLowerCase().slice(0, 6))) title = title.slice(0, sfx.index).trim();

  let authors = names(art && art.author);
  if (!authors.length) authors = metaAll('citation_author');
  if (!authors.length) { const a = meta('author', 'parsely-author', 'article:author'); if (a && !/^https?:/.test(a)) authors = a.split(/,| and /).map((s) => s.trim()).filter(Boolean); }
  const date = (art && art.datePublished) || meta('article:published_time', 'citation_publication_date', 'citation_date', 'dc.date', 'date', 'og:updated_time');

  const DOI_RE = /10\.\d{4,9}\/[^\s"'<>?#]+/i;
  const clean = (d) => d && d.replace(/[.,;)\]]+$/, '');
  let doi;
  for (const v of [meta('citation_doi', 'prism.doi', 'doi', 'dc.identifier', 'dc.identifier.doi'), art && [].concat(art.identifier || []).join(' ')]) {
    const m = v && String(v).match(DOI_RE); if (m) { doi = clean(m[0]); break; }
  }
  if (!doi) { const a = document.querySelector('a[href*="doi.org/10."]'); const m = a && a.href.match(DOI_RE); if (m) doi = clean(decodeURIComponent(m[0])); }
  const canon = document.querySelector('link[rel="canonical"]');
  const canonicalUrl = (canon && canon.href) || location.href;

  // ---- Article text ----
  const gateSel = '[id*="paywall" i],[class*="paywall" i],[id*="regwall" i],[class*="regwall" i],#gateway-content,[data-testid*="paywall" i],[data-component*="paywall" i],[class*="subscriber-only" i],[class*="premium-lock" i]';
  const visible = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 40 && r.height > 20 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const gateEls = [...document.querySelectorAll(gateSel)].filter(visible).slice(0, 8);

  const root = (() => {
    for (const s of ['[itemprop="articleBody"]', 'article', 'main', '[role="main"]']) {
      const n = document.querySelector(s);
      if (n && n.querySelectorAll('p').length >= 3) return n;
    }
    return document.body;
  })();
  const SKIP = 'nav,aside,footer,form,figcaption,[class*="comment" i],[class*="related" i],[class*="promo" i],[class*="newsletter" i],[class*="share" i],[class*="advert" i],[id*="comment" i]';
  const blocks = [];
  root.querySelectorAll('h2,h3,p,blockquote').forEach((n) => {
    if (blocks.length >= 600 || n.closest(SKIP) || gateEls.some((g) => g.contains(n))) return;
    if (n.tagName === 'P' && n.closest('blockquote')) return;
    const text = txt(n);
    if (text.length < 3 || (n.tagName === 'P' && text.length < 40)) return;
    const t = n.tagName === 'P' ? 'p' : n.tagName === 'BLOCKQUOTE' ? 'q' : 'h';
    if (blocks.length && blocks[blocks.length - 1].text === text) return;
    blocks.push({ t, text });
  });
  const wordCount = blocks.filter((b) => b.t === 'p').reduce((s, b) => s + b.text.split(/\s+/).length, 0);

  // ---- Paywall detection ----
  const PH = {
    hard: /subscribe (now )?to (continue|read|unlock)|subscribers only|for subscribers|exclusive to subscribers|become a (member|subscriber)|unlock (this|the) (article|story)|already a subscriber|subscription required|subscribe for full access/,
    metered: /free articles?|articles? (left|remaining)|reached your (free )?(article )?limit|read \d+ (free )?articles?|monthly limit|\d+ of \d+ free/,
    registration: /create (a )?free account|register (for free )?to (continue|read)|sign up (for free )?to (continue|read)|log ?in to (continue|read)|sign in to (continue|read)|free account to (continue|read)/,
    institutional: /access through your (institution|library|university)|institutional (access|login|sign)|sign in via your institution|openathens|shibboleth/,
    soft: /continue reading|read the full (story|article)|subscribe to read (more|the rest)|to keep reading/
  };
  const anyPhrase = (t) => Object.values(PH).some((re) => re.test(t));

  let overlay = null;
  try {
    for (const e of document.elementsFromPoint(innerWidth / 2, innerHeight / 2).slice(0, 6)) {
      if (e === document.body || e === document.documentElement) continue;
      for (let n = e; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.position === 'fixed' || cs.position === 'sticky') {
          const r = n.getBoundingClientRect();
          if (r.width > innerWidth * 0.4 && r.height > innerHeight * 0.25) overlay = n;
          break;
        }
      }
      if (overlay) break;
    }
  } catch {}
  const overlayText = overlay ? txt(overlay).toLowerCase().slice(0, 4000) : '';
  const overlayIsGate = !!overlayText && anyPhrase(overlayText) && !/cookie|consent|privacy preferences/.test(overlayText.slice(0, 300));

  const gateText = [overlayIsGate ? overlayText : '', ...gateEls.map((g) => txt(g).toLowerCase().slice(0, 2000))].join(' ').trim();
  const bodyText = (document.body.innerText || '').slice(0, 20000).toLowerCase();

  const signals = []; let score = 0;
  const add = (name, w) => { signals.push(name); score += w; };
  if (art && /^false$/i.test(String(art.isAccessibleForFree))) add('jsonld:isAccessibleForFree=false', 0.5);
  const tier = (meta('article:content_tier', 'content_tier', 'article:access') || '').toLowerCase();
  if (/locked|premium|subscriber/.test(tier)) add('meta:content-tier-locked', 0.5);
  else if (/metered/.test(tier)) add('meta:content-tier-metered', 0.35);
  if (gateEls.length) add('dom:paywall-element', 0.35);
  if (overlayIsGate) add('dom:blocking-overlay', 0.4);
  if (gateText && anyPhrase(gateText)) add('text:gate-phrase', 0.3);
  else if (PH.hard.test(bodyText) || (PH.metered.test(bodyText) && /subscribe|sign in|log in/.test(bodyText))) add('text:body-phrase', 0.1);
  if (wordCount < 250 && PH.soft.test(bodyText)) add('content:truncated', 0.25);
  const lock = getComputedStyle(document.body).overflow === 'hidden' || getComputedStyle(document.documentElement).overflow === 'hidden';
  if (lock && score > 0) add('dom:scroll-locked', 0.1);

  const paywallDetected = score >= 0.5;
  const basis = gateText || bodyText;
  let paywallType = 'none';
  if (paywallDetected) {
    if (PH.metered.test(basis)) paywallType = 'metered';
    else if (PH.registration.test(basis) && !PH.hard.test(basis)) paywallType = 'registration';
    else if (PH.institutional.test(basis)) paywallType = 'institutional';
    else if (PH.hard.test(basis)) paywallType = wordCount < 150 ? 'hard' : 'soft';
    else if (PH.soft.test(basis)) paywallType = 'soft';
    else paywallType = 'unknown';
  }
  const confidence = paywallDetected ? Math.min(0.99, +score.toFixed(2)) : Math.max(0.5, +(1 - score).toFixed(2));

  return {
    title, author: authors.join(', ') || undefined, authors, publisher, date, doi,
    canonicalUrl, url: location.href, lang: document.documentElement.lang || undefined,
    paywallDetected, paywallType, confidence, signals, wordCount, blocks,
    isArticle: blocks.filter((b) => b.t === 'p').length >= 3 || !!art || !!doi,
    detectMs: Math.round(performance.now() - t0)
  };
})();
