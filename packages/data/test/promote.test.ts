import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it, expect } from 'vitest';
import { promote } from '../src/promote.js';

it.each(['rename', 'ledger', 'success'])('keeps the database consistent on %s', step => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'promote-'));
  try {
    const out = path.join(root, 'db'), next = out + '.next';
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'id'), 'old');
    if (step !== 'rename') {
      fs.mkdirSync(next);
      fs.writeFileSync(path.join(next, 'id'), 'new');
    }
    const install = () => promote(next, out, () => {
      expect(fs.existsSync(out + '.previous')).toBe(true);
      if (step === 'ledger') throw new Error('disk full');
    });
    if (step === 'success') install(); else expect(install).toThrow(step === 'rename' ? /ENOENT/ : /disk full/);
    expect(fs.readFileSync(path.join(out, 'id'), 'utf8')).toBe(step === 'success' ? 'new' : 'old');
    expect(fs.existsSync(out + '.previous')).toBe(false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
