/**
 * Opening a song: skeleton, fetch + parse, compile, hero (art, tint, chips), options, recompile on change.
 */
import { workerClient } from './worker-client.js';
import type { SongInfo } from './arrange.js';
import { gmLabel, chordSummary, normaliseText, type IndexEntry, type Song, type CompileOptions, type Timeline } from '@strudelify/core';
import { lookupArt } from './art.js';
import { el, setStatus, showBanner, hideBanner, toast, prefersReducedMotion } from './dom.js';
import { state } from './state.js';
import { saveRow } from './store.js';
import { loadRepl } from './repl.js';
import { stop, refresh, currentBar } from './player.js';
import { renderTimeline, updatePosition, clearTimeline } from './timeline.js';
import { showCode, clearCode, draftFor, saveDraft, discardDraft, type Settings } from './code.js';
import { closeSearch, rememberRecent } from './search.js';
import {
  esc, fmt, songTint, initial, displayArtist, keyName, prefersFlats, structureSections, structureChords,
  albumLine, titleSize, barCapOptions, dominantHsl, respellChordLine, respellKeyLine, replaceChordLine,
  partList, deriveForm, leadName, pageTitle, ALL_BARS, songPath, artistPath, artistSlug,
} from './ui.js';
import { artistSongCard, moreByArtist } from './landing.js';
import { catalogue, knownCover } from './catalogue.js';

export function showSection(which: 'song' | 'empty' | 'notfound') {
  el.song.hidden = which !== 'song';
  el.empty.hidden = which !== 'empty';
  el.notFound.hidden = which !== 'notfound';
}

function setTitle(text: string) {
  el.title.textContent = text;
  el.title.title = text;
  el.title.className = `title ${titleSize(text)}`;
}

const readFile = async (p: string) => {
  const res = await fetch(`${import.meta.env.BASE_URL}db/${p}`);
  if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

// ---------- options ----------
/** Bar-cap choices for this song: only caps shorter than the song, plus "All N bars", which is selected: the website renders the whole song. */
function fillBarCaps(totalBars: number, meta: Song['meta']) {
  const opts = barCapOptions(totalBars, meta.beatsPerBar * (4 / meta.beatUnit));
  el.maxBars.innerHTML = opts.map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join('');
  el.maxBars.value = String(opts[opts.length - 1].value);
}
function options(): CompileOptions {
  return { form: el.codeStyle.value === 'loop' ? 'loop' : 'song', timing: el.codeStyle.value === 'source' ? 'source' : 'patterns', melody: el.melody.checked, maxTracks: Number.MAX_SAFE_INTEGER, maxBars: el.codeStyle.value === 'loop' ? ALL_BARS : Number(el.maxBars.value) || ALL_BARS };
}
/** Stands in until the first compile fills the song's timeline in. */
const NO_TIMELINE: Timeline = { bars: 0, from: 0, cpm: 0, secondsPerBar: 0, chords: [], sections: [] };

/** Instrumental leads can be toggled; detected vocals are always omitted. Charts have no MIDI options. */
function applyOptionVisibility(song: SongInfo) {
  el.codeStyle.value = 'patterns';
  // Each song opens without its lead (the backing to play along with), unless the lead is all it has.
  el.melody.checked = !song.backing;
  const melodyTracks = song.tracks.filter((t) => t.role === 'melody' && !t.vocal);
  const hasMelody = melodyTracks.length > 0;
  const hasTracks = song.tracks.length > 0;
  el.optMelody.hidden = !hasMelody;
  el.optBars.hidden = !hasTracks;
  el.optMelody.closest<HTMLElement>('.opts')!.hidden = false;
  if (hasMelody) {
    const lead = leadName(gmLabel(melodyTracks[0].program));
    el.melodyLabel.textContent = `Lead ${lead}`;
    el.optMelody.title = `The instrumental lead line uses ${gmLabel(melodyTracks[0].program)}. It keeps its own instrument; off for the backing alone.`;
  }
  if (hasTracks) fillBarCaps(song.totalBars ?? 0, song.meta);
  // Explain when vocal parts have been excluded.
  el.optNote.hidden = !song.tracks.some(t => t.vocal);
  el.optNoteText.textContent = 'Vocals removed';
  el.optNote.title = 'Detected lead and backing vocal parts are excluded. Instrumental melodies keep their own instruments.';
}

const SOURCE_CHIPS: Record<string, { label: string; title: string; chartOnly?: string }> = {
  midi: { label: 'MIDI notes', title: 'Notes, tempo and instruments come from a MIDI transcription in the Lakh MIDI dataset (clean subset, CC-BY).' },
  mcgill: {
    label: 'Chord chart', title: 'Chords and song structure come from the McGill Billboard annotations, transcribed by musicians.',
    chartOnly: 'Chord accompaniment only: generated piano, bass and drums. This source has no instrumental note transcription and does not reproduce the original arrangement.',
  },
};

// ---------- hero ----------
function renderChips(entry: IndexEntry, song: SongInfo, code: string, key: { tonic?: string; mode?: 'major' | 'minor' }, keyTitle: string) {
  const m = song.meta;
  const chips: string[] = [];
  if (key.tonic) chips.push(`<span class="chip"${keyTitle ? ` title="${esc(keyTitle)}"` : ''}><span class="k">Key</span>${esc(keyName(key.tonic, key.mode ?? 'major'))}</span>`);
  chips.push(`<span class="chip"><span class="k">Tempo</span>${Math.round(m.bpm)} bpm</span>`);
  chips.push(`<span class="chip"><span class="k">Metre</span>${m.beatsPerBar}/${m.beatUnit}</span>`);
  const parts = partList(code);
  const n = parts.length;
  if (n) chips.push(`<span class="chip" title="${esc(`${n} instrument part${n === 1 ? '' : 's'} in the generated code:\n${parts.join('\n')}`)}"><span class="k">Parts</span>${n}</span>`);
  for (const s of entry.sources) {
    const c = s === 'midi' && entry.provenance?.provider === 'pdmx' ? { label: 'Score arrangement', title: `PDMX score-derived MIDI. Rated ${entry.provenance.rating}/5 by ${entry.provenance.ratings} users. Instrumentation follows the score arrangement, which may differ from the recording.` } : SOURCE_CHIPS[s];
    if (c && !song.tracks.length) chips.push('<span class="chip">Generated accompaniment</span>');
    if (c) chips.push(`<span class="chip src ${s}" title="${esc(!song.tracks.length && c.chartOnly ? c.chartOnly : [c.title, entry.sourceNote].filter(Boolean).join(' '))}"><i aria-hidden="true"></i>${c.label}</span>`);
  }
  el.chips.innerHTML = chips.join('');
}

// ---------- art + tint ----------
/**
 * The hero is tinted with the dominant colour of the cover once it is known, never with a guess first: a colour
 * that changes a second later reads as a glitch. The resolved tint is remembered per song (next to the art cache),
 * so a song opened again is tinted from the first paint; otherwise the art slot holds a neutral shimmer while the
 * lookup runs, and only after `TILE_AFTER_MS` gives way to a letter tile whose colour is its own, not the hero's.
 */
const TILE_AFTER_MS = 800;
/** A lookup still running after this long tints the hero with the tile's colour; a cover found later cross-fades over it. */
const TINT_AFTER_MS = 2500;
const tintKey = (id: string) => `tint:${id}`;
/** A remembered tint: `{ tint, ts }` (see store.ts), or a bare colour from before rows were stamped. */
function cachedTint(id: string): string | null {
  try {
    const raw = localStorage.getItem(tintKey(id));
    if (!raw || raw[0] !== '{') return raw;
    const { tint } = JSON.parse(raw) as { tint?: unknown };
    return typeof tint === 'string' ? tint : null;
  } catch { return null; }
}
function rememberTint(id: string, tint: string) {
  try { saveRow(localStorage, tintKey(id), JSON.stringify({ tint, ts: Date.now() })); } catch { /* storage unavailable */ }
}
let tileTimer: number | undefined;
let tintTimer: number | undefined;

function applyTint(tint: string) {
  el.song.style.setProperty('--tint', tint);
  el.song.classList.add('tinted');
}
function showTile() {
  el.art.hidden = true;
  clearTimeout(tileTimer);
  el.song.classList.remove('art-pending');
  el.artFallback.hidden = false;
}

function linkArtist(name: string) {
  const link = document.createElement('a');
  link.href = artistPath(name);
  link.textContent = name;
  el.artist.replaceChildren(link);
}
export function syncArtist() {
  const entry = activeEntry;
  if (!entry) return;
  const artist = displayArtist(entry.artist);
  linkArtist(artist);
  renderMore(entry, artist);
  document.title = pageTitle(entry.title, artist);
}
function showSkeleton(entry: IndexEntry) {
  el.art.onload = el.art.onerror = null;
  el.play.disabled = true;
  el.song.classList.remove('load-failed');
  draftNotice.hidden = true;
  if (document.getElementById('song-entry')?.dataset.id !== entry.id) document.getElementById('code-static')?.remove();
  showSection('song');
  hideBanner();
  el.song.classList.add('loading');
  const tint = cachedTint(entry.id);
  if (tint) applyTint(tint); else el.song.classList.remove('tinted');
  setTitle(entry.title);
  el.album.textContent = entry.year ? String(entry.year) : '';
  el.optNote.hidden = true;
  // Only MIDI songs get options, so only they get the placeholder row (a chord chart has no row to wait for).
  el.optsSkel.hidden = !entry.sources.includes('midi');
  el.chips.innerHTML = '<span class="chip skel">·</span>'.repeat(4);
  clearTimeline();
  clearCode();
  el.artFallback.textContent = initial(entry.title);
  el.artFallback.style.setProperty('--tile', songTint(entry));
  clearTimeout(tileTimer);
  clearTimeout(tintTimer);
  // A song page arrives with its cover drawn (see prerender.ts): it stays; any other cover makes way for this song's.
  if (el.art.dataset.song !== entry.id || el.art.hidden) {
    el.art.hidden = true;
    el.art.removeAttribute('src');
    delete el.art.dataset.song;
    el.artFallback.hidden = true;
    el.song.classList.add('art-pending');
    tileTimer = window.setTimeout(showTile, TILE_AFTER_MS);
  }
  if (!tint) tintTimer = window.setTimeout(() => applyTint(songTint(entry)), TINT_AFTER_MS);
}

/** Dominant vivid colour of an image, or null when it cannot be read (CORS, decode error, greyscale). */
function dominantColor(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onerror = () => resolve(null);
    im.onload = () => {
      try {
        const N = 32;
        const c = document.createElement('canvas');
        c.width = N; c.height = N;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(im, 0, 0, N, N);
        resolve(dominantHsl(ctx.getImageData(0, 0, N, N).data));
      } catch { resolve(null); }
    };
    im.src = url;
  });
}

/** The tint for a song: the cover's dominant colour, or (no cover, unreadable cover) the tile colour of its title. */
async function tintFor(entry: { title: string; artist: string }, art: string | undefined): Promise<string> {
  return (art && (await dominantColor(art))) || songTint(entry);
}
const hasCover = (info: { art?: string; kind?: string }) => !!info.art && info.kind !== 'placeholder';

/** The song whose page is showing: the one being opened, and still it once it has loaded. */
const showing = (entry: IndexEntry) => activeEntry === entry;

/** The hero's cover, drawn as soon as it is found, while the song and the editor are still loading. */
async function renderArt(entry: IndexEntry) {
  const info = await lookupArt(entry.id, displayArtist(entry.artist), entry.title, { year: entry.year });
  if (!showing(entry)) return;
  clearTimeout(tintTimer);
  el.album.textContent = albumLine(info, entry);
  if (!hasCover(info)) {
    showTile();
    const tint = songTint(entry);
    applyTint(tint);
    rememberTint(entry.id, tint);
    return;
  }
  el.art.alt = `${entry.title} cover art`;
  const loaded = () => {
    if (!showing(entry)) return;
    clearTimeout(tileTimer);
    el.song.classList.remove('art-pending');
    el.art.hidden = false;
    el.artFallback.hidden = true;
  };
  el.art.onload = loaded;
  el.art.onerror = () => { if (showing(entry)) showTile(); };
  if (el.art.dataset.song !== entry.id || el.art.getAttribute('src') !== info.art) {
    el.art.dataset.song = entry.id;
    el.art.src = info.art!;
  } else if (el.art.complete) {
    if (el.art.naturalWidth) loaded(); else showTile();
  }
  const tint = await tintFor(entry, info.art);
  if (!showing(entry)) return;
  applyTint(tint);
  rememberTint(entry.id, tint);
}

/**
 * Warm the art and tint caches for a song the user is about to open (a hovered result or example card), so
 * the hero paints finished on the first frame. Never cancels the current song's own lookup.
 */
const prefetched = new Set<string>();
/** `display` is the artist as shown, when the caller has it without the index (a landing card). */
export async function prefetchArt(entry: Pick<IndexEntry, 'id' | 'title' | 'artist' | 'year'> & { display?: string }) {
  if (prefetched.has(entry.id) || cachedTint(entry.id)) return;
  prefetched.add(entry.id);
  const info = await lookupArt(entry.id, entry.display ?? displayArtist(entry.artist), entry.title, { year: entry.year, supersede: false, budget: 4000 });
  if (!info.art) { prefetched.delete(entry.id); return; } // superseded or aborted: try again next time
  if (state.current?.entry.id === entry.id || cachedTint(entry.id)) return;
  rememberTint(entry.id, await tintFor(entry, hasCover(info) ? info.art : undefined));
}

/**
 * The artist's other songs under the song, and the way to the artist's page. A name with no Latin letter is not
 * in the search's artist index: its songs are found by their artist page's slug.
 */
function renderMore(entry: IndexEntry, artist: string) {
  const slug = artistSlug(artist);
  const group = state.artistIndex.get(normaliseText(artist))?.entries
    ?? state.index?.entries.filter((e) => artistSlug(displayArtist(e.artist)) === slug) ?? [];
  const songs = moreByArtist(entry, group);
  el.more.hidden = !songs.length;
  el.moreArtist.textContent = artist;
  el.moreArtist.href = artistPath(artist);
  const draw = () => { el.moreSongs.innerHTML = songs.map((e) => artistSongCard({ ...e, cover: knownCover(e.id) })).join(''); };
  draw();
  // Their covers are in the artist's catalogue file, which the hero's cover has usually just read.
  if (songs.some((e) => !knownCover(e.id))) void Promise.all(songs.map((e) => catalogue.get(e.id))).then(() => { if (showing(entry)) draw(); });
}

// ---------- open ----------
const draftNotice = document.getElementById('draft')!;
let activeEntry: IndexEntry | undefined;
let request = 0, generation = 0;
let audioReady = false;
function arrange(entry: IndexEntry, files: Record<string, Uint8Array>) {
  return workerClient(() => new Worker(new URL('./arrange.worker.ts', import.meta.url), { type: 'module' }),
    { entry, files }, () => import('./arrange.js'));
}
let compiler: ReturnType<typeof arrange> | undefined;

export function leaveSong() {
  request++;
  generation++;
  el.codeBody.removeAttribute('aria-busy');
  saveDraft();
  activeEntry = undefined;
  compiler?.close();
  compiler = undefined;
  state.current = null;
  state.loadingId = null;
  clearCode();
  hideBanner();
  el.toast.hidden = true;
  setStatus('');
  closeSearch();
  void stop(true);
}

/**
 * Open a song. Picking one from search or a link pushes a history entry, so Back returns to the previous
 * song or the landing page; opening from the address (boot, Back/Forward) leaves history alone.
 */
export async function choose(entry: IndexEntry) {
  if (state.loadingId === entry.id) return;
  leaveSong();
  activeEntry = entry;
  const version = request;
  state.loadingId = entry.id;
  setStatus('Analysing…');
  showSkeleton(entry); // synchronously, before the (async) hard stop: the page shows the new song at once
  const artist = !state.index && document.getElementById('song-entry')?.dataset.id === entry.id
    ? document.getElementById('song-entry')!.dataset.artist ?? displayArtist(entry.artist) : displayArtist(entry.artist);
  linkArtist(artist);
  if (state.index) renderMore(entry, artist);
  // The cover is drawn as soon as it is found, alongside the MIDI and editor downloads.
  void renderArt(entry);
  document.title = pageTitle(entry.title, artist);
  const path = songPath(entry.id);
  if (location.pathname !== path) history.pushState(null, '', path);
  rememberRecent(entry.id);
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  try {
    const editor = loadRepl().then(() => true, () => false);
    const files = await Promise.all(Object.values(entry.files).map(async file => [file, await readFile(file)] as const));
    if (version !== request) return;
    compiler = arrange(entry, Object.fromEntries(files));
    const [song, ready] = await Promise.all([compiler.ready, editor]);
    if (version !== request) return;
    audioReady = ready;
    state.current = { entry, song, tl: NO_TIMELINE, code: '', flats: false, chordSource: 'detected' };
    applyOptionVisibility(song);
    await recompile();
    if (version !== request) return;
    el.song.classList.remove('loading');
    el.optsSkel.hidden = true;
    setStatus('');
    // Chosen from the search box or a card (which the song page replaced): focus moves on to Play, so Space
    // then plays, instead of being dropped on <body>.
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused === el.q || !(focused as HTMLElement).offsetParent) el.play.focus({ preventScroll: true });
  } catch (e) {
    if (version !== request) return;
    state.current = null;
    el.play.disabled = true;
    el.song.classList.add('load-failed');
    // Nothing is loading any more: picking the song again (a result, a card, Back) tries again.
    state.loadingId = null;
    el.song.classList.remove('loading');
    el.optsSkel.hidden = true;
    setStatus('');
    showBanner(`Could not load “${entry.title}”: ${(e as Error).message}`, () => { if (version === request) void choose(entry); });
    toast(`Could not load ${entry.title}`, 'error');
  }
}

/**
 * Compile with the current options and refresh code, chips, timeline and counters (re-evaluates while playing).
 * Code the user edited is regenerated too, and the banner offers the edited version back.
 */
function settings(): Settings {
  return { style: el.codeStyle.value, bars: el.maxBars.value, melody: el.melody.checked };
}
function applySettings(value: Settings) {
  el.codeStyle.value = value.style;
  el.maxBars.value = value.bars;
  el.melody.checked = value.melody;
}
let applied: Settings | undefined;
export async function recompile(restore?: string) {
  const cur = state.current;
  if (!cur || !compiler) return;
  const version = ++generation;
  el.codeBody.setAttribute('aria-busy', 'true');
  const selected = settings();
  const opts = options();
  el.optBars.hidden = opts.form === 'loop' || !cur.song.tracks.length;
  let rendering;
  try {
    rendering = await compiler.run(opts);
  } catch (error) {
    if (version !== generation) return;
    if (!cur.code) throw error;
    if (applied) applySettings(applied);
    el.optBars.hidden = applied?.style === 'loop' || !cur.song.tracks.length;
    showBanner(`Could not change options. ${String(error)}`);
    return;
  } finally {
    if (version === generation) el.codeBody.removeAttribute('aria-busy');
  }
  if (version !== generation || state.current !== cur) return;
  saveDraft();
  applied = selected;
  // Where the song is now, in bars of the whole song (a Main loop sits somewhere in it), to carry on from there;
  // a song compiled for the first time starts at its first bar.
  const songBar = cur.tl === NO_TIMELINE ? null : cur.tl.from + (cur.tl.scale ?? 1) * (state.started ? Math.floor(currentBar()) : state.pausedBar);
  const { song } = cur;
  cur.code = rendering.code;
  const playable = !cur.code.trimEnd().endsWith('\nsilence');
  el.play.disabled = !playable || !audioReady;
  hideBanner();
  if (!playable) {
    void stop();
    showBanner('No separate instrumental parts remain in this transcription with the current options.');
  }
  cur.tl = rendering.timeline;
  cur.chordSource = song.tracks.length ? 'detected' : 'chart';
  const key = song.meta;
  const keyTitle = song.chartKey?.tonic
    ? `Playback key of the transcription. The original chart is in ${keyName(song.chartKey.tonic, song.chartKey.mode)}.` : '';
  if (opts.form !== 'loop' && song.tracks.length && song.structure?.length) {
    const chart = structureChords(song.structure, cur.tl.bars, song.meta.beatsPerBar, song.totalBars);
    if (chart) { cur.tl.chords = chart; cur.chordSource = 'chart'; }
    else cur.chordSource = 'mismatch';
    if (!cur.tl.sections.length) cur.tl.sections = structureSections(song.structure, cur.tl.bars, song.totalBars);
  }
  // No annotated structure: the form read from the chords, when it is clear enough to be worth showing.
  if (!cur.tl.sections.length) cur.tl.sections = deriveForm(cur.tl.chords, cur.tl.bars);
  el.posSrc.hidden = cur.chordSource !== 'mismatch';
  if (cur.chordSource === 'mismatch') {
    const chartBars = song.structure?.reduce((n, s) => n + s.bars, 0) ?? 0;
    const midiBars = song.totalBars ?? cur.tl.bars;
    const why = `McGill's chord chart of this song is a different cut (${chartBars} bars against ${midiBars} in the MIDI), so it cannot be laid on these bars`;
    el.posSrc.title = `Chords read from the MIDI notes bar by bar. ${why}.`;
    cur.code = replaceChordLine(cur.code, chordSummary(song.sections), [`chords read from the MIDI notes; ${why}`]);
  }
  cur.flats = prefersFlats(key.tonic, key.mode);
  // The code the user copies spells its chords and key exactly as the readout and the lane do (comments only).
  cur.code = respellKeyLine(respellChordLine(cur.code, cur.flats), key.tonic, key.mode);
  showCode(cur.code, cur.entry.id, selected, restore);
  draftNotice.hidden = restore !== undefined || !draftFor(cur.entry.id);
  if (!audioReady) showBanner('Audio setup failed. You can still edit, copy and download the code.', () => {
    if (state.current === cur) { state.loadingId = null; void choose(cur.entry); }
  });
  renderChips(cur.entry, { ...song, meta: rendering.meta }, cur.code, key, keyTitle);
  renderTimeline();
  el.totalTime.textContent = fmt(cur.tl.bars * cur.tl.secondsPerBar);
  el.track.setAttribute('aria-valuemax', String(Math.max(0, cur.tl.bars - 1)));
  // The same place in the song under the new options: a bar outside a Main loop falls on its bar of the loop's phrase.
  const bars = Math.max(1, cur.tl.bars);
  const bar = songBar === null ? 0 : (Math.floor((songBar - cur.tl.from) / (cur.tl.scale ?? 1)) % bars + bars) % bars;
  if (state.started) void refresh(bar);
  else { state.pausedBar = bar; updatePosition(bar, true); }
}
for (const input of [el.melody, el.maxBars, el.codeStyle]) input.addEventListener('change', () => { void recompile(); });

document.getElementById('restore')!.addEventListener('click', () => {
  const cur = state.current;
  const draft = cur && draftFor(cur.entry.id);
  if (!draft) return;
  applySettings(draft.settings);
  void recompile(draft.code);
});
document.getElementById('discard')!.addEventListener('click', () => {
  if (state.current) discardDraft(state.current.entry.id);
  draftNotice.hidden = true;
});
