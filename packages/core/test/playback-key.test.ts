import { expect, it } from 'vitest';
import { loadSong, syncPlaybackKey } from '../src/load.js';
import { compile } from '../src/strudel.js';
import type { IndexEntry } from '../src/types.js';
import { smf, rawNote, rawTempo } from './smf.js';

it('indexes the playback key and retains the original annotation for a different cut', async () => {
  const midi = smf([[rawTempo(0, 120), ...Array.from({ length: 8 }, (_, i) =>
    [62, 66, 69].flatMap(p => rawNote(0, p, i * 4, 4))).flat()]]);
  const chart = new TextEncoder().encode(`# title: Test
# artist: Test
# metre: 4/4
# tonic: C
0.0\tA, verse, | C:maj | C:maj |
4.0\tend
`);
  const entry: IndexEntry = { id: 'example', title: 'Test', artist: 'Test', sources: ['midi', 'mcgill'],
    files: { midi: 'test.mid', mcgill: 'test.txt' }, key: 'C major' };
  const read = async (file: string) => file.endsWith('.mid') ? midi : chart;
  const song = await loadSong(entry, read);
  await syncPlaybackKey(entry, read);
  expect(entry.key).toBe('D major');
  expect(song.chartKey?.tonic).toBe('C');
  expect(compile(song)).toContain('key D major.');
});
