import { AutoModel, PretrainedConfig, Tensor, env } from '@huggingface/transformers';
import runtimeJs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import runtimeWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

// The model is served with the site itself; see tools/build-model.py and public/models/anime-seg/NOTICE.txt.
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = new URL(`${import.meta.env.BASE_URL}models/`, self.location.origin).href;

// Without this the runtime comes from a public CDN.
const here = (url: string) => new URL(url, self.location.origin).href;
env.backends.onnx.wasm!.wasmPaths = { mjs: here(runtimeJs), wasm: here(runtimeWasm) };

interface Job { id: number; data: Uint8ClampedArray; w: number; h: number }
const SIZE = 1024;
const MODELS = { webgpu: { dtype: 'fp16', bytes: 88.1e6 }, wasm: { dtype: 'q8', bytes: 44.2e6 } } as const;

let device: keyof typeof MODELS | null = null;
let model: Promise<any> | null = null;

async function pickDevice() {
  if (self.name === 'cpu') return 'wasm';
  try {
    const gpu = await (navigator as any).gpu?.requestAdapter();
    return gpu?.features.has('shader-f16') && !gpu.info?.isFallbackAdapter ? 'webgpu' : 'wasm';
  } catch { return 'wasm'; }
}

async function cut({ id, data, w, h }: Job) {
  try {
    device ??= await pickDevice();
    const { dtype, bytes } = MODELS[device];
    model ??= AutoModel.from_pretrained('anime-seg', {
      config: new PretrainedConfig({ model_type: 'isnet' }), device, dtype,
      progress_callback: (p: any) => {
        // Compressed responses carry no usable length, so measure against the known size.
        if (p.status === 'progress' && String(p.file).endsWith('.onnx')) self.postMessage({ progress: Math.min(99, p.loaded / bytes * 100) });
      },
    });
    const net = await model;
    self.postMessage({ progress: 100 });

    // Centred on black, proportions kept: the way the network was trained.
    const ox = (SIZE - w) >> 1, oy = (SIZE - h) >> 1, n = SIZE * SIZE;
    const input = new Float32Array(3 * n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const from = (y * w + x) * 4, to = (y + oy) * SIZE + x + ox;
      for (let c = 0; c < 3; c++) input[c * n + to] = data[from + c] / 255;
    }
    const { mask } = await net({ img: new Tensor('float32', input, [1, 3, SIZE, SIZE]) });
    const out = mask.data as Float32Array;
    for (let i = 0; i < out.length; i += 97) if (!(out[i] >= -.01 && out[i] <= 1.01)) throw new Error('The model returned no usable mask');

    const alpha = new Uint8ClampedArray(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = out[(y + oy) * SIZE + x + ox] * 255;
    self.postMessage({ id, alpha, w, h, device });
  } catch (err) {
    self.postMessage({ id, error: String(err), device });
  }
}

// One picture at a time: a session cannot run two at once.
let queue = Promise.resolve();
self.onmessage = (e: MessageEvent<Job>) => { queue = queue.then(() => cut(e.data)); };
