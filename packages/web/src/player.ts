/**
 * Transport: play, hard stop, seek. Seeking moves the scheduler's query cursor (`lastEnd`) while
 * playing and only the playhead while paused; stop suspends the AudioContext so ringing notes are cut.
 * What plays is what the editor holds: the generated code, or the user's edits to it.
 */
import { el, toast, setStatus } from './dom.js';
import { state, type Current } from './state.js';
import { ed, editorEl, audioContext, deadline, registerLocalDrums, preloadLocalDrums, warmSounds, type Pattern } from './repl.js';
import { updatePosition } from './timeline.js';

/** Bars whose sounds are loaded before playback starts; the rest of the song loads while it plays. */
const WARM_BARS = 8;

export function setStarted(v: boolean) {
  state.started = v;
  el.play.classList.toggle('playing', v);
  el.play.setAttribute('aria-label', v ? 'Pause' : 'Play');
  el.play.title = v ? 'Pause (Space)' : 'Play (Space)';
  el.timeline.classList.toggle('playing', v);
}
/** New code is being swapped in while playing (see `refresh`): the scheduler's pause and restart are not the user's. */
let swapping = false;
let operation = 0;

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

async function warmRest(cur: Current, pattern: Pattern | undefined, bar: number, version: number) {
  const cps = cur.tl.cpm / 60;
  for (let from = bar; from < cur.tl.bars; from += WARM_BARS) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (operation !== version || !state.started) return;
    try { await warmSounds(pattern, from, Math.min(cur.tl.bars, from + WARM_BARS), cps); }
    catch {
      if (operation === version) toast('Some sounds failed to load. Pause and play to retry.', 'error');
      return;
    }
  }
}

export function play(fromBar?: number) {
  if (el.play.getAttribute('aria-busy') !== 'true') return start(fromBar, false);
}

export function refresh(bar: number) {
  if (state.started) return start(bar, true);
}

/** Initial playback and live changes share a single cursor and operation version.
 * A seek during warm-up updates the cursor. A later start or stop supersedes the job. */
async function start(fromBar: number | undefined, replacing: boolean) {
  const e = ed(), cur = state.current;
  if (!e || !cur || el.play.disabled) return;
  const version = ++operation;
  const stale = () => version !== operation || cur !== state.current;
  swapping = true;
  state.pendingSeek = null;
  if (fromBar !== undefined) state.pausedBar = Math.max(0, Math.min(cur.tl.bars - 1, Math.floor(fromBar)));
  el.play.setAttribute('aria-busy', 'true');
  try {
    if (replacing) e.repl.scheduler.stop();
    const ctx = audioContext();
    if (ctx?.state === 'suspended') await ctx.resume();
    if (stale()) return;
    keepTime(ctx);
    setStatus('Loading sounds…');
    if (cur.song.meta.drumKit === 'acoustic') {
      try {
        await deadline(registerLocalDrums(), 8000);
        if (stale()) return;
        await deadline(preloadLocalDrums(), 8000);
      } catch {
        if (!stale()) toast('Acoustic kit unavailable. Playing with available sounds.', 'error');
      }
    }
    if (stale()) return;
    let pattern: Pattern | undefined, bar: number, code: string;
    do {
      code = e.code;
      pattern = await evaluateEditor();
      if (stale()) return;
      bar = state.pausedBar;
      try { await warmSounds(pattern, bar, Math.min(cur.tl.bars, bar + WARM_BARS), cur.tl.cpm / 60); }
      catch { if (!stale()) toast('Some sounds failed to load. Pause and play to retry.', 'error'); }
      if (stale()) return;
    } while (e.code !== code || bar !== state.pausedBar);
    // The scheduler plans the first tick immediately when it starts.
    e.repl.scheduler.lastEnd = bar;
    await e.repl.start();
    if (stale()) return;
    setStarted(true);
    if (state.pausedBar !== bar) jump(state.pausedBar);
    else updatePosition(bar, true);
    void warmRest(cur, pattern, bar + WARM_BARS, version);
  } catch (err) {
    if (!stale()) {
      void stop();
      toast(`Could not play: ${(err as Error).message}`, 'error');
    }
  } finally {
    if (!stale()) {
      swapping = false;
      el.play.removeAttribute('aria-busy');
      setStatus('');
    }
  }
}

/** Hard stop: halt the scheduler and suspend the AudioContext so ringing notes are cut instantly. */
export async function stop(reset = false) {
  const version = ++operation;
  swapping = false;
  el.play.removeAttribute('aria-busy');
  setStatus('');
  const e = ed();
  state.pausedBar = reset ? 0 : Math.floor(currentBar());
  e?.repl.scheduler.stop();
  setStarted(false);
  state.pendingSeek = null;
  if (!e) return;
  try { await audioContext()?.suspend(); } catch { /* not created yet */ }
  if (version === operation && state.current) updatePosition(state.pausedBar, true);
}

/** Move the scheduler's query cursor so the next tick starts at `bar`. */
export function jump(bar: number) {
  const s = ed()?.repl.scheduler;
  if (!s) return;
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
  if (state.started && !swapping) jump(bar);
  else { state.pausedBar = bar; updatePosition(bar, true); }
}

export const toggle = () => (state.started ? stop() : play());
export function rewind() {
  if (!state.current) return;
  seek(0);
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
