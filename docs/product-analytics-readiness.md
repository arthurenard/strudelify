# Production-ON frontend candidate — local only, not published

`prepare/product-analytics` is a local-only candidate based on `0c8222e7bf09f76d2a03074e97a462071f87ab55`. Do not push/deploy it as part of preparation. `LAUNCH.md` and its rights warnings remain unchanged.

## Current candidate mode (not live)

- `packages/web/src/audience-bootstrap.ts` now hardcodes `var rich=true;` for the final local candidate. There is no URL, storage or browser-global mode switch. This local preparation does not publish or activate anything.
- Native Umami receives the unchanged schema-v2 event contract and fixed coarse page categories. Actual page paths, queries, fragments, referrers, identifiers and unknown fields are discarded; native `id:undefined` is accepted and stripped. The accepted backend must keep legacy root-only daily audience records separate from named usage measurements, writing named measurements directly into daily SQL counters with no per-visitor feature histories.
- The authorized privacy-page checkbox saves only the native `umami.disabled=1` opt-out preference, only on explicit visitor choice. Native source `src/tracker/index.ts:482–488` confirms this is the upstream opt-out key. No opt-out analytics event is sent. Same-origin tabs honor it before each send; a later navigation also prevents script loading. The two production domains have separate storage origins.
- GPC/DNT always win. Storage-read failure disables measurement on that page; failed persistence is explained honestly. Clearing an opt-out is not consent to other tracking, does not change the source mode, and does not automatically reload analytics in an already-blocked page.
- Referrers and UTM/acquisition data are removed/deferred, not silently enabled. Monthly recognition has no frontend activation here.
- Public privacy copy describes unchanged daily-audience seven-day eligibility / normal eight-day cleanup, direct aggregate usage counters and separate one-dimensional coarse pageview totals (not distinct people or combined profiles). It omits internal preparation logs and any unaccepted monthly module. Parent must verify these corresponding server behaviours before publication.

## Event and backend boundary

Schema: `docs/analytics-event-schema.json`; metadata now describes this ON candidate, while event/envelope rules remain v2 and unchanged from the shared `../event-schema.json` contract. Backend validation **must additionally use the actual canonical catalogue-ID allowlist**. Regex alone is not sufficient.

Call sites: search results/default palette/catalogue loading in `search.ts`; successful song load and fixed failures in `song.ts`; transport in `player.ts`; existing Copy/Download/Open-in-Strudel actions only in `code.ts`. No clipboard interception or code/query serialization.

Playback uses advancing WebAudio currentTime only while the transport/scheduler run, excludes refresh warmup, and does not use seek position or wall duration. Background playback contributes only if the audio clock advances; it is not listening proof. Foreground estimates require visibility plus recent trusted pointer/wheel or user-activated focus, in five-second units. There is no key listener. Samples are local every five seconds; native event calls are queued at thirty-second cadence, maximum 24 per flush, plus lifecycle flushes. Bursts, unload/network loss and timer throttling can undercount; these are estimates, not exact action ledgers.

Publication remains held for the parent's independent frontend/backend/privacy review, aggregate-on-ingest and coarse audience acceptance, actual retention/readback and report start-date recording. The parent reports schema-v2 native-to-proxy-to-PostgreSQL tests for all 15 named events; those backend changes are not installed or independently accepted by this frontend preparation. Do not push/deploy this branch until that release gate is cleared. Any server-only monthly recognition remains a separately reviewed module; no such frontend field or control is introduced here.

## Local verification

```sh
npm run check
node --test tools/cloudflare-publish.test.mjs tools/cloudflare-verify.test.mjs
STRUDELIFY_BASE=/ SITE_URL=https://strudelify.arthurenard.me npm run build:web
EXPECT_RICH=true ANALYTICS_BASELINE_DIST=/path/to/baseline/packages/web/dist node tools/product-analytics-audit.mjs
NATIVE_SCRIPT=/path/to/verified/native/script.js CHROME_PATH=/path/to/chromium node tools/product-analytics-browser.mjs
EXERCISE_LEGACY_OFF=1 NATIVE_SCRIPT=/path/to/verified/native/script.js CHROME_PATH=/path/to/chromium node tools/product-analytics-browser.mjs
ANALYTICS_NETWORK_FAILURE=1 NATIVE_SCRIPT=/path/to/verified/native/script.js CHROME_PATH=/path/to/chromium node tools/product-analytics-browser.mjs
NATIVE_SCRIPT=/path/to/verified/native/script.js CHROME_PATH=/path/to/chromium node tools/product-analytics-transition-browser.mjs
```

Normal browser and transition tests use the actual unmodified ON HTML: zero mode/CSP substitutions. Only the explicitly named legacy-OFF fixture replaces the mode in intercepted HTML and recomputes the CSP hash; generated files are never rewritten for that fixture. Collector requests terminate in an isolated test sink (or are deliberately aborted for the network-failure test), not the production collector. Runtime sample-bank JSON is fetched read-only from the existing GitHub provider so the unmodified REPL can initialize; other external requests are blocked. The oscillator/editor canary is not transmitted. Native SDK bytes are unchanged. These browser tests are not backend ingestion acceptance.

The full 13,622-song catalogue was copied into this worktree from the existing complete local build; no minimal replacement catalogue was published. Full build, all generated CSP hashes, and body/CSS parity are checked. Known baseline real-database tests fail for the Pink Floyd part-2 ID and Coolio popular-pool ID; the existing search-speed assertion can also fail under concurrent load. Those expectations were not changed. See shared readiness/proof files for actual counts and failures rather than treating partial test passes as a green full suite.

## History: default-OFF privacy-transition correction at `1d07664`

The earlier correction, retained in the ON candidate, made local checkbox changes (both opt-out and clearing), same-origin preference storage events (including `clear()`), and observed disabled/re-enabled states synchronously discard queued metrics, playback/foreground accumulators, old clock baseline and recent-interaction timing. Only the public catalogue/song and clock provider remain. An allowed transition snapshots the current clock without accruing disabled time; foreground estimates require a new allowed interaction. That historical commit kept `var rich=false;`, schema v2, native SDK, player logic and public privacy copy unchanged. The current candidate intentionally changes the source mode and public copy as described above.

Historical bootstrap source SHA-256 at `1d07664`: `738433a865b2627fa4866a5d3525e40cb2e65fa2da7ac31b182a20b195326a74`.

Verification: typecheck; 22 focused tests (the original 13 plus nine transition regressions); 11 default native-browser cases, 11 extended default action cases, four independent native policy cases, 11 held-rich cases and six deterministic native transition cases pass. The six new native cases cover local control, real cross-tab preference/clear events, beforeSend, GPC and DNT, with 13 simulated seconds disabled between samples, zero replay/disabled sends, and exactly six subsequent playback seconds. Native SDK SHA-256 remains `8c5e17520ac5466715840b532e861f07813f2eda6273ad1a3aaedbfde68eefa3`. All analytics requests terminate in isolated test sinks. Rich fixture response substitutions never alter generated files.

The final serial full suite has 583 passes and the same two catalogue-dependent failures reproduced on baseline; it is not a green full-suite claim. Twelve publisher/verifier tests pass. Full-catalogue HTML/CSP audit passes (18,090 loaders, 340 redirects, 18,089 unchanged nonprivacy bodies and unchanged CSS). Exact commands, hashes, outputs and the local commit receipt are in task-root `privacy-transition-fix-proof.json`; prior review proofs are preserved. This correction is not backend ingestion acceptance or global rich-activation readiness. The locally rebuilt manifest names the pre-fix commit because it was built before the scoped fix commit; use a fresh SHA-correct CI build for any separately authorized publication.

## Current production-ON candidate verification

Bootstrap source SHA-256: `fc3945b0a5901e371200be4d940ddc6d10b0d7758fe6d42cef490d97bc671e41`. Rendered inline-body SHA-256: `4ba40a169cce4c28c7cf3bd120b086e206e8db21f0964c3867ee78c24ac7edd2`.

Typecheck and 37 focused tests pass: the prior 22 cases are retained, the legacy-OFF fixture explicitly canonicalizes either source mode, and new tests cover actual unmodified ON mode plus clean route aliases. Native Chromium passes 11 actual-ON cases, 11 explicit legacy-OFF cases, 11 analytics-network-failure cases and six deterministic privacy-transition cases. Normal ON, network-failure and transition tests perform zero HTML/CSP substitutions; the legacy fixture alone changes intercepted responses. Search, play/pause/seek/background playback, edited-code copy/export and external-editor action remain usable when analytics sends fail. All collector traffic is intercepted locally.

The full 13,622-song web build succeeds without data/package downloads. All 18,090 generated nonredirect loaders match the source exactly and pass final-byte CSP checks. The 18,089 nonprivacy body comparisons and CSS byte parity pass; all 13,923 referenced catalogue-source files match the baseline. Privacy-page main text is 393 words, with only the existing quiet preference control and no monthly/staging/review narrative. Twelve publisher/verifier and three Python tests pass. The full serial suite returns 598 passes / the same two baseline-reproduced catalogue failures; no test expectations were weakened. Parent retains ownership of those existing failures.

Task-root `production-on-frontend-proof.json` records the exact local commit, source/build hashes, commands and logs. Prior OFF review/transition proofs remain untouched. This is a frontend preparation receipt, not a live deployment or independent backend/coarse-audience/optional-module acceptance. Do not push or publish until the parent clears that release gate; normal CI must rebuild with its exact release SHA.
