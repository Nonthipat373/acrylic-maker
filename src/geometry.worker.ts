import { build, type Kinds, type Mask } from './geometry';

let mask: Mask;
/** Takes a mask once, then any number of orders for exact outlines cut from it. */
addEventListener('message', <K extends keyof Kinds>({ data }: MessageEvent<{ mask: Mask } | { id: number; kind: K; options: Kinds[K]['options'] }>) => {
  if ('mask' in data) mask = data.mask;
  else postMessage({ id: data.id, shape: build(data.kind, mask, data.options) });
});
