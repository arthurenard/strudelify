import { createIndex, type IndexEntry, type SongIndex } from '@strudelify/core';
import { canonicalArtists, setArtistAliases, buildArtistIndex, byPopularity } from './ui.js';

let index: SongIndex;
export async function init(entries: IndexEntry[]) {
  const aliases = canonicalArtists(entries);
  setArtistAliases(aliases);
  const artists = buildArtistIndex(entries);
  index = createIndex(entries);
  // Send positions instead of cloning thousands of complete entries back to the UI.
  const positions = new Map(entries.map((e, i) => [e, i]));
  const groups = Array.from(artists, ([key, group]) => ({
    key, name: group.name, rows: group.entries.map(e => positions.get(e)!),
  }));
  const popular = byPopularity(entries).slice(0, 20).map(e => positions.get(e)!);
  return { aliases, groups, popular };
}
export function run(query: { text: string; limit: number }) {
  return index.search(query.text, query.limit);
}
