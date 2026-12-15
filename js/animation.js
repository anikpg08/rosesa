/**
 * Timeline and direction of the formation.
 *
 *  Stage 1  0.0 – 5.5 s   particles and floating words drift in from the dark
 *  Stage 2  5.5 – 15 s    words spiral inward; outer petals first, then the heart
 *  Stage 3  9 – 23 s      the petals bloom open, outer layers first, then the heart;
 *                         stem, leaves and sepals; petals gain body and shading
 *  Stage 4  23 s →        slow rotation, floating, orbiting words, cinematic camera,
 *                         light rises, the closing message fades in, and the camera
 *                         takes slow close-ups of the highlighted messages
 */
import * as THREE from './vendor/three.bundle.js';

export const TIMELINE = {
  appearStart: 0.5,
  appearEnd: 5.0,
  formStart: 5.5,
  petalsSpan: 7.5,
  stemStart: 8.5,
  leafStart: 11.0,
  sepalStart: 13.0,
  bloomStart: 10.0,
  bloomSpan: 8.5,
  bloomDuration: 4.8,
  backingStart: 14.5,
  backingEnd: 21.0,
  lightStart: 14.0,
  lightEnd: 25.0,
  complete: 23.0,
  messageAt: 24.3,
  end: 26.0,
  // close-ups of the highlighted messages
  focusStart: 27.5, // first close-up
  focusIn: 2.4,     // camera glides in
  focusHold: 4.2,   // message stays readable
  focusOut: 2.6,    // camera returns to the whole rose
  focusGap: 2.0,    // whole rose between close-ups
  focusRest: 26.0,  // pause before the sequence repeats
};

/** Close-up distance per unit of message width: the message fills about a third of a
 *  wide screen, and most of a phone screen. */
export function focusDistanceFactor(fovDeg, aspect) {
  const tanH = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2) * aspect;
  const fill = aspect < 1 ? 0.6 : 0.34;
  return 1 / (fill * 2 * tanH);
}

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Rose bounds used for framing (rose-local units). */
const BOUNDS = { halfWidth: 1.45, top: 1.4, bottom: -2.8 };

export class Director {
  /**
   * @param {object} o
   * o.camera, o.controls, o.rose, o.particles, o.groups {tilt, float, spin},
   * o.lights {key, fill, heart, ambient}, o.bloom (UnrealBloomPass|null),
   * o.ui {message, onStage(name)}, o.reducedMotion
   */
  constructor(o) {
    Object.assign(this, o);
    this.time = 0;
    this.fade = 1;
    this.userCamera = false;
    this.messageShown = false;
    this.completeFired = false;
    this.stage = '';
    this.spin = 0;
    this.motion = o.reducedMotion ? 0 : 1;
    this.target = new THREE.Vector3(0, -1.25, 0);
    this.finalRadius = 8;
    this._sph = new THREE.Spherical();
    this._v = new THREE.Vector3();
    this._key = new THREE.Vector3();
    this._base = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._fp = new THREE.Vector3();
    this._fn = new THREE.Vector3();
    this._ft = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this.focus = { index: -1, weight: 0 };
    this.controls.addEventListener('start', () => {
      this.userCamera = true;
      this.camera.up.set(0, 1, 0);
      this.ui.onFocus?.(null, 0);
    });
    this.fit();
    this.replay();
  }

  /** Distance that keeps the whole flower in view for the current aspect ratio. */
  fit() {
    const cam = this.camera;
    const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    const halfH = (BOUNDS.top - BOUNDS.bottom) / 2 + 0.2;
    const distV = halfH / tanV;
    const distH = (BOUNDS.halfWidth + 0.15) / (tanV * cam.aspect);
    this.finalRadius = Math.max(distV, distH) + 0.4;
    this.target.y = (BOUNDS.top + BOUNDS.bottom) / 2 + 0.1;
    this.controls.maxDistance = this.finalRadius * 1.9;
  }

  replay() {
    this.time = this.motion > 0 ? 0 : TIMELINE.end;
    this.fade = this.motion > 0 ? 1 : 0;
    this.userCamera = false;
    this.messageShown = false;
    this.completeFired = false;
    this.spin = 0;
    this.groups.spin.rotation.y = 0;
    this.controls.target.copy(this.target);
    this.camera.up.set(0, 1, 0);
    this.focus.shown = null;
    this.ui.onFocus?.(null, 0);
    this.ui.message.classList.remove('show');
    this.ui.onReplay?.();
    this.particles.reset?.();
    this.placeCamera(0);
  }

  /** Jump to the finished rose (used by Skip and by reduced motion). */
  skip() {
    if (this.time >= TIMELINE.end) return;
    this.time = TIMELINE.end;
    this.fade = 0;
  }

  setReducedMotion(on) {
    this.motion = on ? 0 : 1;
    if (on) this.skip();
  }

  /** Slightly elevated three-quarter view (about 28° above the horizon), easing in. */
  basePose(t, out) {
    const T = TIMELINE;
    const k = easeInOut(smooth(0, T.complete + 2.5, t));
    const late = this.motion ? smooth(T.complete, T.end + 4, t) : 0;
    const az = THREE.MathUtils.lerp(-0.55, 0.62, k) + Math.sin(t * 0.06) * 0.2 * late;
    const polar = THREE.MathUtils.lerp(0.98, 1.08, k) + Math.sin(t * 0.09) * 0.04 * late;
    const radius = this.finalRadius * THREE.MathUtils.lerp(1.5, 1.0, k);
    this._sph.set(radius, polar, az);
    return out.setFromSpherical(this._sph).add(this.target);
  }

  placeCamera(t) {
    this.basePose(t, this._v);
    this.camera.position.copy(this._v);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
  }

  /** Which highlighted message is in focus now, and how far the camera has moved to it. */
  focusAt(t) {
    const T = TIMELINE;
    const list = this.rose.highlights;
    if (!list || !list.length || this.motion === 0 || this.userCamera || t < T.focusStart) return { index: -1, weight: 0 };
    const seg = T.focusIn + T.focusHold + T.focusOut + T.focusGap;
    const period = seg * list.length + T.focusRest;
    const r = (t - T.focusStart) % period;
    const i = Math.floor(r / seg);
    if (i >= list.length) return { index: -1, weight: 0 };
    const l = r - i * seg;
    let w = 0;
    if (l < T.focusIn) w = easeInOut(l / T.focusIn);
    else if (l < T.focusIn + T.focusHold) w = 1;
    else if (l < T.focusIn + T.focusHold + T.focusOut) w = 1 - easeInOut((l - T.focusIn - T.focusHold) / T.focusOut);
    return { index: i, weight: w, hold: l >= T.focusIn * 0.7 && l < T.focusIn + T.focusHold + T.focusOut * 0.2 };
  }

  /** Blends the base camera toward a close-up of highlight `h`, text level on screen. */
  placeFocusCamera(t, h, w) {
    const cam = this.camera;
    const m = this.rose.group.matrixWorld;
    const fp = this._fp.copy(h.target).applyMatrix4(m);
    const fn = this._fn.copy(h.normal).transformDirection(m);
    const ft = this._ft.copy(h.tangent).transformDirection(m);
    const up = this._up.crossVectors(fn, ft).normalize(); // the word's own "up"
    // distance at which the message fills about a third of the screen width
    const dist = Math.min(THREE.MathUtils.clamp(h.width * focusDistanceFactor(cam.fov, cam.aspect), 0.4, 2.6), h.maxDistance || 9);
    this.basePose(t, this._base);
    const closePos = this._v.copy(fp).addScaledVector(fn, dist).addScaledVector(up, dist * 0.08);
    cam.position.lerpVectors(this._base, closePos, w);
    this._look.lerpVectors(this.target, fp, Math.min(1, w * 1.15));
    cam.up.set(0, 1, 0).lerp(up, w).normalize();
    cam.lookAt(this._look);
  }

  update(dt) {
    const T = TIMELINE;
    this.time += dt;
    const t = this.time;
    if (this.fade < 1) this.fade = Math.min(1, this.fade + dt / 1.8);

    // stage label for the UI and for tests
    const stage = t < T.formStart ? 'particles' : t < T.formStart + T.petalsSpan ? 'petals'
      : t < T.complete ? 'completing' : 'complete';
    if (stage !== this.stage) { this.stage = stage; this.ui.onStage?.(stage); }

    // shader clocks
    const wm = this.rose.wordMaterial.uniforms;
    wm.uTime.value = t;
    wm.uFade.value = this.fade;
    wm.uMotion.value = this.motion;
    const light = THREE.MathUtils.lerp(0.8, 1.2, smooth(T.lightStart, T.lightEnd, t));
    wm.uLight.value = light;
    this.particles.update(t, dt, this.motion, this.fade, smooth(T.complete - 3.5, T.complete + 2.5, t));

    // key light direction in view space for the word shader
    this._key.copy(this.lights.key.position).normalize().transformDirection(this.camera.matrixWorldInverse);
    wm.uKeyDir.value.copy(this._key);

    // petals and leaves gain body
    const body = smooth(T.backingStart, T.backingEnd, t);
    for (const m of this.rose.backing) m.visible = body > 0.001;
    for (const mat of this.rose.backingMaterials) {
      mat.opacity = body * 0.92;
      mat.emissiveIntensity = body * (0.95 + 0.35 * light); // the woven words glow with the light
    }

    // light rises to reveal the details
    this.lights.key.intensity = 2.2 * light * body;
    this.lights.fill.intensity = 0.9 * light * body;
    this.lights.heart.intensity = 0.6 * light * body;
    this.lights.ambient.intensity = 0.35 + 0.4 * body;
    if (this.bloom) this.bloom.strength = this.bloomBase * THREE.MathUtils.lerp(1.15, 1.0, body) * (0.85 + 0.15 * light);

    // final presentation: rotation and a gentle float
    const present = smooth(T.complete - 2, T.complete + 3, t);
    const focus = this.focusAt(t);
    const speed = THREE.MathUtils.lerp(0.05, 0.13, present) * this.motion * (1 - 0.9 * focus.weight);
    this.spin += speed * dt;
    this.groups.spin.rotation.y = this.spin;
    this.groups.float.position.y = Math.sin(t * 0.55) * 0.06 * present * this.motion;
    this.groups.float.rotation.z = Math.sin(t * 0.4) * 0.012 * present * this.motion;

    if (!this.userCamera) {
      if (focus.index >= 0 && focus.weight > 0) {
        this.groups.tilt.updateMatrixWorld(true);
        this.placeFocusCamera(t, this.rose.highlights[focus.index], focus.weight);
      } else this.placeCamera(t);
    }
    const h = focus.index >= 0 ? this.rose.highlights[focus.index] : null;
    wm.uFocusId.value = h ? h.index : -1;
    wm.uFocus.value = h ? focus.weight : 0;
    const shown = h && focus.hold ? h : null;
    if (shown !== this.focus.shown) { this.focus.shown = shown; this.ui.onFocus?.(shown); }

    if (!this.messageShown && t >= T.messageAt) {
      this.messageShown = true;
      this.ui.message.classList.add('show');
    }
    if (!this.completeFired && t >= T.complete) {
      this.completeFired = true;
      this.ui.onComplete?.();
    }
  }
}
