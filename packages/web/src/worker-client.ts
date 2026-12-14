/** A stateful worker with one initialization step. A blocked worker or crash falls back
 * to the same implementation locally. Errors from the job itself still reach the caller. */
export function workerClient<I, S, Q, R>(spawn: () => Worker, input: I,
  local: () => Promise<{ init(data: I): Promise<S>; run(query: Q): R }>) {
  let fallback: ReturnType<typeof local> | undefined;
  let worker: Worker | undefined, next = 0, closed = false;
  const pending = new Map<number, { resolve(value: unknown): void; reject(reason: Error): void }>();
  function failed() {
    worker?.terminate();
    worker = undefined;
    for (const job of pending.values()) job.reject(new Error('Worker stopped'));
    pending.clear();
  }
  try {
    worker = spawn();
    worker.onerror = failed;
    worker.onmessageerror = failed;
    worker.onmessage = ({ data: { id, error, result } }) => {
      const job = pending.get(id);
      pending.delete(id);
      if (error !== undefined) job?.reject(new Error(error));
      else job?.resolve(result);
    };
  } catch { failed(); }

  let initial: Promise<S> | undefined;
  async function request<T>(method: 'init' | 'run', value: I | Q): Promise<T> {
    if (worker) {
      try {
        return await new Promise<T>((resolve, reject) => {
          const id = ++next;
          pending.set(id, { resolve: value => resolve(value as T), reject });
          worker!.postMessage({ id, method, value });
        });
      } catch (error) { if (worker || closed) throw error; }
    }
    const service = await (fallback ??= local());
    const result = await (initial ??= service.init(input));
    return (method === 'init' ? result : service.run(value as Q)) as T;
  }
  const ready = request<S>('init', input);
  return { ready, run: (query: Q) => request<R>('run', query), close: () => { closed = true; failed(); } };
}

export function serve<I, S, Q, R>(init: (data: I) => Promise<S>, run: (query: Q) => R) {
  self.onmessage = async ({ data: { id, method, value } }) => {
    try {
      const result = method === 'init' ? await init(value) : run(value);
      self.postMessage({ id, result });
    } catch (error) { self.postMessage({ id, error: String(error) }); }
  };
}
