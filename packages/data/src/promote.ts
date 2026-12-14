import fs from 'node:fs';

/** Both renames stay on the same filesystem. Keep the backup until the atomic ledger write succeeds. */
export function promote(next: string, out: string, persist: () => void) {
  const previous = `${out}.previous`;
  if (fs.existsSync(previous)) throw new Error(`Recover or move ${previous} before rebuilding`);
  const hadDatabase = fs.existsSync(out);
  if (hadDatabase) fs.renameSync(out, previous);
  let installed = false;
  try {
    fs.renameSync(next, out);
    installed = true;
    persist();
  } catch (error) {
    if (installed) fs.renameSync(out, next);
    if (hadDatabase) fs.renameSync(previous, out);
    throw error;
  }
  if (hadDatabase) fs.rmSync(previous, { recursive: true });
}
