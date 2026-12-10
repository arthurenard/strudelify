#!/usr/bin/env node
/** Offline generated-byte/CSP/layout parity audit; never publishes. */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'packages/web/dist');
const baseline = process.env.ANALYTICS_BASELINE_DIST;
const source = fs.readFileSync(path.join(root, 'packages/web/src/audience-bootstrap.ts'), 'utf8');
const shippedRich = source.match(/var rich=(false|true);/)?.[1];
assert.ok(shippedRich, 'source must contain an explicit rich mode');
if (process.env.EXPECT_RICH) assert.equal(shippedRich, process.env.EXPECT_RICH, 'expected publication mode');
const files = fs.readdirSync(out, { recursive: true }).filter(f => f.endsWith('.html'));
let redirected = 0, authorized = 0, bodiesCompared = 0;
for (const file of files) {
  const html = fs.readFileSync(path.join(out, file), 'utf8');
  if (/http-equiv="refresh"/i.test(html)) { redirected++; continue; }
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].filter(m => m[1].includes("s.id='private-audience'"));
  assert.equal(scripts.length, 1, file + ' native loaders');
  const body = scripts[0][1];
  assert.equal(body.match(/var rich=(false|true);/)?.[1], shippedRich, file + ' must match actual source mode');
  const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.ok(csp, file + ' CSP missing');
  const directives = csp.split(';').map(s => s.trim());
  for (const name of ['script-src', 'script-src-elem']) {
    const directive = directives.find(s => s.startsWith(name + ' '));
    if (!directive && name === 'script-src-elem') continue; // plain pages use script-src fallback
    assert.ok(directive?.includes(hash), file + ' exact inline CSP hash');
    assert.ok(directive.includes('https://metrics.arthurenard.me'), file + ' native origin');
    assert.ok(!directive.includes("'unsafe-inline'"), file + ' blanket inline forbidden');
  }
  // App/404 rely on publisher's no-referrer response header; plain pages also carry the meta.
  if (html.includes('<meta name="referrer"')) assert.ok(html.includes('<meta name="referrer" content="no-referrer"'), file + ' referrer meta');
  authorized++;
  if (baseline && file !== 'privacy.html') {
    const previous = fs.readFileSync(path.join(baseline, file), 'utf8');
    const bodyOf = h => h.match(/<body[^>]*>([\s\S]*)<\/body>/)?.[1];
    assert.ok(bodyOf(html) === bodyOf(previous), file + ' rendered body unchanged');
    bodiesCompared++;
  }
}
if (baseline) {
  const css = fs.readdirSync(path.join(out, 'assets')).filter(f => f.endsWith('.css'));
  for (const file of css) assert.ok(fs.readFileSync(path.join(out, 'assets', file)).equals(fs.readFileSync(path.join(baseline, 'assets', file))), 'CSS byte parity: ' + file);
}
const proof = { allHtml: files.length, redirected, authorized, bodiesCompared, cssByteParity: !!baseline, shippedRich: shippedRich === 'true', catalogueEntries: JSON.parse(fs.readFileSync(path.join(out, 'db/index.json'))).length };
const destination = process.env.ANALYTICS_AUDIT || path.join(root, '../generated-byte-proof.json');
fs.writeFileSync(destination, JSON.stringify(proof, null, 2) + '\n');
console.log(JSON.stringify(proof));
