/** Keep previously published addresses available when rebuilding from the pinned archives.
 * Run after deduplication, before the site build. Never redirect a live song or choose a
 * replacement by fuzzy title. Every URL in the ledger must have a final destination. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadSong, type IndexEntry } from '@strudelify/core';
import { readIds } from './ids.js';
import { validTranscription } from './quality.js';

interface Links {
  redirects: Record<string, string>;
  transcriptions: Record<string, { file: string; sha256: string; popularity: number }>;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = path.join(root, 'public/db');
const index = path.join(db, 'index.json'), redirects = path.join(db, 'moved.json');
const entries: IndexEntry[] = JSON.parse(fs.readFileSync(index, 'utf8'));
const live = new Set(entries.map(e => e.id));
const ledger = new Map([...readIds(path.join(root, 'catalogue-ids.tsv'))].map(([name, id]) => [id, name]));
const links: Links = JSON.parse(fs.readFileSync(path.join(root, 'published-links.json'), 'utf8'));
const moved: Record<string, string> = JSON.parse(fs.readFileSync(redirects, 'utf8'));
const copies = new Map<string, Buffer>();

// Seven historical files contain fewer pitched instrumental notes than the admission
// threshold for new songs. Preserve the exact published source if no successor exists.
for (const [id, pin] of Object.entries(links.transcriptions)) {
  if (live.has(id) || moved[id]) continue;
  const bytes = fs.readFileSync(path.join(root, 'raw/clean_midi', pin.file));
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== pin.sha256) throw Error(`Changed published MIDI: ${id}`);
  const [artist, title] = ledger.get(id)!.split('\t');
  const file = `songs/${id}.mid`;
  const entry: IndexEntry = { id, artist, title, files: { midi: file }, sources: ['midi'], popularity: pin.popularity };
  const song = await loadSong(entry, async () => bytes);
  if (!validTranscription(song)) throw Error(`Invalid published MIDI: ${id}`);
  entry.bpm = song.meta.bpm;
  if (song.meta.tonic) entry.key = `${song.meta.tonic} ${song.meta.mode ?? ''}`.trim();
  copies.set(file, bytes);
  entries.push(entry);
  live.add(id);
}
for (const [id, to] of Object.entries(links.redirects)) {
  if (!live.has(id) && !moved[id]) moved[id] = moved[to] ?? to;
}
const missing = [...ledger.keys()].filter(id => !live.has(id) && !live.has(moved[id]));
if (missing.length) throw Error(`Published songs missing from this build: ${missing.join(', ')}`);
if (live.size !== entries.length) throw Error('Duplicate song IDs');
for (const [file, bytes] of copies) fs.writeFileSync(path.join(db, file), bytes);
entries.sort((a, b) => a.artist.localeCompare(b.artist, 'en') || a.title.localeCompare(b.title, 'en'));
fs.writeFileSync(index + '.next', JSON.stringify(entries));
fs.writeFileSync(redirects + '.next', JSON.stringify(moved, null, 1) + '\n');
fs.renameSync(index + '.next', index);
fs.renameSync(redirects + '.next', redirects);
console.log(`Verified ${ledger.size} addresses across ${live.size} songs and ${Object.keys(moved).length} redirects.`);
