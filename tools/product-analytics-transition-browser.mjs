#!/usr/bin/env node
/** Deterministic privacy transitions with unchanged native SDK and an isolated network sink.
 * Rich=true exists only in intercepted HTML, never source/generated output. No live sends.
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const root = path.resolve(import.meta.dirname, '..');
const dist = path.join(root, 'packages/web/dist');
const native = fs.readFileSync(process.env.NATIVE_SCRIPT);
const hash = x => createHash('sha256').update(x).digest('base64');
const website = 'aaf010d4-f2b0-4554-83b2-942e0f12db5d';
const id = JSON.parse(fs.readFileSync(path.join(dist, 'db/index.json')))[0].id;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'] });
const results = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  for (const boundary of ['checkbox', 'cross-tab', 'cross-tab-clear', 'beforeSend', 'gpc', 'dnt']) {
    const context = await browser.createBrowserContext();
    const sends = [], errors = [];
    async function open() {
      const page = await context.newPage();
      await page.evaluateOnNewDocument(() => {
        window.__testNow = 0; window.__testAudio = 0;
        Object.defineProperty(performance, 'now', { value: () => window.__testNow });
        const interval = window.setInterval;
        window.setInterval = (fn, ms, ...args) => ms === 5000 || ms === 30000 ? 0 : interval(fn, ms, ...args);
        window.__csp = [];
        document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.effectiveDirective));
      });
      page.on('pageerror', e => errors.push(String(e)));
      await page.setRequestInterception(true);
      page.on('request', async req => {
        const u = new URL(req.url());
        if (u.hostname === 'metrics.arthurenard.me') {
          const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };
          if (u.pathname === '/script.js') return req.respond({ status: 200, contentType: 'application/javascript', headers, body: native });
          if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers });
          assert.equal(u.pathname, '/api/send'); assert.ok(!req.headers().cookie); assert.ok(!req.headers().referer);
          sends.push(JSON.parse(req.postData()));
          return req.respond({ status: 200, contentType: 'application/json', headers, body: '{}' });
        }
        if (u.hostname !== 'strudelify.arthurenard.me') return req.abort();
        const file = path.resolve(dist, '.' + u.pathname);
        if (!file.startsWith(dist + '/') || !fs.existsSync(file) || !fs.statSync(file).isFile()) return req.respond({ status: 404, body: '' });
        let body = fs.readFileSync(file);
        if (file.endsWith('.html')) {
          const html = body.toString(), script = html.match(/<script>((?:(?!<\/script>)[\s\S])*var rich=false;[\s\S]*?)<\/script>/)?.[1];
          assert.ok(script); const changed = script.replace('var rich=false;', 'var rich=true;');
          body = html.replace(script, changed).replaceAll(hash(script), hash(changed));
        }
        return req.respond({ status: 200, contentType: file.endsWith('.html') ? 'text/html' : 'text/css', headers: { 'referrer-policy': 'no-referrer' }, body });
      });
      await page.goto('https://strudelify.arthurenard.me/privacy.html', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!window.umami && !!window.strudelifyMetrics);
      return page;
    }
    try {
      const page = await open();
      const controller = boundary.startsWith('cross-tab') ? await open() : page;
      await sleep(150); const before = sends.length;
      await page.bringToFront();
      await page.evaluate(id => {
        const m = window.strudelifyMetrics; m.catalogue([id]); m.song(id); m.clock(() => window.__testAudio);
      }, id);
      await page.mouse.click(2, 2); // trusted foreground interaction before opt-out
      await page.evaluate(() => { window.__testNow = 6000; window.__testAudio = 6; window.strudelifyMetrics.checkpoint(); window.strudelifyMetrics.transport('play'); });
      if (boundary === 'checkbox' || boundary.startsWith('cross-tab')) {
        await controller.evaluate(() => { const c = document.getElementById('audience-optout'); c.checked = true; c.dispatchEvent(new Event('change')); });
        await page.waitForFunction(() => document.getElementById('audience-optout').checked, { polling: 50 });
      } else {
        await page.evaluate(kind => {
          if (kind === 'gpc') Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: true });
          else if (kind === 'dnt') Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '1' });
          else localStorage.setItem('umami.disabled', '1');
          if (window.privateAudienceBeforeSend('event', { website: 'aaf010d4-f2b0-4554-83b2-942e0f12db5d' }) !== false) throw new Error('disabled hook accepted send');
        }, boundary);
      }
      // Advance both clocks while disabled, with NO sampling/flush to mask stale-state bugs.
      await page.evaluate(() => { window.__testNow = 19000; window.__testAudio = 19; });
      if (boundary === 'checkbox' || boundary.startsWith('cross-tab')) {
        await controller.evaluate(kind => {
          if (kind === 'cross-tab-clear') localStorage.clear();
          else { const c = document.getElementById('audience-optout'); c.checked = false; c.dispatchEvent(new Event('change')); }
        }, boundary);
        await page.waitForFunction(() => !document.getElementById('audience-optout').checked, { polling: 50 });
      } else {
        await page.evaluate(kind => {
          if (kind === 'gpc') Object.defineProperty(navigator, 'globalPrivacyControl', { configurable: true, value: false });
          else if (kind === 'dnt') Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '0' });
          else localStorage.removeItem('umami.disabled');
          window.privateAudienceBeforeSend('event', { website: 'aaf010d4-f2b0-4554-83b2-942e0f12db5d' });
        }, boundary);
      }
      await page.evaluate(() => window.strudelifyMetrics.flush()); await sleep(150);
      assert.equal(sends.length, before, boundary + ': no replay or opt-out/clear event');
      await page.evaluate(() => { window.__testNow = 25000; window.__testAudio = 25; window.strudelifyMetrics.flush(); }); await sleep(150);
      assert.equal(sends.length, before + 1);
      assert.deepEqual(sends.at(-1), { type: 'event', payload: { website, hostname: 'strudelify.arthurenard.me', url: '/privacy.html', referrer: '', name: 'playback_time', data: { song_id: id, seconds: 6 } } });
      // A real disabled flush/native call must send nothing, including queued allowed data.
      await page.evaluate(() => {
        const c = document.getElementById('audience-optout'); c.checked = true; c.dispatchEvent(new Event('change'));
        window.__testNow = 38000; window.__testAudio = 38;
        window.umami.track(); window.strudelifyMetrics.transport('play'); window.strudelifyMetrics.flush();
      }); await sleep(150); assert.equal(sends.length, before + 1);
      await page.evaluate(() => { const c = document.getElementById('audience-optout'); c.checked = false; c.dispatchEvent(new Event('change')); window.strudelifyMetrics.flush(); });
      await sleep(150); assert.equal(sends.length, before + 1);
      assert.deepEqual(await page.evaluate(() => window.__csp), []); assert.deepEqual(errors, []);
      results.push({ boundary, passed: true, elapsedDisabledSeconds: 13, futurePlaybackSeconds: 6, sends });
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  const proof = { fixtureOnly: true, liveAnalyticsRequests: 0, nativeSHA256: createHash('sha256').update(native).digest('hex'), results };
  fs.writeFileSync(process.env.ANALYTICS_TRANSITION_PROOF || path.join(root, '../privacy-transition-browser.json'), JSON.stringify(proof, null, 2) + '\n');
}
assert.equal(results.length, 6);
console.log(JSON.stringify({ passed: results.length, nativeSHA256: createHash('sha256').update(native).digest('hex') }));
