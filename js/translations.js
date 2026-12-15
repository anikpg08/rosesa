/**
 * Multilingual text system.
 *  - loads data/translations.json (relative path, works from any GitHub Pages subfolder)
 *  - waits for only the font faces the phrases need (unicode-range in assets/fonts/fonts.css)
 *  - renders every phrase once into a texture atlas used by all word instances on the GPU
 *  - hands out phrases in a shuffled, evenly mixed order so no language dominates
 */
import * as THREE from './vendor/three.bundle.js';

export const TEXT_FONT_FAMILY = "'RoseText', 'Noto Serif', 'Noto Sans', serif";
const FONT_WEIGHT = 500;

/** Small, fast, seedable PRNG so every visit builds the same rose. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Loads and validates translations. Entries need `text`; `language`, `code`,
 * `dir` ("rtl") and `script` are optional. Duplicated texts are kept once in
 * the atlas but every language still counts.
 */
export async function loadTranslations(url = 'data/translations.json') {
  const res = await fetch(url, { cache: 'force-cache' });
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  const json = await res.json();
  const list = Array.isArray(json) ? json : json.translations;
  if (!Array.isArray(list) || list.length === 0) throw new Error('translations.json has no "translations" array');
  const out = [];
  for (const t of list) {
    if (!t || typeof t.text !== 'string' || !t.text.trim()) continue;
    out.push({
      language: String(t.language || t.code || 'Unknown'),
      code: String(t.code || ''),
      text: t.text.normalize('NFC').trim(),
      dir: t.dir === 'rtl' ? 'rtl' : 'ltr',
      script: String(t.script || ''),
      highlight: t.highlight === true,
    });
  }
  return out;
}

/** Waits for the faces each phrase needs. Never blocks longer than `timeoutMs`. */
export async function loadFontsFor(translations, timeoutMs = 8000) {
  if (!document.fonts || !document.fonts.load) return;
  const font = `${FONT_WEIGHT} 48px ${TEXT_FONT_FAMILY}`;
  const all = Promise.all(translations.map((t) => document.fonts.load(font, t.text).catch(() => null)));
  const timeout = new Promise((r) => setTimeout(r, timeoutMs));
  await Promise.race([all, timeout]);
}

/**
 * Packs all unique phrases, plus one soft glow dot, into a single atlas.
 * Returns { texture, entries[{u0,v0,u1,v1,aspect,lang}], dotIndex, phraseCount }.
 */
export function buildAtlas(translations, { maxTexture = 4096, fontPx = 46 } = {}) {
  const rowH = Math.round(fontPx * 1.62);
  const pad = Math.round(fontPx * 0.32);
  const width = Math.min(2048, maxTexture);

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  const setFont = (c, px) => { c.font = `${FONT_WEIGHT} ${px}px ${TEXT_FONT_FAMILY}`; };

  // unique texts (several languages share a spelling)
  const unique = new Map();
  for (const t of translations) {
    if (!unique.has(t.text)) unique.set(t.text, { text: t.text, dir: t.dir, langs: [], highlight: false });
    const u = unique.get(t.text);
    u.langs.push(t.language);
    if (t.highlight) u.highlight = true;
  }
  const items = [...unique.values()];

  // measure and shelf-pack
  let x = 0, y = 0;
  for (const it of items) {
    let px = fontPx;
    setFont(mctx, px);
    mctx.direction = it.dir;
    let m = mctx.measureText(it.text);
    let asc = m.actualBoundingBoxAscent || px * 0.8;
    let desc = m.actualBoundingBoxDescent || px * 0.25;
    // tall stacked scripts (Tibetan, Myanmar…) get scaled down to fit the row
    const maxInk = rowH - 6;
    if (asc + desc > maxInk) {
      px = Math.floor(px * maxInk / (asc + desc));
      setFont(mctx, px);
      m = mctx.measureText(it.text);
      asc = m.actualBoundingBoxAscent || px * 0.8;
      desc = m.actualBoundingBoxDescent || px * 0.25;
    }
    const inkW = Math.max(m.width, (m.actualBoundingBoxLeft || 0) + (m.actualBoundingBoxRight || 0));
    it.px = px; it.asc = asc; it.desc = desc;
    it.w = Math.min(width, Math.ceil(inkW + pad * 2));
    if (x + it.w > width) { x = 0; y += rowH; }
    it.x = x; it.y = y;
    x += it.w;
  }
  // glow dot cell
  const dot = { w: rowH, x: 0, y: 0 };
  if (x + dot.w > width) { x = 0; y += rowH; }
  dot.x = x; dot.y = y;
  const height = THREE.MathUtils.ceilPowerOfTwo(y + rowH);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (const it of items) {
    setFont(ctx, it.px);
    ctx.direction = it.dir;
    const baseline = it.y + rowH / 2 + (it.asc - it.desc) / 2;
    ctx.fillText(it.text, it.x + it.w / 2, baseline);
  }
  const g = ctx.createRadialGradient(dot.x + rowH / 2, dot.y + rowH / 2, 0, dot.x + rowH / 2, dot.y + rowH / 2, rowH / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.65)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(dot.x, dot.y, rowH, rowH);

  const entries = items.map((it) => ({
    u0: it.x / width, u1: (it.x + it.w) / width,
    // flipY=false: v grows downward like canvas rows
    v0: it.y / height, v1: (it.y + rowH) / height,
    aspect: it.w / rowH,
    text: it.text,
    dir: it.dir,
    langs: it.langs,
    highlight: it.highlight,
  }));
  entries.push({ u0: dot.x / width, u1: (dot.x + rowH) / width, v0: dot.y / height, v1: (dot.y + rowH) / height, aspect: 1, text: '•', langs: [] });

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  return { texture, canvas, entries, dotIndex: entries.length - 1, phraseCount: items.length };
}

/**
 * Hands out phrase indices as a sequence of shuffled decks: every phrase appears
 * once before any repeats, so languages are spread evenly across the rose.
 * `fits(i)` lets callers ask for a phrase short enough for the space left.
 */
export class PhrasePicker {
  constructor(entries, dotIndex, rng) {
    this.rng = rng;
    this.pool = [];
    for (let i = 0; i < entries.length; i++) if (i !== dotIndex) this.pool.push(i);
    this.deck = [];
  }
  refill() {
    const d = this.pool.slice();
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const t = d[i]; d[i] = d[j]; d[j] = t;
    }
    this.deck = d;
  }
  next(fits) {
    if (this.deck.length === 0) this.refill();
    if (!fits) return this.deck.pop();
    // look a few cards deep for one that fits, keep the rest in order
    for (let k = this.deck.length - 1, tries = 0; k >= 0 && tries < 12; k--, tries++) {
      if (fits(this.deck[k])) return this.deck.splice(k, 1)[0];
    }
    return -1;
  }
}
