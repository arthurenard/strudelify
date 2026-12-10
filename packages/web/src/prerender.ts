/**
 * The site's static pages, as HTML strings, for search engines and link previews (see the prerender plugin in
 * vite.config.ts, which writes them into the build):
 * - a page per song at `song/<id>/`: the app itself (the built index.html), opened on the song, with its own
 *   title, description, canonical address, Open Graph card and structured data, and the start of the song's
 *   code (the Full arrangement the app opens on) as text until the editor loads;
 * - a page per artist at `artist/<slug>/` and an A–Z index at `artists/`, plain pages linking to the songs;
 * - the sitemap and robots.txt.
 * Paths are under the site's base path (see `setBase`). Addresses are absolute when the site's origin is known
 * (`site`, e.g. `https://www.arthurenard.me`), as canonical links, Open Graph and the sitemap require; without it
 * those are left out. Keep this module free of DOM access.
 */
import type { IndexEntry } from '@strudelify/core';
import { esc, pageTitle, displayArtist, prettyKey, titleSize, songPath, artistPath, artistSlug, sitePath, byPopularity, albumLine, type ArtistGroup } from './ui.js';
import { artistSongCard, moreByArtist, cardCover, LANDING_POOL_ID, type Covers } from './landing.js';
import { coverInfo } from './covers.js';

export const SITE_NAME = 'Strudelify';
/** The Open Graph image every page shares (1200 x 630, see tools/make-icons.mjs), at the site's root. */
export const OG_IMAGE = 'og.png';

/** The landing pool's `<script>` is only for the home page's cards (see `bakeLanding`). */
export const LANDING_POOL_SCRIPT = new RegExp(`\\s*<script type="application/json" id="${LANDING_POOL_ID}">[\\s\\S]*?<\\/script>`);

/** What a song page shows beyond its index entry: the code the app opens the song on. */
export interface SongFacts { code?: string }
/** How much of the code a page carries as text: its start (the editor, which holds all of it, replaces the text). */
export const STATIC_CODE_LINES = 200;
/** An artist's songs as cards, each with its cover from the catalogue. */
const songCards = (songs: readonly IndexEntry[], covers?: Covers | null) => songs.map((e) => artistSongCard({ ...e, cover: cardCover(covers, e.id) })).join('');

/** A song's key in the display spelling ("B♭ major"), or undefined when the index has none. */
const keyOf = (e: Pick<IndexEntry, 'key'>): string | undefined => prettyKey(e.key) || undefined;
/** Where a song's notes come from, as a listener reads it. */
const origin = (e: Pick<IndexEntry, 'sources' | 'provenance'>) =>
  e.provenance?.provider === 'pdmx' ? 'a score arrangement' : e.sources.includes('midi') ? 'a MIDI transcription' : 'a chord chart';

/** A song page's title, as the app sets it (see `pageTitle`). */
export const songTitle = (e: Pick<IndexEntry, 'title'>, artist: string): string => pageTitle(e.title, artist);

/** A song page's description (about 155 characters or fewer): what the page gives, and the song's facts. */
export function songDescription(e: Pick<IndexEntry, 'title' | 'bpm' | 'key' | 'sources' | 'provenance'>, artist: string): string {
  const facts = [keyOf(e), e.bpm ? `${Math.round(e.bpm)} bpm` : ''].filter(Boolean).join(', ');
  const text = `${e.title} by ${artist} as Strudel live-coding code: play it, edit it, open it in strudel.cc. From ${origin(e)}${facts ? ` (${facts})` : ''}.`;
  return text.length <= 160 ? text : `${text.slice(0, 157).replace(/\s+\S*$/, '')}…`;
}

/** The `<head>` tags that name a page: canonical address, description, Open Graph and Twitter cards. */
function metaTags(p: { site: string | null; path: string; title: string; description: string; type: string }): string {
  const url = p.site ? `${p.site}${p.path}` : null;
  return [
    `<meta name="description" content="${esc(p.description)}" />`,
    url && `<link rel="canonical" href="${esc(url)}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:type" content="${p.type}" />`,
    `<meta property="og:title" content="${esc(p.title)}" />`,
    `<meta property="og:description" content="${esc(p.description)}" />`,
    url && `<meta property="og:url" content="${esc(url)}" />`,
    p.site && `<meta property="og:image" content="${esc(p.site + sitePath(OG_IMAGE))}" />`,
    p.site && '<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="630" />',
    `<meta name="twitter:card" content="${p.site ? 'summary_large_image' : 'summary'}" />`,
  ].filter(Boolean).join('\n    ');
}

/** Structured data as a `<script type="application/ld+json">` (data, never run: the CSP does not apply to it). */
const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const crumbs = (site: string, items: [string, string][]) => ({
  '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${site}${path}` })),
});

/** The icons a page links: search results and home screens take files, not the data: URL the dev page uses. */
const icons = () => [
  `<link rel="icon" href="${sitePath('favicon.svg')}" type="image/svg+xml" />`,
  `<link rel="icon" href="${sitePath('favicon-96.png')}" sizes="96x96" type="image/png" />`,
  `<link rel="apple-touch-icon" href="${sitePath('apple-touch-icon.png')}" />`,
].join('\n    ');

/** The shell's `<head>`: its title and description replaced, the given tags added, the favicon files linked. */
function withHead(shell: string, title: string, tags: string): string {
  return shell
    .replace(/<link rel="icon" href="data:[^"]*" \/>/, icons())
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/\s*<meta name="description" content="[^"]*" \/>/, '')
    .replace('</head>', `    ${tags}\n  </head>`);
}

/** The home page (the built index.html) with its canonical address, cards and structured data (a site with a search). */
export function homePage(shell: string, site: string | null): string {
  const description = 'Type a song name, get Strudel live-coding code that plays it: an instrumental loop and the full arrangement, compiled from open transcriptions. No AI.';
  const title = `${SITE_NAME}: play any song as Strudel live-coding code`;
  const home = sitePath();
  const tags = [metaTags({ site, path: home, title, description, type: 'website' }), site && jsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', name: SITE_NAME, url: `${site}${home}`, potentialAction: { '@type': 'SearchAction', target: `${site}${home}?q={search_term_string}`, 'query-input': 'required name=search_term_string' } },
      { '@type': 'WebApplication', name: SITE_NAME, url: `${site}${home}`, applicationCategory: 'MultimediaApplication', operatingSystem: 'Any', offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' } },
    ],
  })].filter(Boolean).join('\n    ');
  return withHead(shell, title, tags);
}

/**
 * A song's page: the app opened on the song. The landing's example pool is dropped (the app reads the index
 * instead), the song section shows the title, artist, key and tempo, the start of its code as text and the
 * artist's other songs, and the head names the page. The app takes over when it loads.
 */
export function songPage(shell: string, e: IndexEntry, group: readonly IndexEntry[], facts: SongFacts, site: string | null, covers?: Covers | null): string {
  const artist = displayArtist(e.artist);
  const title = songTitle(e, artist), description = songDescription(e, artist), path = songPath(e.id);
  const key = keyOf(e);
  const data = site && jsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'MusicComposition', name: e.title, url: `${site}${path}`, ...(key ? { musicalKey: key } : {}), ...(e.year ? { dateCreated: String(e.year) } : {}),
        recordedAs: { '@type': 'MusicRecording', name: e.title, byArtist: { '@type': 'MusicGroup', name: artist, url: `${site}${artistPath(artist)}` } } },
      crumbs(site, [['Home', sitePath()], ['Artists', sitePath('artists/')], [artist, artistPath(artist)], [e.title, path]]),
    ],
  });
  const chips = [key && ['Key', key], e.bpm && ['Tempo', `${Math.round(e.bpm)} bpm`]].filter((c): c is [string, string] => !!c)
    .map(([k, v]) => `<span class="chip"><span class="k">${k}</span>${esc(v)}</span>`).join('');
  const more = moreByArtist(e, group);
  // The cover the app would find (see covers.ts), drawn before any script runs; the app keeps it.
  const cover = coverInfo(covers?.get(e.id));
  let html = withHead(shell, title, [metaTags({ site, path, title, description, type: 'music.song' }), data].filter(Boolean).join('\n    '))
    .replace(LANDING_POOL_SCRIPT, '')
    .replace('<section id="song" class="song" hidden aria-label="Song">', '<section id="song" class="song" aria-label="Song">')
    .replace('<section id="empty" class="empty" aria-label="Introduction">', '<section id="empty" class="empty" hidden aria-label="Introduction">')
    .replace('<p class="eyebrow" id="album"></p>', `<p class="eyebrow" id="album">${esc(albumLine(cover ?? {}, e))}</p>`)
    .replace('<h1 id="title" class="title"></h1>', `<h1 id="title" class="title ${titleSize(e.title)}">${esc(e.title)}</h1>`)
    .replace('<p class="artist" id="artist"></p>', `<p class="artist" id="artist"><a href="${artistPath(artist)}">${esc(artist)}</a></p>`)
    .replace('<div class="chips" id="chips"></div>', `<div class="chips" id="chips">${chips}</div>`);
  if (cover?.art) {
    html = html
      .replace('<img id="art" alt="" hidden decoding="async" />', `<img id="art" alt="${esc(`${e.title} cover art`)}" src="${esc(cover.art)}" data-song="${esc(e.id)}" decoding="async" />`)
      .replace('<div id="art-fallback" class="art-fallback" aria-hidden="true"></div>', '<div id="art-fallback" class="art-fallback" aria-hidden="true" hidden></div>');
  }
  if (facts.code) {
    const lines = facts.code.split('\n');
    const shown = lines.length > STATIC_CODE_LINES ? [...lines.slice(0, STATIC_CODE_LINES), `// … ${lines.length - STATIC_CODE_LINES} more lines`] : lines;
    html = html
      .replace('<span id="code-lines" class="code-lines"></span>', `<span id="code-lines" class="code-lines">${lines.length} lines</span>`)
      .replace('<div class="code-skel"', `<pre id="code-static" class="code-static">${esc(shown.join('\n'))}</pre>\n            <div class="code-skel"`);
  }
  if (more.length) {
    html = html.replace(/<section class="more" id="more" aria-labelledby="more-title" hidden>[\s\S]*?<\/section>/, [
      '<section class="more" id="more" aria-labelledby="more-title">',
      `          <h2 class="more-title" id="more-title">More by <a id="more-artist" href="${artistPath(artist)}">${esc(artist)}</a></h2>`,
      `          <div class="examples" id="more-songs">${songCards(more, covers)}</div>`,
      '        </section>',
    ].join('\n'));
  }
  return html;
}

/** A page without its indentation (a tenth of a song page), the `<pre>` code left as it is. */
export const compact = (html: string) => html.split(/(<pre[\s\S]*?<\/pre>)/).map((part, i) => (i % 2 ? part : part.replace(/\n\s+/g, '\n'))).join('');

/**
 * The page at a song's old address when the catalogue kept another transcription of it (see the data package's
 * dedupe.ts): it sends the visitor on at once, and search engines to the song's page.
 */
export function movedPage(from: string, to: IndexEntry, site: string | null): string {
  const path = songPath(to.id), artist = displayArtist(to.artist);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${esc(`${to.title} — ${artist}`)} · ${SITE_NAME}</title>
    <meta http-equiv="refresh" content="0; url=${esc(path)}" />
    ${site ? `<link rel="canonical" href="${esc(site + path)}" />` : ''}
    <meta name="robots" content="noindex" />
    ${icons()}
  </head>
  <body>
    <p><a href="${esc(path)}">${esc(to.title)} by ${esc(artist)}</a> has moved: this address (${esc(from)}) was another transcription of it.</p>
  </body>
</html>
`;
}

/** The 404 page: the app, which shows its "not found" view for an unknown song address; not for search engines. */
export const notFoundPage = (shell: string) => shell.replace('</head>', '    <meta name="robots" content="noindex" />\n  </head>');

// ---------- artist pages ----------

/**
 * The artists of the catalogue, each with its songs (most popular first) and its page's slug, in name order.
 * Songs group by slug, so every artist has a page, a name in another script too (see `artistSlug`).
 */
export function artists(entries: readonly IndexEntry[]): (ArtistGroup & { slug: string })[] {
  const bySlug = new Map<string, ArtistGroup & { slug: string }>();
  for (const e of entries) {
    const name = displayArtist(e.artist), slug = artistSlug(name);
    (bySlug.get(slug) ?? bySlug.set(slug, { name, slug, entries: [] }).get(slug)!).entries.push(e);
  }
  return [...bySlug.values()].map((g) => ({ ...g, entries: byPopularity(g.entries) })).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/** The letter an artist is filed under in the A–Z index: its first Latin letter, `0-9`, or `other`. */
export function letterOf(name: string): string {
  const c = name.normalize('NFKD').replace(/^(the|a|an)\s+/i, '').toLowerCase().match(/[a-z0-9]/)?.[0];
  return !c ? 'other' : /\d/.test(c) ? '0-9' : c;
}
export const LETTERS = [...'abcdefghijklmnopqrstuvwxyz', '0-9', 'other'];
const letterLabel = (l: string) => (l === 'other' ? 'Other' : l.toUpperCase());

import { createHash } from 'node:crypto';
import { PRIVATE_AUDIENCE_BOOTSTRAP } from './audience-bootstrap.js';
export { PRIVATE_AUDIENCE_BOOTSTRAP };
export const ANALYTICS_CSP_HASH = `'sha256-${createHash('sha256').update(PRIVATE_AUDIENCE_BOOTSTRAP).digest('base64')}'`;
export const ANALYTICS_SCRIPT = `<script>${PRIVATE_AUDIENCE_BOOTSTRAP}</script>`;

/** The analytics notice is a regular generated page, not a new UI or consent wall. */
export function privacyPage(css: string, site: string | null): string {
  return plainPage({ css, site, path: sitePath('privacy.html'), title: `Privacy · ${SITE_NAME}`,
    description: 'How Strudelify counts its audience without cookies or personal profiles.',
    body: `<h1>Privacy</h1>
      <p>Current audience measurement uses self-hosted Umami to estimate daily visitors and count page views at site level. It sends only the approved site identity, hostname and a constant root path, not the page you opened. Analytics do not use cookies, browser-stored visitor IDs, accounts, cross-site identifiers or recordings. Do Not Track, Global Privacy Control and the opt-out below prevent the script from loading and are checked again before sends.</p>
      <fieldset><legend>Audience measurement preference</legend><label for="audience-optout"><input id="audience-optout" type="checkbox" aria-describedby="audience-optout-help audience-optout-status"> Disable audience measurement in this browser for this site</label><p id="audience-optout-help">This quiet control affects future analytics, not the player. Only when you choose to opt out, we save the non-identifying preference <code>umami.disabled=1</code> in local storage. Clearing it removes that preference; it does not grant consent to expanded tracking. The preference is specific to this site's origin, not other browsers or the alternative domain.</p><p id="audience-optout-status" role="status" aria-live="polite">JavaScript is needed to save this browser preference. With JavaScript disabled, the analytics script does not run.</p></fieldset>
      <p>The server briefly processes the connection's IP address and browser User-Agent to make a site-specific pseudonymous estimate that changes at midnight UTC. Analytics records do not store those original values. Shared networks can merge visitors; changing networks or browsers can count someone again. Cookieless does not mean anonymous.</p>
      <p>The currently deployed daily audience policy makes individual records eligible for deletion after seven days, with daily cleanup normally removing them within eight days; outages can delay cleanup. Daily aggregate reports can be retained longer. A shorter raw-data policy and aggregate-only feature counters are being prepared, not promised as already active.</p>
      <p>Richer feature, playback-clock and coarse foreground-time measurement is staged off pending separate privacy and backend acceptance gates. Referrer/acquisition attribution, campaign values and monthly recognition are also disabled. No month-long feature history is being introduced. Any future monthly-return estimate needs its own decision and minimal recognition state, separate from feature events; it cannot reconstruct previous visitor links. Reports must record the real activation dates before a new measurement starts.</p>
      <p>Search text, edited code, clipboard contents, keystrokes, raw URL queries/fragments, error messages/stacks, exact screen sizes, fingerprints beyond the existing daily estimate and precise locations are not sent as analytics. Preparing a richer mode is not a claim that it is legally exempt in every country. Future feature totals would describe actions and advancing playback clocks, not prove attention or listening.</p>
      <p>Earlier Cloudflare visit/page-view totals and daily Umami audience counts remain historical data under their original definitions, not backfilled monthly visitors or usage funnels. The collector uses our Cloudflare connection; ordinary network delivery and security processing still apply. Contact the owner for privacy questions or objections, including questions about retained data.</p>
      <p>Artwork and playback providers are separate from audience measurement and are listed in the footer. Contact the site owner through <a href="https://arthurenard.me/">arthurenard.me</a> for privacy questions.</p>` });
}

/** The frame of a plain page: only the cookieless analytics script is allowed to execute. */
function plainPage(p: { css: string; site: string | null; path: string; title: string; description: string; data?: unknown; body: string }): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src https://metrics.arthurenard.me ${ANALYTICS_CSP_HASH}; connect-src https://metrics.arthurenard.me; object-src 'none'; base-uri 'self'; form-action 'self'" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>${esc(p.title)}</title>
    <meta name="color-scheme" content="dark" />
    <meta name="theme-color" content="#0a0c10" />
    ${icons()}
    <link rel="stylesheet" href="${esc(p.css)}" />
    ${metaTags({ site: p.site, path: p.path, title: p.title, description: p.description, type: 'website' })}
    ${p.site && p.data ? jsonLd(p.data) : ''}
    ${ANALYTICS_SCRIPT}
  </head>
  <body>
    <header class="top">
      <a class="brand" href="${sitePath()}" aria-label="${SITE_NAME} home">
        <svg class="brand-mark" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="currentColor" opacity=".12"/><path d="M18 44V22l9 6v16zM29 44V16l9 6v22zM40 44V26l9 6v12z" fill="currentColor"/></svg>
        <span class="brand-name">${SITE_NAME}</span>
      </a>
      <form class="plain-search" action="${sitePath()}" method="get" role="search"><input name="q" type="search" aria-label="Search songs and artists" placeholder="Search a song or artist" /></form>
    </header>
    <main id="main" class="main plain">
${p.body}
    </main>
    <footer class="foot"><div class="foot-inner"><span class="foot-brand">${SITE_NAME}</span><span class="foot-links"><a href="${sitePath()}">Home</a> · <a href="${sitePath('artists/')}">All artists</a> · <a href="${sitePath('privacy.html')}">Privacy</a> · Player: <a href="https://strudel.cc" rel="noopener">Strudel</a> (AGPL-3.0)</span></div></footer>
  </body>
</html>
`;
}

const letterNav = (current?: string) => `<nav class="letters" aria-label="Artists by letter">${LETTERS.map((l) => (l === current ? `<span aria-current="page">${letterLabel(l)}</span>` : `<a href="${sitePath(`artists/${l}/`)}">${letterLabel(l)}</a>`)).join('')}</nav>`;
const count = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** An artist's page: every song of the artist in the catalogue, as the landing page's cards. */
export function artistPage(g: ArtistGroup & { slug: string }, css: string, site: string | null, covers?: Covers | null): string {
  const path = sitePath(`artist/${g.slug}/`);
  const songs = g.entries.length;
  return plainPage({
    css, site, path,
    title: `${g.name}: ${count(songs, 'song')} as Strudel code · ${SITE_NAME}`,
    description: `Play ${count(songs, 'song')} by ${g.name} as Strudel live-coding code: instrumental loops and full arrangements to edit and open in strudel.cc.`,
    data: site && { '@context': 'https://schema.org', '@graph': [
      { '@type': 'MusicGroup', name: g.name, url: `${site}${path}`, track: g.entries.slice(0, 50).map((e) => ({ '@type': 'MusicRecording', name: e.title, url: `${site}${songPath(e.id)}` })) },
      crumbs(site, [['Home', sitePath()], ['Artists', sitePath('artists/')], [g.name, path]]),
    ] },
    body: `      <section class="plain-page">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="${sitePath()}">Home</a> › <a href="${sitePath('artists/')}">Artists</a> › <span aria-current="page">${esc(g.name)}</span></nav>
        <h1>${esc(g.name)}</h1>
        <p class="lede">${count(songs, 'song')} to play as Strudel live-coding code. Open one to hear its loop, edit it, or take it to strudel.cc.</p>
        <div class="examples">${songCards(g.entries, covers)}</div>
      </section>`,
  });
}

/** An A–Z page of artists (`letter`), or the index of letters with the artists who have the most songs (none). */
export function artistsPage(all: (ArtistGroup & { slug: string })[], css: string, site: string | null, letter?: string): string {
  const listed = letter ? all.filter((g) => letterOf(g.name) === letter) : [...all].sort((a, b) => b.entries.length - a.entries.length).slice(0, 60);
  const path = sitePath(letter ? `artists/${letter}/` : 'artists/');
  const heading = letter ? `Artists: ${letterLabel(letter)}` : 'Artists';
  const songs = all.reduce((n, g) => n + g.entries.length, 0);
  return plainPage({
    css, site, path,
    title: `${heading} · ${SITE_NAME}`,
    description: letter ? `Artists under ${letterLabel(letter)} whose songs play as Strudel live-coding code on ${SITE_NAME}.`
      : `${count(all.length, 'artist')} and ${count(songs, 'song')} to play as Strudel live-coding code, A to Z.`,
    data: site && crumbs(site, letter ? [['Home', sitePath()], ['Artists', sitePath('artists/')], [letterLabel(letter), path]] : [['Home', sitePath()], ['Artists', path]]),
    body: `      <section class="plain-page">
        <nav class="crumbs" aria-label="Breadcrumb"><a href="${sitePath()}">Home</a> › ${letter ? `<a href="${sitePath('artists/')}">Artists</a> › <span aria-current="page">${letterLabel(letter)}</span>` : '<span aria-current="page">Artists</span>'}</nav>
        <h1>${esc(heading)}</h1>
        <p class="lede">${letter ? count(listed.length, 'artist') : `${count(all.length, 'artist')}, ${count(songs, 'song')}. The artists with the most songs:`}</p>
        ${letterNav(letter)}
        <ul class="artist-list">${listed.map((g) => `<li><a href="${sitePath(`artist/${g.slug}/`)}">${esc(g.name)}</a> <span class="n">${g.entries.length}</span></li>`).join('')}</ul>
      </section>`,
  });
}

// ---------- sitemap ----------

/** The sitemap: the home page, the artist index and pages, and every song page (paths under the site's base). */
export function sitemap(site: string, paths: readonly string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>${esc(site + p)}</loc></url>`).join('\n')}\n</urlset>\n`;
}
/**
 * robots.txt, which crawlers only read at the root of a host: under a base path it is a copy for the host's own
 * robots.txt, whose Sitemap line must name this sitemap (see LAUNCH.md).
 */
export const robots = (site: string | null) => `User-agent: *\nAllow: /\n${site ? `Sitemap: ${site}${sitePath('sitemap.xml')}\n` : ''}`;

