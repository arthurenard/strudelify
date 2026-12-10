/**
 * Transport: play, hard stop, seek. Seeking moves the scheduler's query cursor (`lastEnd`) while
 * playing and only the playhead while paused; stop suspends the AudioContext so ringing notes are cut.
 * What plays is what the editor holds: the generated code, or the user's edits to it.
 */
import { el, toast, setStatus } from './dom.js';
import { state, type Current } from './state.js';
import { ed, editorEl, audioContext, preloadLocalDrums, warmSounds, type Pattern } from './repl.js';
import { updatePosition } from './timeline.js';
import { audience } from './audience.js';

/** Bars whose sounds are loaded before playback starts; the rest of the song loads while it plays. */
const WARM_BARS = 8;

export function setStarted(v: boolean, reason: 'pause' | 'stop' = 'pause') {
  audience.checkpoint();
  if (state.started !== v) audience.transport(v ? 'play' : reason);
  state.started = v;
  audience.rebase();
  el.play.classList.toggle('playing', v);
  el.play.setAttribute('aria-label', v ? 'Pause' : 'Play');
  el.play.title = v ? 'Pause (Space)' : 'Play (Space)';
  el.timeline.classList.toggle('playing', v);
}
/** New code is being swapped in while playing (see `refresh`): the scheduler's pause and restart are not the user's. */
let swapping = false;
// Audio clock, not playhead position or wall time: seeking cannot add playback seconds.
audience.clock(() => {
  const ctx = audioContext();
  return state.started && ed()?.repl.scheduler.started && !swapping && ctx?.state === 'running' ? ctx.currentTime : null;
});

/**
 * A hidden page (another tab, a covered window) has its timers slowed, to about one a second in some browsers.
 * Strudel's scheduler ticks on a timer every 0.1 s and plans 0.2 s ahead, so it would then find most notes
 * already past and drop them. The audio thread is never slowed while sound plays: a silent AudioWorklet posts
 * every 32 blocks of audio (about 90 ms), and while the page is hidden each post prompts the scheduler's clock.
 * A prompt plans only the notes not planned yet, so one beside the clock's own tick is harmless.
 */
const CLOCK = `registerProcessor('strudelify-clock', class extends AudioWorkletProcessor {
  constructor() { super(); this.blocks = 0; }
  process() { if (++this.blocks === 32) { this.blocks = 0; this.port.postMessage(0); } return true; }
});`;
let clockContext: AudioContext | null = null;
function keepTime(ctx: AudioContext | undefined) {
  if (!ctx || clockContext === ctx) return;
  clockContext = ctx;
  ctx.audioWorklet.addModule(`data:text/javascript;base64,${btoa(CLOCK)}`).then(() => {
    const node = new AudioWorkletNode(ctx, 'strudelify-clock', { numberOfInputs: 0, outputChannelCount: [1] });
    node.port.onmessage = () => {
      const s = ed()?.repl.scheduler;
      if (document.visibilityState === 'hidden' && state.started && s?.started && !swapping) s.clock.start();
    };
    node.connect(ctx.destination); // silent; a node the speakers do not pull from is not run
  }).catch(() => { /* no worklet: the page keeps the browser's pace */ });
}
editorEl.addEventListener('update', (e) => {
  if (swapping) return;
  const st = (e as CustomEvent).detail as { started?: boolean };
  if (typeof st?.started === 'boolean' && st.started !== state.started) setStarted(st.started);
  // Strudel's own Ctrl+Enter starts the scheduler, but a pause left the AudioContext suspended: wake it, or nothing is heard.
  if (st?.started) { const ctx = audioContext(); if (ctx?.state === 'suspended') void ctx.resume(); keepTime(ctx); }
});

/** Bar currently shown by the playhead. */
export function currentBar(): number {
  const cur = state.current;
  const s = ed()?.repl.scheduler;
  if (!cur) return 0;
  if (state.pendingSeek) return state.pendingSeek.bar;
  if (state.started && s?.started) {
    const bars = cur.tl.bars || 1;
    return Math.max(0, s.now()) % bars; // now() sits slightly below 0 for the first ticks after start
  }
  return state.pausedBar;
}

/** Evaluate the editor's code without touching the transport; throws when it does not evaluate. */
async function evaluateEditor(): Promise<Pattern | undefined> {
  const e = ed()!;
  const pattern = await e.repl.evaluate(e.code, false);
  const error = e.repl.state.evalError;
  if (error) throw error instanceof Error ? error : new Error(String(error));
  return pattern ?? e.repl.state.pattern;
}

/** Load the sounds of the song from `bar` on, a few bars at a time, until it ends or another song opens. */
async function warmRest(cur: Current, pattern: Pattern | undefined, bar: number) {
  const cps = cur.tl.cpm / 60;
  for (let from = bar; from < cur.tl.bars && state.current === cur; from += WARM_BARS) {
    await new Promise((resolve) => setTimeout(resolve, 0)); // let the scheduler and the page run between chunks
    await warmSounds(pattern, from, Math.min(cur.tl.bars, from + WARM_BARS), cps).catch(() => {});
  }
}

export async function play(fromBar?: number) {
  const e = ed();
  const cur = state.current;
  if (!e || !cur || el.play.disabled || el.play.getAttribute('aria-busy') === 'true') return;
  // aria-busy rather than disabled: a disabled button drops keyboard focus to <body>.
  el.play.setAttribute('aria-busy', 'true');
  // Every await is a chance for another song to open; its code must not start under the new title.
  const stale = () => state.current !== cur;
  try {
    const ctx = audioContext();
    if (ctx?.state === 'suspended') await ctx.resume();
    keepTime(ctx);
    if (stale()) return;
    if (cur.song.meta.drumKit === 'acoustic') await preloadLocalDrums();
    if (stale()) return;
    const pattern = await evaluateEditor();
    if (stale()) return;
    const bar = Math.max(0, Math.min(cur.tl.bars - 1, Math.floor(fromBar ?? state.pausedBar)));
    setStatus('Loading sounds…');
    await warmSounds(pattern, bar, Math.min(cur.tl.bars, bar + WARM_BARS), cur.tl.cpm / 60).finally(() => setStatus(''));
    if (stale()) return;
    await e.repl.start();
    if (bar > 0) jump(bar); else updatePosition(0, true);
    setStarted(true);
    void warmRest(cur, pattern, bar + WARM_BARS);
  } catch (err) {
    if (!stale()) { audience.event('player_error', { stage: 'play' }); toast(`Could not play: ${(err as Error).message}`, 'error'); }
  } finally { el.play.removeAttribute('aria-busy'); }
}

/**
 * New code while playing (an option changed): carry on from `bar` of the new code. The scheduler pauses
 * while the code evaluates and the sounds it adds load (a long program blocks the page for a moment, and a
 * running scheduler would skip notes meanwhile), then starts again at `bar`.
 */
export async function refresh(bar: number) {
  const e = ed(), cur = state.current;
  if (!e || !cur || !state.started) return;
  audience.checkpoint();
  swapping = true;
  audience.rebase();
  try {
    e.repl.scheduler.pause();
    const pattern = await evaluateEditor();
    if (state.current !== cur || !state.started) return;
    await warmSounds(pattern, bar, Math.min(cur.tl.bars, bar + WARM_BARS), cur.tl.cpm / 60).catch(() => {});
    if (state.current !== cur || !state.started) return;
    await e.repl.start();
    jump(bar);
    void warmRest(cur, pattern, bar + WARM_BARS);
  } catch (err) {
    swapping = false;
    audience.event('player_error', { stage: 'refresh' });
    await stop();
    toast(`Could not play: ${(err as Error).message}`, 'error');
  } finally { swapping = false; audience.rebase(); }
}

/** Hard stop: halt the scheduler and suspend the AudioContext so ringing notes are cut instantly. */
export async function stop(reset = false) {
  const e = ed();
  if (!e) return;
  state.pausedBar = reset ? 0 : Math.floor(currentBar());
  audience.checkpoint();
  // Mark the transition before scheduler.stop() can emit its own synchronous update.
  setStarted(false, reset ? 'stop' : 'pause');
  e.repl.scheduler.stop();
  state.pendingSeek = null;
  try { await audioContext()?.suspend(); } catch { /* not created yet */ }
  if (state.current) updatePosition(state.pausedBar, true);
}

/** Move the scheduler's query cursor so the next tick starts at `bar`. */
export function jump(bar: number) {
  const s = ed()?.repl.scheduler;
  if (!s) return;
  audience.checkpoint();
  s.lastEnd = bar;
  s.num_ticks_since_cps_change = 0;
  state.pendingSeek = { bar, until: performance.now() + 400 };
  updatePosition(bar, true);
}

/** Jump while playing; while paused just move the playhead (playback only ever starts from Play or Space). */
export function seek(bar: number) {
  const cur = state.current;
  if (!cur) return;
  bar = Math.max(0, Math.min(cur.tl.bars - 1, Math.floor(bar)));
  if (state.started) jump(bar);
  else { state.pausedBar = bar; updatePosition(bar, true); }
}

export const toggle = () => (state.started ? stop() : play());
export function rewind() {
  if (!state.current) return;
  if (state.started) jump(0); else { state.pausedBar = 0; updatePosition(0, true); }
}
el.play.addEventListener('click', toggle);
el.rewind.addEventListener('click', rewind);

function tick() {
  const cur = state.current;
  const s = ed()?.repl.scheduler;
  if (cur && state.started && s?.started && !state.scrubbing) {
    const bars = cur.tl.bars || 1;
    const now = Math.max(0, s.now()) % bars;
    const ps = state.pendingSeek;
    if (ps && (Math.abs(now - ps.bar) < 1 || performance.now() > ps.until)) state.pendingSeek = null;
    updatePosition(state.pendingSeek ? state.pendingSeek.bar : now);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
