#!/usr/bin/env node
/** Isolated browser acceptance. All requests intercepted; no live collector or site writes.
 * NATIVE_SCRIPT must point to the unchanged deployed native Umami script.
 * CHROME_PATH selects an already installed Chromium. Never publishes build fixtures.
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'packages/web/dist');
const native = fs.readFileSync(process.env.NATIVE_SCRIPT);
const results = [];
const routeHandlers = new WeakMap();
const shippedMode = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8').match(/var rich=(false|true);/)?.[1];
assert.ok(shippedMode, 'generated HTML must declare its actual rich mode');
const shippedRich = shippedMode === 'true';
const legacyOffFixture = process.env.EXERCISE_LEGACY_OFF === '1';
const richMode = legacyOffFixture ? false : shippedRich;
const networkFailure = process.env.ANALYTICS_NETWORK_FAILURE === '1';
let htmlSubstitutions = 0;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.flac': 'audio/flac', '.mid': 'audio/midi' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(host, signal, scenario) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.setDefaultTimeout(12000); page.setDefaultNavigationTimeout(20000);
  const sends = [], scripts = [], errors = [];
  await page.setViewport({ width: 1440, height: 900 });
  if (signal) await page.evaluateOnNewDocument(kind => {
    if (kind === 'gpc') Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
    else Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: kind === 'dnt-yes' ? 'yes' : '1' });
  }, signal);
  await page.evaluateOnNewDocument(() => {
    window.__policyViolations = [];
    document.addEventListener('securitypolicyviolation', e => window.__policyViolations.push(e.effectiveDirective));
  });
  page.on('pageerror', error => errors.push(String(error)));
  await page.setRequestInterception(true);
  const handleRequest = async req => {
    try {
      const url = new URL(req.url());
      if (['data:', 'blob:'].includes(url.protocol)) return req.continue();
      if (url.hostname === 'metrics.arthurenard.me') {
        if (url.pathname === '/script.js') { scripts.push(req.headers()); return req.respond({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: native }); }
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
        assert.equal(url.pathname, '/api/send');
        sends.push({ headers: req.headers(), body: JSON.parse(req.postData()) });
        if (networkFailure) return req.abort(); // analytics failure must not affect the application
        return req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }); // test-only sink
      }
      // Read-only runtime sample-bank metadata is necessary for the unmodified REPL to initialize.
      if (url.hostname === 'raw.githubusercontent.com' && url.pathname.endsWith('.json')) return req.continue();
      if (url.hostname !== host) return req.abort();
      let file = path.resolve(DIST, '.' + decodeURIComponent(url.pathname));
      if (!file.startsWith(DIST + '/') && file !== DIST) return req.abort();
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!fs.existsSync(file) && fs.existsSync(file + '.html')) file += '.html'; // Pages clean-HTML alias
      if (!fs.existsSync(file)) return req.respond({ status: 404, body: '' });
      return req.respond({ status: 200, contentType: mime[path.extname(file)] || 'application/octet-stream', headers: { 'referrer-policy': 'no-referrer' }, body: (() => {
        const bytes = fs.readFileSync(file);
        if (!legacyOffFixture || path.extname(file) !== '.html') return bytes;
        const html = bytes.toString();
        const body = html.match(/<script>((?:(?!<\/script>)[\s\S])*var rich=(?:false|true);[\s\S]*?)<\/script>/)?.[1];
        if (!body) return bytes;
        const changed = body.replace(/var rich=(?:false|true);/, 'var rich=false;');
        htmlSubstitutions++;
        const hash = x => createHash('sha256').update(x).digest('base64');
        return html.replace(body, changed).replaceAll(hash(body), hash(changed));
      })() });
    } catch (error) { errors.push(String(error)); if (!req.isInterceptResolutionHandled()) await req.abort(); }
  };
  page.on('request', handleRequest); routeHandlers.set(page, handleRequest);
  try {
    await scenario(page, sends, scripts, errors);
    for (const send of sends) {
      assert.ok(!send.headers.cookie); assert.ok(!send.headers.referer);
      const p = send.body.payload;
      assert.equal(send.body.type, 'event');
      assert.equal(p.website, 'aaf010d4-f2b0-4554-83b2-942e0f12db5d'); assert.equal(p.hostname, host);
      assert.ok(['/', '/song/', '/artist/', '/artists/', '/privacy.html', '/404.html'].includes(p.url));
      assert.ok(Object.keys(p).every(k => ['website', 'hostname', 'url', 'referrer', 'name', 'data'].includes(k)));
      assert.ok(!JSON.stringify(send).includes('PRIVATE_CANARY'));
    }
    for (const script of scripts) { assert.ok(!script.cookie); assert.ok(!script.referer); }
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__policyViolations), []);
    const storage = await page.evaluate(() => ({ cookies: document.cookie, local: Object.keys(localStorage), session: Object.keys(sessionStorage) }));
    assert.equal(storage.cookies, ''); assert.ok(!storage.local.concat(storage.session).some(k => /umami|audience|metrics/i.test(k)));
    results.push({ host, signal, passed: true, scriptRequests: scripts.length, eventNames: sends.map(s => s.body.payload.name ?? 'pageview'), sends: sends.map(s => s.body), storage });
  } catch (error) { results.push({ host, signal, passed: false, error: String(error), errors, scriptRequests: scripts.length, debug: await page.evaluate(() => ({ path: location.pathname, status: document.getElementById('status')?.textContent, banner: document.querySelector('.banner')?.textContent, editor: !!document.getElementById('editor')?.editor, text: document.body.innerText.slice(-1800), script: document.getElementById('private-audience')?.outerHTML, policy: window.__policyViolations })), sends: sends.map(s => s.body) }); throw error; }
  finally { await context.close(); fs.writeFileSync(process.env.ANALYTICS_PROOF || path.join(ROOT, '../browser-proof.json'), JSON.stringify({ fixtureOnly: true, externalAnalyticsRequestsBlocked: true, sampleMetadataReadOnly: true, shippedRich, legacyOffFixture, effectiveRich: richMode, networkFailure, htmlSubstitutions, nativeSha256: createHash('sha256').update(native).digest('hex'), results }, null, 2) + '\n'); }
}
try {
  for (const [host, signal] of [['strudelify.arthurenard.me', 'gpc'], ['strudelify.arthurenard.me', 'dnt'], ['strudelify.arthurenard.me', 'dnt-yes'], ['preview.strudelify.pages.dev', null]]) {
    await fixture(host, signal, async (page, sends, scripts) => {
      await page.goto('https://' + host + '/?q=PRIVATE_CANARY', { waitUntil: 'domcontentloaded' });
      await sleep(700); assert.equal(scripts.length, 0); assert.equal(sends.length, 0);
    });
  }
  for (const host of ['strudelify.arthurenard.me', 'strudelify.pages.dev']) {
    await fixture(host, null, async (page, sends, scripts) => {
      await page.goto('https://' + host + '/?utm_campaign=github&token=PRIVATE_CANARY#PRIVATE_CANARY', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!window.umami);
      await page.waitForFunction(() => document.querySelector('#examples .ex'));
      await page.click('#q'); await page.type('#q', 'beatles'); await sleep(700);
      await page.waitForFunction(() => document.querySelector('#results .opt'));
      await page.click('#results .opt');
      await page.waitForFunction(() => !!document.getElementById('editor')?.editor?.code && !document.getElementById('song').classList.contains('loading'), { timeout: 60000 });
      // Existing editor/transport with a deterministic oscillator avoids external sample dependencies.
      await page.evaluate(() => {
        window.__downloadBlobs = new Map(); const original = URL.createObjectURL;
        URL.createObjectURL = function(blob) { const url = original.call(URL, blob); window.__downloadBlobs.set(url, blob); return url; };
        document.getElementById('editor').editor.setCode("note('c3 e3 g3').s('sine') /* PRIVATE_CANARY */");
      });
      await page.click('#play');
      await page.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Pause');
      const start = await page.evaluate(() => getAudioContext().currentTime);
      await sleep(2200);
      await page.keyboard.press('ArrowRight'); // seek must not count skipped bars
      await sleep(1100);
      const cover = await page.browserContext().newPage(); await cover.bringToFront();
      const backgroundStart = await page.evaluate(() => ({ clock: getAudioContext().currentTime, visibility: document.visibilityState }));
      await sleep(2200);
      const backgroundEnd = await page.evaluate(() => ({ clock: getAudioContext().currentTime, visibility: document.visibilityState }));
      assert.equal(backgroundEnd.visibility, 'hidden'); assert.ok(backgroundEnd.clock - backgroundStart.clock > 1.5, 'actual audio clock advances in background');
      await cover.close(); await page.bringToFront();
      await page.click('#play');
      await page.waitForFunction(() => document.getElementById('play').getAttribute('aria-label') === 'Play');
      const end = await page.evaluate(() => getAudioContext().currentTime);
      await sleep(1500);
      const paused = await page.evaluate(() => getAudioContext().currentTime);
      assert.ok(Math.abs(end - paused) < .1, 'pause freezes the actual audio clock');
      await page.evaluate(() => window.strudelifyMetrics?.flush()); await sleep(500);
      if (!richMode) {
        assert.ok(sends.length >= 1); assert.ok(sends.every(s => !s.body.payload.name && s.body.payload.url === '/'));
        const before = sends.length;
        await page.evaluate(() => { window.umami.track('play', { song_id: 'the-beatles--eleanor-rigby' }); window.umami.identify('PRIVATE_CANARY'); });
        await sleep(200); assert.equal(sends.length, before);
        return;
      }
      const seconds = sends.filter(s => s.body.payload.name === 'playback_time').reduce((sum, s) => sum + s.body.payload.data.seconds, 0);
      assert.ok(seconds >= 2 && seconds <= Math.ceil(end - start), 'clock seconds do not include seek or pause');
      assert.equal(sends.filter(s => s.body.payload.name === 'play').length, 1);
      assert.equal(sends.filter(s => s.body.payload.name === 'pause').length, 1);
      await page.click('#download');
      const download = await page.evaluate(async () => ({ name: document.getElementById('download').download, code: await window.__downloadBlobs.get(document.getElementById('download').href).text() }));
      assert.ok(download.name.endsWith('.strudel.js')); assert.ok(download.code.includes('PRIVATE_CANARY'));
      // Clipboard permission is scoped to this isolated context; only code-copy button action is measured.
      await page.browserContext().overridePermissions('https://' + host, ['clipboard-write', 'clipboard-read', 'clipboard-sanitized-write']);
      await page.bringToFront(); await page.click('#copy'); await sleep(300);
      assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes('PRIVATE_CANARY'));
      await page.evaluate(() => { const link = document.getElementById('open'); link.target = '_self'; link.addEventListener('click', e => e.preventDefault(), { once: true }); link.click(); });
      await page.evaluate(() => window.strudelifyMetrics?.flush()); await sleep(500);
      const names = sends.map(s => s.body.payload.name);
      for (const name of ['browse_used', 'search_used', 'song_opened', 'load_ready', 'play', 'pause', 'playback_time', 'export_code', 'copy_code', 'share_code']) assert.ok(names.includes(name), name + ' missing');
      const before = sends.length;
      await page.evaluate(() => { window.umami.identify('PRIVATE_CANARY', { name: 'PRIVATE_CANARY' }); window.umami.track('arbitrary', { data: 'PRIVATE_CANARY' }); window.umami.track('play', { song_id: 'PRIVATE_CANARY' }); });
      await sleep(200); assert.equal(sends.length, before);
      // Live privacy change is checked on the native send path, not only when loading.
      await page.evaluate(() => { Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }); window.umami.track(); window.strudelifyMetrics.flush(); });
      await sleep(200); assert.equal(sends.length, before);
      assert.equal(scripts.length, 1);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    });
  }
  await fixture('strudelify.arthurenard.me', null, async (page, sends, scripts) => {
    const url = 'https://strudelify.arthurenard.me/privacy.html';
    await page.goto(url, { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => !!window.umami); await sleep(200);
    const second = await page.browserContext().newPage();
    await second.setRequestInterception(true);
    second.on('request', routeHandlers.get(page));
    await second.goto(url, { waitUntil: 'domcontentloaded' }); await second.waitForFunction(() => !!window.umami); await sleep(200);
    await page.bringToFront(); await page.click('#audience-optout');
    await second.waitForFunction(() => document.getElementById('audience-optout').checked, { polling: 100, timeout: 10000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('umami.disabled')), '1');
    const before = sends.length, beforeScripts = scripts.length;
    await page.evaluate(() => { window.umami.track(); window.strudelifyMetrics?.flush(); });
    await second.evaluate(() => { window.umami.track(); window.strudelifyMetrics?.flush(); });
    await sleep(200); assert.equal(sends.length, before);
    await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(200);
    assert.equal(scripts.length, beforeScripts); assert.equal(sends.length, before);
    assert.equal(await page.evaluate(() => typeof window.umami), 'undefined');
    await page.click('#audience-optout'); // explicit removal, not consent or a collection event
    assert.equal(await page.evaluate(() => localStorage.getItem('umami.disabled')), null);
    await second.waitForFunction(() => !document.getElementById('audience-optout').checked, { polling: 100, timeout: 10000 });
    assert.equal(sends.length, before);
    await second.close();
  });
  await fixture('strudelify.arthurenard.me', null, async (page, sends, scripts) => {
    await page.evaluateOnNewDocument(() => { Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Blocked', 'SecurityError'); } }); });
    await page.goto('https://strudelify.arthurenard.me/privacy.html', { waitUntil: 'domcontentloaded' }); await sleep(200);
    assert.equal(sends.length, 0); assert.equal(scripts.length, 0);
    assert.ok(await page.evaluate(() => document.getElementById('audience-optout-status').textContent.includes('storage is blocked')));
    await page.click('#audience-optout'); assert.equal(sends.length, 0);
    // Restore only this fixture's accessor for the generic storage inspection below.
    await page.evaluate(() => Object.defineProperty(window, 'localStorage', { value: {} }));
  });
  for (const pathName of ['/artist/the-beatles/', '/artists', '/privacy']) {
    await fixture('strudelify.arthurenard.me', null, async (page, sends, scripts) => {
      await page.goto('https://strudelify.arthurenard.me' + pathName + '?private=PRIVATE_CANARY', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!window.umami); await page.evaluate(() => window.strudelifyMetrics?.flush()); await sleep(200);
      assert.equal(scripts.length, 1); assert.ok(sends.length >= 1);
      const category = pathName.startsWith('/artist/') ? '/artist/' : pathName === '/artists' ? '/artists/' : '/privacy.html';
      assert.ok(sends.every(s => s.body.payload.url === (richMode ? category : '/')));
    });
  }
  if (!legacyOffFixture) assert.equal(htmlSubstitutions, 0, 'actual shipped HTML must not be rewritten');
  console.log(JSON.stringify({ passed: results.length, shippedRich, legacyOffFixture, networkFailure, htmlSubstitutions, nativeSha256: createHash('sha256').update(native).digest('hex') }));
} finally { await browser.close(); }
