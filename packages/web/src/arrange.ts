import { loadSong, render, barRange, hasBacking, type CompileOptions, type IndexEntry, type Song } from '@strudelify/core';

let song: Song;
export async function init({ entry, files }: { entry: IndexEntry; files: Record<string, Uint8Array> }) {
  song = await loadSong(entry, async path => files[path]);
  cache.clear();
  // The editor needs track labels and timing, never the full note arrays.
  const { tracks, ...rest } = song;
  return { ...rest, tracks: tracks.map(({ program, role, vocal }) => ({ program, role, vocal })),
    backing: hasBacking(song), totalBars: barRange(song)?.totalBars };
}
export type SongInfo = Awaited<ReturnType<typeof init>>;

const cache = new Map<string, ReturnType<typeof compile>>();
function compile(options: CompileOptions) {
  const { code, timeline, song: prepared } = render(song, options);
  return { code, timeline, meta: prepared.meta };
}
export function run(options: CompileOptions) {
  const key = JSON.stringify(options);
  const previous = cache.get(key);
  if (previous) return previous;
  const result = compile(options);
  if (cache.size >= 3) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
