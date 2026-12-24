/** What both cut-out workers share: preparing the picture, reading the mask, one picture at a time. */
export interface Job { id: number; data: Uint8ClampedArray; w: number; h: number }
/** Takes a square picture, 3 planes from 0 to 1, and returns one plane of the same size. */
export type Net = (input: Float32Array, size: number) => Promise<Float32Array>;

export const modelUrl = (file: string) => new URL(`${import.meta.env.BASE_URL}models/anime-seg/onnx/${file}`, self.location.origin).href;
export const here = (url: string) => new URL(url, self.location.origin).href;

export function serve(device: 'webgpu' | 'wasm', load: (progress: (percent: number) => void) => Promise<Net>) {
  let net: Promise<Net> | null = null;

  async function cut({ id, data, w, h }: Job) {
    try {
      net ??= load(p => self.postMessage({ progress: Math.min(99, p) }));
      const run = await net;
      self.postMessage({ progress: 100 });

      // Centred on black, proportions kept: the way the network was trained.
      const size = Math.max(w, h), n = size * size, ox = (size - w) >> 1, oy = (size - h) >> 1;
      const input = new Float32Array(3 * n);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const from = (y * w + x) * 4, to = (y + oy) * size + x + ox;
        for (let c = 0; c < 3; c++) input[c * n + to] = data[from + c] / 255;
      }
      const out = await run(input, size);
      for (let i = 0; i < out.length; i += 97) if (!(out[i] >= -.01 && out[i] <= 1.01)) throw new Error('The model returned no usable mask');

      const alpha = new Uint8ClampedArray(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) alpha[y * w + x] = out[(y + oy) * size + x + ox] * 255;
      self.postMessage({ id, alpha, w, h, device });
    } catch (err) {
      self.postMessage({ id, error: String(err), device });
    }
  }

  // A session cannot run two pictures at once.
  let queue = Promise.resolve();
  self.onmessage = (e: MessageEvent<Job>) => { queue = queue.then(() => cut(e.data)); };
}
