# Rona SVG Motion

Editor animasi SVG berbasis browser (React + TypeScript + Vite) yang mengekspor **SVG SMIL** ke
subset yang benar-benar dieksekusi runtime RONA (`src/nodes/runtime/svg_animation.cpp`), sehingga
hasilnya bisa langsung dibuka di editor SVG live RONA.

> Proyek ini berdiri sendiri di `C:\Users\holut\OneDrive\Documents\SYNTETIKA ENGINE\Rona SVG Motion`
> dan tidak mengubah kode RONA.

**Demo online:** https://danartriyudistira.github.io/rona-svg-motion/

## Menjalankan

Cara termudah (Windows): klik dua kali / jalankan dari terminal:

```powershell
.\runsvgmotion.cmd
```

Script ini otomatis menjalankan `npm install` bila `node_modules` belum ada, lalu menyalakan Vite
dan membuka browser ke `http://127.0.0.1:5173`. Tekan `Ctrl+C` di jendela itu untuk berhenti.

Alternatif manual:

```powershell
npm install
npm run dev        # http://127.0.0.1:5173
# atau
npm run build
npm run preview
```

Butuh Node 20+ dan browser modern (Chromium/Firefox). Tidak ada backend.

## Fitur

### Workflow SVGator-style
1. **Pilih elemen** di kanvas atau Elements list (dengan search).
2. Klik **＋ Animate** di panel kanan → daftar **Animators** per kategori (Transform, Appearance,
   Shape/Path) + **Presets**. Animator yang sudah ada ditandai ✓.
3. Animator baru menaruh **keyframe pertama tepat di posisi playhead**. Geser playhead lalu ubah
   properti/transform di kanvas/panel → **keyframe berikutnya otomatis dibuat**.
4. Atau pakai **preset animasi** satu klik: Fade In/Out, Slide In (kiri/kanan/atas/bawah), Pop In,
   Spin, Pulse, Float, Bounce, Shake.
5. Edit keyframe di timeline: drag dengan magnetic snap, double-click lane, duplicate (`Ctrl+D`),
   panah nudge waktu, easing preset + curve editor, visibility toggle per animator, timeline zoom.

### Vector editing
- **Kanvas gambar**: select/move, scale (4 handle sudut), rotate (handle atas), marquee selection,
  zoom, grid, snap 10px.
- **Tools**: select (`V`), **edit node (`A`)**, rect (`R`), circle (`O`), ellipse (`E`), line (`L`),
  pen path (`P`), text (`T`). Pen path: klik = corner, **drag = smooth anchor dengan bezier handle**;
  klik node pertama menutup path; `Enter`/klik-2 selesai, `Esc` batal. **Setelah pen path selesai,
  path langsung masuk ke edit node.**
- **Edit tool (`A`) / Node editor**: klik elemen path/polyline/polygon → langsung edit node; atau
  double-click elemen di Select tool. Drag node, drag bezier handle in/out, klik-2 segmen untuk
  menyisipkan node tanpa merusak bentuk (De Casteljau), `Delete` menghapus node, tombol **Smooth** /
  **Corner**, input X/Y node, panah 1px / Shift 10px.
- **Convert to Path** untuk rect (termasuk rounded), circle/ellipse, line, polyline, polygon.
- **Transform cepat**: Flip H/V, Rotate ±90°, **Anchor point** 3×3 + X/Y (origin rotasi/scale,
  dipakai di preview dan export).
- **Layers**: search elemen, pilih/multi-select (Shift+klik, marquee, `Ctrl+A`), rename, show/hide,
  lock, urutkan naik/turun, duplikat (`Ctrl+D`), copy/cut/paste (`Ctrl+C`/`X`/`V`), hapus (`Del`).
- **Align & distribute** untuk multi-selection.
- **Properties**: geometry, fill/stroke, fill/stroke opacity, stroke width, line cap/join, dash
  pattern, stroke offset, opacity, transform (translate X/Y, rotate, scale X/Y), anchor.

### Warna & gradient (menu Color)
- **Color menu di toolbar**: target Fill/Stroke, swatch palette 4 grup (32 warna), hex input, native
  color picker, **eyedropper** (`EyeDropper` Chromium), tombol None, recent colors, slider opacity /
  fill α / stroke α, **preset gradient** (Mint Fade, Aqua Glow radial, Sunset, Ocean, Ember, Chrome)
  dan tombol buat gradient custom dari warna saat ini.
- **Palette cepat di rail kiri**: target Fill/Stroke + 32 swatch (klik kiri = target, klik kanan =
  stroke), swap fill/stroke.
- **Gradient editor** di panel kanan: linear/radial, sudut + quick direction (linear), center/radius
  (radial), stop list (warna, hex, posisi %, opacity %), add/remove/reverse stop, kembali ke solid.
  Gradient diekspor sebagai `<defs><linearGradient|radialGradient>` dan dibaca ulang saat import SVG.

### Timeline & animasi
- **Timeline multi-track**: drag keyframe dengan magnetic snap ke playhead/key tetangga,
  double-click lane untuk tambah keyframe, duplicate keyframe, playhead scrub, play/pause (`Space`),
  loop, prev/next keyframe, `K` = tambah keyframe di semua track elemen terpilih, **timeline zoom +
  horizontal scroll**.
- **Auto-key** (tombol `● Auto-key` di transport): saat aktif, mengubah properti di playhead
  membuat/memperbarui keyframe dan memulai track baru (`key@0s` + `key@playhead`). Saat nonaktif,
  properti tanpa track mengubah nilai dasar, sedangkan properti yang sudah punya track tetap
  memperbarui keyframe di playhead. Tombol ◆ pada properti berubah filled bila ada key di playhead.
- **Gesture motion recording + Smooth/Tidy**: saat **Auto-key aktif** dan timeline sedang **Play**,
  drag objek di kanvas (move; juga handle **scale** & **rotate**) — gerakan mouse direkam menjadi
  keyframe di sepanjang playhead (sampler ~30 fps; timeline tetap berjalan, badge `● REC gesture`
  tampil di status kanvas). Begitu mouse dilepas, track hasil rekaman otomatis dirapikan:
  - **Weighted smoothing** (`[0.25, 0.5, 0.25]` passes, ujung tetap) membuang jitter gerakan tangan.
  - **RDP simplification** di bidang waktu→nilai membuang keyframe redundan tanpa mengubah karakter
    gerakan; track konstan diringkas menjadi 2 ujung; track non-numerik (`d`) dilewati.
  - Preset kekuatan **Ringan / Sedang / Kuat** (1/2/3 pass, toleransi 1.2% / 2% / 3.8% range).
  - Panel **Keyframes** punya kontrol manual: pilih kekuatan lalu **Smooth track** (track aktif)
    atau **Smooth all** (semua track elemen); undo mengembalikan keadaan sebelum gesture/tidy.
- **Easing**: 21 preset basic (Linear, Hold/step, Ease, Sine/Quad/Cubic/Expo/Circ In/Out/InOut) +
  **35 preset Bézier & 26 preset spring dari [Satisium Ease](https://github.com/satisium/ease)**
  (vendor MIT di `src/ease/`, termasuk kurva overshoot `Back In/Out/InOut`) + **curve editor
  visual** dengan handle draggable untuk Bézier dan grafik respons spring.
  - **Spring editor**: Mass, Stiffness, Damping, Velocity + ringkasan regime (under/critical/over),
    rasio damping ζ, overshoot %, settle time.
  - **Baking otomatis**: spring & Bézier overshoot (y di luar 0..1) tidak bisa jadi `keySplines`
    di RONA, jadi `normalizeKeyframes` menyampelnya menjadi keyframe SMIL (`keyTimes` + `values`,
    `calcMode="linear"`) memakai solver ODE + reduksi RDP yang menjaga puncak overshoot — preview
    dan hasil ekspor identik. Bézier normal tetap native `calcMode="spline"`.
- **Overlay kanvas**: **Path** menampilkan motion path elemen terpilih (marker keyframe), **Onion**
  menampilkan ghost biru (masa lalu) & oranye (masa depan) yang otomatis tersembunyi saat play.
  - **Edit motion path langsung di kanvas**: marker titik keyframe bisa diklik untuk diseleksi
    (tersinkron dengan track/keyframe di timeline) dan di-drag untuk mengubah posisi X/Y keyframe
    (`tx`/`ty`, `Shift` = kunci sumbu, ikut `Snap` grid). Klik garis path memilih marker terdekat;
    klik-2 garis path menambah titik keyframe baru di waktu terdekat. Panel **Motion Path** di kanan
    menampilkan jumlah titik, koordinat **Path X / Path Y** titik terpilih (editable), serta tombol
    `+ Point @ playhead` dan `Delete point`. Bila salah satu track `tx`/`ty` belum ada, track dibuat
    otomatis dan di-seed dari posisi ter-*evaluate* di titik lain sehingga hanya titik yang digeser
    yang berubah bentuk. Undo/redo berlaku satu langkah per drag/edit.
- **Track enable/disable**: nonaktifkan track dari timeline tanpa menghapus; preview & ekspor
  mengabaikannya.
- **Properti yang bisa dianimasikan**: `translate` (tx/ty), `rotation`, `scaleX`, `scaleY`,
  `opacity`, `fillOpacity`, `strokeOpacity`, `strokeWidth`, `strokeDashoffset`, geometri numerik
  (`x`,`y`,`width`,`height`,`rx`,`ry`,`r`,`cx`,`cy`,`x1`,`y1`,`x2`,`y2`), dan morph path `d`.
- **Proyek**: simpan/buka `.svgm.json` (format `rona-svg-motion` v1), undo/redo (`Ctrl+Z` /
  `Ctrl+Shift+Z` / `Ctrl+Y`), shortcut `Ctrl+S`.
- **Import gambar (JPG/JPEG & PNG) → layer raster internal** (tombol **Import Image**):
  - PNG alpha dipertahankan penuh (canvas transparan, tanpa latar putih/hitam; browser compositor memakai
    premultiplied alpha sehingga tepi bersih saat menumpuk dengan objek vektor).
  - **Auto-downscale** sisi terpanjang > **2048px** dengan rasio aspek tetap.
  - **Kompresi ulang otomatis**: encode WebP kualitas **0.82** (alpha PNG ikut dipertahankan) — fallback
    PNG teroptimasi / JPEG / file asli bila hasilnya lebih besar; memilih kandidat paling kecil.
  - **Embedded** sebagai base64 di `document.assets` (tanpa path/URL eksternal) dan diekspor sebagai
    `<image href="data:…" xlink:href="data:…">`.
  - **Asset Pool / dedupe berbasis hash konten**: import file yang sama atau duplikasi layer hanya
    menyimpan satu payload gambar/tekstur di memori/state proyek; semua layer berbagi `assetId`.
  - **Kompatibel animator**: layer raster bisa di-select, digeser, diputar, di-scale, diatur
    opacity/z-index/lock, di-duplicate/copy-paste, dan dianimasikan di timeline (`tx/ty/rotation/scaleX/
    scaleY/opacity/x/y/width/height`), termasuk spring/overshoot easing.
  - **Pembersihan otomatis**: saat layer gambar dihapus, asset yang tidak lagi direferensikan
    di-prune dari pool (undo/cut-paste tetap mempertahankan asset lewat clipboard/history).
  - Panel **Raster Asset** menampilkan preview ber-checkerboard (cek transparansi), format, dimensi
    hasil vs asli, ukuran sebelum/sesudah + % penghematan, hash, dan jumlah layer yang memakai asset.
- **Doodle Brush Layer (`type: "doodle-brush"`)**: tombol **+ Doodle Brush Layer** di panel Layers
  menambah layer gambar bebas khusus yang dirender sebagai `<g data-layer-type="doodle-brush">`
  di SVG utama (mengikuti z-order, visibility, lock, opacity, blend mode, dan transform layer).
  - **Toolbar kontekstual 2 mode** (hanya muncul saat layer Doodle dipilih): **Brush** (warna, size,
    Undo stroke, Clear) dan **Animate** dengan pilihan **Motion: None + 9 motion**: `Trace`
    (gambar diri sendiri), `Flow` (pola tinta mengalir), `Dash` (garis putus-putus berjalan),
    `Comet` (kepala terang + ekor memudar), `Wobble` (line boil 7 FPS), `Scribble` (redraw 11 FPS +
    goresan ekstra), `Goo` (menggelembung & berkelok mulus), `Pulse` (bernapas halus), `Sparkle`
    (bintang berkilau sepanjang tinta) + kontrol durasi (kecuali Wobble/Scribble fixed FPS).
  - **Input pointer presisi**: koordinat layar dikonversi ke koordinat lokal layer lewat
    `layerEl.getScreenCTM().inverse()` sehingga tetap akurat saat kanvas di-zoom/pan dan layer
    di-rotate/scale.
  - **Brush Templates (Presets)**: tombol **✦ Templates** di toolbar Doodle membuka grid kartu dengan
    **live animated SVG mini-preview** (huruf "S" dirender memakai engine brush + motion asli), filter
    kategori **All / Ink / Neon / Organic / Playful / Sketch / My Templates**, toggle **Include
    Animation** (ON = terapkan brush + motion template; OFF = hanya brush, motion aktif tidak diubah).
    Tersedia **12 built-in template**: Comic Ink, Neon Comet, Magic Wand, Chalk Boil, Liquid Slime,
    Calligraphy Reveal, Quick Sketch, Party Trail, Marching Stitch, Dry Sumi, Highlighter Pulse,
    Rainbow Ribbon — dengan brush engine khusus (`brush_pen`, `pen`, `airbrush`, `crayon`, `solid`,
    `calligraphy`, `pencil`, `confetti`, `dots`, `dry_ink`, `marker`), gradient/bullet/glow pass, serta
    **+ Save Current as Template** (localStorage), rename inline, duplicate, delete, dan
    **Export / Import JSON** template pack.
  - **Non-destruktif**: titik mentah stroke disimpan di elemen proyek (`doodle.strokes`) dan
    ditanam sebagai JSON di `<metadata data-doodle-brush="&lt;layer-id&gt;">` pada SVG; import SVG memulihkan
    layer beserta stroke aslinya.
  - **Export**: menyertakan `<defs>` berisi `<mask>` unik per layer, `<style>` scoped, dan animasi
    SMIL sesuai motion (Trace = dashoffset di dalam mask; Flow/Dash/Comet/Pulse = animate atribut
    stroke; Wobble/Scribble = discrete `d` + opacity; Goo = morph `d` linear; Sparkle = bintang
    dengan opacity + `animateTransform scale`); prefix/ID dialokasikan aman terhadap bentrok.
- **Import SVG**: membaca shape dasar + transform + gradient + SMIL (`animate`, `animateTransform`)
  menjadi track yang bisa diedit; fitur tak didukung dilaporkan sebagai catatan.
  - **SVG kompleks (gaya SVG-Edit/RONA)**: nested `<g>` dengan transformasi affine penuh
    (`matrix/translate/scale/rotate/skewX/skewY`) disimpan sebagai matriks per elemen sehingga
    posisi/rotasi/skala tetap presisi; `<clipPath>`/`clip-path` (termasuk transform usage & nested
    clip, `clip-rule="evenodd"`) di-bake ke koordinat root dan diekspor ulang sebagai `<defs>`;
    gradient `gradientUnits="userSpaceOnUse" | objectBoundingBox`, stop `#RRGGBBAA`, pewarisan
    `href`; `<symbol>` + `<use>` + `<image>` termasuk data URI base64 (format `svgedit_url`
    dinormalisasi); `fill-rule="evenodd"`, opacity group, pewarisan style presentasi, dan animasi
    SMIL numerik pada elemen. Peringatan diagregasi (×jumlah) agar tidak membanjiri toast.
  - **Yang belum diimpor**: animasi SMIL pada `<g>` (`animateTransform`/`animateMotion` group),
    `animateMotion` pada elemen, animasi warna (`fill`/`stroke`/`stop-color`), `<filter>`/`<mask>`,
    dan teks multi-`<tspan>` kompleks — pose/static tetap dipertahankan sedangkan animasinya
    dilaporkan sebagai catatan.
- **Export SVG**: compile ke SMIL subset RONA + validator kompatibilitas otomatis.
- **Copy SVG** dan tombol **Validate**.

### Shortcut

| Aksi | Shortcut |
|---|---|
| Tool select / edit node / rect / circle / ellipse / line / pen / text | `V` / `A` / `R` / `O` / `E` / `L` / `P` / `T` |
| Edit node (toggle) | `N` |
| Play / pause | `Space` |
| Tambah keyframe di semua track elemen terpilih | `K` |
| Duplicate (elemen / keyframe terpilih) | `Ctrl+D` |
| Copy / cut / paste / select all | `Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `Ctrl+A` |
| Nudge elemen (1px / 10px) | Panah / `Shift`+Panah |
| Nudge node terpilih (1 / 10) atau keyframe (0.05s / 0.25s) | Panah (Shift) |
| Hapus elemen / node / keyframe terpilih | `Delete` / `Backspace` |
| Undo / redo / save | `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+S` |

Riset lengkap & referensi desain ada di [`docs/research-vector-timeline.md`](docs/research-vector-timeline.md).

## Format proyek `.svgm.json`

```jsonc
{
  "format": "rona-svg-motion",
  "version": 1,
  "name": "Demo",
  "document": {
    "width": 800, "height": 600, "duration": 4, "loop": true, "background": "transparent",
    "elements": [
      {
        "id": "el-orb", "name": "Orb", "type": "circle",
        "attrs": { "cx": 400, "cy": 300, "r": 90 },
        "fill": "#80ffd2", "stroke": "none", "strokeWidth": 4, "opacity": 1,
        "tx": 0, "ty": 0, "rotation": 0, "scaleX": 1, "scaleY": 1,
        "visible": true, "locked": false
      }
    ],
    "tracks": [
      {
        "id": "tr-1", "elementId": "el-orb", "property": "opacity",
        "keyframes": [
          { "id": "k1", "time": 0, "value": 1, "easing": "linear" },
          { "id": "k2", "time": 4, "value": 0.4, "easing": [0.42, 0, 0.58, 1] }
        ]
      }
    ]
  }
}
```

- `time` dalam detik (0..`duration`); easing berupa `"linear"`, `"hold"`, cubic-bezier
  `[x1,y1,x2,y2]` (x 0..1, y boleh di luar 0..1 untuk overshoot), atau objek spring
  `{ "type": "spring", "mass": 1, "stiffness": 280, "damping": 18, "velocity": 0 }` yang berlaku
  untuk segmen mulai keyframe tersebut.
- Track punya field opsional `"enabled": false` (default aktif) untuk mute tanpa menghapus.
- Keyframe yang tidak dimulai di 0 / tidak berakhir di `duration` otomatis di-hold (padding) saat
  kompilasi.
- Segmen `"hold"` dinormalisasi menjadi frame tahan + ramp sangat pendek sebelum key berikutnya,
  sehingga bisa dicampur dengan easing spline dan tetap dieksekusi RONA/browser. Segmen spring &
  Bézier overshoot di-bake menjadi frame hasil sampling (RDP-preserving extrema); parameter spring
  asli tetap tersimpan di `.svgm.json`, tetapi import ulang dari `.svg` hanya melihat keyframe hasil
  bake.
- Elemen punya field style `fillOpacity`, `strokeOpacity`, `strokeDashoffset`,
  `strokeLinecap`, `strokeLinejoin`, `strokeDasharray`, serta `anchorX`/`anchorY` (0..1, default
  0.5 = center) untuk origin rotasi/scale.
- Gradient disimpan di `document.gradients`:

```jsonc
{
  "id": "grad-1", "type": "linear", "name": "Sunset",
  "x1": 0, "y1": 0, "x2": 1, "y2": 1, "cx": 0.5, "cy": 0.5, "r": 0.5,
  "stops": [
    { "id": "gstop-1", "offset": 0, "color": "#ffd866", "opacity": 1 },
    { "id": "gstop-2", "offset": 1, "color": "#7c6cff", "opacity": 1 }
  ]
}
```

  Elemen merujuk gradient lewat `fill`/`stroke` = `"url(#grad-1)"`. Saat export, gradient ditulis
  sebagai `<defs><linearGradient|radialGradient>` di root SVG. File proyek lama tanpa field baru
  tetap bisa dibuka (dinormalisasi otomatis).

- Asset raster disimpan di `document.assets` (content-addressed, satu entri per hash):

```jsonc
{
  "id": "asset-a1b2c3d4e5f6",
  "hash": "a1b2c3d4e5f6…",
  "name": "logo.png",
  "mime": "image/webp",          // image/webp | image/png | image/jpeg
  "width": 1024, "height": 512,  // hasil downscale/optimasi (≤2048 di sisi terpanjang)
  "data": "UklGR…",              // base64 embedded — tanpa URL/path eksternal
  "bytes": 48213,                // ukuran hasil optimasi
  "originalBytes": 221904,
  "originalWidth": 3000, "originalHeight": 1500,
  "originalMime": "image/png"
}
```

  Elemen gambar merujuknya lewat `"assetId": "asset-…"`; elemen `image` dengan
  `attrs.href="data:…"` (format proyek lama / hasil import SVG) otomatis dimigrasikan ke asset pool
  saat dibuka/diimpor dan dideduplikasi.

## Kontrak kompatibilitas RONA

Runtime RONA (`svg_animation.cpp`) hanya memproses:

| Model | Ekspor SVG |
|---|---|
| `tx`/`ty` | `<animateTransform type="translate" additive="sum">` |
| `rotation` | `<animateTransform type="rotate" additive="sum">` |
| `scaleX`/`scaleY` | `<animateTransform type="scale" additive="sum">` |
| `d` | `<animate attributeName="d">` (morph numerik bila struktur token sama) |
| `opacity`, `strokeWidth`, geometri numerik | `<animate attributeName="...">` |

- Pivot rotate/scale = center bounding box geometri dasar (diekspor sebagai sepasang track
  `translate(cx cy)` / `translate(-cx -cy)`), sehingga preview di editor identik dengan hasil
  ekspor.
- Timing yang dipakai: `begin="0s"`, `dur="<duration>s"`, `repeatCount="indefinite"` (loop) atau
  `1`, `fill="freeze"`, `keyTimes`, `calcMode="linear|spline"`, `keySplines`.
- **Tidak didukung** (validator akan memberi error): `animateMotion`, `set`, `animateColor`,
  animasi/transisi CSS, JS, event-based `begin`, serta animasi atribut non-numerik (mis. warna
  `fill`/`stroke`).
- Pivot animasi tidak mengikuti perubahan geometri yang dianimasikan (SMIL rotate/scale center
  statis); hindari mengombinasikan animasi `x/width/cx/r` dengan `rotation/scale` pada elemen yang
  sama bila butuh hasil persis.

## Skrip

```powershell
npm run dev        # dev server
npm run build      # typecheck + production build ke dist/
npm run preview    # sajikan dist/
npm test           # unit test (vitest, jsdom)
npm run e2e        # smoke test browser memakai Edge/Chrome terpasang (butuh build dulu)
```

`examples/demo.svgm.json` bisa dibuka lewat tombol **Open** untuk mencoba semua fitur.

## Struktur

```
src/
  model/       tipe + factory dokumen; assets.ts (hash/base64/asset pool/prune)
  geometry/    parser path, bbox, matrix transform (termasuk invert), anchor pivot
  vector/      pathNodes.ts: node editing, bezier, insert/delete/smooth, shape→path
  animation/   evaluator timing (mirror RONA), easingEngine.ts, animatorPresets.ts,
               keyframeTidy.ts (weighted smoothing + RDP simplification)
  modules/doodle-brush/  modul Doodle Brush: types, geometry, brushes (brush engine), motion
               (None+9 motion), templates (12 built-in + localStorage + JSON pack), serialize,
               render (<mask>/<style>/SMIL/gradient), DoodleBrushLayer, DoodleToolbar,
               BrushTemplatePicker
  ease/        vendor MIT Satisium Ease core: bezier, spring-ode, spring-compilers, 35+26 preset
  svg/         compile.ts (SMIL + gradient defs + embedded images), import.ts, validate.ts
  state/       store zustand (dokumen, history, selection, auto-key, clipboard+assets, node edit,
               motion-path point edit: set/add/removeMotionPathPoint) + playback
  ui/          TopBar, ColorMenu, ToolRail, Canvas, PropertiesPanel (+ Raster Asset),
               AnimatorPanel, GradientEditor, Timeline, BezierCurve, SvgShape, Toast
  io/          files.ts, imageImport.ts (decode, downscale 2048, WebP q0.82, alpha),
               actions.ts (new/open/save/import SVG/import Image/export)
tests/         unit test (assets, Ease, SVGator, import kompleks, path node, compiler, round-trip)
docs/          research-vector-timeline.md (riset & referensi desain)
scripts/e2e.mjs  smoke test browser end-to-end (Edge/Chrome terpasang)
examples/      demo project (dengan gradient)
```

## Batasan v0.5

- Import gambar raster menerima **PNG & JPG/JPEG** saja (bukan GIF/WebP/SVG raster; SVG tetap lewat
  Import SVG). Kompresi memakai canvas browser: WebP q0.82 bila lebih kecil, fallback PNG/JPEG/file
  asli. Bila file sumber sudah sangat terkompresi dan ≤2048px, file asli bisa dipertahankan agar tidak
  membengkak. Export SVG menanamkan data gambar pada setiap `<image>` (agar kompatibel RONA), sedangkan
  di memori/proyek `.svgm.json` payload hanya disimpan sekali per hash.
- Renderer Qt/RONA yang mengeksekusi `<image href="data:image/webp…">` membutuhkan plugin imageformat
  WebP pada Qt; editor SVG RONA berbasis browser Chromium mendukungnya penuh. Jika butuh Qt murni,
  ganti kompresi ke PNG (alpha) di `src/io/imageImport.ts`.
- Baked spring/overshoot track menambah beberapa keyframe hasil sampling (typ. 25–40 keyframe per
  segmen) sehingga file SVG lebih besar; ini disengaja agar tetap 100% kompatibel SMIL/RONA.
- Gesture recording berjalan pada ~30 fps sampler; bila mouse diam sementara playback berjalan,
  posisi tetap direkam agar gerakan berhenti mulus. Tidy (smoothing + RDP) hanya untuk keyframe
  numerik; track morph path (`d`) tidak diubah. Toleransi RDP relatif terhadap rentang nilai track.
- Editor motion path di kanvas mengatur path translasi (`tx`/`ty`). Marker-butiran hanya muncul
  untuk track translate yang aktif; track lain (rotation/scale/opacity) tetap diedit lewat keyframe
  timeline/panel Keyframes. Klik ganda menambah titik hanya saat area path di kanvas kosong (bukan di
  atas shape lain).
- Draw-on animation Doodle Brush memakai `<mask>` + SMIL `stroke-dashoffset` agar kompatibel RONA;
  `Animate` toolbar mengatur toggle & durasi (bukan CSS keyframes). Blend mode layer dirender lewat
  `mix-blend-mode` (normal/multiply/screen/overlay/darken/lighten).
- Animasi warna solid (`fill`/`stroke`), interpolasi gradient/stop-color, `animateMotion`, dan
  `set`/`animateColor` sengaja tidak diekspor karena runtime RONA hanya mengevaluasi atribut numerik
  (`fill-opacity`, `stroke-opacity`, `stroke-width`, `stroke-dashoffset`, geometri, `d`) dan
  `animateTransform`; validator akan menolak animasi atribut warna.
- Animasi grup (`<g>`/`<use>`) dari SVG impor belum didukung: hanya animasi numerik/transform yang
  menempel langsung pada elemen shape yang diimpor sebagai track; animasi grup dilaporkan sebagai
  peringatan. `<filter>`, `<mask>`, dan `<tspan>` lanjutan belum didukung.
- Elemen `<image>` diekspor dengan `href` + `xlink:href`; renderer Qt/RONA mungkin memerlukan
  dukungan data-URI gambar tergantung versi Qt.
- Node editor hanya mendukung satu subpath dengan command M/L/H/V/C/S/Q/T/Z; arc (`A`) dan
  multi-subpath ditolak dengan pesan (konversi shape dasar selalu didukung).
- Belum ada grouping/ungroup, mask, boolean path ops, filters, gradient animasi, library asset,
  atau trigger interaktif (click/hover/scroll) seperti SVGator — fokus output tetap SVG SMIL statis
  untuk RONA.
- Anchor point bersifat statis (bisa diubah di panel Transform, belum menjadi animator tersendiri).
- Timeline belum mendukung multi-select beberapa keyframe sekaligus atau copy/paste antar-track.
- Belum ada integrasi satu-klik "Open in RONA SVG Editor"; buka file `.svg` hasil ekspor lewat
  editor SVG live RONA atau `tools\svg_live_server.py` di repo RONA.

## Lisensi & third-party

- Proyek ini mengikuti lisensi MIT untuk komponen vendored dari
  [satisium/ease](https://github.com/satisium/ease) — `src/ease/LICENSE-ease-MIT.txt`
  (Copyright (c) 2026 Satishkumar (Satisium)). Detail perubahan ada di `src/ease/README.md`.
