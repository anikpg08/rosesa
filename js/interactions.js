/**
 * Interaction: drag to turn, scroll / pinch to zoom, subtle response to the
 * pointer, tap or click the rose for a burst of words, replay, skip, reduced
 * motion, background music and fullscreen.
 * Keyboard: R replay, S skip, M motion, P music, F fullscreen.
 */
import * as THREE from './vendor/three.bundle.js';

export function createControls(camera, dom) {
  const controls = new THREE.OrbitControls(camera, dom);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.enablePan = false;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.7;
  controls.zoomToCursor = true;
  controls.minDistance = 1.2;
  controls.maxDistance = 18;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = Math.PI - 0.35;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
  return controls;
}

export function setupInteractions({ dom, camera, director, rose, particles, groups, ui, onFullscreenChange }) {
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const down = { x: 0, y: 0, t: 0, id: -1 };
  const hitNormal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  // subtle lean toward the pointer
  function onMove(e) {
    if (e.pointerType === 'touch') return;
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
  }
  window.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerleave', () => { pointer.tx = 0; pointer.ty = 0; });

  // click / tap the rose: burst of words where it was touched
  dom.addEventListener('pointerdown', (e) => {
    down.x = e.clientX; down.y = e.clientY; down.t = performance.now(); down.id = e.pointerId;
  });
  dom.addEventListener('pointerup', (e) => {
    if (e.pointerId !== down.id) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > 8 || performance.now() - down.t > 450) return;
    const rect = dom.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(rose.backing, false);
    if (hits.length) {
      const h = hits[0];
      if (h.face) {
        normalMatrix.getNormalMatrix(h.object.matrixWorld);
        hitNormal.copy(h.face.normal).applyMatrix3(normalMatrix).normalize();
        if (hitNormal.dot(raycaster.ray.direction) > 0) hitNormal.negate();
      } else hitNormal.set(0, 0, 1);
      particles.burstAt(h.point, hitNormal);
      ui.pulse?.();
    }
  });

  // buttons
  ui.replay.addEventListener('click', () => director.replay());
  ui.skip.addEventListener('click', () => director.skip());
  ui.motion.addEventListener('click', () => {
    const reduced = director.motion > 0;
    director.setReducedMotion(reduced);
    ui.setMotion(reduced);
  });

  const fsEl = document.documentElement;
  const canFullscreen = !!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen);
  if (!canFullscreen) ui.fullscreen.hidden = true;
  const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  async function toggleFullscreen() {
    try {
      if (isFull()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else await (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen).call(fsEl, { navigationUI: 'hide' });
    } catch (err) { /* refused (e.g. inside an iframe): ignore */ }
  }
  ui.fullscreen.addEventListener('click', toggleFullscreen);
  const fsChange = () => onFullscreenChange?.(isFull());
  document.addEventListener('fullscreenchange', fsChange);
  document.addEventListener('webkitfullscreenchange', fsChange);

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === 'r') director.replay();
    else if (k === 's') director.skip();
    else if (k === 'f') toggleFullscreen();
    else if (k === 'm') ui.motion.click();
  });

  return {
    /** Called every frame: eases the lean toward the pointer. */
    update(dt) {
      const k = 1 - Math.exp(-dt * 2.5);
      const m = director.motion;
      pointer.x += (pointer.tx * m - pointer.x) * k;
      pointer.y += (pointer.ty * m - pointer.y) * k;
      groups.tilt.rotation.y = pointer.x * 0.12;
      groups.tilt.rotation.x = pointer.y * 0.06;
    },
  };
}

/**
 * Background music: loops assets/audio/audio.mp3 (or audio.mp3 next to index.html).
 * Browsers only allow sound after the visitor interacts, so it starts, with a gentle
 * fade-in, on the first click, tap or key press. If no file is present, nothing is
 * shown and the page stays silent. The mute choice is remembered on this device.
 */
export function setupMusic(button, sources = ['assets/audio/audio.mp3', 'audio.mp3']) {
  const KEY = 'rose-of-love:music';
  let wanted = true;
  try { wanted = localStorage.getItem(KEY) !== 'off'; } catch (e) { /* storage unavailable */ }
  const audio = new Audio();
  audio.loop = true;
  audio.preload = 'auto';
  audio.volume = 0;
  let srcIndex = 0;
  let ready = false;
  let fadeTimer = 0;

  const show = () => {
    button.hidden = false;
    button.setAttribute('aria-pressed', String(wanted));
    button.title = wanted ? 'Mute music (P)' : 'Play music (P)';
  };
  audio.addEventListener('canplay', () => { if (!ready) { ready = true; show(); } });
  audio.addEventListener('error', () => {
    srcIndex++;
    if (srcIndex < sources.length) { audio.src = sources[srcIndex]; audio.load(); }
    else { ready = false; button.hidden = true; } // no music file: stay silent
  });
  audio.src = sources[0];

  function fadeTo(target, ms, then) {
    clearInterval(fadeTimer);
    const start = audio.volume, t0 = performance.now();
    fadeTimer = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      audio.volume = start + (target - start) * k;
      if (k >= 1) { clearInterval(fadeTimer); then?.(); }
    }, 50);
  }
  function play() {
    if (!ready || !wanted) return;
    const p = audio.play();
    if (p && p.then) p.then(() => fadeTo(0.6, 2500)).catch(() => { /* blocked until a gesture */ });
    else fadeTo(0.6, 2500);
  }
  function pause() { fadeTo(0, 600, () => audio.pause()); }

  function toggle() {
    wanted = !wanted;
    try { localStorage.setItem(KEY, wanted ? 'on' : 'off'); } catch (e) { /* ignore */ }
    show();
    if (wanted) play(); else pause();
  }
  button.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });

  // first interaction anywhere unlocks audio
  const unlock = (e) => {
    if (e.target === button) return;
    play();
    if (!audio.paused || !ready) {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    }
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('keydown', (e) => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'p' && ready) toggle();
  });
  // pause while the tab is hidden
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) audio.pause();
    else if (wanted && ready && audio.currentTime > 0) audio.play().catch(() => {});
  });
  return { audio, toggle };
}
