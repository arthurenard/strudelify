import { estimateKey } from './key.js';
import { pcName, pitchClass } from './chords.js';
import type { Section } from './types.js';

export function chartFits(chartBars: number, songBars: number) {
  return chartBars >= songBars * 0.75 && chartBars <= songBars * 1.25;
}

/**
 * The key of a MIDI transcription estimated from its notes (Krumhansl-Schmuckler over a duration-weighted
 * pitch-class histogram of every pitched track), or undefined when nothing is clear. Used when the annotated
 * chart cannot be aligned with the notes and the annotated key may not be the key the notes are in.
 */
export function midiKey(tracks: readonly { role: string; notes: readonly { pitch: number; duration: number }[] }[]): { tonic: string; mode: 'major' | 'minor' } | undefined {
  const hist = new Array<number>(12).fill(0);
  for (const t of tracks) if (t.role !== 'drums') for (const n of t.notes) hist[((n.pitch % 12) + 12) % 12] += n.duration;
  if (!hist.some((v) => v > 0)) return undefined;
  const k = estimateKey(hist);
  return k.confidence > 0.5 ? { tonic: pcName(k.tonic), mode: k.mode } : undefined;
}

/** Pitch-class weights of the chord roots of `sections`, each root weighted by how long it sounds. */
function rootHistogram(sections: readonly Section[]): number[] {
  const hist = new Array<number>(12).fill(0);
  for (const s of sections) for (const c of s.chords) {
    const root = c.symbol?.match(/^[A-G][#b]?/)?.[0];
    if (root) hist[pitchClass(root)] += c.beats;
  }
  return hist;
}

/**
 * How many semitones the chords read from the notes sit above the annotated chart: the rotation of the chart's
 * root histogram that best matches the detected one. A transcription that is a semitone below the record
 * (In-A-Gadda-Da-Vida: the chart is in D minor, the MIDI plays in C♯) gives -1. Zero when either side is empty.
 */
export function chartShift(chart: readonly Section[], detected: readonly Section[]): number {
  const a = rootHistogram(chart), b = rootHistogram(detected);
  if (!a.some(Boolean) || !b.some(Boolean)) return 0;
  let best = 0, bestScore = -Infinity;
  for (let shift = 0; shift < 12; shift++) {
    let score = 0;
    for (let pc = 0; pc < 12; pc++) score += a[pc] * b[(pc + shift) % 12];
    if (score > bestScore) { bestScore = score; best = shift; }
  }
  return best > 6 ? best - 12 : best;
}

/** `tonic` moved by `semitones` (`D` − 1 → `C#`); undefined stays undefined. */
export function shiftTonic(tonic: string | undefined, semitones: number): string | undefined {
  return tonic ? pcName((pitchClass(tonic) + semitones + 120) % 12) : undefined;
}
