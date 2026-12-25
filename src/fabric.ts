import * as T from 'three';

export type Fabric = 'smooth' | 'short' | 'long';
/** Length of the pile in mm on a doll 100 mm tall and how many layers it takes to draw. */
const PILE = { smooth: [0, 1], short: [1.3, 12], long: [4.6, 20] } as const;

/**
 * White fabric printed on one side. The pile is the skin drawn again and again a little further out, each time leaving
 * less of every hair. Hairs carry the colour of the spot they grow from, which softens the print the way real pile does.
 * Everything grows with the doll (`size` is its height in 100 mm), so nothing crawls over it while someone drags the height.
 * Only the pile grows slower: small dolls look fluffier, but keep their face.
 * In a room (see room.ts) a doll takes its light from there: the sun through the window and the shadows of what stands around it.
 */
export const newFabric = (inRoom = false) => new T.ShaderMaterial({
  lights: inRoom, defines: inRoom ? { ROOM: '' } : {},
  // Alpha only says how much of a pixel a hair covers. Written to the canvas it would let the page behind shine through.
  alphaToCoverage: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.ZeroFactor, blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor,
  uniforms: {
    ...(inRoom && T.UniformsUtils.clone(T.UniformsLib.lights)),
    map: { value: null }, pile: { value: 0 }, layers: { value: 1 }, size: { value: 1 },
    light: { value: new T.Vector3(0, 1, 0) }, shade: { value: new T.Color('#aab') },
    dent: { value: new T.Vector4(0, 0, 0, 1) }, press: { value: new T.Vector3() },
  },
  vertexShader: `
    #ifdef ROOM
    #include <common>
    #include <shadowmap_pars_vertex>
    #endif
    uniform float pile, layers, size; uniform vec4 dent; uniform vec3 press;
    attribute float seam;
    varying vec3 p, n, v; varying vec2 at; varying float h, s, front, deep;
    void main() {
      // Outermost layer first, so what it covers need not be drawn.
      h = layers < 2. ? 0. : 1. - float(gl_InstanceID) / (layers - 1.);
      p = position; at = uv; s = seam; front = step(0., position.z);
      vec3 m = normal, x = position, r = position - dent.xyz;
      float g = exp(-dot(r, r) / (dent.w * dent.w));
      x += press * g;
      deep = max(0., -dot(press, m)) / dent.w * g;
      vec3 slope = -2. * r / (dent.w * dent.w) * g;
      m = normalize(m - dot(press, m) * (slope - m * dot(slope, m)));
      // Hairs lie down in swirls.
      vec3 o = p / size;
      float a = 2.6 * sin(o.x * .11 + o.y * .07 + 1.) + 2.2 * sin(o.y * .14 - o.x * .06 + o.z * .1);
      vec3 lie = vec3(cos(a), sin(a), .2 * sin(a * 2.));
      lie = normalize(lie - m * dot(lie, m) + 1e-4);
      x += pile * sqrt(size) * (h * .5 * m + h * h * lie);
      vec4 world = modelMatrix * vec4(x, 1.);
      n = normalize(mat3(modelMatrix) * m);
      v = normalize(cameraPosition - world.xyz);
      gl_Position = projectionMatrix * viewMatrix * world;
      #if defined(ROOM) && NUM_SPOT_LIGHT_COORDS > 0
      vSpotLightCoord[0] = spotLightMatrix[0] * (world + vec4(n * 3., 0.));
      #endif
    }`,
  fragmentShader: `
    #ifdef ROOM
    #include <common>
    #include <lights_pars_begin>
    #include <shadowmap_pars_fragment>
    #endif
    uniform sampler2D map; uniform float pile, layers, size; uniform vec3 light, shade;
    varying vec3 p, n, v; varying vec2 at; varying float h, s, front, deep;
    vec3 rnd(vec3 c) {
      c = fract(c * vec3(.1031, .1030, .0973)); c += dot(c, c.yxz + 33.33);
      return fract((c.xxy + c.yxx) * c.zyx);
    }
    void main() {
      vec3 q = p / size / mix(.3, .62, step(3., pile)), base = floor(q - .5), who = vec3(.5);
      float near = 9., cover = 1.;
      for (int i = 0; i < 8; i++) {
        vec3 c = base + vec3(i & 1, (i >> 1) & 1, i >> 2), r = rnd(c + 200.);
        float d = length(c + .5 + (r - .5) * .9 - q);
        if (d < near) { near = d; who = r; }
      }
      if (h > 0.) {
        float thick = .62 * (1. - h / (.45 + .55 * who.x)), soft = fwidth(near) * .8 + .001;
        cover = smoothstep(thick + soft, thick - soft, near);
        if (cover < .1) discard;
      }
      vec4 ink = texture2D(map, at);
      vec3 cloth = vec3(.93, .925, .915);
      vec3 c = mix(cloth, ink.rgb * .96 + .012, ink.a * front * (.9 - .22 * h * who.y));
      c *= 1. + (who.z - .5) * .1;
      if (layers > 1.) c *= mix(.84, 1., sqrt(max(h, 0.)));
      else c *= .97 + .05 * smoothstep(.2, .6, near);
      vec3 m = normalize(n) * (gl_FrontFacing ? 1. : -1.);
      #ifdef ROOM
      float form = mix(.78, 1.04, smoothstep(0., 6., s / size)) * mix(.88, 1., smoothstep(-2., 14., p.y / size)) * (.86 + .14 * max(0., dot(m, v)));
      vec3 day = getHemisphereLightIrradiance(hemisphereLights[0], (viewMatrix * vec4(m, 0.)).xyz) * form;
      #if NUM_SPOT_LIGHT_COORDS > 0
      vec4 sunAt = vSpotLightCoord[0];
      day += spotLights[0].color * max(0., dot(m, light)) * texture2D(spotLightMap[0], sunAt.xy / sunAt.w).r
        * getShadow(spotShadowMap[0], spotLightShadows[0].shadowMapSize, 1., -.002, 1., sunAt) * smoothstep(-2., 5., s / size);
      #endif
      day *= 1. - .5 * min(1., deep);
      c *= day * RECIPROCAL_PI * (layers > 1. ? 1.24 : 1.1);
      #else
      float lit = clamp((dot(m, light) + .4) / 1.4, 0., 1.);
      lit += (1. - lit) * .62 * pow(max(0., dot(m, v)), 1.6);        // some comes from the viewer, so the far side has a shape too
      lit *= mix(.45, 1., smoothstep(0., 6., s / size)) * mix(.6, 1., smoothstep(-2., 18., p.y / size));
      lit *= 1. - .5 * min(1., deep);              // less sky reaches the bottom of a dent
      c *= mix(shade, vec3(1.08), smoothstep(0., .95, lit));
      // Pile catches light where it is seen edge-on.
      c += cloth * pow(1. - clamp(dot(m, v), 0., 1.), 3.) * .06 * (.3 + lit);
      #endif
      gl_FragColor = vec4(c, cover);
      #include <colorspace_fragment>
    }`,
});

/** From further away `share` of the layers will do. */
export function setPile(fabric: T.ShaderMaterial, f: Fabric, share = 1) {
  const pile = PILE[f][0], layers = Math.ceil(PILE[f][1] * share);
  fabric.uniforms.pile.value = pile;
  fabric.uniforms.layers.value = layers;
  return layers;
}
