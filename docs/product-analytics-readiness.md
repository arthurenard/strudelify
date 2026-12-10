# Prepared product analytics — not activated

`prepare/product-analytics` is a local-only candidate based on `0c8222e7bf09f76d2a03074e97a462071f87ab55`. Do not push/deploy it as part of preparation. `LAUNCH.md` and its rights warnings remain unchanged.

## Shipped mode

- `packages/web/src/audience-bootstrap.ts` hardcodes `var rich=false;`. There is deliberately no URL, storage or browser-global switch that enables richer measurement.
- While off, the unchanged native Umami script receives exactly the old daily root-only pageview envelope: approved website, exact production hostname, `url:'/'`, `referrer:''`. All named events/identify/custom identity values are blocked; native `id:undefined` is accepted and stripped.
- The authorized privacy-page checkbox saves only the native `umami.disabled=1` opt-out preference, only on explicit visitor choice. Native source `src/tracker/index.ts:482–488` confirms this is the upstream opt-out key. No opt-out analytics event is sent. Same-origin tabs honor it before each send; a later navigation also prevents script loading. The two production domains have separate storage origins.
- GPC/DNT always win. Storage-read failure disables measurement on that page; failed persistence is explained honestly. Clearing an opt-out is not consent, does not enable rich mode, and does not automatically reload analytics in an already-blocked page.
- Referrers and UTM/acquisition data are removed/deferred, not silently enabled. Monthly recognition has no frontend activation here.
- Privacy copy describes current seven-day eligibility / normal eight-day cleanup, not an unverified 35-day or two-day policy. Parent must align this text with the actual server policy before publication if that policy changes.

## Prepared richer mode

Schema: `docs/analytics-event-schema.json` (identical shared artifact: `../event-schema.json`). Backend validation **must additionally use the actual canonical catalogue-ID allowlist**. Regex alone is not sufficient.

Call sites: search results/default palette/catalogue loading in `search.ts`; successful song load and fixed failures in `song.ts`; transport in `player.ts`; existing Copy/Download/Open-in-Strudel actions only in `code.ts`. No clipboard interception or code/query serialization.

Playback uses advancing WebAudio currentTime only while the transport/scheduler run, excludes refresh warmup, and does not use seek position or wall duration. Background playback contributes only if the audio clock advances; it is not listening proof. Foreground estimates require visibility plus recent trusted pointer/wheel or user-activated focus, in five-second units. There is no key listener. Samples are local every five seconds; native event calls are queued at thirty-second cadence, maximum 24 per flush, plus lifecycle flushes. Bursts, unload/network loss and timer throttling can undercount; these are estimates, not exact action ledgers.

Richer collection remains held for backend/schema reconciliation, independent review, purpose/legal applicability and privacy gates, aggregation/minimization, actual retention/readback, and report start-date recording. Backend currently rejects named events. Monthly recognition is a separate minimal-state decision; do not link it to feature history or reconstruct past visitor links.

## Local verification

```sh
npm run check
node --test tools/cloudflare-publish.test.mjs tools/cloudflare-verify.test.mjs
STRUDELIFY_BASE=/ SITE_URL=https://strudelify.arthurenard.me npm run build:web
ANALYTICS_BASELINE_DIST=/path/to/baseline/packages/web/dist node tools/product-analytics-audit.mjs
NATIVE_SCRIPT=/path/to/verified/native/script.js CHROME_PATH=/path/to/chromium node tools/product-analytics-browser.mjs
EXERCISE_STAGED_RICH=1 NATIVE_SCRIPT=/path/to/verified/native/script.js CHROME_PATH=/path/to/chromium node tools/product-analytics-browser.mjs
```

The rich browser fixture changes only intercepted HTML response bytes and recomputes their CSP hash, never source or generated files. All collector requests terminate in an isolated test sink; this is not backend ingestion acceptance. Runtime sample-bank JSON is fetched read-only from the existing GitHub provider so the unmodified REPL can initialize; other external requests are blocked. The oscillator in the editor is a test canary, not transmitted.

The full 13,622-song catalogue was copied into this worktree from the existing complete local build; no minimal replacement catalogue was published. Full build, all generated CSP hashes, and body/CSS parity are checked. Known baseline real-database tests fail for the Pink Floyd part-2 ID and Coolio popular-pool ID; the existing search-speed assertion can also fail under concurrent load. Those expectations were not changed. See shared readiness/proof files for actual counts and failures rather than treating partial test passes as a green full suite.
