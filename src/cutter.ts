/** Runs the cut-out worker. If the GPU lets us down, a fresh worker finishes the job on the CPU. */
export interface Alpha { alpha: Uint8ClampedArray; w: number; h: number; device: string }
interface Job { input: { id: number; data: Uint8ClampedArray; w: number; h: number }; progress: (p: number) => void; ok: (a: Alpha) => void; fail: (e: Error) => void }

const jobs = new Map<number, Job>();
let worker: Worker | null = null, cpuOnly = false, ids = 0;

function start(): Worker {
  const w = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module', name: cpuOnly ? 'cpu' : 'auto' });
  w.onmessage = ({ data: m }) => {
    if (m.progress !== undefined) return jobs.forEach(j => j.progress(m.progress));
    if (m.error) return broken(new Error(m.error), m.device);
    const job = jobs.get(m.id);
    jobs.delete(m.id);
    job?.ok(m);
  };
  w.onerror = e => broken(new Error(e.message), null);
  return w;
}

function broken(e: Error, device: string | null) {
  worker?.terminate();
  worker = null;
  if (cpuOnly || device === 'wasm') {
    const lost = [...jobs.values()];
    jobs.clear();
    return lost.forEach(j => j.fail(e));
  }
  // The runtime keeps failing after one failed start, so it needs a new worker, not a second try.
  console.warn('Cutting on the CPU instead:', e.message);
  cpuOnly = true;
  worker = start();
  jobs.forEach(j => worker!.postMessage(j.input));
}

export function findAlpha(data: Uint8ClampedArray, w: number, h: number, progress: (p: number) => void): Promise<Alpha> {
  return new Promise((ok, fail) => {
    const input = { id: ++ids, data, w, h };
    jobs.set(input.id, { input, progress, ok, fail });
    worker ??= start();
    worker.postMessage(input);
  });
}
