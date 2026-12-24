/** Runs the cut-out worker. If the GPU lets us down, a fresh worker finishes the job on the CPU. */
import type { Job as Input } from './ai';
import { handheld } from './device';

export interface Alpha { alpha: Uint8ClampedArray; w: number; h: number; device: string }
interface Job { input: Input; progress: (p: number) => void; ok: (a: Alpha) => void; fail: (e: Error) => void }

const jobs = new Map<number, Job>();
let worker: Worker | null = null, ids = 0;
let onCpu: boolean | null = handheld || null;   // the GPU model is twice the size, too much for a phone; null: not known yet

async function noGpu() {
  try {
    const gpu = await (navigator as any).gpu?.requestAdapter();
    return !gpu?.features.has('shader-f16') || !!gpu.info?.isFallbackAdapter;
  } catch { return true; }
}

function start(): Worker {
  const w = onCpu
    ? new Worker(new URL('./ai.cpu.worker.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('./ai.gpu.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data: m }) => {
    if (m.progress !== undefined) return jobs.forEach(j => j.progress(m.progress));
    if (m.error) return broken(new Error(m.error));
    const job = jobs.get(m.id);
    jobs.delete(m.id);
    // The runtime never gives memory back, so on the CPU it leaves with its last picture.
    if (onCpu && !jobs.size) stop();
    job?.ok(m);
  };
  w.onerror = e => broken(new Error(e.message || 'Download: worker'));   // no message: the file itself is gone
  return w;
}
function stop() {
  worker?.terminate();
  worker = null;
}

function broken(e: Error) {
  stop();
  if (onCpu) {
    const lost = [...jobs.values()];
    jobs.clear();
    return lost.forEach(j => j.fail(e));
  }
  // The runtime keeps failing after one failed start, so it needs a new worker, not a second try.
  console.warn('Cutting on the CPU instead:', e.message);
  onCpu = true;
  worker = start();
  jobs.forEach(j => worker!.postMessage(j.input));
}

export async function findAlpha(data: Uint8ClampedArray, w: number, h: number, progress: (p: number) => void): Promise<Alpha> {
  onCpu ??= await noGpu();
  return new Promise((ok, fail) => {
    const input = { id: ++ids, data, w, h };
    jobs.set(input.id, { input, progress, ok, fail });
    worker ??= start();
    worker.postMessage(input);
  });
}
