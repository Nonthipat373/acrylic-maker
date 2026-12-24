/** Backdrop colours taken from the artwork itself. No DOM. */
export interface Paper { name: string; paper: string; ink: string; dark: boolean }

const lin = (v: number) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
const gam = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055)));

export function toOklch(r: number, g: number, b: number): [number, number, number] {
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(.4122214708 * R + .5363325363 * G + .0514459929 * B);
  const m = Math.cbrt(.2119034982 * R + .6806995451 * G + .1073969566 * B);
  const s = Math.cbrt(.0883024619 * R + .2817188376 * G + .6299787005 * B);
  const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const c = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, Math.hypot(a, c), (Math.atan2(c, a) * 180 / Math.PI + 360) % 360];
}

export function hex(L: number, C: number, h: number): string {
  // Lower the chroma until the colour exists in sRGB, so hues never shift from clipping.
  for (; ; C -= .005) {
    const a = Math.max(0, C) * Math.cos(h * Math.PI / 180), b = Math.max(0, C) * Math.sin(h * Math.PI / 180);
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3;
    const m = (L - .1055613458 * a - .0638541728 * b) ** 3;
    const s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
    if (C <= 0 || rgb.every(v => v > -.001 && v < 1.001)) return '#' + rgb.map(v => gam(v).toString(16).padStart(2, '0')).join('');
  }
}

const NAMES: [number, string][] = [[15, 'ชมพู'], [45, 'แดงอิฐ'], [75, 'ส้ม'], [110, 'เหลือง'], [160, 'เขียว'], [205, 'เขียวน้ำทะเล'], [265, 'ฟ้า'], [310, 'ม่วง'], [361, 'ชมพู']];
const nameOf = (h: number) => NAMES.find(([to]) => h < to)![1];
const apart = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180);

/** Hues of the artwork, strongest first. */
function hues(rgba: Uint8ClampedArray): number[] {
  const bins = new Float64Array(24);
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const [L, C, h] = toOklch(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (C > .035 && L > .2) bins[Math.floor(h / 15) % 24] += C;
  }
  return [...bins.keys()].filter(i => bins[i] > 0).sort((a, b) => bins[b] - bins[a]).map(i => i * 15 + 7.5);
}

/** The artwork's main colour, strong enough for enamel and cord. */
export const mainColour = (rgba: Uint8ClampedArray) => hex(.72, .17, hues(rgba)[0] ?? 80);

export function papers(rgba: Uint8ClampedArray): Paper[] {
  const order = hues(rgba);
  const main = order[0] ?? 80;                                   // black-and-white art still gets colour
  const opposite = (main + 180) % 360;
  const second = order.find(h => apart(h, main) > 40 && apart(h, opposite) > 30) ?? (main + 100) % 360;
  const light = (h: number, L: number, C: number): Paper => ({ name: `สี${nameOf(h)}`, paper: hex(L, C, h), ink: hex(.3, .09, h), dark: false });
  return [
    light(opposite, .79, .1),
    light(main, .87, .1),
    light(second, .82, .1),
    { name: 'สีขาว', paper: hex(.95, .008, opposite), ink: hex(.3, .07, opposite), dark: false },
    { name: 'กลางคืน', paper: hex(.27, .07, opposite), ink: hex(.3, .09, opposite), dark: true },
  ];
}
