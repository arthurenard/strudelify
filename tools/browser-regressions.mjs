#!/usr/bin/env node
/** Run against the production preview with either fixture-db or the real catalogue. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const base = (process.env.STRUDELIFY_URL ?? 'http://127.0.0.1:4179/strudelify').replace(/\/+$/, '');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'],
});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const page = await browser.newPage();
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'strudelify-browser-'));
const cdp = await page.createCDPSession();
await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
const first = 'the-beatles--love-me-do', second = 'nirvana--smells-like-teen-spirit';
const route = id => page.evaluate(url => {
  history.pushState(null, '', url);
  dispatchEvent(new PopStateEvent('popstate'));
}, id ? `${base}/song/${id}/` : `${base}/`);
const wait = (fn, ...args) => page.waitForFunction(fn, { timeout: 30000 }, ...args);
const ready = id => wait(id => document.querySelector('#download').download === id + '.strudel.js'
  && document.querySelector('#download').hasAttribute('href') && !document.querySelector('#song').classList.contains('loading'), id);
const style = async name => {
  const before = await page.$eval('#download', a => a.href);
  await page.select('#code-style', name);
  await wait(before => document.querySelector('#download').href !== before, before);
};
// Chrome can create the destination before flushing the blob, especially for
// multi-megabyte exports. Wait for all UTF-8 bytes, then compare the entire file.
async function checkDownload(id, expected) {
  const file = path.join(downloads, id + '.strudel.js');
  const bytes = Buffer.byteLength(expected);
  await page.click('#download');
  for (let i = 0; i < 200; i++) {
    if (fs.statSync(file, { throwIfNoEntry: false })?.size === bytes) break;
    await delay(50);
  }
  assert.equal(fs.statSync(file, { throwIfNoEntry: false })?.size, bytes, 'download size for ' + id);
  assert.ok(fs.readFileSync(file, 'utf8') === expected, 'download content for ' + id);
}
const edit = async () => page.evaluate(() => {
  const editor = document.querySelector('#editor').editor;
  const text = '// draft\n' + editor.code;
  editor.setCode(text);
  return text;
});
let failMidi = false, failKit = true, kits = 0, holdRedirect = false;
await page.setRequestInterception(true);
page.on('request', async request => {
  const url = request.url();
  if (url.includes('/audio/acoustic/samples.json')) {
    kits++;
    if (failKit) return request.respond({ status: 500 });
  }
  if (failMidi && url.includes(second + '.mid')) return request.respond({ status: 503 });
  if (holdRedirect && url.endsWith('/db/moved.json')) await delay(1500);
  if (request.resourceType() === 'image' && !url.startsWith('data:')) return request.abort();
  return request.continue();
});
try {
  await page.goto(`${base}/song/${first}/`, { waitUntil: 'domcontentloaded' });
  await ready(first);
  assert.equal(kits, 0);
  assert.ok(await page.$('#artist a[href]'));
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewport({ width, height: 900 });
    await delay(100);
    assert.ok(await page.evaluate(() => {
      const labels = document.querySelectorAll('.ruler .tick');
      return labels[0].getBoundingClientRect().right < labels[labels.length - 1].getBoundingClientRect().left;
    }), 'ruler endpoints at ' + width);
  }
  console.log('ok artist, optional drum bank and ruler at four widths');
  await page.focus('#q');
  await wait(() => document.querySelector('#q').getAttribute('aria-expanded') === 'true');
  await page.keyboard.type('Nirvana');
  await page.keyboard.press('Escape');
  await delay(400);
  assert.deepEqual(await page.$eval('#q', q => [q.value, q.getAttribute('aria-expanded'), q.getAttribute('aria-activedescendant')]), ['Nirvana', 'false', null]);
  console.log('ok Escape cancels pending results');
  await style('source');
  const draft = await edit();
  await style('loop');
  await style('patterns');
  await page.click('#restore');
  await wait(() => document.querySelector('#editor').editor.code.startsWith('// draft'));
  assert.equal(await page.$eval('#code-style', s => s.value), 'source');
  assert.equal(await page.$eval('#code-lines', s => s.textContent), draft.split('\n').length + ' lines');
  await checkDownload(first, draft);
  await page.focus('#open');
  assert.equal(await page.$eval('#open', a => new TextDecoder().decode(
    Uint8Array.from(atob(decodeURIComponent(a.hash.slice(1))), c => c.charCodeAt(0)))), draft);
  console.log('ok two regenerations, restoration, line count and download content');
  failMidi = true;
  await route(second);
  await wait(() => document.querySelector('#song').classList.contains('load-failed'));
  assert.ok(await page.evaluate(() => document.querySelector('#play').disabled && !document.querySelector('.code').offsetWidth
    && !document.querySelector('#editor').editor.code && !document.querySelector('#download').hasAttribute('href')));
  await route('');
  await wait(() => !document.querySelector('#empty').hidden && document.querySelector('#banner').hidden);
  failMidi = false;
  await route(first);
  await ready(first);
  await page.click('#restore');
  await wait(() => document.querySelector('#editor').editor.code.startsWith('// draft'));
  console.log('ok failed switch, home and per-song recovery');
  holdRedirect = true;
  await route('no-such-song');
  await delay(100);
  await route(second);
  await ready(second);
  await delay(1600);
  assert.equal(await page.$eval('#song', s => s.hidden), false);
  assert.equal(await page.$eval('#code-style', s => s.value), 'patterns');
  assert.equal(await page.$eval('#draft', d => d.hidden), true);
  console.log('ok stale redirects and fresh defaults');
  if (process.argv.includes('--full')) {
    await page.click('#play');
    await wait(() => document.querySelector('#play').classList.contains('playing'));
    assert.ok(kits > 0);
    await page.click('#play');
    failKit = false;
    await page.click('#play');
    await wait(() => document.querySelector('#play').classList.contains('playing'));
    assert.ok(kits >= 2);
    await page.click('#play');
    console.log('ok acoustic bank failure and retry');
    const solo = 'dexter-gordon--blue-bossa';
    await route(solo);
    await ready(solo);
    const original = await edit();
    await page.$eval('#melody', m => m.click());
    await wait(() => document.querySelector('#play').disabled && !document.querySelector('#draft').hidden);
    await page.click('#restore');
    await wait(() => document.querySelector('#melody').checked && !document.querySelector('#play').disabled);
    assert.equal(await page.$eval('#editor', el => el.editor.code), original);
    console.log('ok recovery from a silent option');
    const id = 'jackson-michael--billie-jean';
    await route(id);
    await ready(id);
    await page.evaluate(() => {
      const get = window.getSound;
      window.getSound = name => {
        const sound = get(name);
        if (!sound) return sound;
        return { ...sound, onTrigger: async (...args) => {
          window.warming = true;
          await new Promise(resolve => setTimeout(resolve, 600));
          return sound.onTrigger(...args);
        } };
      };
    });
    await page.click('#play');
    await wait(() => window.warming);
    await page.focus('#track');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'track');
    await page.keyboard.down('Shift');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.up('Shift');
    const target = await page.$eval('#track', el => Number(el.getAttribute('aria-valuenow')));
    assert.equal(target, 8);
    await wait(() => document.querySelector('#play').classList.contains('playing'));
    await delay(200);
    assert.equal(await page.$eval('#track', el => Number(el.getAttribute('aria-valuenow'))), target);
    await page.click('#play');
    console.log('ok seek during warm-up');

    // Test the visible result, including artist grouping and deduplication after ranking.
    for (const [query, title, artist] of [
      ['rock around the clock', /rock around the clock/i, /haley/i],
      ['chopin nocturne', /^nocturne in /i, /chopin/i],
      ['a ha', /^take on me$/i, /a-ha/i],
      ['js bach', /./, /johann sebastian/i],
      ['cold sweat james brown', /cold sweat.*part 1/i, /brown/i],
    ]) {
      await page.focus('#q');
      await page.$eval('#q', (q, text) => { q.value = text; q.dispatchEvent(new Event('input')); }, query);
      await wait((name, credit) => {
        const results = document.querySelector('#results');
        const label = results.querySelector('.opt .t')?.textContent ?? '';
        const by = results.querySelector('.opt .a')?.textContent ?? '';
        const group = results.firstElementChild?.matches('.group') ? results.firstElementChild.textContent : '';
        return new RegExp(name, 'i').test(label) && new RegExp(credit, 'i').test(group || by);
      }, title.source, artist.source);
      await page.keyboard.press('Escape');
    }
    console.log('ok ranked search rows and artist groups');

    const long = 'oldfield-mike--tubular-bells';
    await page.setViewport({ width: 1280, height: 460 });
    await route(long);
    await ready(long);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await wait(() => !document.querySelector('#editor').editor.editor.inView);
    await style('source');
    // Count rendered lines instead of asserting a machine-dependent duration.
    const stats = await page.$eval('#editor', ({ editor }) => ({
      chars: editor.code.length, lines: editor.editor.state.doc.lines,
      rendered: document.querySelectorAll('.cm-line').length,
      complete: editor.code === editor.editor.state.doc.toString(),
    }));
    assert.ok(stats.complete && stats.lines > 1000 && stats.rendered < stats.lines / 2, JSON.stringify(stats));
    assert.equal(await page.$eval('#open', a => a.getAttribute('aria-disabled')), 'true');
    await page.$eval('#editor', ({ editor }) => {
      const end = editor.editor.state.doc.length;
      editor.editor.dispatch({ changes: { from: end, insert: '\n// tail edit' } });
    });
    await style('loop');
    // A status message can overlap Restore in a short viewport. It is informational only.
    assert.equal(await page.$eval('#toast', t => t.hidden), true);
    await page.$eval('#toast', t => { t.textContent = 'Some sounds failed to load. Pause and play to retry.'; t.hidden = false; });
    assert.equal(await page.$eval('#toast', t => getComputedStyle(t).pointerEvents), 'none');
    await page.click('#restore');
    await wait(() => document.querySelector('#editor').editor.code.endsWith('// tail edit'));
    assert.equal(await page.$eval('#editor', e => e.editor.code.length), stats.chars + '\n// tail edit'.length);
    await checkDownload(long, await page.$eval('#editor', e => e.editor.code));
    console.log('ok large editor, tail edit, draft restore and full export', stats);
  }
  assert.deepEqual(errors, []);
} catch (error) {
  console.error(await page.evaluate(() => ({
    path: location.pathname, banner: document.querySelector('#banner')?.innerText,
    song: document.querySelector('#song')?.className, position: document.querySelector('#pos-bar')?.textContent,
    editor: !!document.querySelector('#editor')?.editor, fallback: document.querySelector('.plain-code')?.hidden,
  })), errors);
  throw error;
} finally {
  await browser.close();
  fs.rmSync(downloads, { recursive: true, force: true });
}
