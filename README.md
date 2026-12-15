# Rose of Love

A 3D rose built entirely from the words **"I Love You Somprity"** in 142 languages,
with Somprity's name transliterated into each writing system (সম্প্রীতি, سمبريتي, Сомприти, ソンプリティ…).

Thousands of glowing particles drift in from the dark, turn into words, and spiral
into place as a closed bud, then the petals bloom open one layer at a time: outer
petals first, the heart last, while the stem, sepals and leaves form.
Every petal, leaf and the stem is made of rows of tiny multilingual words that follow
the real curvature of the surface. From a distance you see a rose; zoom in and you can
read every word. When the flower is complete it turns slowly, floats, a few words orbit
it, the light rises, and a closing line fades in. The camera then glides in for close-ups
of four highlighted messages (English, Bengali, Arabic, Spanish), each held for a few
seconds with a soft glow before returning to the whole rose. The close-ups repeat every
minute or so; dragging the rose hands the camera to you.

> One flower. A thousand languages. One feeling.

No build step, no server code, no database. It runs as static files and works on GitHub
Pages from any repository or subfolder.

## Run it locally

Browsers block `fetch()` of local JSON from `file://`, so serve the folder:

```bash
cd rose-of-love
python3 -m http.server 8000
# open http://localhost:8000
```

Any static server works (`npx serve`, VS Code Live Server, `php -S`, …).

## Deploy to GitHub Pages

1. Create a repository and push the contents of `rose-of-love/` (or the folder itself).
2. In the repository: **Settings → Pages → Build and deployment → Deploy from a branch**.
3. Pick your branch (e.g. `main`) and the folder (`/root`, or `/docs` if you put it there). Save.
4. After a minute the site is live at `https://<user>.github.io/<repo>/`
   (or `…/<repo>/rose-of-love/` if you pushed the folder inside a larger repository).

All paths are relative, Three.js and the fonts are bundled locally, and the JSON is
loaded with `fetch('data/translations.json')`, so nothing depends on where it is hosted.
A `.nojekyll` file is included so GitHub serves every file as-is.

## Background music

Put your track at **`assets/audio/audio.mp3`** (an `audio.mp3` next to `index.html` also
works). It loops, starts with a soft fade-in on the visitor's first click, tap or key press
(browsers block sound before that), and a music button appears with the other controls;
`P` toggles it and the choice is remembered. With no file present the page stays silent
and the button stays hidden. Keep the file reasonably small (for example 128–192 kbps MP3)
so it loads quickly on phones.

## Controls

| Action | Mouse / keyboard | Touch |
| --- | --- | --- |
| Turn the rose | Drag | Drag with one finger |
| Zoom | Scroll wheel (zooms toward the cursor) | Pinch |
| Burst of words | Click the rose | Tap the rose |
| Lean / parallax | Move the pointer | – |
| Skip to the finished rose | `S` or ⏩ (shown while forming) | ⏩ |
| Replay the formation | `R` or ↻ | ↻ |
| Reduce motion | `M` or the wave button | wave button |
| Music on / off | `P` or the note button | note button |
| Fullscreen | `F` or ⛶ | ⛶ (hidden where the browser has no fullscreen API, e.g. iPhone Safari) |

URL options: `?quality=low|medium|high` forces a detail level, `?motion=reduced|full`
overrides the operating-system reduced-motion setting.

## Project structure

```
rose-of-love/
├── index.html            page structure, controls, loader, closing message
├── style.css             interface styling (minimal, dark, serif)
├── script.js             entry point: renderer, scene, quality tiers, loop, 2D fallback
├── js/
│   ├── rose.js           parametric petals, leaves, sepals and stem; lays words along
│   │                     each surface; the instanced word shader; backing surfaces
│   ├── particles.js      dust that flows into the petals, orbiting words, click bursts
│   ├── animation.js      timeline (4 stages), lighting ramp, rotation, camera choreography
│   ├── interactions.js   orbit/zoom/touch, pointer lean, click raycast, buttons, keys
│   ├── translations.js   JSON loader, font loading, text atlas, even language mixing
│   └── vendor/
│       └── three.bundle.js   Three.js r187 + OrbitControls + bloom post-processing (MIT)
├── data/
│   └── translations.json 142 languages
├── assets/
│   ├── fonts/            Noto fonts trimmed to exactly the glyphs used (≈230 KB total)
│   └── audio/            put your background music here as audio.mp3
├── tools/                optional helper scripts (not needed at runtime)
└── README.md
```

## How it works

- **Real geometry.** Each of the ~34 petals is a parametric surface on a golden-angle
  spiral: a bowl-shaped profile (out at the base, upright in the middle), cupped around
  the centre, with edges that roll back on the outer petals and tips that curl inward at
  the heart. Leaflets and sepals are folded, arched, serrated sheets; the stem and leaf
  stalks are swept tubes.
- **Words follow the surface.** Rows are traced across every petal (and along every leaf
  and around the stem). Words are laid end to end by real 3D arc length; each gets the
  surface position, normal and writing direction at that point, on both faces of the sheet.
- **GPU instancing.** Every word on the rose (about 15,000 on desktop) is one instance of a
  single quad in one draw call. Their positions, orientation, colour and timing live in
  instanced attributes; the vertex shader flies each one from its floating start position
  to its place (spiralling inward, turning from camera-facing to lying on the petal), so
  the CPU does no per-word work during the animation.
- **Text atlas.** Each phrase is drawn once into a canvas texture (with mipmaps and
  anisotropic filtering so it stays readable up close and at angles).
- **Depth and light.** Colour varies with the petal's depth in the flower (hot magenta
  heart → pale pink outside with a lavender cast), darker toward the base (baked occlusion),
  with glowing edges. Words are lit by a key light, with a rim term. Thin dark petal and
  leaf surfaces fade in during stage 3 so front petals hide what is behind them. A soft
  bloom pass adds the glow.
- **Blooming.** Each petal starts folded in toward the bud around a hinge at its base and
  opens on its own schedule, outer layers first (10–15 s) and the heart last (18–23 s).
  Words and petal surfaces unfold in the same shader, so the text stays on the petals.
- **Timeline.** Stage 1 (0–5.5 s) particles and words drift in; stage 2 (5.5–15 s) words
  arrive as a bud, outer petals first; stage 3 (to ~23 s) petals bloom, stem, leaves,
  sepals, shading; stage 4 rotation, float, orbiting words, rising light, the message
  (shown only after the rose is complete), then the close-ups from about 27 s.
- **Camera.** A slightly elevated three-quarter view (about 28° above the horizon) shows
  the depth and inner layers. Close-ups turn the camera so the message reads level.

## Performance

- Detail is chosen from the device (pointer type, cores, memory, screen size): word size,
  particle counts, bloom resolution and maximum pixel ratio. A frame-time monitor lowers
  the resolution, then turns off bloom, if the frame rate drops.
- All buffers are created once; per frame only a handful of uniforms change. A click
  burst reuses a fixed pool of slots.
- No DOM elements per word. Fonts use `unicode-range`, so only faces actually needed are
  downloaded (they are tiny subsets).
- Reduced motion (OS setting or the button) skips the flight, stops rotation, floating
  and drift, and fades the finished rose in.
- Without WebGL 2 the page draws a flat 2D rose of the same words instead.

## Add or change languages

Edit `data/translations.json`:

```json
{ "language": "Esperanto", "code": "eo", "text": "Mi amas vin, Somprity" }
```

- `text` is required; `language` and `code` are labels.
- Add `"dir": "rtl"` for right-to-left scripts (Arabic, Hebrew, Persian, Urdu…).
- `script` is optional and only used by the font tool.
- Add `"highlight": true` to give a phrase a cinematic close-up (currently English,
  Bengali, Arabic and Spanish). The camera picks a copy of it on an outer petal with a
  clear line of sight.
- Languages are dealt out in shuffled rounds, so every phrase appears equally often and
  no language dominates.

If the new text uses only characters already present (most Latin, Cyrillic, Greek and
Arabic additions), nothing else is needed. If it adds new characters or a new script,
regenerate the trimmed fonts so no missing-glyph boxes appear:

```bash
pip install fonttools brotli
python3 tools/build_fonts.py   # rewrites assets/fonts/ and fonts.css
```

(Until you do, the browser falls back to system fonts for the new characters.)
`tools/translations_src.tsv` + `tools/make_translations.py` are how the bundled JSON was
generated (`tools/add_name.py` added Somprity's name); using them is optional.

## Credits and licences

- [Three.js](https://threejs.org) r187, MIT licence (`js/vendor/THREE-LICENSE.txt`).
- [Noto](https://fonts.google.com/noto) fonts and [Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond),
  SIL Open Font License 1.1, served as trimmed subsets.
