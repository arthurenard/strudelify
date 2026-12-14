import { it, expect, vi } from 'vitest';
import { workerClient } from '../src/worker-client.js';

it('reinitializes locally just once after a worker crash', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
  const init = vi.fn(async (n: number) => n * 2);
  const client = workerClient(() => worker, 4, async () => ({ init, run: (n: number) => n + 1 }));
  worker.onerror!({} as ErrorEvent);
  expect(await client.ready).toBe(8);
  expect(await client.run(5)).toBe(6);
  expect(init).toHaveBeenCalledTimes(1);
  expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('cancels a pending job on navigation without starting the fallback', async () => {
  const worker = { postMessage: vi.fn(), terminate: vi.fn() } as unknown as Worker;
  const fallback = vi.fn(async () => ({ init: async () => 0, run: () => 1 }));
  const client = workerClient(() => worker, null, fallback);
  client.close();
  await expect(client.ready).rejects.toThrow('Worker stopped');
  expect(fallback).not.toHaveBeenCalled();
});
