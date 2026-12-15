/**
 * Particles around the rose, all animated on the GPU:
 *  - dust: thousands of glowing points; most fly into the petals and dissolve,
 *          the rest keep drifting as a soft haze
 *  - aura: floating words that settle into slow orbits once the rose is complete
 *  - burst: a recycled pool of words released where the rose is clicked
 * Buffers are allocated once; animation only changes uniforms (and, for a burst,
 * rewrites a few slots of an existing array).
 */
import * as THREE from './vendor/three.bundle.js';
import { TIMELINE } from './animation.js';

const lin = (c) => Math.pow(c, 2.2);
const PALETTE = [
  [1.0, 0.45, 0.75], // pink
  [0.95, 0.24, 0.8], // magenta
  [1.0, 0.35, 0.45], // soft red
  [1.0, 0.9, 0.96], // white
  [0.75, 0.55, 1.0], // a touch of violet
];
function paletteColor(rng) {
  const r = rng();
  const c = r < 0.34 ? PALETTE[0] : r < 0.6 ? PALETTE[1] : r < 0.8 ? PALETTE[2] : r < 0.93 ? PALETTE[3] : PALETTE[4];
  return [lin(c[0]), lin(c[1]), lin(c[2])];
}

/* ------------------------------------------------------------------ */
/* Dust                                                                */
/* ------------------------------------------------------------------ */

function createDust(count, samples, rng) {
  const start = new Float32Array(count * 3);
  const target = new Float32Array(count * 3);
  const info = new Float32Array(count * 4);
  const color = new Float32Array(count * 3);
  const T = TIMELINE;
  const sampleCount = samples.length / 3;
  for (let i = 0; i < count; i++) {
    const u = rng() * 2 - 1, th = rng() * Math.PI * 2, q = Math.sqrt(1 - u * u);
    const rad = 1.5 + Math.pow(rng(), 0.6) * 10;
    start[i * 3] = q * Math.cos(th) * rad;
    start[i * 3 + 1] = -0.6 + u * rad * 0.75;
    start[i * 3 + 2] = q * Math.sin(th) * rad;
    const converge = rng() < 0.6;
    const s = Math.floor(rng() * sampleCount) * 3;
    target[i * 3] = samples[s]; target[i * 3 + 1] = samples[s + 1]; target[i * 3 + 2] = samples[s + 2];
    info[i * 4] = T.appearStart * 0.5 + rng() * (T.appearEnd - T.appearStart * 0.5);
    info[i * 4 + 1] = converge ? T.formStart + rng() * (T.petalsSpan + 3) : -1; // -1: stays in the haze
    info[i * 4 + 2] = 2.2 + rng() * 2.4;
    info[i * 4 + 3] = rng();
    const c = paletteColor(rng);
    color.set(c, i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(start, 3));
  g.setAttribute('aTarget', new THREE.BufferAttribute(target, 3));
  g.setAttribute('aInfo', new THREE.BufferAttribute(info, 4));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uMotion: { value: 1 }, uFade: { value: 1 },
      uPixel: { value: 1 }, uSize: { value: 26 },
    },
    vertexShader: /* glsl */`
      attribute vec3 aTarget;
      attribute vec4 aInfo; // appear, depart (-1 = never), duration, seed
      attribute vec3 aColor;
      uniform float uTime, uMotion, uFade, uPixel, uSize;
      varying vec3 vColor;
      varying float vAlpha;
      vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c*p.x + s*p.z, p.y, -s*p.x + c*p.z); }
      void main() {
        float seed = aInfo.w;
        float tt = uTime * uMotion;
        vec3 drift = vec3(sin(tt*0.21 + seed*50.0), sin(tt*0.17 + seed*31.0), cos(tt*0.19 + seed*17.0)) * (0.3 + 0.5*fract(seed*3.0)) * uMotion;
        vec3 p = rotY(position + drift, tt * 0.012 * (0.4 + seed));
        float alpha = smoothstep(aInfo.x, aInfo.x + 2.0, uTime);
        if (aInfo.y > 0.0) {
          float k = clamp((uTime - aInfo.y) / aInfo.z, 0.0, 1.0);
          float e = k * k * (3.0 - 2.0 * k);
          vec3 q = mix(p, aTarget, e);
          q = rotY(q, (1.0 - e) * (1.0 - e) * 2.2);
          p = q;
          alpha *= 1.0 - smoothstep(0.82, 1.0, k); // dissolves into the petal
        } else {
          alpha *= 0.4;
        }
        float tw = 0.55 + 0.45 * sin(uTime * (1.5 + 2.0 * seed) + seed * 80.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = uSize * uPixel * (0.35 + 0.9 * fract(seed * 7.0)) / max(0.5, -mv.z);
        vColor = aColor;
        vAlpha = alpha * tw * uFade;
      }
    `,
    fragmentShader: /* glsl */`
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r2 = dot(d, d) * 4.0;
        float a = exp(-r2 * 4.5) * vAlpha;
        if (a < 0.004) discard;
        gl_FragColor = vec4(vColor * a, a);
      }
    `,
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const points = new THREE.Points(g, m);
  points.frustumCulled = false;
  points.renderOrder = 3;
  return points;
}

/* ------------------------------------------------------------------ */
/* Camera-facing word quads (aura + burst)                             */
/* ------------------------------------------------------------------ */

const BILLBOARD_FRAG = /* glsl */`
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float a = texture2D(uAtlas, vUv).a * vAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor * a, a);
  }
`;

function quadGeometry(count, attrs) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  for (const [name, size] of Object.entries(attrs)) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * size), size);
    g.setAttribute(name, a);
  }
  g.instanceCount = count;
  return g;
}

function createAura(count, atlas, rng, h) {
  const g = quadGeometry(count, { aStart: 3, aOrbit: 4, aUV: 4, aSize: 2, aColor: 3, aInfo: 2 });
  const A = g.attributes;
  const ids = [];
  for (let i = 0; i < atlas.entries.length; i++) if (i !== atlas.dotIndex) ids.push(i);
  for (let i = 0; i < count; i++) {
    const dot = rng() < 0.3;
    const e = atlas.entries[dot ? atlas.dotIndex : ids[Math.floor(rng() * ids.length)]];
    const u = rng() * 2 - 1, th = rng() * Math.PI * 2, q = Math.sqrt(1 - u * u);
    const rad = 2 + rng() * 6;
    A.aStart.setXYZ(i, q * Math.cos(th) * rad, -0.6 + u * rad * 0.7, q * Math.sin(th) * rad);
    // radius, angular speed, tilt, phase
    A.aOrbit.setXYZW(i, 1.45 + rng() * 1.4, (0.08 + rng() * 0.16) * (rng() < 0.85 ? 1 : -1), (rng() - 0.5) * 0.9, rng() * Math.PI * 2);
    A.aUV.setXYZW(i, e.u0, e.v0, e.u1, e.v1);
    const hh = dot ? h * (1.2 + rng() * 1.6) : h * (1.0 + rng() * 0.7);
    A.aSize.setXY(i, hh * e.aspect, hh);
    const c = paletteColor(rng);
    A.aColor.setXYZ(i, c[0], c[1], c[2]);
    A.aInfo.setXY(i, TIMELINE.appearStart + rng() * 4.5, rng());
  }
  const m = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas.texture }, uTime: { value: 0 }, uMotion: { value: 1 }, uFade: { value: 1 }, uOrbit: { value: 0 } },
    vertexShader: /* glsl */`
      attribute vec3 aStart;
      attribute vec4 aOrbit;
      attribute vec4 aUV;
      attribute vec2 aSize;
      attribute vec3 aColor;
      attribute vec2 aInfo;
      uniform float uTime, uMotion, uFade, uOrbit;
      varying vec2 vUv; varying vec3 vColor; varying float vAlpha;
      void main() {
        float seed = aInfo.y;
        float tt = uTime * uMotion;
        vec3 drift = vec3(sin(tt*0.3 + seed*40.0), sin(tt*0.23 + seed*21.0), cos(tt*0.27 + seed*11.0)) * 0.4 * uMotion;
        vec3 floating = aStart + drift;
        float ang = aOrbit.w + tt * aOrbit.y;
        vec3 o = vec3(cos(ang) * aOrbit.x, 0.0, sin(ang) * aOrbit.x);
        float c = cos(aOrbit.z), s = sin(aOrbit.z);
        o = vec3(o.x, o.y * c - o.z * s, o.y * s + o.z * c);
        o.y += 0.25 + sin(tt * 0.5 + seed * 9.0) * 0.12;
        vec3 p = mix(floating, o, smoothstep(0.0, 1.0, uOrbit));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        mv.xy += position.xy * aSize;
        gl_Position = projectionMatrix * mv;
        vUv = vec2(mix(aUV.x, aUV.z, position.x + 0.5), mix(aUV.y, aUV.w, 0.5 - position.y));
        vColor = aColor;
        float tw = 0.6 + 0.4 * sin(uTime * 1.7 + seed * 50.0);
        vAlpha = smoothstep(aInfo.x, aInfo.x + 2.0, uTime) * tw * uFade * 0.75 * smoothstep(0.9, 2.4, -mv.z);
      }
    `,
    fragmentShader: BILLBOARD_FRAG,
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  return mesh;
}

function createBurst(count, atlas, rng, h) {
  const g = quadGeometry(count, { aOrigin: 3, aVel: 3, aBirth: 1, aUV: 4, aSize: 2, aColor: 3 });
  g.attributes.aBirth.array.fill(-100);
  const m = new THREE.ShaderMaterial({
    uniforms: { uAtlas: { value: atlas.texture }, uClock: { value: 0 }, uLife: { value: 2.8 } },
    vertexShader: /* glsl */`
      attribute vec3 aOrigin;
      attribute vec3 aVel;
      attribute float aBirth;
      attribute vec4 aUV;
      attribute vec2 aSize;
      attribute vec3 aColor;
      uniform float uClock, uLife;
      varying vec2 vUv; varying vec3 vColor; varying float vAlpha;
      void main() {
        float age = uClock - aBirth;
        float live = step(0.0, age) * step(age, uLife);
        float drag = 1.6;
        vec3 p = aOrigin + aVel * (1.0 - exp(-drag * age)) / drag + vec3(0.0, 0.12 * age * age * 0.5, 0.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float grow = smoothstep(0.0, 0.25, age);
        mv.xy += position.xy * aSize * (0.4 + 0.6 * grow) * live;
        gl_Position = projectionMatrix * mv;
        vUv = vec2(mix(aUV.x, aUV.z, position.x + 0.5), mix(aUV.y, aUV.w, 0.5 - position.y));
        vColor = aColor;
        float x = clamp(age / uLife, 0.0, 1.0);
        vAlpha = live * grow * pow(1.0 - x, 1.6);
      }
    `,
    fragmentShader: BILLBOARD_FRAG,
    transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;

  const ids = [];
  for (let i = 0; i < atlas.entries.length; i++) if (i !== atlas.dotIndex) ids.push(i);
  let cursor = 0;
  const dir = new THREE.Vector3();
  /** Releases `n` words at a world-space point. Reuses the oldest slots. */
  function spawn(point, normal, clock, n = 34) {
    const A = g.attributes;
    for (let k = 0; k < n; k++) {
      const i = cursor; cursor = (cursor + 1) % count;
      const dot = rng() < 0.35;
      const e = atlas.entries[dot ? atlas.dotIndex : ids[Math.floor(rng() * ids.length)]];
      const u = rng() * 2 - 1, th = rng() * Math.PI * 2, q = Math.sqrt(1 - u * u);
      dir.set(q * Math.cos(th), u, q * Math.sin(th));
      if (normal) dir.addScaledVector(normal, 0.9).normalize();
      const sp = 0.5 + rng() * 1.3;
      A.aOrigin.setXYZ(i, point.x, point.y, point.z);
      A.aVel.setXYZ(i, dir.x * sp, dir.y * sp + 0.15, dir.z * sp);
      A.aBirth.setX(i, clock + rng() * 0.12);
      A.aUV.setXYZW(i, e.u0, e.v0, e.u1, e.v1);
      const hh = dot ? h * (1.5 + rng() * 2) : h * (1.4 + rng() * 1.1);
      A.aSize.setXY(i, hh * e.aspect, hh);
      const c = paletteColor(rng);
      A.aColor.setXYZ(i, c[0] * 1.3, c[1] * 1.3, c[2] * 1.3);
    }
    for (const name of ['aOrigin', 'aVel', 'aBirth', 'aUV', 'aSize', 'aColor']) A[name].needsUpdate = true;
  }
  function clear() {
    g.attributes.aBirth.array.fill(-100);
    g.attributes.aBirth.needsUpdate = true;
  }
  return { mesh, spawn, clear };
}

/* ------------------------------------------------------------------ */

/**
 * @param atlas  text atlas from translations.js
 * @param rose   result of buildRose
 * @param quality { dust, aura, wordHeight }
 * @param parents { spinGroup, auraGroup, scene }
 */
export function createParticles(atlas, rose, quality, rng, parents) {
  const dust = createDust(quality.dust, rose.samples, rng);
  parents.spinGroup.add(dust);
  const aura = createAura(quality.aura, atlas, rng, quality.wordHeight * 1.3);
  parents.auraGroup.add(aura);
  const burst = createBurst(quality.burst, atlas, rng, quality.wordHeight * 1.2);
  parents.scene.add(burst.mesh);
  let clock = 0;

  return {
    dust, aura, burst,
    setPixelRatio(pr) { dust.material.uniforms.uPixel.value = pr * (window.innerHeight / 900); },
    reset() { burst.clear(); },
    burstAt(point, normal) { burst.spawn(point, normal, clock); },
    /** t: timeline seconds, orbit: 0..1 how far the aura has settled into orbit */
    update(t, dt, motion, fade, orbit) {
      clock += dt;
      const du = dust.material.uniforms;
      du.uTime.value = t; du.uMotion.value = motion; du.uFade.value = fade;
      const au = aura.material.uniforms;
      au.uTime.value = t; au.uMotion.value = motion; au.uFade.value = fade; au.uOrbit.value = orbit;
      burst.mesh.material.uniforms.uClock.value = clock;
    },
  };
}
