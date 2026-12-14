/**
 * Boot, routing, global keyboard shortcuts and the landing page. The rest lives in
 * search.ts (index + palette), song.ts (open + hero + options), player.ts (transport), timeline.ts (lanes)
 * and code.ts (editor + actions); state.ts holds the shared state and dom.ts the element handles.
 */
import { lookupThumbnail, peekArt, thumbnailUrl, type ArtInfo } from './art.js';
import { el, prefersReducedMotion } from './dom.js';
import { state } from './state.js';
import { getIndex, onIndex, onChoose, onPreview, focusSearch, closeSearch, entryById, searchFor } from './search.js';
import { exampleCard, browseLabel, searchPlaceholder, pickLandingExamples, LANDING_POOL_ID, type LandingEntry, type CardEntry } from './landing.js';
import { choose, showSection, prefetchArt, leaveSong, syncArtist } from './song.js';
import { play, stop, seek, currentBar, rewind } from './player.js';
import { bindTimeline } from './timeline.js';
import { inject as injectAnalytics } from '@vercel/analytics';
import './catalogue.js'; // covers resolved ahead of time, asked before any provider (paths are made when used)
import { displayArtist, tidyHits, idWords, songPath, songIdFromPath, isHomePath, setBase, sitePath } from './ui.js';

// The site may live in a folder of another site (arthurenard.me/strudelify/): every address the app makes starts there.
setBase(import.meta.env.BASE_URL);
// Vercel Web Analytics: the script is fetched from the page's own origin (/_vercel/insights/), so
// visits through www.arthurenard.me/strudelify count under the portfolio project.
injectAnalytics();

bindTimeline({ seek, currentBar, toggle: () => { if (state.started) void stop(); else void play(); } });
let navigation = 0;
onChoose(entry => { navigation++; void choose(entry); });
onPreview(prefetchArt);

// ---------- keyboard ----------
function isTypingTarget(t: EventTarget | null): boolean {
  const node = t as HTMLElement | null;
  if (!node) return false;
  return node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement ||
    node.isContentEditable || !!node.closest?.('.cm-editor');
}
/** Controls that act on Space themselves (a button presses, a disclosure opens, a checkbox toggles): the transport leaves them their key. */
const SPACE_CONTROLS = 'button, summary, [role="button"], [role="checkbox"], [role="switch"], [role="option"], [role="tab"], [role="menuitem"]';
document.addEventListener('keydown', (e) => {
  // A widget that handled the key (the timeline slider, the code's scrollbar) has already said so.
  if (e.defaultPrevented) return;
  if (e.metaKey || e.ctrlKey || e.altKey) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); focusSearch(); }
    return;
  }
  if (e.key === '/' && !isTypingTarget(e.target)) { e.preventDefault(); focusSearch(); return; }
  const cur = state.current;
  if (isTypingTarget(e.target) || !cur) return;
  if (e.code === 'Space') {
    if ((e.target as HTMLElement).closest?.(SPACE_CONTROLS)) return;
    e.preventDefault();
    if (state.started) stop(); else play();
  }
  else if (e.key === 'ArrowRight') { e.preventDefault(); seek(Math.min(cur.tl.bars - 1, currentBar() + 4)); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); seek(Math.max(0, currentBar() - 4)); }
  else if (e.key === 'Home') { e.preventDefault(); rewind(); }
});

// "Skip to content" moves the focus to the page's main content; it does not route to a "#main" song.
document.querySelector<HTMLAnchorElement>('a.skip')?.addEventListener('click', (e) => {
  e.preventDefault();
  const main = document.getElementById('main');
  if (!main) return;
  main.tabIndex = -1;
  main.focus();
  main.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
});

// ---------- landing + chrome ----------
/**
 * The song count and a pool of the 200 most-streamed library songs are baked into index.html (see
 * `bakeLanding`), so the landing page draws its four random example cards at once, without the 2.8 MB
 * index; the index loads when the browser is idle, or as soon as something needs it (search, a song link).
 * Without a baked pool (a database-less dev server) the cards wait for the index.
 */
function revealExamples() {
  el.examples.classList.remove('pending');
  el.examples.removeAttribute('aria-busy');
}
function bakedPool(): LandingEntry[] | null {
  try {
    const pool = JSON.parse(document.getElementById(LANDING_POOL_ID)?.textContent ?? 'null');
    return Array.isArray(pool) && pool.length ? pool : null;
  } catch { return null; }
}
let examplesDrawn = false;
function hydrateExamples(pool: readonly CardEntry[]) {
  if (examplesDrawn) return;
  examplesDrawn = true;
  const picks = pickLandingExamples(pool);
  const byId = new Map(picks.map((e) => [e.id, e]));
  el.examples.innerHTML = picks.map(exampleCard).join('');
  revealExamples();
  const jobs: (() => Promise<void>)[] = [];
  for (const a of Array.from(el.examples.querySelectorAll<HTMLAnchorElement>('.ex'))) {
    const e = byId.get(songIdFromPath(a.getAttribute('href') ?? '') ?? '');
    if (!e) { a.hidden = true; continue; }
    const renderCover = (info: ArtInfo) => {
      if (!info.art || info.kind !== 'track') return;
      const tile = a.querySelector<HTMLElement>('.ex-tile');
      if (!tile) return;
      const img = new Image();
      img.alt = ''; img.decoding = 'async';
      img.onload = () => tile.replaceChildren(img);
      img.src = thumbnailUrl(info.art, 160);
    };
    const artist = e.display ?? displayArtist(e.artist);
    const cached = e.cover ? null : peekArt(e.id); // a baked card already shows its cover
    if (cached) renderCover(cached);
    else if (!e.cover) jobs.push(async () => renderCover(await lookupThumbnail(e.id, artist, e.title, e.year)));
    // Pointing at a card warms its art (so the song opens with its cover and tint in place) and the index.
    for (const ev of ['pointerenter', 'focus'] as const) a.addEventListener(ev, () => { prefetchArt({ ...e, display: artist }); void getIndex().catch(() => {}); });
  }
  // Independent lookups can progress while another provider stalls; per-host queues bound requests.
  const worker = async () => { for (let job; (job = jobs.shift());) await job(); };
  for (let i = 0; i < 4; i++) void worker();
}
onIndex((idx) => {
  el.ctaLabel.textContent = browseLabel(idx.entries.length);
  el.q.placeholder = searchPlaceholder(idx.entries.length);
  hydrateExamples(idx.entries);
});
{
  const pool = bakedPool();
  if (pool) hydrateExamples(pool);
}
// Reaching for search warms the index, so the first keystroke has results.
for (const target of [el.q, el.ctaSearch]) target.addEventListener('pointerenter', () => { void getIndex().catch(() => {}); }, { once: true });
window.addEventListener('scroll', () => el.top.classList.toggle('scrolled', window.scrollY > 8), { passive: true });

// ---------- routing ----------
/**
 * The song the address names: `/song/<id>/` (see `songPath`). An older link to `/#<id>` is moved to its song
 * address on the way ("#main" is the skip link's target, not a song).
 */
function routedId(): string | null {
  const id = songIdFromPath(location.pathname);
  if (id || !isHomePath(location.pathname) || location.hash.length < 2 || location.hash === '#main') return id;
  let legacy = location.hash.slice(1);
  try { legacy = decodeURIComponent(legacy); } catch { /* taken as typed */ }
  history.replaceState(null, '', songPath(legacy));
  return legacy;
}
async function route() {
  const version = ++navigation;
  const id = routedId();
  if (!id) {
    // Another address is a page of its own (an artist's songs): the app leaves it as it is.
    if (!isHomePath(location.pathname)) return;
    if (!el.song.hidden || !el.notFound.hidden) {
      leaveSong();
      showSection('empty');
      document.title = 'Strudelify';
      if (!prefersReducedMotion()) window.scrollTo({ top: 0 });
    }
    return;
  }
  if (id === state.loadingId) return;
  // A pending song must not finish under another route during a slow redirect lookup.
  if (state.loadingId && !state.current) leaveSong();
  // A direct visit can open from its own embedded source paths while search initializes.
  const baked = document.getElementById('song-entry');
  if (!state.index && baked?.dataset.id === id) {
    void choose(JSON.parse(baked.textContent!));
    void getIndex({ quiet: true }).catch(() => {});
    return;
  }
  const idx = await getIndex();
  if (version !== navigation) return;
  const entry = entryById(id) ?? await movedEntry(id);
  if (version !== navigation) return;
  if (entry) {
    if (entry.id !== id) history.replaceState(null, '', songPath(entry.id)); // a replaced transcription's old address
    if (state.current?.entry.id !== entry.id && state.loadingId !== entry.id) choose(entry);
    return;
  }
  const words = idWords(id);
  const near = tidyHits(await idx.search(words, 8), words).slice(0, 4);
  if (version !== navigation) return;
  leaveSong();
  el.nfId.textContent = words;
  el.nfLedeMore.hidden = !near.length;
  el.nfMatches.innerHTML = near.map(exampleCard).join('');
  showSection('notfound');
  document.title = 'Song not found · Strudelify';
}
/** Songs whose entry the catalogue replaced by another transcription of them (db/moved.json), read on first need. */
let moved: Promise<Record<string, string>> | null = null;
async function movedEntry(id: string) {
  moved ??= fetch(sitePath('db/moved.json')).then((r) => (r.ok ? r.json() : {}), () => ({}));
  const to = (await moved)[id];
  return to ? entryById(to) : undefined;
}
window.addEventListener('popstate', () => { route().catch(() => { /* the banner shows the error */ }); });
onIndex(() => {
  syncArtist();
  // The database may have just recovered from a failed initial request.
  if (!state.loadingId && songIdFromPath(location.pathname)) void route().catch(() => {});
});
/** A plain click on a link to a song or to the home page moves within the app instead of reloading it. */
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin) return;
  if (!isHomePath(a.pathname) && !songIdFromPath(a.pathname)) return;
  e.preventDefault();
  if (a.pathname + a.search !== location.pathname + location.search) history.pushState(null, '', a.pathname + a.search);
  route().catch(() => { /* the banner shows the error */ });
});
/** Run `fn` once the browser has nothing more urgent to do (after the landing page is drawn), or after `timeout` ms. */
function whenIdle(fn: () => void, timeout = 3000) {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout });
  else setTimeout(fn, 1500);
}
// A song link needs the index now; the landing page only needs it for search, so it waits for an idle moment.
// `/?q=text` (the site's search from a search engine or another page) opens the search with that text.
const query = new URLSearchParams(location.search).get('q')?.trim();
if (routedId()) route().catch(() => { revealExamples(); });
else if (query) searchFor(query);
else whenIdle(() => { getIndex({ quiet: true }).catch(() => { revealExamples(); /* the banner shows the error; the cards stay */ }); });
