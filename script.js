/**
 * Rose of Love: entry point.
 * Sets up the renderer, builds the word atlas and the rose, then runs the loop.
 */
import { TEXT_FONT_FAMILY, loadTranslations, loadFontsFor, buildAtlas, mulberry32 } from './js/translations.js';

const $ = (id) => document.getElementById(id);
const ui = {
  root: document.documentElement,
  stage: $('stage'),
  loader: $('loader'),
  loaderText: $('loader-text'),
  loaderBar: $('loader-bar'),
  message: $('message'),
  hint: $('hint'),
  stats: $('stats'),
  controls: $('controls'),
  replay: $('btn-replay'),
  skip: $('btn-skip'),
  motion: $('btn-motion'),
  music: $('btn-music'),
  fullscreen: $('btn-fullscreen'),
  fallback: $('fallback'),
  focus: $('focus'),
};
ui.focusPhrase = ui.focus.querySelector('.phrase');
ui.focusLang = ui.focus.querySelector('.lang');

function setProgress(text, frac) {
  if (text) ui.loaderText.textContent = text;
  if (frac != null) ui.loaderBar.style.transform = `scaleX(${Math.max(0.02, Math.min(1, frac))})`;
}

function webgl2Available() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && c.getContext('webgl2'));
  } catch (e) { return false; }
}

/** Picks a detail level from the device; `?quality=low|medium|high` overrides. */
function pickQuality() {
  const params = new URLSearchParams(location.search);
  const forced = params.get('quality');
  const coarse = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = navigator.deviceMemory || 4;
  const small = Math.min(window.innerWidth, window.innerHeight) < 620;
  let tier = 'high';
  if (coarse || small || cores <= 4 || mem <= 4) tier = 'medium';
  if ((coarse && (cores <= 4 || mem <= 3)) || mem <= 2) tier = 'low';
  if (['low', 'medium', 'high'].includes(forced)) tier = forced;
  const tiers = {
    high: { tier, wordHeight: 0.019, petals: 38, sheetRes: 28, dust: 6500, aura: 120, burst: 320, maxPixelRatio: 2, bloomScale: 0.5, antialias: true },
    medium: { tier, wordHeight: 0.026, petals: 34, sheetRes: 20, dust: 3800, aura: 90, burst: 240, maxPixelRatio: 1.6, bloomScale: 0.5, antialias: true },
    low: { tier, wordHeight: 0.034, petals: 28, sheetRes: 14, dust: 1800, aura: 56, burst: 160, maxPixelRatio: 1.25, bloomScale: 0.35, antialias: false },
  };
  return tiers[tier];
}

function prefersReducedMotion() {
  const p = new URLSearchParams(location.search).get('motion');
  if (p === 'reduced') return true;
  if (p === 'full') return false;
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

async function main() {
  if (!webgl2Available()) {
    await drawFallback('Your browser cannot show the 3D rose (WebGL 2 is unavailable), so here is a flat one.');
    return;
  }
  const quality = pickQuality();
  ui.root.dataset.quality = quality.tier;

  setProgress('Gathering a thousand words…', 0.08);
  const THREE = await import('./js/vendor/three.bundle.js');
  const [{ buildRose }, { createParticles }, { Director, focusDistanceFactor }, { createControls, setupInteractions, setupMusic }] = await Promise.all([
    import('./js/rose.js'), import('./js/particles.js'), import('./js/animation.js'), import('./js/interactions.js'),
  ]);
  setProgress(null, 0.3);

  const translations = await loadTranslations('data/translations.json');
  setProgress(`Learning ${translations.length} languages…`, 0.45);
  await loadFontsFor(translations);
  setProgress('Shaping the petals…', 0.7);
  await new Promise((r) => requestAnimationFrame(r));

  /* renderer */
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: quality.antialias, powerPreference: 'high-performance', alpha: false });
  } catch (err) {
    await drawFallback('3D rendering could not start on this device, so here is a flat rose.');
    return;
  }
  let pixelRatio = Math.min(window.devicePixelRatio || 1, quality.maxPixelRatio);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setClearColor(0x000000, 1);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.2;
  ui.stage.appendChild(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', 'A 3D rose made of the words “I Love You Somprity” in many languages');
  renderer.domElement.setAttribute('role', 'img');

  const atlas = buildAtlas(translations, { maxTexture: renderer.capabilities.maxTextureSize });
  atlas.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const rng = mulberry32(14021402);
  quality.focusFactor = focusDistanceFactor(34, window.innerWidth / window.innerHeight);
  const rose = buildRose(atlas, rng, quality);

  /* scene graph: tilt (pointer) > float (bobbing) > spin (rotation) > rose */
  const scene = new THREE.Scene();
  const tilt = new THREE.Group();
  const float = new THREE.Group();
  const spin = new THREE.Group();
  const auraGroup = new THREE.Group();
  scene.add(tilt); tilt.add(float); float.add(spin); float.add(auraGroup); spin.add(rose.group);

  const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.03, 80);
  const ambient = new THREE.AmbientLight(0xffd6ea, 0.35);
  const key = new THREE.DirectionalLight(0xffe8f2, 0);
  key.position.set(-2.5, 4, 3.5);
  const fill = new THREE.DirectionalLight(0x9db4ff, 0);
  fill.position.set(3, -1, -2.5);
  const heart = new THREE.PointLight(0xff4fa8, 0, 1.6, 2);
  heart.position.set(0, 0.35, 0);
  scene.add(ambient, key, fill);
  spin.add(heart);

  /* post-processing: soft bloom */
  const composer = new THREE.EffectComposer(renderer);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(window.innerWidth, window.innerHeight);
  composer.addPass(new THREE.RenderPass(scene, camera));
  const bloomBase = quality.tier === 'low' ? 0.5 : 0.55;
  const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(window.innerWidth * quality.bloomScale, window.innerHeight * quality.bloomScale), bloomBase, 0.4, 0.42);
  composer.addPass(bloom);
  composer.addPass(new THREE.OutputPass());
  let useBloom = true;

  const particles = createParticles(atlas, rose, quality, rng, { spinGroup: spin, auraGroup, scene });
  particles.setPixelRatio(pixelRatio);

  const controls = createControls(camera, renderer.domElement);

  let hintTimer = 0;
  const director = new Director({
    camera, controls, rose, particles, bloom, bloomBase,
    groups: { tilt, float, spin },
    lights: { key, fill, heart, ambient },
    reducedMotion: prefersReducedMotion(),
    ui: {
      message: ui.message,
      onStage(stage) {
        ui.root.dataset.stage = stage;
        ui.skip.hidden = stage === 'complete';
      },
      onFocus(h) {
        if (h) {
          ui.focusPhrase.textContent = h.text;
          ui.focusPhrase.dir = h.dir || 'ltr';
          ui.focusLang.textContent = h.language;
          ui.focus.classList.add('show');
          ui.hint.classList.remove('show');
        } else ui.focus.classList.remove('show');
      },
      onReplay() {
        ui.hint.classList.remove('show');
        ui.stats.classList.remove('show');
        clearTimeout(hintTimer);
      },
      onComplete() {
        ui.stats.classList.add('show');
        ui.hint.classList.add('show');
        clearTimeout(hintTimer);
        hintTimer = setTimeout(() => ui.hint.classList.remove('show'), 7000);
      },
    },
  });

  ui.setMotion = (reduced) => {
    ui.motion.setAttribute('aria-pressed', String(reduced));
    ui.motion.title = reduced ? 'Full motion (M)' : 'Reduce motion (M)';
  };
  ui.setMotion(director.motion === 0);
  ui.pulse = () => {};

  const interactions = setupInteractions({
    dom: renderer.domElement, camera, director, rose, particles,
    groups: { tilt, float, spin }, ui,
    onFullscreenChange: (full) => ui.fullscreen.setAttribute('aria-pressed', String(full)),
  });

  setupMusic(ui.music);

  ui.stats.textContent = `${rose.stats.languages} languages · ${rose.stats.words.toLocaleString()} words`;

  /* resize */
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloom.setSize(w * quality.bloomScale, h * quality.bloomScale);
    particles.setPixelRatio(pixelRatio);
    director.fit();
  }
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);

  /* adaptive resolution: keep the frame rate smooth on slower devices */
  let acc = 0, frames = 0, settle = 0;
  function adapt(dt) {
    acc += dt; frames++;
    if (acc < 2) return;
    const avg = acc / frames;
    acc = 0; frames = 0;
    if (settle++ < 1) return; // ignore the first window (shader compile)
    if (avg > 1 / 38) {
      if (pixelRatio > 0.8) {
        pixelRatio = Math.max(0.75, pixelRatio - 0.25);
        renderer.setPixelRatio(pixelRatio);
        composer.setPixelRatio(pixelRatio);
        resize();
      } else if (useBloom) {
        useBloom = false;
      }
    }
  }

  renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    setProgress('The graphics context was lost. Reload the page to see the rose again.', 1);
    ui.loader.classList.remove('hide');
  });

  /* loop */
  const clock = new THREE.Timer();
  window.__rose = { director, rose, quality, renderer, atlas, translations }; // handy for debugging
  setProgress('', 1);
  ui.loader.classList.add('hide');
  ui.controls.classList.add('show');

  function frame() {
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.05);
    director.update(dt);
    interactions.update(dt);
    if (director.userCamera) controls.update();
    if (useBloom) composer.render();
    else renderer.render(scene, camera);
    adapt(dt);
  }
  renderer.setAnimationLoop(frame);
}

/* ------------------------------------------------------------------ */
/* Flat fallback: a 2D canvas rose drawn from the same words            */
/* ------------------------------------------------------------------ */
async function drawFallback(reason) {
  ui.loader.classList.add('hide');
  ui.fallback.hidden = false;
  ui.fallback.querySelector('p').textContent = reason;
  let list;
  try { list = await loadTranslations('data/translations.json'); await loadFontsFor(list, 4000); }
  catch (e) { list = [{ text: 'I Love You Somprity', dir: 'ltr' }]; }
  const canvas = ui.fallback.querySelector('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const size = Math.min(window.innerWidth, window.innerHeight) * 0.9;
  canvas.width = canvas.height = size * dpr;
  canvas.style.width = canvas.style.height = `${size}px`;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.translate(size / 2, size * 0.42);
  const rng = mulberry32(7);
  let n = 0;
  for (let ring = 0; ring < 16; ring++) {
    const R = 8 + ring * size * 0.022;
    const petals = 3 + Math.floor(ring / 3);
    const steps = Math.floor(R * 0.7) + 10;
    for (let s = 0; s < steps; s++) {
      const th = (s / steps) * Math.PI * 2 + ring * 0.9;
      const r = R * (0.75 + 0.25 * Math.abs(Math.cos((petals * th) / 2)));
      const t = list[n++ % list.length];
      ctx.save();
      ctx.translate(Math.cos(th) * r, Math.sin(th) * r * 0.85);
      ctx.rotate(th + Math.PI / 2);
      ctx.direction = t.dir || 'ltr';
      ctx.font = `500 ${6 + ring * 0.35}px ${TEXT_FONT_FAMILY}`;
      const k = ring / 15;
      ctx.fillStyle = `rgba(255,${Math.round(60 + 110 * k)},${Math.round(150 + 60 * k)},${0.55 + 0.45 * rng()})`;
      ctx.textAlign = 'center';
      ctx.fillText(t.text, 0, 0);
      ctx.restore();
    }
  }
  ui.message.classList.add('show');
}

main().catch((err) => {
  console.error(err);
  drawFallback('Something went wrong while building the 3D rose, so here is a flat one.');
});
