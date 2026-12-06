/* LyricsPULP — installable web app (PWA) built on the site's Blogger feeds. */
(() => {
'use strict';

const SITE = 'https://www.lyricspulp.com';
const PAGE = 15;
const LANGS = [
  { name: 'Latest', label: null },
  { name: 'Telugu', label: 'Telugu' },
  { name: 'Hindi', label: 'Hindi' },
  { name: 'English', label: 'English' },
  { name: 'Tamil', label: 'Tamil' },
  { name: 'Kannada', label: 'Kannada' },
  { name: 'Malayalam', label: 'Malayalam' },
  { name: 'Devotional', label: 'telugu-devotional-songs-lyrics' },
  { name: 'Christmas', label: 'Christmas' },
];

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const view = $('#view');
const tabsEl = $('#tabs');

/* ---------- settings ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let settings = { theme: store.get('theme', 'auto'), size: store.get('size', 18) };
function applySettings() {
  document.documentElement.setAttribute('data-theme', settings.theme);
  document.documentElement.style.setProperty('--reader', settings.size + 'px');
  const dark = settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  const m = document.querySelector('meta[name=theme-color]');
  if (m) m.content = dark ? '#10182b' : '#0b57cf';
}
applySettings();

/* ---------- tiny IndexedDB wrapper ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('no idb'));
    const r = indexedDB.open('lyricspulp', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('favs', { keyPath: 'url' });
      d.createObjectStore('posts', { keyPath: 'url' });
      d.createObjectStore('lists', { keyPath: 'key' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    try {
      const d = await open();
      return await new Promise((res, rej) => {
        const t = d.transaction(store, mode);
        const out = fn(t.objectStore(store));
        t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
        t.onerror = () => rej(t.error);
      });
    } catch { return undefined; }
  };
  return {
    get: (s, k) => tx(s, 'readonly', o => o.get(k)),
    all: s => tx(s, 'readonly', o => o.getAll()),
    put: (s, v) => tx(s, 'readwrite', o => o.put(v)),
    del: (s, k) => tx(s, 'readwrite', o => o.delete(k)),
    clear: s => tx(s, 'readwrite', o => o.clear()),
  };
})();

/* ---------- Blogger feed access ---------- */
function jsonp(url) {
  return new Promise((resolve, reject) => {
    const cb = '__lp' + Math.random().toString(36).slice(2);
    const s = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, 15000);
    function cleanup() { clearTimeout(timer); delete window[cb]; s.remove(); }
    window[cb] = d => { cleanup(); resolve(d); };
    s.onerror = () => { cleanup(); reject(new Error('jsonp failed')); };
    s.src = url.replace('alt=json', 'alt=json-in-script') + '&callback=' + cb;
    document.head.appendChild(s);
  });
}
async function getJSON(url) {
  try {
    const r = await fetch(url, { mode: 'cors' });
    if (!r.ok) throw new Error('http ' + r.status);
    return await r.json();
  } catch (e) {
    if (!navigator.onLine) throw e;
    return jsonp(url);
  }
}
function parseEntry(e) {
  const alt = (e.link || []).find(l => l.rel === 'alternate');
  const url = alt ? alt.href.replace(/^http:/, 'https:') : '';
  const html = e.content ? e.content.$t : '';
  let thumb = e['media$thumbnail'] ? e['media$thumbnail'].url : '';
  if (!thumb) { const m = /<img[^>]+src=["']([^"']+)/i.exec(html); if (m) thumb = m[1]; }
  thumb = thumb.replace(/\/s\d+(-c)?\//, '/w240-h240-c/').replace(/=s\d+(-c)?$/, '=w240-h240-c');
  const snippetSrc = (e.summary && e.summary.$t) || html;
  const snippet = snippetSrc.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return {
    url, title: e.title.$t, html, thumb, snippet,
    date: e.published ? e.published.$t : '',
    labels: (e.category || []).map(c => c.term).slice(0, 3),
  };
}
async function loadFeed({ label, q, start = 1, path }) {
  let base = SITE + '/feeds/posts/default';
  if (label) base += '/-/' + encodeURIComponent(label);
  const params = new URLSearchParams({ alt: 'json', 'max-results': PAGE, 'start-index': start });
  if (q) params.set('q', q);
  if (path) { params.set('path', path); params.set('max-results', 1); }
  const url = base + '?' + params.toString();
  const key = 'list:' + url;
  try {
    const d = await getJSON(url);
    const feed = d.feed || {};
    const entries = (feed.entry || []).map(parseEntry).filter(x => x.url);
    const total = +(feed['openSearch$totalResults'] || {}).$t || entries.length;
    const out = { entries, total };
    if (start === 1 && !path) DB.put('lists', { key, ...out, ts: Date.now() });
    return out;
  } catch (err) {
    const cached = await DB.get('lists', key);
    if (cached) return { entries: cached.entries, total: cached.total, offline: true };
    throw err;
  }
}

/* ---------- favorites & cached posts ---------- */
let favSet = new Set();
async function refreshFavs() { favSet = new Set(((await DB.all('favs')) || []).map(f => f.url)); }
async function toggleFav(post) {
  if (favSet.has(post.url)) { await DB.del('favs', post.url); favSet.delete(post.url); toast('Removed from Saved'); }
  else {
    let full = post;
    if (!post.html) full = (await DB.get('posts', post.url)) || post;
    await DB.put('favs', { ...full, saved: Date.now() }); favSet.add(post.url); toast('Saved — available offline');
  }
}
async function cachePost(p) {
  if (!p.html) return;
  await DB.put('posts', { ...p, ts: Date.now() });
  const all = (await DB.all('posts')) || [];
  if (all.length > 40) {
    all.sort((a, b) => a.ts - b.ts);
    for (const old of all.slice(0, all.length - 40)) if (!favSet.has(old.url)) await DB.del('posts', old.url);
  }
}

/* ---------- helpers ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
const fmtDate = iso => { try { return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } };
const pathOf = url => { try { return new URL(url).pathname; } catch { return ''; } };
const postHref = url => '#/post?p=' + encodeURIComponent(pathOf(url));

function sanitize(html) {
  const doc = new DOMParser().parseFromString('<div id="r">' + html + '</div>', 'text/html');
  const root = doc.getElementById('r');
  root.querySelectorAll('script,style,object,embed,form,link,meta,noscript').forEach(n => n.remove());
  root.querySelectorAll('iframe').forEach(f => {
    const src = f.getAttribute('src') || '';
    if (!/^https:\/\/(www\.)?(youtube\.com|youtube-nocookie\.com|player\.vimeo\.com)\//.test(src)) f.remove();
    else { f.removeAttribute('width'); f.removeAttribute('height'); f.setAttribute('loading', 'lazy'); }
  });
  root.querySelectorAll('*').forEach(n => {
    [...n.attributes].forEach(a => {
      const name = a.name.toLowerCase();
      if (name.startsWith('on') || (['href', 'src'].includes(name) && /^\s*javascript:/i.test(a.value))) n.removeAttribute(a.name);
    });
    if (n.tagName === 'IMG') { n.setAttribute('loading', 'lazy'); n.removeAttribute('width'); n.removeAttribute('height'); }
    if (n.tagName === 'A') {
      const h = n.getAttribute('href') || '';
      if (/^https?:\/\/(www\.)?lyricspulp\.com\/\d{4}\/\d{2}\/.+\.html/i.test(h)) n.setAttribute('href', postHref(h));
      else { n.setAttribute('target', '_blank'); n.setAttribute('rel', 'noopener noreferrer'); }
    }
  });
  return root.innerHTML;
}

/* ---------- views ---------- */
function setNav(name) {
  document.querySelectorAll('.bottom button').forEach(b => b.classList.toggle('active', b.dataset.nav === name));
}
function setTabs(activeName) {
  if (activeName === null) { tabsEl.hidden = true; return; }
  tabsEl.hidden = false;
  tabsEl.innerHTML = LANGS.map(l => `<button class="tab${l.name === activeName ? ' active' : ''}" data-lang="${esc(l.name)}">${esc(l.name)}</button>`).join('');
  const act = tabsEl.querySelector('.active'); if (act) act.scrollIntoView({ inline: 'center', block: 'nearest' });
}
function skeleton(n = 5) { return Array.from({ length: n }, () => '<div class="skeleton"></div>').join(''); }
function cardHTML(p) {
  const thumb = p.thumb ? `style="background-image:url('${esc(p.thumb)}')"` : '';
  const labels = p.labels.map(l => `<span class="chip">${esc(l.replace(/-/g, ' '))}</span>`).join('');
  return `<a class="card" href="${postHref(p.url)}">
    <div class="thumb" ${thumb}>${p.thumb ? '' : '🎵'}</div>
    <div class="body"><h3>${esc(p.title)}</h3>${p.snippet ? `<p class="snip">${esc(p.snippet)}</p>` : ''}
    <div class="meta">${labels}<span class="date">${fmtDate(p.date)}</span></div></div>
    <button class="heart${favSet.has(p.url) ? ' on' : ''}" data-fav="${esc(p.url)}" aria-label="Save">${favSet.has(p.url) ? '❤️' : '🤍'}</button>
  </a>`;
}
const stateMsg = (icon, text) => `<div class="state"><span class="big">${icon}</span>${text}</div>`;

let listCtx = null; // current list for pagination / hearts
async function renderList({ title, label, q }) {
  const token = (listCtx = { label, q, entries: [], total: 0, token: Math.random() }).token;
  view.innerHTML = (title ? `<h2 class="heading">${esc(title)}</h2>` : '') + `<div id="list">${skeleton()}</div><div id="moreWrap"></div>`;
  try {
    const r = await loadFeed({ label, q, start: 1 });
    if (listCtx.token !== token) return;
    listCtx.entries = r.entries; listCtx.total = r.total;
    paintList(r.offline);
  } catch {
    if (listCtx.token === token) $('#list').innerHTML = stateMsg('📡', 'Couldn’t load songs. Check your connection and try again.');
  }
}
function paintList(offline) {
  const c = listCtx; const list = $('#list'); if (!list) return;
  list.innerHTML = c.entries.length
    ? (offline ? '<p class="offline-note">Offline — showing the last loaded list.</p>' : '') + c.entries.map(cardHTML).join('')
    : stateMsg('🔎', 'No songs found.');
  const wrap = $('#moreWrap');
  wrap.innerHTML = c.entries.length < c.total && !offline ? '<button class="more" id="moreBtn">Load more</button>' : '';
}
async function loadMore() {
  const c = listCtx; const btn = $('#moreBtn'); if (!c || !btn) return;
  btn.textContent = 'Loading…'; btn.disabled = true;
  try {
    const r = await loadFeed({ label: c.label, q: c.q, start: c.entries.length + 1 });
    if (listCtx !== c) return;
    c.entries = c.entries.concat(r.entries); c.total = r.total; paintList();
  } catch { btn.textContent = 'Retry'; btn.disabled = false; toast('Couldn’t load more'); }
}

function routeHome(lang) {
  const l = LANGS.find(x => x.name === lang) || LANGS[0];
  setNav('home'); setTabs(l.name);
  renderList({ title: l.label ? `${l.name} songs` : 'Latest posts', label: l.label });
}
function routeSearch(q) {
  setNav('search'); setTabs(null);
  view.innerHTML = `<form class="searchbox" id="sform"><input id="sq" type="search" placeholder="Song, movie, singer…" value="${esc(q)}" enterkeyhint="search" autocomplete="off"><button>Search</button></form><div id="sres"></div>`;
  const input = $('#sq'); if (!q) input.focus();
  if (!q) { $('#sres').innerHTML = stateMsg('🎧', 'Search by song name, movie, singer or language.'); return; }
  const holder = $('#sres'); holder.innerHTML = '<div id="list">' + skeleton(4) + '</div><div id="moreWrap"></div>';
  const ctx = listCtx = { label: null, q, entries: [], total: 0, token: Math.random() };
  loadFeed({ q, start: 1 }).then(r => { if (listCtx !== ctx) return; ctx.entries = r.entries; ctx.total = r.total; paintList(r.offline); })
    .catch(() => { if (listCtx === ctx) $('#list').innerHTML = stateMsg('📡', 'Search needs a connection.'); });
}
async function routeFavs() {
  setNav('favs'); setTabs(null);
  const favs = ((await DB.all('favs')) || []).sort((a, b) => b.saved - a.saved);
  listCtx = null;
  view.innerHTML = `<h2 class="heading">Saved songs</h2>` + (favs.length
    ? favs.map(cardHTML).join('') + '<p class="offline-note">Saved songs open without internet.</p>'
    : stateMsg('❤️', 'Tap the heart on any song to keep it here for offline reading.'));
}
async function routePost(path) {
  setNav(null); setTabs(null); listCtx = null;
  const url = SITE + path;
  view.innerHTML = '<div class="skeleton" style="height:320px"></div>';
  let post = (await DB.get('favs', url)) || (await DB.get('posts', url));
  if (!post || !post.html) {
    try { const r = await loadFeed({ path }); post = r.entries[0]; }
    catch { post = post || null; }
  }
  if (!post) { view.innerHTML = stateMsg('📡', 'This song isn’t available offline yet. Reconnect and open it once to cache it.') + '<p style="text-align:center"><a href="#/">Back home</a></p>'; return; }
  cachePost(post);
  const saved = favSet.has(post.url);
  view.innerHTML = `
    <div class="reader-bar">
      <button class="pill" id="backBtn">← Back</button>
      <button class="pill primary" id="favBtn">${saved ? '❤️ Saved' : '🤍 Save'}</button>
      <button class="pill" id="shareBtn">Share</button>
      <button class="pill" id="smaller" aria-label="Smaller text">A−</button>
      <button class="pill" id="bigger" aria-label="Bigger text">A+</button>
    </div>
    <article class="article">
      <h1>${esc(post.title)}</h1>
      <div class="meta">${post.labels.map(l => `<span class="chip">${esc(l.replace(/-/g, ' '))}</span>`).join('')}<span class="date">${fmtDate(post.date)}</span></div>
      <div class="content">${sanitize(post.html)}</div>
    </article>
    <p class="offline-note"><a href="${esc(post.url)}" target="_blank" rel="noopener">Open on lyricspulp.com</a></p>`;
  window.scrollTo(0, 0);
  $('#backBtn').onclick = () => history.length > 1 ? history.back() : (location.hash = '#/');
  $('#favBtn').onclick = async () => { await toggleFav(post); $('#favBtn').textContent = favSet.has(post.url) ? '❤️ Saved' : '🤍 Save'; };
  $('#shareBtn').onclick = async () => {
    try { if (navigator.share) await navigator.share({ title: post.title, url: post.url }); else { await navigator.clipboard.writeText(post.url); toast('Link copied'); } } catch {}
  };
  $('#smaller').onclick = () => setSize(settings.size - 2);
  $('#bigger').onclick = () => setSize(settings.size + 2);
}
function setSize(n) { settings.size = Math.max(14, Math.min(28, n)); store.set('size', settings.size); applySettings(); const s = $('#sizeRange'); if (s) s.value = settings.size; }

function routeSettings() {
  setNav('settings'); setTabs(null); listCtx = null;
  view.innerHTML = `
    <h2 class="heading">Settings</h2>
    <div class="panel"><h3>Appearance</h3>
      <div class="seg" id="themeSeg">
        ${['auto', 'light', 'dark'].map(t => `<button data-theme="${t}" class="${settings.theme === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}
      </div></div>
    <div class="panel"><h3>Lyrics text size</h3>
      <input id="sizeRange" type="range" min="14" max="28" step="1" value="${settings.size}">
      <div class="preview">Aa — పాట సాహిత్యం · गीत के बोल</div></div>
    <div class="panel"><h3>Offline data</h3>
      <button class="danger" id="clearBtn">Clear cached songs</button>
      <p class="small">Saved songs are kept. Only recently viewed songs and cached lists are removed.</p></div>
    <p class="small" style="text-align:center">LyricsPULP app · content from lyricspulp.com</p>`;
  $('#themeSeg').onclick = e => {
    const t = e.target.closest('button'); if (!t) return;
    settings.theme = t.dataset.theme; store.set('theme', settings.theme); applySettings();
    document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('on', b === t));
  };
  $('#sizeRange').oninput = e => { settings.size = +e.target.value; store.set('size', settings.size); applySettings(); };
  $('#clearBtn').onclick = async () => { await DB.clear('posts'); await DB.clear('lists'); toast('Cache cleared'); };
}

/* ---------- router ---------- */
async function route() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  const params = new URLSearchParams(qs);
  if (path === '/search') routeSearch(params.get('q') || '');
  else if (path === '/favs') await routeFavs();
  else if (path === '/settings') routeSettings();
  else if (path === '/post') await routePost(params.get('p') || '/');
  else routeHome(params.get('lang') || 'Latest');
}

/* ---------- events ---------- */
document.addEventListener('click', async e => {
  const heart = e.target.closest('[data-fav]');
  if (heart) {
    e.preventDefault(); e.stopPropagation();
    const url = heart.dataset.fav;
    const known = (listCtx ? listCtx.entries : []).find(p => p.url === url) || (await DB.get('favs', url)) || { url };
    await toggleFav(known);
    heart.classList.toggle('on', favSet.has(url)); heart.textContent = favSet.has(url) ? '❤️' : '🤍';
    if (location.hash.startsWith('#/favs')) routeFavs();
    return;
  }
  const tab = e.target.closest('.tab');
  if (tab) { location.hash = '#/?lang=' + encodeURIComponent(tab.dataset.lang); return; }
  const nav = e.target.closest('.bottom button');
  if (nav) { const n = nav.dataset.nav; location.hash = n === 'home' ? '#/' : '#/' + n; return; }
  if (e.target.closest('#brand')) { location.hash = '#/'; window.scrollTo(0, 0); return; }
  if (e.target.closest('#moreBtn')) loadMore();
});
document.addEventListener('submit', e => {
  if (e.target.id === 'sform') { e.preventDefault(); const q = $('#sq').value.trim(); location.hash = '#/search?q=' + encodeURIComponent(q); }
});
window.addEventListener('hashchange', route);
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applySettings);

/* ---------- install prompt & service worker ---------- */
let deferredPrompt;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => {
  if (!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $('#installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; toast('LyricsPULP installed'); });
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

refreshFavs().then(route);
})();
