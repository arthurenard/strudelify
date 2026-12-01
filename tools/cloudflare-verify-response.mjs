import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

// Allow edge propagation, but never accept a previous release's bytes.
// Six attempts: at most 125s of backoff + 6 * 15s request/body timeouts.
export const RETRY_DELAYS_MS = Object.freeze([5000, 10000, 20000, 30000, 60000]);
export const REQUEST_TIMEOUT_MS = 15000;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function verifyBytes(url, expectedBytes, label, {
  fetchImpl = globalThis.fetch,
  wait = sleep,
  onRetry = console.warn,
  requestTimeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  const expectedHash = hash(expectedBytes);
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.timeout(requestTimeoutMs) });
      assert.equal(response.status, 200, `${label}: HTTP status`);
      const bytes = Buffer.from(await response.arrayBuffer());
      const sha256 = hash(bytes);
      assert.equal(sha256, expectedHash, `${label}: deployed hash`);
      return { response, sha256 };
    } catch (error) {
      // Release an unread HTTP-error body before retrying; do not wait on it.
      if (response?.body && !response.bodyUsed) response.body.cancel().catch(() => {});
      if (attempt === RETRY_DELAYS_MS.length) throw error;
      const delay = RETRY_DELAYS_MS[attempt];
      onRetry(`${label}: verification attempt ${attempt + 1}/${RETRY_DELAYS_MS.length + 1} failed (${error.message}); retrying in ${delay}ms`);
      await wait(delay);
    }
  }
}
