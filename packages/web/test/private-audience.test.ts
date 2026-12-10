import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { PRIVATE_AUDIENCE_BOOTSTRAP, ANALYTICS_CSP_HASH, ANALYTICS_SCRIPT, compact, privacyPage } from '../src/prerender.js';
import { durationBucket, resultBucket } from '../src/audience.js';

const website = 'aaf010d4-f2b0-4554-83b2-942e0f12db5d';
const id = 'the-beatles--hey-jude';
function run(host = 'strudelify.arthurenard.me', navigator: Record<string, any> = {}, window: Record<string, any> = {}, path = '/', referrer = '', rich?: boolean) {
  const scripts: Record<string, any>[] = [], sends: any[] = [], listeners: Record<string, Function[]> = {}, timers = new Map<number, Function>();
  let now = 0;
  const control = { checked: false, addEventListener: (name: string, fn: Function) => (listeners['control:' + name] ??= []).push(fn) };
  const status = { textContent: '' };
  const document = {
    readyState: 'complete',
    referrer, visibilityState: 'visible',
    getElementById: (id: string) => id === 'audience-optout' ? control : id === 'audience-optout-status' ? status : scripts.find(s => s.id === id),
    createElement: () => ({ attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } }),
    head: { appendChild: (script: Record<string, any>) => scripts.push(script) },
    addEventListener: (name: string, fn: Function) => (listeners[name] ??= []).push(fn),
  };
  window.addEventListener = document.addEventListener;
  window.localStorage ??= { getItem: () => null };
  const ctx = { location: { hostname: host, pathname: path, search: '?utm_campaign=github&email=PRIVATE' }, navigator, window, document, URL, URLSearchParams,
    performance: { now: () => now }, setInterval: (fn: Function, ms: number) => timers.set(ms, fn) };
  runInNewContext(rich === undefined ? PRIVATE_AUDIENCE_BOOTSTRAP : PRIVATE_AUDIENCE_BOOTSTRAP.replace(/var rich=(?:false|true);/, `var rich=${rich};`), ctx);
  const beforeSend = window.privateAudienceBeforeSend;
  window.umami = { track: (name: string, data: any) => { const out = beforeSend('event', { website, name, data }); if (out) sends.push(JSON.parse(JSON.stringify(out))); } };
  const metrics = window.strudelifyMetrics;
  if (metrics) { metrics.catalogue([id, 'queen--bohemian-rhapsody']); metrics.flush(); sends.length = 0; }
  return { ctx, scripts, navigator, window, document, sends, metrics, beforeSend, control, status,
    advance(ms: number) { now += ms; }, sample() { timers.get(5000)?.(); },
    fire(name: string, event: any = { isTrusted: true }) { for (const fn of listeners[name] ?? []) fn(event); } };
}

describe('bounded native audience configuration', () => {
  it('preserves explicit legacy-OFF fixture root pageviews and rejects richer events', () => {
    const r = run(undefined, {}, {}, '/song/private-slug/', '', false);
    expect(r.metrics).toBeUndefined();
    expect(r.beforeSend('event', { website, id: undefined }).url).toBe('/');
    expect(r.beforeSend('event', { website, name: 'play', data: { song_id: id } })).toBe(false);
  });
  it('ships production-ON without fixture substitution and still requires catalogue IDs', () => {
    expect(PRIVATE_AUDIENCE_BOOTSTRAP).toContain('var rich=true;');
    const r = run(); expect(r.metrics).toBeDefined();
    expect(r.beforeSend('event', { website, name: 'play', data: { song_id: id } }).data).toEqual({ song_id: id });
    expect(r.beforeSend('event', { website, name: 'play', data: { song_id: 'private-user-id' } })).toBe(false);
    expect(r.status.textContent).toContain('does not supply consent to other tracking');
    expect(r.status.textContent).not.toContain('richer measurement remains disabled');
    expect(run(undefined, {}, {}, '/', '', false).status.textContent).toContain('richer measurement remains disabled');
  });
  it.each([
    ['/privacy', '/privacy.html'], ['/privacy/', '/privacy.html'], ['/privacy.html', '/privacy.html'],
    ['/artists', '/artists/'], ['/artists/', '/artists/'], ['/artists/index.html', '/artists/'],
    ['/artists/a', '/artists/'], ['/artists/a/', '/artists/'], ['/artists/a/index.html', '/artists/'],
    ['/artists/0-9', '/artists/'], ['/artists/other/', '/artists/'],
    ['/artist/the-beatles', '/artist/'], ['/song/private-slug', '/song/'], ['/arbitrary/private-slug', '/404.html'],
  ])('only emits a fixed category for route alias %s', (path, category) => {
    const r = run(undefined, {}, {}, path, 'https://private.invalid/?secret=PRIVATE');
    expect(r.beforeSend('event', { website, url: '/PRIVATE?secret=PRIVATE', referrer: 'PRIVATE' })).toEqual({ website, hostname: 'strudelify.arthurenard.me', url: category, referrer: '' });
  });
  it('honors native preference before loading and fails closed if preference storage is blocked', () => {
    expect(run(undefined, {}, { localStorage: { getItem: () => '1' } }).scripts).toHaveLength(0);
    expect(run(undefined, {}, { localStorage: { getItem: () => { throw new Error('blocked'); } } }).scripts).toHaveLength(0);
  });
  it('loads one native script with omitted credentials, referrer and disabled optional collectors', () => {
    const r = run();
    expect(r.scripts).toHaveLength(1);
    expect(r.scripts[0]).toMatchObject({ src: 'https://metrics.arthurenard.me/script.js', crossOrigin: 'anonymous', referrerPolicy: 'no-referrer' });
    expect(r.scripts[0].attrs).toMatchObject({ 'data-fetch-credentials': 'omit', 'data-performance': 'false', 'data-errors': 'false', 'data-before-send': 'privateAudienceBeforeSend' });
    runInNewContext(PRIVATE_AUDIENCE_BOOTSTRAP, r.ctx);
    expect(r.scripts).toHaveLength(1);
  });
  it('makes zero analytics requests on local/preview/unlisted hosts and under initial DNT/GPC', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'branch.strudelify.pages.dev', 'evil.invalid', 'strudelify.arthurenard.me.evil.invalid']) {
      expect(run(host).scripts).toHaveLength(0);
    }
    expect(run('strudelify.pages.dev').scripts).toHaveLength(1);
    for (const nav of [{ globalPrivacyControl: true }, { doNotTrack: '1' }, { doNotTrack: 'yes' }]) expect(run(undefined, nav).scripts).toHaveLength(0);
    expect(run(undefined, {}, { doNotTrack: 'yes' }).scripts).toHaveLength(0);
  });
  it('accepts native id:undefined pageviews, fixes website/host, strips all other fields and limits paths', () => {
    const r = run(undefined, {}, {}, '/song/arbitrary-private-slug/', 'https://news.example.org/private?email=PRIVATE#secret');
    expect(JSON.parse(JSON.stringify(r.beforeSend('event', { website, id: undefined, url: '/private?token=PRIVATE', title: 'PRIVATE', screen: '123x456', language: 'xx', data: { email: 'PRIVATE' }, timestamp: 1 })))).toEqual({ website, hostname: 'strudelify.arthurenard.me', url: '/song/', referrer: '' });
    expect(r.beforeSend('event', { website: 'other' })).toBe(false);
    for (const id of ['person', '', null, 123]) expect(r.beforeSend('event', { website, id })).toBe(false);
    for (const type of ['identify', 'error', 'performance', 'record']) expect(r.beforeSend(type, { website })).toBe(false);
  });
  it('only accepts event-specific exact fields, public catalogue membership, enums and bounded numeric units', () => {
    const r = run();
    for (const [name, data] of [ ['arbitrary', {}], ['play', { song_id: 'private-user-id' }], ['play', { song_id: id, email: 'PRIVATE' }], ['load_error', { stage: 'stacktrace' }], ['playback_time', { song_id: id, seconds: 61 }], ['playback_time', { song_id: id, seconds: 1.5 }], ['engaged_time', { seconds: 6 }], ['entry', { page_kind: 'home', campaign: 'arbitrary-string' }] ]) {
      expect(r.beforeSend('event', { website, name, data })).toBe(false);
    }
    expect(r.beforeSend('event', { website, name: 'play', data: { song_id: id } }).data).toEqual({ song_id: id });
    expect(r.beforeSend('event', { website, name: '__proto__', data: {} })).toBe(false);
  });
  it('uses clock advancement, not wall time, seek position or foreground state; pause is not counted', () => {
    const r = run(); let audio = 0, running = true;
    r.metrics.song(id); r.metrics.clock(() => running ? audio : null);
    r.advance(5000); audio = 5; r.sample();
    r.advance(20000); r.sample(); // frozen audio clock contributes zero
    r.metrics.checkpoint(); // seeking changes playhead only, never audio time
    r.document.visibilityState = 'hidden'; r.fire('visibilitychange');
    r.advance(5000); audio = 10; r.sample(); // background clock advances
    r.metrics.checkpoint(); running = false; r.metrics.rebase();
    r.advance(20000); audio = 30; r.sample(); r.metrics.flush();
    const seconds = r.sends.filter(s => s.name === 'playback_time').reduce((sum, s) => sum + s.data.seconds, 0);
    expect(seconds).toBe(10);
    r.metrics.flush();
    expect(r.sends.filter(s => s.name === 'playback_time').reduce((sum, s) => sum + s.data.seconds, 0)).toBe(10);
  });
  it('rebases on refreshed transport, excludes evaluation time, preserves repeated actions and old-song duration', () => {
    const r = run(); let audio = 0, playing = true;
    r.metrics.song(id); r.metrics.clock(() => playing ? audio : null);
    audio = 3; r.metrics.checkpoint(); playing = false; r.metrics.rebase();
    audio = 20; r.sample(); playing = true; r.metrics.rebase();
    audio = 22; r.metrics.checkpoint();
    for (const name of ['play', 'pause', 'play', 'stop']) r.metrics.transport(name);
    r.metrics.song('queen--bohemian-rhapsody'); r.metrics.flush();
    expect(r.sends.filter(s => s.name === 'play')).toHaveLength(2);
    expect(r.sends.find(s => s.name === 'playback_time').data).toEqual({ song_id: id, seconds: 5 });
    expect(r.sends.find(s => s.name === 'track_change').data.song_id).toBe('queen--bohemian-rhapsody');
  });
  it('counts engaged time only when visible and recently interacted, rounded down to five-second units', () => {
    const r = run(); r.advance(10000); r.sample(); r.metrics.flush();
    expect(r.sends).toHaveLength(0);
    r.fire('pointerdown'); r.advance(12000); r.sample(); r.metrics.flush();
    r.document.visibilityState = 'hidden'; r.fire('visibilitychange'); r.advance(60000); r.sample();
    r.document.visibilityState = 'visible'; r.fire('visibilitychange'); r.advance(10000); r.sample(); r.metrics.flush();
    expect(r.sends.filter(s => s.name === 'engaged_time').map(s => s.data.seconds)).toEqual([10]);
  });
  it('drops queued data and stops all subsequent sends if privacy signal or host changes', () => {
    for (const signal of ['gpc', 'dnt', 'host']) {
      const r = run(); r.metrics.event('play', { song_id: id });
      if (signal === 'gpc') r.navigator.globalPrivacyControl = true;
      if (signal === 'dnt') r.navigator.doNotTrack = '1';
      if (signal === 'host') r.ctx.location.hostname = 'preview.strudelify.pages.dev';
      r.fire('pagehide');
      expect(r.sends).toHaveLength(0);
      expect(r.beforeSend('event', { website })).toBe(false);
    }
  });
  it('bounds bursts to 24 native calls and does not send until cadence/lifecycle flush', () => {
    const r = run(); for (let i = 0; i < 1000; i++) r.metrics.transport('play');
    expect(r.sends).toHaveLength(0); // no active song; now set a validated one
    r.metrics.song(id); for (let i = 0; i < 1000; i++) r.metrics.transport('play');
    expect(r.sends).toHaveLength(0); r.fire('pagehide');
    expect(r.sends).toHaveLength(24);
  });

  for (const boundary of ['checkbox', 'storage', 'storage-clear', 'beforeSend', 'sample', 'event']) {
    it(`forgets queued history and disabled time across ${boundary}, even between samples`, () => {
      const storage = new Map<string, string>();
      const localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) };
      const r = run(undefined, {}, { localStorage }); let audio = 0;
      r.metrics.song(id); r.metrics.clock(() => audio);
      r.fire('pointerdown'); r.advance(6000); audio = 6; r.sample();
      r.metrics.transport('play'); // queued events and both duration accumulators must be discarded
      if (boundary === 'checkbox') { r.control.checked = true; r.fire('control:change'); }
      else {
        storage.set('umami.disabled', '1');
        if (boundary.startsWith('storage')) r.fire('storage', { key: boundary === 'storage-clear' ? null : 'umami.disabled' });
        else if (boundary === 'beforeSend') expect(r.beforeSend('event', { website })).toBe(false);
        else if (boundary === 'sample') r.sample();
        else r.metrics.transport('pause');
      }
      // No cadence sample between local/cross-tab off and on: the original privacy bug.
      r.advance(13000); audio = 19;

      if (boundary === 'checkbox') { r.control.checked = false; r.fire('control:change'); }
      else {
        storage.delete('umami.disabled');
        if (boundary.startsWith('storage')) r.fire('storage', { key: boundary === 'storage-clear' ? null : 'umami.disabled' });
        else expect(r.beforeSend('event', { website })).toEqual({ website, hostname: 'strudelify.arthurenard.me', url: '/', referrer: '' });
      }
      r.metrics.flush(); expect(r.sends).toEqual([]);
      r.advance(6000); audio = 25; r.metrics.flush();
      expect(r.sends).toEqual([{ website, hostname: 'strudelify.arthurenard.me', url: '/', referrer: '', name: 'playback_time', data: { song_id: id, seconds: 6 } }]);
      r.fire('pointerdown'); r.advance(6000); audio = 31; r.metrics.flush();
      expect(r.sends.filter(s => s.name === 'engaged_time').map(s => s.data.seconds)).toEqual([5]);
    });
  }
  for (const signal of ['gpc', 'dnt', 'blocked-storage']) {
    it(`drops history when beforeSend observes ${signal}, and needs a new foreground interaction`, () => {
      let blocked = false;
      const r = run(undefined, {}, { localStorage: { getItem() { if (blocked) throw new Error('blocked'); return null; } } });
      let audio = 0; r.metrics.song(id); r.metrics.clock(() => audio);
      r.fire('pointerdown'); r.advance(6000); audio = 6; r.sample();
      if (signal === 'gpc') r.navigator.globalPrivacyControl = true;
      else if (signal === 'dnt') r.navigator.doNotTrack = '1';
      else blocked = true;
      expect(r.beforeSend('event', { website })).toBe(false);
      r.advance(13000); audio = 19; r.fire('pointerdown');
      r.navigator.globalPrivacyControl = false; r.navigator.doNotTrack = '0'; blocked = false;
      expect(r.beforeSend('event', { website })).toBeTruthy(); r.metrics.flush(); expect(r.sends).toEqual([]);
      r.advance(6000); audio = 25; r.metrics.flush();
      expect(r.sends.map(s => [s.name, s.data.seconds])).toEqual([['playback_time', 6]]);
    });
  }
  it('has exact CSP bytes after compaction and truthful bounded measurement privacy copy', () => {
    const script = compact(ANALYTICS_SCRIPT).match(/^<script>([\s\S]*)<\/script>$/)![1];
    expect(script).toBe(PRIVATE_AUDIENCE_BOOTSTRAP);
    expect(ANALYTICS_CSP_HASH).toBe(`'sha256-${createHash('sha256').update(script).digest('base64')}'`);
    const page = privacyPage('/assets/style.css', 'https://strudelify.arthurenard.me');
    for (const phrase of ['seven days', 'daily counters', 'pseudonymous', 'prove attention', 'Global Privacy Control', 'audience-optout', 'page views, not distinct people']) expect(page).toContain(phrase);
    for (const phrase of ['staged off', 'pending separate', 'backend acceptance', 'monthly', 'being prepared']) expect(page).not.toContain(phrase);
    expect(page).not.toContain('35 days');
    expect(page.split(ANALYTICS_SCRIPT)).toHaveLength(2);
    expect(page).not.toContain('cloudflareinsights.com/beacon');
  });
  it('uses bounded search/load buckets', () => {
    expect([0, 1, 5, 6, 12, 13].map(resultBucket)).toEqual(['0', '1-5', '1-5', '6-12', '6-12', '13+']);
    expect([1, 1000, 3000, 10000].map(durationBucket)).toEqual(['lt1s', '1-3s', '3-10s', '10s+']);
  });
});
