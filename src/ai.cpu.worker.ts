import * as ort from 'onnxruntime-web/wasm';
import runtimeWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { here, modelUrl, serve } from './ai';

// The plain runtime: half the size of the one with WebGPU in it, which matters on a phone.
ort.env.wasm.wasmPaths = { wasm: here(runtimeWasm) };
ort.env.wasm.numThreads = 1;

const MODEL = modelUrl('model_uint8.onnx'), STORE = 'acrylic-maker', BYTES = 44.2e6;   // compressed responses carry no usable length

/** Kept by the browser after the first download, since this worker is started anew for every picture. */
async function download(progress: (percent: number) => void): Promise<ArrayBuffer> {
  const store = await self.caches?.open(STORE).catch(() => null);   // missing in some private windows and on plain http
  const kept = await store?.match(MODEL);
  if (kept) return kept.arrayBuffer();
  const res = await fetch(MODEL);
  if (!res.ok) throw new Error(`${res.status} for the model`);
  let got = 0;
  const counted = new Response(res.body!.pipeThrough(new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, out) { progress((got += chunk.length) / BYTES * 100); out.enqueue(chunk); },
  })));
  // Through the store rather than beside it, so there is never a second copy in memory.
  if (store) try {
    await store.put(MODEL, counted);
    return await (await store.match(MODEL))!.arrayBuffer();
  } catch { return (await fetch(MODEL)).arrayBuffer(); }   // no room to keep it
  return counted.arrayBuffer();
}

serve('wasm', async progress => {
  const net = await ort.InferenceSession.create(new Uint8Array(await download(progress)), { executionProviders: ['wasm'] }).catch(async e => {
    await self.caches?.delete(STORE).catch(() => false);   // a bad copy would fail every time
    throw e;
  });
  return async (input, size) => (await net.run({ img: new ort.Tensor('float32', input, [1, 3, size, size]) })).mask.data as Float32Array;
});
