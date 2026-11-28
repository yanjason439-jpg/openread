# OpenRead

Chrome (Manifest V3) extension that detects paywalls, finds **legitimate** full-text options (open access, library, publisher), and offers a clean reader with optional AI summary/translation. It never bypasses authentication or access controls.

## Install (no build step)
1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** and select this folder.
3. Open **Settings** (popup footer): add an email (enables Unpaywall), an optional library proxy prefix, and an optional AI key.

## How it works
- `content/extract.js` is injected only when you click the icon (`activeTab`). It scores several signals (JSON-LD `isAccessibleForFree`, content-tier meta, paywall DOM elements, blocking overlays, gate phrases, truncation) into a type + confidence, and extracts title/author/publisher/date/DOI plus visible text.
- `background/service-worker.js` resolves a scholarly record (OpenAlex by DOI, else title search, Crossref fallback), adds Unpaywall locations, verifies by DOI or title (>=85%) + author surname, caches 24h, builds library links, and proxies optional AI calls.
- `popup/` shows status and options; `reader/` has font size, spacing, themes, progress, contents, attribution, AI.

## Notes
- Academic APIs rarely cover news/magazine articles; for those, expect library/publisher options rather than open copies.
- The reader shows only the text your browser already displays.
- AI is bring-your-own-key, stored unencrypted in `chrome.storage.local` and sent only to the chosen provider (host permission requested on save). A hosted backend would be needed to hide a shared key.
- Not included/tested yet: the 50-page detection benchmark, site-specific adapters, Chrome Web Store assets/privacy policy.
