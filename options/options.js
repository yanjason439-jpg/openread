const $ = (id) => document.getElementById(id);
const msg = (t) => { $('msg').textContent = t; };
(async () => {
  const s = await OR.getSettings();
  $('email').value = s.email; $('proxy').value = s.proxyPrefix; $('prov').value = s.aiProvider;
  $('key').value = s.aiKey; $('model').value = s.aiModel; $('hist').checked = s.history;
})();
$('save').addEventListener('click', async () => {
  const provider = $('prov').value, key = $('key').value.trim();
  const proxy = $('proxy').value.trim();
  if (proxy && !OR.safeUrl(proxy)) return msg('Proxy prefix must start with https://');
  if (key) { // must run inside the click gesture
    const origin = provider === 'anthropic' ? 'https://api.anthropic.com/*' : 'https://api.openai.com/*';
    const ok = await chrome.permissions.request({ origins: [origin] });
    if (!ok) return msg('AI permission was not granted, so AI features will stay off.');
  }
  await chrome.storage.local.set({ settings: { email: $('email').value.trim(), proxyPrefix: proxy, aiProvider: provider, aiKey: key, aiModel: $('model').value.trim(), history: $('hist').checked } });
  msg('Saved.');
});
$('clh').addEventListener('click', async () => { await chrome.storage.local.remove('history'); msg('History cleared.'); });
$('clc').addEventListener('click', async () => {
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('cache:'))); msg('Cache cleared.');
});
