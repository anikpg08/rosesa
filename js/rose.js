/**
 * Rose construction.
 *
 * The flower is described by parametric surfaces (petals, sepals, leaflets) and
 * swept tubes (stem, leaf stalks). Words are laid along each surface in rows
 * that follow its real curvature: every word gets a position, the surface normal
 * and the writing direction at that spot. All words become ONE instanced mesh;
 * a shader flies each word from its floating start point to its place on the
 * flower, so the CPU does no per-word work while animating.
 *
 * Thin dark "backing" surfaces with the same geometry fade in at the end. They
 * give the flower solidity and hide words that are behind a petal.
 */
import * as THREE from './vendor/three.bundle.js';
import { PhrasePicker } from './translations.js';
import { TIMELINE, focusDistanceFactor } from './animation.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const deg = THREE.MathUtils.degToRad;
const lin = (c) => Math.pow(c, 2.2); // sRGB-ish authoring -> linear

/* ------------------------------------------------------------------ */
/* Surfaces                                                            */
/* ------------------------------------------------------------------ */

/** Rose petal outline: narrow claw at the base, widest high up, broad rounded top. */
function petalProfile(b) {
  if (b < 0.7) return 0.14 + 0.86 * Math.pow(Math.sin((b / 0.7) * Math.PI * 0.5), 0.85);
  const q = (b - 0.7) / 0.3;
  return Math.pow(Math.max(0, 1 - q * q), 0.42);
}

/**
 * One petal: a soft, cupped sheet on a loose spiral around the stem axis.
 * Every petal gets its own size, lean, skew and twist, a wavy (ruffled) rim, and
 * (from the middle of the flower outward) a rim that rolls back and down the way
 * real rose petals do. The heart's petals stay tightly cupped and lean inward.
 */
class PetalSurface {
  constructor(i, count, rng) {
    const t = count > 1 ? i / (count - 1) : 1; // 0 = heart of the rose, 1 = outermost
    this.t = t;
    // loose spiral: golden angle plus generous jitter so no regular pattern shows
    this.theta = i * 2.39996323 + (rng() - 0.5) * 0.6;
    this.H = lerp(0.5, 1.1, Math.pow(t, 0.6)) * (0.86 + rng() * 0.26);
    this.W = lerp(0.19, 0.54, Math.pow(t, 0.8)) * (0.85 + rng() * 0.3);
    this.maxWrap = lerp(1.5, 0.9, t);
    this.cup = lerp(0.42, 0.2, t) * (0.8 + rng() * 0.4);           // edges curl toward the centre
    this.roll = lerp(0.0, 0.34, smoothstep(0.25, 1, t)) * (0.7 + rng() * 0.6); // rim rolls back
    this.skew = (rng() - 0.5) * 0.35;                                 // lopsided outline
    this.twist = (rng() - 0.5) * 0.4;                                 // petal turns as it rises
    this.ruffle = lerp(0.004, 0.022, t) * (0.6 + rng() * 0.8);
    this.ph = [rng() * 6.28, rng() * 6.28, rng() * 6.28, rng() * 6.28];
    const r0 = lerp(0.05, 0.19, t) * (0.9 + rng() * 0.2);
    const y0 = lerp(0.1, -0.12, Math.pow(t, 0.8)) + (rng() - 0.5) * 0.03;
    // bowl-shaped profile: out at the base, upright in the middle, tips roll out (outer) or in (heart)
    const phiBase = deg(lerp(30, 50, Math.pow(t, 0.9)) + (rng() - 0.5) * 10);
    const phiMid = deg(lerp(0, 22, t) + (rng() - 0.5) * 8);
    const curl = deg(lerp(-28, 34, Math.pow(t, 1.4)) + (rng() - 0.5) * 14);
    // midline in the (radius, height) plane, integrated in equal arc steps
    const n = 48;
    this.n = n;
    this.mr = new Float32Array(n + 1);
    this.my = new Float32Array(n + 1);
    let r = r0, y = y0;
    for (let k = 0; k <= n; k++) {
      this.mr[k] = r; this.my[k] = y;
      const v = k / n;
      const phi = lerp(phiBase, phiMid, smoothstep(0, 0.5, v)) + curl * Math.pow(smoothstep(0.42, 1, v), 1.5);
      r += Math.sin(phi) * this.H / n;
      y += Math.cos(phi) * this.H / n;
      if (r < 0.03) r = 0.03;
    }
  }
  width(b) {
    const ph = this.ph;
    return this.W * petalProfile(b) * (1 + 0.06 * Math.sin(b * 13 + ph[0]) + 0.03 * Math.sin(b * 29 + ph[1]));
  }
  pos(a, b, out) {
    const f = clamp01(b) * this.n;
    const k = Math.min(this.n - 1, Math.floor(f));
    const fr = f - k;
    const R = lerp(this.mr[k], this.mr[k + 1], fr);
    const Y = lerp(this.my[k], this.my[k + 1], fr);
    const w = this.width(b);
    const ph = this.ph;
    // lopsided outline and a slow twist
    const s = a * w + this.skew * w * b * (1 - 0.5 * a * a);
    const Reff = Math.max(R, 0.05);
    const ang = (s / w || 0) * this.maxWrap * Math.tanh((w / Reff) / this.maxWrap) + this.twist * b * b;
    const a2 = a * a;
    // cupping: the edges come in toward the flower's centre (most near the base)
    let rr = R - this.cup * this.W * a2 * (1 - 0.55 * b);
    let yy = Y;
    // rolled-back rim: the top edge and upper sides curl outward and down
    const rim = Math.pow(smoothstep(0.5, 1, b), 2) * (0.35 + 0.65 * a2) + Math.pow(Math.abs(a), 3) * smoothstep(0.3, 0.9, b) * 0.5;
    const roll = this.roll * this.H * rim;
    rr += roll;
    yy -= roll * 0.55;
    // ruffled, wavy rim
    const wave = this.ruffle * (Math.sin(a * 9 + ph[2] + b * 4) + 0.6 * Math.sin(a * 17 + ph[3])) * smoothstep(0.45, 1, Math.max(b, Math.abs(a)));
    rr += wave;
    yy += wave * 0.4;
    out.set(rr * Math.cos(this.theta + ang), yy, rr * Math.sin(this.theta + ang));
    return out;
  }
}

function leafProfile(b) {
  return Math.pow(Math.sin(Math.PI * Math.pow(clamp01(b), 0.72)), 0.9);
}

/** Leaflet or sepal: pointed, folded along the midrib, arching under its weight. */
class LeafSurface {
  constructor({ origin, dir, up = new THREE.Vector3(0, 1, 0), L, W, fold = 0.25, arch = 0.25, serrate = 0.07, pointy = false }) {
    this.O = origin.clone();
    this.D = dir.clone().normalize();
    this.S = new THREE.Vector3().crossVectors(up, this.D);
    if (this.S.lengthSq() < 1e-6) this.S.set(1, 0, 0);
    this.S.normalize();
    this.U = new THREE.Vector3().crossVectors(this.S, this.D).normalize();
    if (this.U.dot(up) < 0) { this.U.negate(); this.S.negate(); }
    Object.assign(this, { L, W, fold, arch, serrate, pointy });
  }
  width(b) {
    const p = this.pointy ? Math.pow(Math.sin(Math.PI * Math.pow(clamp01(b), 0.45)), 1.4) * (1 - b * 0.5) : leafProfile(b);
    return this.W * p * (1 - this.serrate * Math.pow(Math.abs(Math.sin(b * Math.PI * 12)), 4));
  }
  pos(a, b, out) {
    const s = a * this.width(b);
    const along = this.L * b;
    const lift = this.fold * Math.abs(s) - this.arch * this.L * b * b;
    out.copy(this.O)
      .addScaledVector(this.D, along * (1 - 0.15 * this.arch * b))
      .addScaledVector(this.S, s)
      .addScaledVector(this.U, lift);
    return out;
  }
}

/* ------------------------------------------------------------------ */
/* Word buffer                                                         */
/* ------------------------------------------------------------------ */

const FLOATS = { target: 3, normal: 3, tangent: 3, start: 3, uv: 4, size: 2, color: 3, timing: 4, pivot: 3, bloom: 4 };
const NO_BLOOM = { pivot: [0, 0, 0], theta: 0, close: 0, start: 0, dur: 1 };

class WordBuffer {
  constructor(atlas, rng) {
    this.atlas = atlas;
    this.rng = rng;
    this.picker = new PhrasePicker(atlas.entries, atlas.dotIndex, rng);
    this.a = {};
    for (const k in FLOATS) this.a[k] = [];
    this.count = 0;
    this.langUse = new Map();
    this.bloomCtx = NO_BLOOM; // hinge used by the words being pushed (petals only)
    this.rowInfo = null;      // { tp, side, b } of the petal row being laid, for close-ups
    this.meta = [];
    this.maxH = 0;
  }
  push(p, n, t, idx, h, color, timing) {
    const e = this.atlas.entries[idx];
    const A = this.a;
    A.target.push(p.x, p.y, p.z);
    A.normal.push(n.x, n.y, n.z);
    A.tangent.push(t.x, t.y, t.z);
    A.uv.push(e.u0, e.v0, e.u1, e.v1);
    A.size.push(h * e.aspect, h);
    A.color.push(lin(color[0]), lin(color[1]), lin(color[2]));
    A.timing.push(timing[0], timing[1], timing[2], this.rng());
    const bc = this.bloomCtx;
    A.pivot.push(bc.pivot[0], bc.pivot[1], bc.pivot[2]);
    A.bloom.push(bc.theta, bc.close, bc.start, bc.dur);
    this.meta.push(this.rowInfo ? { ...this.rowInfo, idx, h } : null);
    if (h > this.maxH) this.maxH = h;
    this.count++;
    this.langUse.set(idx, (this.langUse.get(idx) || 0) + 1);
  }
  /** Starting cloud: words drift in from every direction, most within view. */
  finalizeStarts(center) {
    const r = this.rng;
    const S = this.a.start;
    for (let i = 0; i < this.count; i++) {
      const u = r() * 2 - 1, th = r() * Math.PI * 2;
      const q = Math.sqrt(1 - u * u);
      const rad = r() < 0.25 ? lerp(1.6, 3.2, r()) : lerp(3.0, 9.5, Math.pow(r(), 0.7));
      S.push(center.x + q * Math.cos(th) * rad, center.y + u * rad * 0.7, center.z + q * Math.sin(th) * rad);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Laying words along curves                                           */
/* ------------------------------------------------------------------ */

const _P = new THREE.Vector3(), _N = new THREE.Vector3(), _T = new THREE.Vector3();
const _A = new THREE.Vector3(), _B = new THREE.Vector3();

/**
 * Lays words end to end along a polyline that lies on a surface.
 * pts/nrms: arrays of Vector3. emit(pos, normal, tangent, idx, h, along01).
 */
function layRow(pts, nrms, h, buf, emit, gapK = 0.22) {
  const n = pts.length;
  if (n < 2) return;
  const cum = new Float32Array(n);
  for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + pts[k].distanceTo(pts[k - 1]);
  const total = cum[n - 1];
  const at = (d, out, nout) => {
    let k = 0;
    // binary search segment
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < d) lo = m; else hi = m; }
    k = lo;
    const f = clamp01((d - cum[k]) / Math.max(1e-6, cum[k + 1] - cum[k]));
    out.lerpVectors(pts[k], pts[k + 1], f);
    if (nout) nout.lerpVectors(nrms[k], nrms[k + 1], f).normalize();
    return out;
  };
  const entries = buf.atlas.entries;
  let s = buf.rng() * h * 0.9;
  while (s < total - h * 0.6) {
    const room = total - s;
    let idx = buf.picker.next((i) => h * entries[i].aspect <= room);
    let hh = h;
    if (idx < 0) {
      // narrow spot (petal base or tip): shrink the next phrase to fit, within reason
      idx = buf.picker.next((i) => h * entries[i].aspect * 0.3 <= room);
      if (idx < 0) break;
      hh = Math.min(h, room / entries[idx].aspect);
    }
    const w = hh * entries[idx].aspect;
    const c = s + w * 0.5;
    at(c, _P, _N);
    at(s, _A); at(s + w, _B);
    _T.subVectors(_B, _A);
    _T.addScaledVector(_N, -_T.dot(_N)).normalize();
    emit(_P, _N, _T, idx, hh, c / total);
    s += w + h * gapK;
  }
}

/** Finite-difference surface normal, oriented by `sign`. */
function surfaceNormal(surf, a, b, sign, out) {
  const da = 0.01, db = 0.01;
  const p1 = surf.pos(Math.min(1, a + da), b, new THREE.Vector3());
  const p0 = surf.pos(Math.max(-1, a - da), b, new THREE.Vector3());
  const q1 = surf.pos(a, Math.min(1, b + db), new THREE.Vector3());
  const q0 = surf.pos(a, Math.max(0, b - db), new THREE.Vector3());
  out.crossVectors(p1.sub(p0), q1.sub(q0)).normalize().multiplyScalar(sign);
  if (!Number.isFinite(out.x) || out.lengthSq() < 0.5) out.set(0, 1, 0);
  return out;
}

/** Picks +1/-1 so the surface normal at the sheet's middle faces `toward`. */
function orient(surf, toward) {
  const n = surfaceNormal(surf, 0, 0.5, 1, new THREE.Vector3());
  return n.dot(toward) >= 0 ? 1 : -1;
}

/* ------------------------------------------------------------------ */
/* Backing meshes                                                      */
/* ------------------------------------------------------------------ */

const FABRIC_TILE = 0.85; // world units covered by one tile of the word fabric

function sheetGeometry(surf, na, nb, bloom, colorFn, b0 = 0, b1 = 1) {
  const pos = [], col = [], idx = [], piv = [], blo = [], uv = [];
  const across = (surf.W || 0.3) * 2 / FABRIC_TILE, along = (surf.H || surf.L || 1) / FABRIC_TILE;
  const bc = bloom || NO_BLOOM;
  const v = new THREE.Vector3();
  for (let j = 0; j <= nb; j++) {
    const b = lerp(b0, b1, j / nb);
    for (let i = 0; i <= na; i++) {
      const a = -1 + (2 * i) / na;
      surf.pos(a, b, v);
      pos.push(v.x, v.y, v.z);
      uv.push((a + 1) * 0.5 * across + (surf.theta || 0), b * along);
      const c = colorFn(a, b);
      col.push(lin(c[0]), lin(c[1]), lin(c[2]));
      piv.push(bc.pivot[0], bc.pivot[1], bc.pivot[2]);
      blo.push(bc.theta, bc.close, bc.start, bc.dur);
    }
  }
  for (let j = 0; j < nb; j++) {
    for (let i = 0; i < na; i++) {
      const p = j * (na + 1) + i;
      idx.push(p, p + 1, p + na + 1, p + 1, p + na + 2, p + na + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPivot', new THREE.Float32BufferAttribute(piv, 3));
  g.setAttribute('aBloom', new THREE.Float32BufferAttribute(blo, 4));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function mergeGeometries(list) {
  let vCount = 0, iCount = 0;
  for (const g of list) { vCount += g.attributes.position.count; iCount += g.index.count; }
  const pos = new Float32Array(vCount * 3), nor = new Float32Array(vCount * 3), col = new Float32Array(vCount * 3);
  const index = new Uint32Array(iCount);
  const piv = new Float32Array(vCount * 3), blo = new Float32Array(vCount * 4), uvs = new Float32Array(vCount * 2);
  let vo = 0, io = 0;
  for (const g of list) {
    if (g.attributes.aPivot) { piv.set(g.attributes.aPivot.array, vo * 3); blo.set(g.attributes.aBloom.array, vo * 4); }
    else for (let k = 0; k < g.attributes.position.count; k++) blo[(vo + k) * 4 + 3] = 1;
    if (g.attributes.uv) uvs.set(g.attributes.uv.array, vo * 2);
    pos.set(g.attributes.position.array, vo * 3);
    nor.set(g.attributes.normal.array, vo * 3);
    col.set(g.attributes.color.array, vo * 3);
    const src = g.index.array;
    for (let k = 0; k < src.length; k++) index[io + k] = src[k] + vo;
    vo += g.attributes.position.count; io += src.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aPivot', new THREE.BufferAttribute(piv, 3));
  out.setAttribute('aBloom', new THREE.BufferAttribute(blo, 4));
  out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  return out;
}

/** Tube with varying radius around a curve; returns geometry and a sampler. */
function tube(curve, radiusFn, segs, radial, colorFn) {
  const frames = curve.computeFrenetFrames(segs, false);
  const pos = [], col = [], idx = [], uv = [];
  const P = new THREE.Vector3(), d = new THREE.Vector3();
  for (let j = 0; j <= segs; j++) {
    const u = j / segs;
    curve.getPointAt(u, P);
    const r = radiusFn(u);
    for (let i = 0; i <= radial; i++) {
      const ang = (i / radial) * Math.PI * 2;
      d.set(0, 0, 0).addScaledVector(frames.normals[j], Math.cos(ang)).addScaledVector(frames.binormals[j], Math.sin(ang));
      pos.push(P.x + d.x * r, P.y + d.y * r, P.z + d.z * r);
      uv.push((i / radial) * Math.PI * 2 * r / FABRIC_TILE, u * curve.getLength() / FABRIC_TILE);
      const c = colorFn(u);
      col.push(lin(c[0]), lin(c[1]), lin(c[2]));
    }
  }
  for (let j = 0; j < segs; j++) for (let i = 0; i < radial; i++) {
    const p = j * (radial + 1) + i;
    idx.push(p, p + radial + 1, p + 1, p + 1, p + radial + 1, p + radial + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { geometry: g, frames };
}

/** Words in columns running along a tube (stem, leaf stalks). */
function tubeWords(curve, radiusFn, h, buf, colorFn, timingFn, segs = 90) {
  const frames = curve.computeFrenetFrames(segs, false);
  const centers = [];
  for (let j = 0; j <= segs; j++) centers.push(curve.getPointAt(j / segs));
  const maxR = Math.max(radiusFn(0), radiusFn(0.5), radiusFn(1));
  const cols = Math.max(3, Math.floor((Math.PI * 2 * maxR) / (h * 1.25)));
  for (let c = 0; c < cols; c++) {
    const ang = (c / cols) * Math.PI * 2 + buf.rng() * 0.2;
    const pts = [], nrms = [];
    for (let j = 0; j <= segs; j++) {
      const n = new THREE.Vector3().addScaledVector(frames.normals[j], Math.cos(ang)).addScaledVector(frames.binormals[j], Math.sin(ang)).normalize();
      const r = radiusFn(j / segs) + 0.004;
      pts.push(centers[j].clone().addScaledVector(n, r));
      nrms.push(n);
    }
    layRow(pts, nrms, h, buf, (p, n, t, idx, hh, along) => {
      buf.push(p, n, t, idx, hh, colorFn(along, c / cols), timingFn(along));
    }, 0.3);
  }
}

/* ------------------------------------------------------------------ */
/* Word fabric: the petal surfaces themselves are woven from the phrases */
/* ------------------------------------------------------------------ */

/**
 * A seamless texture of tightly packed rows of phrases, cut from the atlas. It covers
 * every petal, leaf and the stem, so no part of the flower is ever bare: the instanced
 * words float just above it and add depth, glow and the formation animation.
 */
function buildWordFabric(atlas, rng, size = 2048) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const src = atlas.canvas;
  const ids = [];
  for (let i = 0; i < atlas.entries.length; i++) if (i !== atlas.dotIndex) ids.push(i);
  const rowH = size / 52;
  for (let y = 0; y < size; y += rowH) {
    let x = -rng() * 200;
    while (x < size) {
      const e = atlas.entries[ids[Math.floor(rng() * ids.length)]];
      const sw = (e.u1 - e.u0) * src.width, sh = (e.v1 - e.v0) * src.height;
      const w = rowH * e.aspect;
      ctx.globalAlpha = 0.55 + rng() * 0.45;
      // draw twice when crossing the edge so the tile repeats without a seam
      ctx.drawImage(src, e.u0 * src.width, e.v0 * src.height, sw, sh, x, y, w, rowH);
      if (x + w > size) ctx.drawImage(src, e.u0 * src.width, e.v0 * src.height, sw, sh, x - size, y, w, rowH);
      x += w + rowH * 0.15;
    }
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/* ------------------------------------------------------------------ */
/* Word material                                                       */
/* ------------------------------------------------------------------ */

const BLOOM_GLSL = /* glsl */`
  vec3 rodrigues(vec3 v, vec3 k, float a) {
    float c = cos(a), s = sin(a);
    return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
  }
`;

/** Makes a standard material fold/unfold petals exactly like the word shader. */
function addBloom(material, timeUniform) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aPivot;
        attribute vec4 aBloom;
        uniform float uTime;
        ${BLOOM_GLSL}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float bl_ = smoothstep(aBloom.z, aBloom.z + aBloom.w, uTime);
        float fold_ = aBloom.y * (1.0 - bl_ * bl_ * (3.0 - 2.0 * bl_));
        vec3 axis_ = vec3(-sin(aBloom.x), 0.0, cos(aBloom.x));
        objectNormal = rodrigues(objectNormal, axis_, fold_);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = aPivot + rodrigues(transformed - aPivot, axis_, fold_);`);
  };
  material.customProgramCacheKey = () => 'rose-bloom';
}

export function createWordMaterial(atlasTexture, dotUV) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlasTexture },
      uTime: { value: 0 },
      uFade: { value: 1 },
      uLight: { value: 0.6 },
      uMotion: { value: 1 },
      uGlow: { value: 2.2 },
      uKeyDir: { value: new THREE.Vector3(0.3, 0.6, 0.7).normalize() },
      uDotUV: { value: new THREE.Vector4(dotUV.u0, dotUV.v0, dotUV.u1, dotUV.v1) },
      uFocusId: { value: -1 },
      uFocus: { value: 0 },
    },
    vertexShader: /* glsl */`
      attribute vec3 aTarget;
      attribute vec3 aNormal;
      attribute vec3 aTangent;
      attribute vec3 aStart;
      attribute vec4 aUV;
      attribute vec2 aSize;
      attribute vec3 aColor;
      attribute vec4 aTiming; // appear, depart, duration, seed
      attribute vec3 aPivot;  // petal hinge
      attribute vec4 aBloom;  // hinge angle, folded angle, bloom start, bloom duration
      uniform float uFocusId;
      uniform float uFocus;
      uniform float uTime;
      uniform float uFade;
      uniform float uLight;
      uniform float uMotion;
      uniform float uGlow;
      uniform vec3 uKeyDir;
      uniform vec4 uDotUV;
      varying vec2 vUv;
      varying vec2 vDotUv;
      varying float vMorph;
      varying vec3 vColor;
      varying float vAlpha;

      vec3 rotY(vec3 p, float a) {
        float c = cos(a), s = sin(a);
        return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
      }
      ${BLOOM_GLSL}

      void main() {
        float seed = aTiming.w;
        float appear = smoothstep(aTiming.x, aTiming.x + 1.6, uTime);
        float k = clamp((uTime - aTiming.y) / aTiming.z, 0.0, 1.0);
        float e = k < 0.5 ? 4.0 * k * k * k : 1.0 - pow(-2.0 * k + 2.0, 3.0) * 0.5;

        // Stage 1: organic floating; fades out as the word is called home
        float tt = uTime * uMotion;
        vec3 drift = vec3(
          sin(tt * 0.37 + seed * 40.0),
          sin(tt * 0.29 + seed * 23.0) * 0.8,
          cos(tt * 0.33 + seed * 31.0)) * (0.25 + 0.35 * fract(seed * 7.0)) * uMotion;
        // blooming: fold the petal around its hinge, then let it open
        float bl = smoothstep(aBloom.z, aBloom.z + aBloom.w, uTime);
        float fold = aBloom.y * (1.0 - bl * bl * (3.0 - 2.0 * bl));
        vec3 hingeAxis = vec3(-sin(aBloom.x), 0.0, cos(aBloom.x));
        vec3 target = aPivot + rodrigues(aTarget - aPivot, hingeAxis, fold);
        vec3 p = mix(aStart + drift, target, e);
        // Stage 2: spiral inward, with a soft lift on the way
        float swirl = (1.0 - e) * (1.0 - e) * (1.4 + 2.0 * fract(seed * 13.0));
        p = rotY(p, swirl);
        p.y += sin(e * 3.14159) * (fract(seed * 17.0) - 0.3) * 0.5;

        vec4 mv = modelViewMatrix * vec4(p, 1.0);

        // writing frame on the surface, blended from a camera-facing frame in flight
        mat3 nm = mat3(modelViewMatrix);
        vec3 N = normalize(nm * rodrigues(aNormal, hingeAxis, fold));
        vec3 T = nm * rodrigues(aTangent, hingeAxis, fold);
        T = normalize(T - N * dot(T, N));
        vec3 B = cross(N, T);
        float o = smoothstep(0.6, 1.0, e);
        vec3 mt = mix(vec3(1.0, 0.0, 0.0), T, o);
        vec3 mb = mix(vec3(0.0, 1.0, 0.0), B, o);
        vec3 TT = length(mt) > 1e-3 ? normalize(mt) : T;
        vec3 BB = length(mb) > 1e-3 ? normalize(mb) : B;
        // most floating particles are glowing points that become words on the way in
        float isDot = step(0.32, fract(seed * 19.0));
        float morph = isDot * (1.0 - smoothstep(0.15, 0.55, e));
        vMorph = morph;
        float sc = mix(0.7 + 0.6 * fract(seed * 5.0), 1.0, e);
        float focus = abs(float(gl_InstanceID) - uFocusId) < 0.5 ? uFocus : 0.0;
        vec2 size = mix(aSize, vec2(aSize.y * 1.6), morph) * (1.0 + 0.12 * focus);
        mv.xyz += (TT * position.x * size.x + BB * position.y * size.y) * sc;
        gl_Position = projectionMatrix * mv;
        // the message in a close-up is never hidden behind a petal
        gl_Position.z = mix(gl_Position.z, -0.999 * gl_Position.w, focus);

        vUv = vec2(mix(aUV.x, aUV.z, position.x + 0.5), mix(aUV.y, aUV.w, 0.5 - position.y));
        vDotUv = vec2(mix(uDotUV.x, uDotUV.z, position.x + 0.5), mix(uDotUV.y, uDotUV.w, 0.5 - position.y));

        // light: wrapped diffuse from the key light, a rim, all scaled by the stage light level
        vec3 viewDir = normalize(-mv.xyz);
        float facing = dot(N, viewDir);
        float diff = max(dot(N, uKeyDir), 0.0);
        float rim = pow(1.0 - abs(facing), 2.0);
        float lit = (0.42 + 0.78 * diff) * uLight + rim * 0.3 * uLight;

        float cs = fract(seed * 11.0);
        vec3 pc = cs < 0.35 ? vec3(1.0, 0.45, 0.75)
                : cs < 0.62 ? vec3(0.95, 0.25, 0.8)
                : cs < 0.84 ? vec3(1.0, 0.33, 0.45)
                : vec3(1.0, 0.9, 0.96);
        pc = pow(pc, vec3(2.2));
        float settle = smoothstep(0.35, 1.0, e);
        vColor = mix(pc * 0.8, aColor * lit, settle) * uGlow;
        // a folded bud packs words tightly: keep it from burning out to white
        vColor *= 1.0 - 0.5 * fold / max(aBloom.y, 0.2) * step(0.01, aBloom.y);
        // from afar, words only a few pixels tall merge into bright lines: soften them so
        // the flower reads as petals, and the words come forward as you zoom in
        float ndcH = aSize.y * projectionMatrix[1][1] / max(0.05, -mv.z);
        vColor *= mix(1.0, mix(0.72, 1.0, smoothstep(0.008, 0.03, ndcH)), settle);
        // close-up: the focused message glows, the rest of the rose steps back a little
        vColor *= mix(1.0 - 0.6 * uFocus, 2.4, focus);

        // words seen edge-on would read as hard bright lines: let them fade away
        float backFade = mix(1.0, 0.4 + 0.6 * smoothstep(-0.05, 0.35, facing), o);
        float twinkle = 0.7 + 0.3 * sin(uTime * 2.3 + seed * 60.0);
        vAlpha = max(appear * uFade * backFade * mix(twinkle * mix(0.55, 1.0, morph), 1.0, settle), focus);
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D uAtlas;
      varying vec2 vUv;
      varying vec2 vDotUv;
      varying float vMorph;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        float word = vMorph < 0.999 ? texture2D(uAtlas, vUv).a : 0.0;
        float dot = vMorph > 0.001 ? texture2D(uAtlas, vDotUv).a : 0.0;
        float a = mix(word, dot, vMorph) * vAlpha;
        if (a < 0.003) discard;
        gl_FragColor = vec4(vColor * a, a);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
}

function instancedWords(buf) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  for (const [k, size] of Object.entries(FLOATS)) {
    const name = 'a' + k[0].toUpperCase() + k.slice(1);
    const attrName = name === 'aUv' ? 'aUV' : name;
    g.setAttribute(attrName, new THREE.InstancedBufferAttribute(new Float32Array(buf.a[k]), size));
  }
  g.instanceCount = buf.count;
  return g;
}

/* ------------------------------------------------------------------ */
/* The rose                                                            */
/* ------------------------------------------------------------------ */

/**
 * Builds the complete rose.
 * quality: { wordHeight, petals, sheetRes }
 * Returns { group, words, wordMaterial, backing:[meshes], backingMaterials, stats, samples }
 */
export function buildRose(atlas, rng, quality) {
  const h = quality.wordHeight;
  const buf = new WordBuffer(atlas, rng);
  const group = new THREE.Group();
  group.name = 'rose';
  const T = TIMELINE;

  const petalSheets = [];
  const petalCount = quality.petals;

  /* ---------- petals ---------- */
  for (let i = 0; i < petalCount; i++) {
    const surf = new PetalSurface(i, petalCount, rng);
    const tp = surf.t;
    const inward = new THREE.Vector3(-Math.cos(surf.theta), 0.6, -Math.sin(surf.theta)).normalize();
    const sign = orient(surf, inward);
    const hue = rng() * 0.08 - 0.04;
    // blooming: the petal starts folded in toward the bud around a hinge at its base,
    // then opens; outer layers first, the heart last
    const bloom = {
      pivot: [surf.mr[0] * Math.cos(surf.theta), surf.my[0], surf.mr[0] * Math.sin(surf.theta)],
      theta: surf.theta,
      close: lerp(0.12, 1.15, Math.pow(tp, 1.2)),
      start: T.bloomStart + (1 - tp) * T.bloomSpan + rng() * 0.6,
      dur: T.bloomDuration,
    };
    buf.bloomCtx = bloom;

    const baseColor = (a, b, side) => {
      // heart: hot magenta, middle: rose pink, outside: pale pink with a lavender cast
      let c;
      if (tp < 0.5) {
        const k = tp / 0.5;
        c = [1.0, lerp(0.16, 0.36, k), lerp(0.55, 0.68, k)];
      } else {
        const k = (tp - 0.5) / 0.5;
        c = [lerp(1.0, 0.9, k), lerp(0.36, 0.56, k), lerp(0.68, 0.92, k)];
      }
      c[1] += hue; c[2] += hue * 0.5;
      const ao = lerp(0.42, 1.0, smoothstep(0.0, 0.5, b));
      const edge = Math.min(1, smoothstep(0.72, 1.0, Math.abs(a)) + smoothstep(0.86, 1.0, b));
      const glow = [1.0, 0.86, 0.95];
      for (let q = 0; q < 3; q++) c[q] = lerp(c[q], glow[q], 0.22 * edge) * ao;
      if (side < 0) { c = [c[0] * 0.88, c[1] * 0.86, c[2] * 1.05]; } // outside of the petal: a cooler lavender cast
      const jit = 0.9 + rng() * 0.2;
      return [c[0] * jit, c[1] * jit, c[2] * jit];
    };

    // rows of words from base to rim; spaced by the longest line across the petal
    // (rolled, stretched edges included) so no strip of petal is left bare
    const rowGap = h * 1.22;
    let longest = 0;
    for (const a of [-0.95, -0.5, 0, 0.5, 0.95]) {
      let len = 0;
      const prev = surf.pos(a, 0, new THREE.Vector3()), cur = new THREE.Vector3();
      for (let k = 1; k <= 40; k++) { surf.pos(a, k / 40, cur); len += cur.distanceTo(prev); prev.copy(cur); }
      longest = Math.max(longest, len);
    }
    const rows = Math.max(3, Math.ceil(longest / rowGap));
    for (let side = 1; side >= -1; side -= 2) {
      for (let r = 0; r < rows; r++) {
        const b = (r + (side > 0 ? 0.35 : 0.85)) / rows;
        if (b > 0.995) continue;
        const pts = [], nrms = [];
        const samples = 40;
        for (let s = 0; s <= samples; s++) {
          const a = -1 + (2 * s) / samples;
          const n = surfaceNormal(surf, a, b, sign * side, new THREE.Vector3());
          const p = surf.pos(a, b, new THREE.Vector3()).addScaledVector(n, 0.0045);
          pts.push(p); nrms.push(n);
        }
        if (side < 0) { pts.reverse(); nrms.reverse(); }
        buf.rowInfo = { tp, side, b };
        layRow(pts, nrms, h, buf, (p, n, t, idx, hh, along) => {
          const a = side > 0 ? along * 2 - 1 : 1 - along * 2;
          const depart = T.formStart + (1 - tp) * T.petalsSpan + b * 0.6 + rng() * 1.2;
          buf.push(p, n, t, idx, hh, baseColor(a, b, side),
            [lerp(T.appearStart, T.appearEnd, Math.pow(rng(), 0.8)), depart, 3.0 + rng() * 1.5]);
        });
      }
    }

    buf.rowInfo = null;
    buf.bloomCtx = NO_BLOOM;
    petalSheets.push(sheetGeometry(surf, quality.sheetRes, quality.sheetRes + 6, bloom, (a, b) => {
      const k = tp;
      const ao = lerp(0.35, 1.0, smoothstep(0, 0.55, b));
      const e = smoothstep(0.8, 1.0, Math.max(Math.abs(a), b));
      return [lerp(0.26, 0.32, k) * ao + e * 0.08, lerp(0.03, 0.08, k) * ao + e * 0.03, lerp(0.11, 0.2, k) * ao + e * 0.06];
    }));
  }

  /* ---------- stem ---------- */
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, -2.75, 0.02),
    new THREE.Vector3(0.05, -2.05, -0.04),
    new THREE.Vector3(-0.05, -1.35, 0.02),
    new THREE.Vector3(0.03, -0.7, 0.0),
    new THREE.Vector3(0.0, -0.16, 0.0),
    new THREE.Vector3(0.0, -0.02, 0.0),
  ], false, 'centripetal');
  const stemRadius = (u) => lerp(0.05, 0.04, u) + Math.pow(smoothstep(0.86, 1.0, u), 1.5) * 0.12;
  const stemColor = (u) => [lerp(0.03, 0.05, u), lerp(0.13, 0.17, u), lerp(0.07, 0.08, u)];
  const stem = tube(stemCurve, stemRadius, 120, 14, stemColor);
  const greens = [[0.3, 0.72, 0.45], [0.2, 0.58, 0.38], [0.42, 0.8, 0.55], [0.2, 0.62, 0.58], [0.34, 0.68, 0.36]];
  tubeWords(stemCurve, stemRadius, h * 0.95, buf,
    (along, col) => {
      const g = greens[Math.floor(col * greens.length) % greens.length];
      const f = 0.65 + 0.35 * along;
      return [g[0] * f, g[1] * f, g[2] * f];
    },
    (along) => [lerp(T.appearStart, T.appearEnd, rng()), T.stemStart + along * 3.0 + rng() * 1.0, 2.6 + rng() * 1.2]);

  /* ---------- sepals ---------- */
  const leafSheets = [];
  for (let s = 0; s < 5; s++) {
    const th = (s / 5) * Math.PI * 2 + 0.4;
    const out = new THREE.Vector3(Math.cos(th), 0, Math.sin(th));
    const surf = new LeafSurface({
      origin: new THREE.Vector3(Math.cos(th) * 0.11, -0.1, Math.sin(th) * 0.11),
      dir: out.clone().multiplyScalar(0.85).add(new THREE.Vector3(0, -0.5, 0)),
      L: 0.62, W: 0.085, fold: 0.5, arch: 0.55, serrate: 0.0, pointy: true,
    });
    addLeafWords(surf, h * 0.9, buf, rng, [0.2, 0.72, 0.4], T.sepalStart, 1.2);
    leafSheets.push(sheetGeometry(surf, 8, 20, null, () => [0.03, 0.14, 0.07]));
  }

  /* ---------- leaves: two compound leaves with three leaflets each ---------- */
  const leafSpecs = [
    { u: 0.4, side: 1, yaw: 0.5, scale: 1.0, col: 0 },
    { u: 0.62, side: -1, yaw: -0.6, scale: 0.85, col: 1 },
  ];
  const stalkSheets = [];
  leafSpecs.forEach((spec, li) => {
    const base = stemCurve.getPointAt(spec.u);
    const outward = new THREE.Vector3(spec.side, 0.42, spec.yaw).normalize();
    const stalkEnd = base.clone().addScaledVector(outward, 0.5 * spec.scale);
    const stalkMid = base.clone().addScaledVector(outward, 0.26 * spec.scale).add(new THREE.Vector3(0, 0.05, 0));
    const stalk = new THREE.QuadraticBezierCurve3(base, stalkMid, stalkEnd);
    const stalkR = (u) => lerp(0.022, 0.014, u);
    const st = tube(stalk, stalkR, 24, 8, () => [0.03, 0.13, 0.07]);
    stalkSheets.push(st.geometry);
    tubeWords(stalk, stalkR, h * 0.75, buf, () => [0.3, 0.8, 0.42],
      (along) => [lerp(T.appearStart, T.appearEnd, rng()), T.leafStart + li * 0.6 + along * 0.6 + rng() * 0.6, 2.4 + rng()], 24);

    const leaflets = [
      { at: 1.0, turn: 0, L: 0.78, W: 0.3 },
      { at: 0.55, turn: 0.95, L: 0.58, W: 0.23 },
      { at: 0.55, turn: -0.95, L: 0.58, W: 0.23 },
    ];
    leaflets.forEach((lf, k) => {
      const o = stalk.getPointAt(lf.at);
      const tan = stalk.getTangentAt(Math.min(0.99, lf.at));
      const dir = tan.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), lf.turn).add(new THREE.Vector3(0, 0.18, 0)).normalize();
      const surf = new LeafSurface({ origin: o, dir, L: lf.L * spec.scale, W: lf.W * spec.scale, fold: 0.3, arch: 0.32, serrate: 0.09 });
      const g = greens[(spec.col * 2 + k) % greens.length];
      addLeafWords(surf, h, buf, rng, g, T.leafStart + li * 0.6 + 0.6, 1.8);
      leafSheets.push(sheetGeometry(surf, 12, 22, null, (a, b) => {
        const mid = 1 - Math.abs(a);
        return [0.02 + 0.02 * mid, lerp(0.09, 0.16, b) + 0.03 * mid, 0.06];
      }));
    });
  });

  buf.finalizeStarts(new THREE.Vector3(0, -0.6, 0));

  /* ---------- meshes ---------- */
  const words = new THREE.Mesh(instancedWords(buf), createWordMaterial(atlas.texture, atlas.entries[atlas.dotIndex]));
  words.frustumCulled = false;
  words.renderOrder = 2;

  const fabric = buildWordFabric(atlas, rng);
  const backingMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.0,
    transparent: true, opacity: 0, depthWrite: true,
    emissive: new THREE.Color(0xff5fb0), emissiveMap: fabric, emissiveIntensity: 0,
  });
  const greenMaterial = backingMaterial.clone();
  greenMaterial.emissive = new THREE.Color(0x4fe08a);
  const bloomTime = words.material.uniforms.uTime; // shared clock: words and petals unfold together
  addBloom(backingMaterial, bloomTime);

  const petalsMesh = new THREE.Mesh(mergeGeometries(petalSheets), backingMaterial);
  const greenMesh = new THREE.Mesh(mergeGeometries([...leafSheets, stem.geometry, ...stalkSheets]), greenMaterial);
  for (const m of [petalsMesh, greenMesh]) { m.renderOrder = 0; m.visible = false; group.add(m); }
  group.add(words);

  // a few word positions on the petals, for dust to fly into
  const tgt = buf.a.target;
  const sampleCount = Math.min(4000, buf.count);
  const samples = new Float32Array(sampleCount * 3);
  for (let i = 0; i < sampleCount; i++) {
    const j = Math.floor(rng() * buf.count) * 3;
    samples[i * 3] = tgt[j]; samples[i * 3 + 1] = tgt[j + 1]; samples[i * 3 + 2] = tgt[j + 2];
  }

  let languagesUsed = 0;
  const langs = new Set();
  for (const idx of buf.langUse.keys()) for (const l of atlas.entries[idx].langs) langs.add(l);
  languagesUsed = langs.size;

  group.updateMatrixWorld(true);
  petalsMesh.visible = greenMesh.visible = true; // the raycaster skips hidden meshes
  const highlights = pickHighlights(buf, atlas, rng, [petalsMesh, greenMesh], quality.focusFactor || focusDistanceFactor(34, 1.6));
  petalsMesh.visible = greenMesh.visible = false;

  return {
    group,
    highlights,
    words,
    wordMaterial: words.material,
    backing: [petalsMesh, greenMesh],
    backingMaterials: [backingMaterial, greenMaterial],
    samples,
    stats: { words: buf.count, languages: languagesUsed },
  };
}

/** Words in lanes running from the base of a leaf to its tip, on both faces. */
function addLeafWords(surf, h, buf, rng, color, departBase, departSpread) {
  const T = TIMELINE;
  const sign = orient(surf, surf.U);
  let maxW = 0;
  for (let b = 0; b <= 1; b += 0.05) maxW = Math.max(maxW, surf.width(b));
  const lanes = Math.max(2, Math.round((2 * maxW) / (h * 1.3)));
  for (let side = 1; side >= -1; side -= 2) {
    for (let l = 0; l < lanes; l++) {
      const a = -1 + ((l + 0.5) * 2) / lanes;
      const pts = [], nrms = [];
      for (let s = 0; s <= 40; s++) {
        const b = 0.02 + (0.96 * s) / 40;
        const n = surfaceNormal(surf, a, b, sign * side, new THREE.Vector3());
        pts.push(surf.pos(a, b, new THREE.Vector3()).addScaledVector(n, 0.004));
        nrms.push(n);
      }
      const edge = Math.abs(a);
      layRow(pts, nrms, h, buf, (p, n, t, idx, hh, along) => {
        const vein = 1 - smoothstep(0.0, 0.25, edge);
        const rim = smoothstep(0.7, 1.0, edge);
        let c = [
          color[0] * (0.75 + 0.4 * vein) + rim * 0.25,
          color[1] * (0.75 + 0.3 * vein) + rim * 0.18,
          color[2] * (0.75 + 0.3 * vein) + rim * 0.2,
        ];
        const ao = lerp(0.55, 1.0, smoothstep(0, 0.4, along));
        const f = (side > 0 ? 1 : 0.55) * ao * (0.9 + rng() * 0.2);
        c = [c[0] * f, c[1] * f, c[2] * f];
        buf.push(p, n, t, idx, hh, c,
          [lerp(T.appearStart, T.appearEnd, rng()), departBase + along * 0.8 + rng() * departSpread, 2.4 + rng() * 1.1]);
      }, 0.32);
    }
  }
}

/**
 * Chooses, for every phrase flagged "highlight" in translations.json, one full-size
 * copy on an outer petal where a close-up camera looking straight at it has a
 * clear view: candidates whose line of sight
 * is blocked by another petal or leaf are skipped.
 */
function pickHighlights(buf, atlas, rng, occluders, focusFactor) {
  const out = [];
  const used = [];
  const A = buf.a;
  const ray = new THREE.Raycaster();
  const o = new THREE.Vector3(), n = new THREE.Vector3(), tg = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3();
  atlas.entries.forEach((entry, entryIdx) => {
    if (!entry.highlight) return;
    const cands = [];
    for (let i = 0; i < buf.count; i++) {
      const m = buf.meta[i];
      if (!m || m.idx !== entryIdx || m.h < buf.maxH * 0.99) continue;
      if (m.tp < 0.2 || m.b < 0.1 || m.b > 0.97) continue;
      const ang = Math.atan2(A.target[i * 3 + 2], A.target[i * 3]);
      let spread = Math.PI;
      for (const u of used) spread = Math.min(spread, Math.abs(Math.atan2(Math.sin(ang - u), Math.cos(ang - u))));
      const ny = A.normal[i * 3 + 1];
      cands.push({ i, ang, score: ny * 0.8 + m.tp + spread * 0.5 + (m.side > 0 ? 0.3 : 0) + rng() * 0.1 });
    }
    cands.sort((a, b) => b.score - a.score);
    // Clearance = how far the camera can back away from the message, along its normal,
    // before a petal or another word gets in the way. Take the first candidate with room
    // for the full close-up; otherwise the one with the most room (the camera then stops
    // short of that obstacle).
    let pick = null, fallback = null;
    const T = A.target;
    for (const c of cands) {
      o.set(T[c.i * 3], T[c.i * 3 + 1], T[c.i * 3 + 2]);
      n.set(A.normal[c.i * 3], A.normal[c.i * 3 + 1], A.normal[c.i * 3 + 2]).normalize();
      tg.set(A.tangent[c.i * 3], A.tangent[c.i * 3 + 1], A.tangent[c.i * 3 + 2]).normalize();
      up.crossVectors(n, tg).normalize();
      const half = A.size[c.i * 2] * 0.5;
      const hh = A.size[c.i * 2 + 1] * 0.45;
      const need = Math.min(2.6, A.size[c.i * 2] * focusFactor);
      let clearance = need;
      ray.far = need;
      for (const f of [0, -1, 1, -0.5, 0.5]) {
        for (const g of [0, -1, 1]) {
          p.copy(o).addScaledVector(tg, f * half * 1.08).addScaledVector(up, g * hh).addScaledVector(n, 0.002);
          ray.set(p, n);
          const hit = ray.intersectObjects(occluders, false)[0];
          if (hit) clearance = Math.min(clearance, hit.distance);
        }
      }
      // other words floating in front of it (touching petals)
      for (let j = 0; j < buf.count; j++) {
        if (j === c.i) continue;
        const dx = T[j * 3] - o.x, dy = T[j * 3 + 1] - o.y, dz = T[j * 3 + 2] - o.z;
        const along = dx * n.x + dy * n.y + dz * n.z;
        if (along < 0.0015 || along >= clearance) continue;
        const lx = dx * tg.x + dy * tg.y + dz * tg.z;
        const ly = dx * up.x + dy * up.y + dz * up.z;
        if (Math.abs(lx) < half + A.size[j * 2] * 0.5 && Math.abs(ly) < hh + A.size[j * 2 + 1] * 0.5) clearance = along;
      }
      c.clearance = clearance;
      c.need = need;
      if (clearance >= need * 0.999) { pick = c; break; }
      if (!fallback || clearance > fallback.clearance) fallback = c;
    }
    if (!pick) pick = fallback;
    if (!pick) return;
    const best = pick.i;
    used.push(pick.ang);
    const v = (arr, k) => new THREE.Vector3(arr[best * k], arr[best * k + 1], arr[best * k + 2]);
    out.push({
      index: best,
      text: entry.text,
      language: entry.langs.join(' · '),
      dir: entry.dir,
      target: v(A.target, 3),
      normal: v(A.normal, 3),
      tangent: v(A.tangent, 3),
      width: A.size[best * 2],
      height: A.size[best * 2 + 1],
      // stop short of an obstacle, unless that would put the camera uncomfortably close
      maxDistance: pick.clearance >= pick.need * 0.45 ? pick.clearance * 0.9 : undefined,
    });
  });
  return out;
}
