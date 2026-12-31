/**
 * Shared GLSL for the point-cloud tree, snow, stars, wishes and fireworks.
 * All additive materials use premultiplied alpha + ONE/ONE blending so that
 * hot values above 1.0 roll off through ACES tone mapping.
 */

export const CLOUD_VERT = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uDpr;
uniform float uIntro;
uniform float uBrightness;
uniform float uGrow;
uniform vec3 uWaveOrigin;
uniform float uWaveStart;
uniform float uWaveStrength;

attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
attribute float aTwinkle;

varying vec3 vColor;
varying float vFade;

void main() {
  vec3 p = position;

#if USE_SWAY
  p.x += sin(uTime * 0.55 + aPhase * 6.2831 + p.y * 1.15) * 0.018;
  p.z += cos(uTime * 0.47 + aPhase * 4.7 + p.y * 0.95) * 0.014;
#endif

  float tw = 1.0 - aTwinkle + aTwinkle * (0.32 + 0.68 * (0.5 + 0.5 * sin(uTime * aSpeed + aPhase * 6.2831)));
  tw = max(tw, 0.0);

  float wave = 0.0;
#if USE_WAVE
  float wt = uTime - uWaveStart;
  if (wt > 0.0 && wt < 4.5) {
    float dd = distance(p, uWaveOrigin);
    float front = wt * 3.05 + 0.12;
    float band = exp(-pow((dd - front) / 0.5, 2.0));
    wave = band * exp(-wt * 1.05) * uWaveStrength;
  }
#endif

  float fade = 1.0;
#if USE_TREE_REVEAL
  float hn = clamp((p.y + 2.45) / 5.8, 0.0, 1.0);
  fade = smoothstep(0.0, 0.34, uIntro * 1.95 - hn * 0.88);
#endif

  float glit = 0.0;
#if USE_GLITTER
  glit = pow(0.5 + 0.5 * sin(uTime * aSpeed * 0.8 + aPhase * 43.0), 12.0) * 2.2;
#endif

  vColor = aColor * (tw + wave * 2.4 + glit * aTwinkle) * uBrightness;
  vFade = fade;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float sz = aSize * uPixelScale / max(-mv.z, 0.35) * (1.0 + wave * 0.85 + uGrow);
  gl_PointSize = clamp(sz, 1.0, 110.0 * uDpr);
  gl_Position = projectionMatrix * mv;
}
`;

export const CLOUD_FRAG = /* glsl */ `
uniform float uOpacity;

varying vec3 vColor;
varying float vFade;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;

  float alpha = 0.0;

#if POINT_SHAPE == 0
  // soft round dust
  alpha = pow(max(1.0 - d, 0.0), 1.8) * 0.95 + exp(-d * d * 9.0) * 0.25;
#elif POINT_SHAPE == 1
  // four-point sparkle
  vec2 q = abs(c) * 2.0;
  float rayH = exp(-q.y * q.y * 180.0) * exp(-q.x * 2.6) * (1.0 - smoothstep(0.15, 1.0, q.x));
  float rayV = exp(-q.x * q.x * 180.0) * exp(-q.y * 2.6) * (1.0 - smoothstep(0.15, 1.0, q.y));
  float core = exp(-d * d * 26.0);
  alpha = (core * 1.2 + (rayH + rayV) * 0.62) * (1.0 - smoothstep(0.78, 1.0, d));
#elif POINT_SHAPE == 2
  // soft bokeh: coloured halo + glassy disc + warm core
  float halo = exp(-d * d * 2.5) * 0.26;
  float disc = (1.0 - smoothstep(0.84, 1.0, d)) * 0.17 + (1.0 - smoothstep(0.54, 0.74, d)) * 0.21;
  float core = exp(-d * d * 34.0) * 0.62;
  alpha = (halo + disc + core) * (1.0 - smoothstep(0.93, 1.0, d));
#else
  // feathery foliage tuft
  float fluff = 1.0 - smoothstep(0.18, 1.0, d);
  alpha = pow(fluff, 1.35) * 0.95 + exp(-d * d * 5.0) * 0.18;
#endif

#if USE_NORMAL
  gl_FragColor = vec4(vColor, clamp(alpha, 0.0, 1.0) * uOpacity * vFade);
  #include <colorspace_fragment>
#else
  // The canvas is composited with premultiplied alpha. Writing alpha 0 keeps
  // the drawing buffer transparent so the CSS aurora shows through and the
  // sprite light is added on top of it by the browser compositor.
  gl_FragColor = vec4(vColor * alpha * vFade, 0.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#endif
}
`;

export const ORBIT_VERT = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uDpr;
uniform float uBrightness;

attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;
attribute float aTwinkle;
attribute vec4 aOrbit; // radius, baseY, angle, angular speed

varying vec3 vColor;
varying float vFade;

void main() {
  float ang = aOrbit.z + uTime * aOrbit.w;
  float rad = aOrbit.x + sin(uTime * 0.27 + aPhase * 9.0) * 0.14;
  vec3 p = vec3(
    cos(ang) * rad,
    aOrbit.y + sin(uTime * 0.6 + aPhase * 6.2831) * 0.22,
    sin(ang) * rad
  );

  float tw = 1.0 - aTwinkle + aTwinkle * (0.25 + 0.75 * (0.5 + 0.5 * sin(uTime * aSpeed + aPhase * 6.2831)));
  vColor = aColor * tw * uBrightness;
  vFade = 1.0;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(aSize * uPixelScale / max(-mv.z, 0.3), 1.0, 90.0 * uDpr);
  gl_Position = projectionMatrix * mv;
}
`;

export const SNOW_VERT = /* glsl */ `
uniform float uTime;
uniform float uSnowTime;
uniform float uPixelScale;
uniform float uDpr;
uniform float uBrightness;

attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;
attribute float aSpeed;

varying vec3 vColor;
varying float vFade;

void main() {
  float span = 11.6;
  float fall = mod(position.y - uSnowTime * aSpeed, span);
  float yy = fall - 3.4;
  float xx = position.x
    + sin(uSnowTime * 0.32 * (0.6 + aPhase) + aPhase * 19.0 + position.y * 0.45) * 0.55
    + sin(uSnowTime * 0.11 + position.z * 0.3) * 0.35;
  float zz = position.z + cos(uSnowTime * 0.22 + aPhase * 13.0) * 0.28;
  vec3 p = vec3(xx, yy, zz);

  float edge = smoothstep(0.0, 0.7, fall) * (1.0 - smoothstep(span - 0.7, span, fall));
  float tw = 0.75 + 0.25 * sin(uSnowTime * aSpeed * 0.9 + aPhase * 6.2831);
  vColor = aColor * tw * uBrightness;
  vFade = edge;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(aSize * uPixelScale / max(-mv.z, 0.5), 1.0, 56.0 * uDpr);
  gl_Position = projectionMatrix * mv;
}
`;

export const SPARK_VERT = /* glsl */ `
uniform float uTime;
uniform float uPixelScale;
uniform float uDpr;

attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;

varying vec3 vColor;
varying float vFade;

void main() {
  float tw = 0.72 + 0.28 * sin(uTime * 26.0 + aPhase * 6.2831);
  vColor = aColor * tw;
  vFade = 1.0;

  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uPixelScale / max(-mv.z, 0.3), 1.0, 96.0 * uDpr);
  gl_Position = projectionMatrix * mv;
}
`;

export const GROUND_VERT = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const GROUND_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIntro;

varying vec2 vUv;

void main() {
  vec2 c = (vUv - 0.5) * 2.0;
  float d = length(c);
  float reveal = smoothstep(0.12, 0.75, uIntro);

  float base = exp(-d * d * 5.4);
  float halo = exp(-d * d * 2.3) * 0.3;
  float ang = atan(c.y, c.x);
  float rings = 0.5 + 0.5 * sin(d * 19.0 - uTime * 0.9 + sin(ang * 3.0 + uTime * 0.25) * 1.6);

  vec3 teal = vec3(0.012, 0.135, 0.105);
  vec3 gold = vec3(0.3, 0.175, 0.055);
  vec3 rose = vec3(0.2, 0.042, 0.06);

  vec3 col = mix(teal, gold, smoothstep(0.0, 0.5, d) * 0.65);
  col = mix(col, rose, smoothstep(0.38, 0.85, d) * 0.32);
  float glow = base * (0.62 + 0.16 * rings) + halo * 0.24 * rings;
  float edge = 1.0 - smoothstep(0.62, 1.0, d);

  gl_FragColor = vec4(col * glow * edge * reveal * 0.95, 0.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
