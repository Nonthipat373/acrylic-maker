import { AutoModel, PretrainedConfig, Tensor, env } from '@huggingface/transformers';
import runtimeJs from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import runtimeWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { here, serve } from './ai';

// The model is served with the site itself; see tools/build-model.py and public/models/anime-seg/NOTICE.txt.
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = here(`${import.meta.env.BASE_URL}models/`);
// Without this the runtime comes from a public CDN.
env.backends.onnx.wasm!.wasmPaths = { mjs: here(runtimeJs), wasm: here(runtimeWasm) };

const BYTES = 88.1e6;   // compressed responses carry no usable length
serve('webgpu', async progress => {
  const net = await AutoModel.from_pretrained('anime-seg', {
    config: new PretrainedConfig({ model_type: 'isnet' }), device: 'webgpu', dtype: 'fp16',
    progress_callback: (p: any) => { if (p.status === 'progress' && String(p.file).endsWith('.onnx')) progress(p.loaded / BYTES * 100); },
  }) as any;
  return async (input, size) => (await net({ img: new Tensor('float32', input, [1, 3, size, size]) })).mask.data;
});
