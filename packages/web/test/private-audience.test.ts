import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { PRIVATE_AUDIENCE_BOOTSTRAP, ANALYTICS_CSP_HASH, ANALYTICS_SCRIPT, compact, privacyPage } from '../src/prerender.js';

function run(host = 'strudelify.arthurenard.me', navigator: Record<string, unknown> = {}, window: Record<string, any> = {}) {
  const scripts: Record<string, any>[] = [];
  const document = {
    getElementById: (id: string) => scripts.find(s => s.id === id),
    createElement: () => ({ attrs: {} as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; } }),
    head: { appendChild: (script: Record<string, any>) => scripts.push(script) },
  };
  const ctx = { location: { hostname: host }, navigator, window, document };
  runInNewContext(PRIVATE_AUDIENCE_BOOTSTRAP, ctx);
  return { ctx, scripts, navigator, window };
}

describe('private native audience configuration', () => {
  it('loads exactly one native script, with no credentials and only the public website ID', () => {
    const result = run();
    expect(result.scripts).toHaveLength(1);
    const script = result.scripts[0];
    expect(script.src).toBe('https://metrics.arthurenard.me/script.js');
    expect(script.crossOrigin).toBe('anonymous');
    expect(script.referrerPolicy).toBe('no-referrer');
    expect(script.attrs).toMatchObject({ 'data-fetch-credentials': 'omit', 'data-performance': 'false', 'data-errors': 'false', 'data-before-send': 'privateAudienceBeforeSend' });
    runInNewContext(PRIVATE_AUDIENCE_BOOTSTRAP, result.ctx);
    expect(result.scripts).toHaveLength(1);
  });
  it('does not make any analytics request on local, preview or unlisted hosts', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', 'branch.strudelify.pages.dev', 'evil.invalid', 'strudelify.arthurenard.me.evil.invalid']) {
      const result = run(host);
      expect(result.scripts).toHaveLength(0);
      expect(result.window.privateAudienceBeforeSend).toBeUndefined();
    }
    expect(run('strudelify.pages.dev').scripts).toHaveLength(1);
  });
  it('does not load analytics for GPC or Do Not Track', () => {
    for (const navigator of [{ globalPrivacyControl: true }, { doNotTrack: '1' }, { doNotTrack: 'yes' }]) {
      expect(run(undefined, navigator).scripts).toHaveLength(0);
    }
    expect(run(undefined, {}, { doNotTrack: '1' }).scripts).toHaveLength(0);
  });
  it('only transmits website ID, hostname and a constant root URL', () => {
    const result = run();
    const output = result.window.privateAudienceBeforeSend('event', {
      website: 'fixture-public-id', url: '/private/email@example.invalid?token=private#secret', title: 'private-title',
      referrer: 'https://private.invalid/account?email=person@example.invalid', screen: '123x456',
      language: 'xx', data: { email: 'person@example.invalid' }, ip: '192.0.2.4', timestamp: 1,
    });
    expect(JSON.parse(JSON.stringify(output))).toEqual({ website: 'fixture-public-id', hostname: 'strudelify.arthurenard.me', url: '/', referrer: '' });
  });
  it('blocks identification, custom events, recording, errors and performance', () => {
    const fn = run().window.privateAudienceBeforeSend;
    for (const type of ['identify', 'error', 'performance', 'record']) expect(fn(type, {})).toBe(false);
    expect(fn('event', { id: 'private-person', website: 'fixture' })).toBe(false);
    expect(fn('event', { name: 'custom-event', website: 'fixture' })).toBe(false);
    expect(fn('event', null)).toBe(false);
  });
  it('honors opt-out changes after loading', () => {
    const result = run();
    result.navigator.globalPrivacyControl = true;
    expect(result.window.privateAudienceBeforeSend('event', { website: 'fixture' })).toBe(false);
  });
  it('has an exact CSP hash which survives page compaction', () => {
    const script = compact(ANALYTICS_SCRIPT).match(/^<script>([\s\S]*)<\/script>$/)![1];
    expect(script).toBe(PRIVATE_AUDIENCE_BOOTSTRAP);
    expect(ANALYTICS_CSP_HASH).toBe(`'sha256-${createHash('sha256').update(script).digest('base64')}'`);
  });
  it('has a privacy notice and no legacy or parallel Cloudflare beacon', () => {
    const page = privacyPage('/assets/style.css', 'https://strudelify.arthurenard.me');
    expect(page).toContain('seven days');
    expect(page).toContain('midnight UTC');
    expect(page).toContain('pseudonymous');
    expect(page).toContain('Global Privacy Control');
    expect(page).toContain(ANALYTICS_CSP_HASH);
    expect(page).not.toContain('cloudflareinsights.com/beacon');
    expect(page.split(ANALYTICS_SCRIPT)).toHaveLength(2);
  });
});
