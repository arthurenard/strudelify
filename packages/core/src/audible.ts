import type { Track, NoteEvent } from './types.js';

/** A note controller overrides the track's default, including an explicit mute. */
export const audible = (t: Track, n: NoteEvent) =>
  n.velocity > 0 && n.duration > 0 && (n.volume ?? t.volume ?? 1) > 0;

export const audibleTrack = (t: Track) => !t.vocal && t.notes.some(n => audible(t, n));
