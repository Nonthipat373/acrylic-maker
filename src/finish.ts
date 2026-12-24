import * as T from 'three';

export type Finish = 'clear' | 'holo' | 'glitter';

/** Film laid over the acrylic. Its colours depend on the viewing angle, so turning the standy makes it play. */
export const film = new T.ShaderMaterial({
  transparent: true, depthWrite: false, side: T.DoubleSide,
  uniforms: { mode: { value: 1 }, strength: { value: 1 } },
  vertexShader: `
    varying vec2 p; varying vec3 v;
    void main() {
      p = position.xy;
      vec4 w = modelMatrix * vec4(position, 1.);
      v = normalize(cameraPosition - w.xyz);
      gl_Position = projectionMatrix * viewMatrix * w;
    }`,
  fragmentShader: `
    uniform int mode; uniform float strength;
    varying vec2 p; varying vec3 v;
    vec2 rnd(vec2 c) { return fract(sin(vec2(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)))) * 43758.5453); }
    vec3 rainbow(float t) { return .5 + .5 * cos(6.28318 * (t + vec3(0., .33, .67))); }
    // Cracked-glass facets: every cell leans its own way.
    vec4 holo() {
      vec2 g = p / 11., c = floor(g), id = c; float d = 9., d2 = 9.;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 n = c + vec2(x, y); float e = length(n + rnd(n) - g);
        if (e < d) { d2 = d; d = e; id = n; } else if (e < d2) d2 = e;
      }
      vec2 r = rnd(id + 7.) - .5;
      float t = dot(v.xy, vec2(1.6, 1.1) + r * 1.4) + dot(p, r) * .03 + p.y * .006 + r.x * .5;
      float flash = pow(.5 + .5 * sin(t * 9. + r.y * 20.), 3.);
      float seam = 1. - smoothstep(.0, .05, d2 - d);
      return vec4(mix(rainbow(t), vec3(1.), .25 + .3 * flash), .2 + .22 * flash + .16 * seam);
    }
    vec4 flakes(float size, float seed) {
      vec2 g = p / size, c = floor(g), r = rnd(c + seed), q = rnd(c + seed + 31.);
      vec2 o = g - c - .3 - .4 * r;
      float a = q.x * 3.14159; o = mat2(cos(a), -sin(a), sin(a), cos(a)) * o;
      float body = 1. - smoothstep(.16, .2, max(abs(o.x) * .87 + abs(o.y) * .5, abs(o.y)));
      float glint = pow(.5 + .5 * sin(dot(v.xy, (r - .5) * 46.) + q.y * 40.), 10.);
      float ray = glint * smoothstep(.5, 0., length(o)) * (smoothstep(.05, 0., abs(o.x)) + smoothstep(.05, 0., abs(o.y)));
      vec3 tint = mix(rainbow(q.y + v.x * .6), vec3(1.), .45 + .55 * glint);
      return vec4(tint, step(.35, q.x) * clamp(body * (.4 + .6 * glint) + ray, 0., 1.));
    }
    void main() {
      if (mode == 1) gl_FragColor = holo();
      else {
        vec4 a = flakes(3.1, 0.), b = flakes(5.3, 90.);
        gl_FragColor = vec4(mix(a.rgb, b.rgb, b.a), max(a.a, b.a) * .85);
      }
      gl_FragColor.a *= strength;
    }`,
});
