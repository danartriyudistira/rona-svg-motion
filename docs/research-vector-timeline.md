# Riset: SVG Vector Editing & Timeline Animation

Dokumen ini merangkum riset yang dipakai untuk mengembangkan Rona SVG Motion (v0.2) dan memetakan
temuan ke fitur yang diimplementasikan. Fokus riset: pola UX editor vektor SVG (pen/node editing),
pola editor animasi keyframe (auto-key, easing, motion path, onion skin), serta batasan SMIL yang
dipakai RONA.

## 1. Sumber utama

### Vector editing
- **SVG Edit Guide — Nodes & Bézier curves** (svgedit.app/guide): node punya dua mode — *corner*
  (handle independen) dan *smooth/symmetric* (handle segaris); kontrol incoming/outgoing terpisah;
  klik-2 segmen untuk menambah node; Delete menghapus node; path tertutup minimal 3 node.
- **Pixodesk SVG Editor — Edit Paths** (pixodesk.com/docs/svga/editor/edit-paths): node tool bekerja
  juga saat animasi (path morph antar keyframe); drag segmen menggeser kurva; handle bisa dihapus
  untuk membuat corner; path command: break/smooth/symmetric/reverse.
- **Kittl Help — Vector editing** (help.kittl.com): double-click untuk masuk node editing; Shift
  drag untuk constrain sudut; Shift-klik/marquee multi-select node; double-click path menambah node.
- **SVG.design — Edit SVG nodes** (svg.design/docs/edit-svg-nodes-and-bezier-handles): shortcut `A`/`N`
  untuk anchor tool; "curve point" membuat handle masuk/keluar; nudge panah 1 unit, Shift 10.
- **Bjango Skala — Pen tool & paths** (bjango.com/help/skala/pathediting): pen click = corner, drag =
  smooth anchor dengan dua handle; klik node pertama menutup path; layar node juga bisa di-marquee.

**Pelajaran kunci:** tool node harus punya (1) anchor + handle yang jelas, (2) tambah/hapus node
tanpa mengubah bentuk, (3) konversi shape dasar ke path agar bisa dianimasikan/morph, (4) shortcut
nudge, (5) multi-selection (marquee + Shift).

### Timeline animation
- **Three.js Assets Studio — Keyframes, dope sheet & curves**: auto-key vs explicit keying (`K`),
  curve editor untuk shaping per-key easing, onion-skin ghosts (biru = masa lalu, oranye = masa
  depan) dan toggle `O`.
- **IconKing — Auto-animate & record** (iconking.net): dua mode berbeda:
  - *Auto-animate*: properti yang **sudah** punya track tetap mendapat key baru di playhead;
    properti yang belum dianimasikan mulai beranimasi bila diubah (key di 0s dan playhead).
  - *Design edit*: properti tanpa track mengubah nilai dasar; properti ber-track tetap key.
- **SVGator — Timeline & keyframes** (svgator.com/help): animator per elemen, tombol enable/disable
  per track, prev/next key, playhead scrubbing halus, easing presets + drag bezier handle, motion
  path, keyframe copy/duplicate/reverse.
- **Splinx / SVGcinema / Hyperframes docs**: diamond di inspector bisa off / outline (track ada) /
  filled (ada key tepat di playhead); hold/step easing untuk nilai yang berubah tanpa interpolasi;
  motion path overlay + onion skin untuk membaca timing tanpa play; keyframe snap ke playhead dan
  key tetangga.
- **Celas Studio — Auto Key**: auto-key default off untuk proyek baru, toggle yang jelas saat aktif.

**Pelajaran kunci:** (1) bedakan edit nilai dasar vs keyframe secara eksplisit; (2) edit properti
ber-track di playhead harus selalu membuat/memperbarui key; (3) hold/step easing penting; (4) kurva
bezier visual lebih cepat dipahami daripada input angka; (5) overlay kanvas (motion path, onion
skin) menghemat iterasi; (6) track bisa di-mute tanpa dihapus.

### SMIL / batasan RONA
- **MDN keyTimes & keySplines, W3C SMIL Animation**: jumlah `keyTimes` harus sama dengan `values`;
  untuk `linear`/`spline`, `keyTimes` harus mulai 0 dan berakhir 1; `keySplines` berisi tepat
  `n-1` kurva dan diabaikan kecuali `calcMode="spline"`; semua nilai spline 0..1.
- **calcMode**: `discrete` | `linear` | `paced` | `spline`. `discrete` berlaku untuk **seluruh**
  track, bukan per segmen.
- **Runtime RONA** (`src/nodes/runtime/svg_animation.cpp`): hanya mengevaluasi `animateTransform`
  (translate/scale/rotate/skewX/skewY), `animate` numerik, dan `animate` untuk `d`; timing:
  begin/dur/repeatCount/fill, keyTimes, keySplines, calcMode linear|spline|discrete; output easing
  di-clamp 0..1; `animateMotion`, `set`, `animateColor`, CSS/JS tidak dijalankan.

**Konsekuensi desain:**
- Easing per-segmen memakai `calcMode="spline"` + `keySplines` (dengan `[0,0,1,1]` untuk segmen
  linear).
- `hold` per-keyframe tidak bisa langsung diekspor karena `calcMode="discrete"` berlaku seluruh
  track. Solusi: normalizer mengubah segmen `hold` menjadi frame value tetap + ramp sangat pendek
  (0,2% segmen, minimal 1e-4 ternormalisasi) tepat sebelum key berikutnya. Ini berlaku identik di
  preview TS dan compiler SMIL, sehingga tetap kompatibel dengan RONA tanpa mode discrete global.
- Easing dengan overshoot (Back/Elastic) tidak disertakan karena RONA meng-clamp hasil ke 0..1;
  preset dibatasi pada kurva yang nilainya berada di [0,1] agar preview = hasil RONA.
- `keyTimes`/`values` selalu dipad dengan hold frame di awal/akhir (time 0 dan duration).

## 2. Pemetaan riset → implementasi

| Temuan | Implementasi di Rona SVG Motion |
|---|---|
| Node mode corner/smooth + handle | `src/vector/pathNodes.ts` (parse/serialize M/L/H/V/C/S/Q/T/Z, `smoothNodeAt`, `cornerNodeAt`), overlay node & handle di `Canvas.tsx`, panel `NodeEditPanel` |
| Tambah/hapus node tanpa mengubah bentuk | `insertNodeAt` memakai subdivisi De Casteljau untuk C dan midpoint untuk L; delete menjaga node minimum & membersihkan handle |
| Konversi shape ke path | `shapeToPathData` (rect + rx, circle/ellipse via kappa, line, polyline, polygon); tombol Convert to Path; track geometri lama dihapus dengan pemberitahuan |
| Pen click-drag untuk kurva | pen tool menyimpan `in`/`out` handle simetris saat drag; klik node pertama menutup path; Enter selesai, Esc batal |
| Multi-selection & nudge | marquee di kanvas (Shift = aditif), panah 1px / Shift 10px, Ctrl+C/X/V, Ctrl+A, Ctrl+D |
| Align/distribute | `alignSelection`, `distributeSelection` relatif bounding box seleksi |
| Auto-key vs design edit | `setAnimatableValue` di store: track ada → upsert key di playhead; auto-key ON tanpa track → buat track (key 0s + playhead); OFF → ubah nilai dasar |
| Keyframe di playhead selalu terlihat | input properti menampilkan nilai hasil evaluasi di playhead; tombol ◆ berubah filled (`keyed`) bila ada key di playhead |
| Hold/step easing | `Easing = 'linear' \| 'hold' \| [x1,y1,x2,y2]`; ekspansi hold di `normalizeKeyframes`; preset "Hold (step)" |
| Curve editor visual | `BezierCurve.tsx`: grafik cubic-bezier dengan dua handle draggable (0..1), presets Sine/Quad/Cubic/Expo/Circ |
| Snap keyframe | drag keyframe menempel ke playhead & key tetangga dalam radius 6px; panah kiri/kanan nudge 0,05s (Shift 0,25s) |
| Track mute / enable | `Track.enabled`; toggle di label timeline; evaluator & compiler melewati track nonaktif |
| Motion path & onion skin | overlay polyline + marker keyframe di `Canvas.tsx`; ghost biru (masa lalu) & oranye (masa depan) ±0,15s/±0,30s, otomatis sembunyi saat play |
| Transport lengkap | prev/next keyframe (semua track), loop, auto-key toggle, `K` keyframe semua track elemen terpilih |
| Duplicate keyframe | `duplicateKeyframe` (ke playhead bila kosong, else ±0,25s) via tombol/Ctrl+D |

## 3. Catatan desain & batasan

- **Path node editing** hanya untuk satu subpath dengan command M/L/H/V/C/S/Q/T/Z. Arc (`A`) dan
  multi-subpath ditolak dengan pesan jelas; konversi shape dasar menghasilkan path yang didukung.
- **Pivot** rotate/scale selalu center bounding box geometri dasar, karena SMIL center rotate/scale
  statis; ini disamakan antara preview dan exporter.
- **Hold** diekspor sebagai dua key nyaris berdekatan (bukan `calcMode="discrete"`) agar bisa
  dicampur dengan spline dalam satu track dan tetap dieksekusi RONA/browser. Presisi 5 desimal
  `keyTimes` cukup karena ramp minimum 1e-4.
- **Bezier editor** membatasi y di 0..1 agar konsisten dengan clamp RONA.
- Belum diimplementasikan (kandidat berikutnya): grouping layer, boolean path ops, gradient/stroke
  dash editor, feather/trim path, graph editor nilai–waktu, dan copy/paste antar-track keyframe.

## 5. Adopsi workflow SVGator (v0.3)

Riset lanjutan ke Help Center SVGator (Parts of the SVGator app interface, Animators and keyframes,
How to Animate an Element, Add/Delete/Duplicate Keyframes) menunjukkan pola kerja inti:

1. **Elements list** dengan search, lock, visibility, reorder (Ctrl+Panah).
2. **Tools**: Transform (V), **Node (A)**, Resize (S), Pen (P), Text (T), shapes; header punya
   flip/rotate 90°/snapping/zoom/save/export.
3. **Animators**: pilih elemen → klik **Animate** → pilih animator (Position, Anchor, Scale, Rotate,
   Skew, Fill/Stroke color & opacity, Stroke width/offset/dashes, Opacity, Filters, Morph, Size,
   Corner radius). Animator pertama menaruh **satu keyframe di posisi playhead**; geser playhead,
   ubah properti/transform → keyframe berikutnya otomatis. Preset juga tersedia.
4. **Timeline**: ruler + time indicator, zoom slider, horizontal/vertical scroll; tombol play/pause,
   reset, prev/next, auto-key, loop; baris = element + animator + visibility toggle + add keyframe;
   keyframe & segment bisa di-drag; duplikat/reverse keyframe.
5. **Easing panel**: preset grid, graph editor dengan bezier handle, nama & nilai fungsi, step
   keyframe.
6. **Properties panel**: panel Transform, Appearance/Fill, Stroke, swap colors, color picker;
   gradient didukung (warna solid ↔ gradient tidak diinterpolasi).
7. **Export**: SVG (CSS/JS/SMIL), Lottie, video/GIF, trigger click/hover/scroll.

Yang diadopsi ke Rona SVG Motion (tanpa mengorbankan kompatibilitas RONA):

- Panel **＋ Animate** berisi daftar animator per kategori + presets; animator baru = 1 keyframe di
  playhead; edit berikutnya auto-key. Preset: Fade In/Out, Slide In 4 arah, Pop In, Spin, Pulse,
  Float, Bounce, Shake.
- Edit tool (`A`) untuk node/path (setara Node tool SVGator) + pen otomatis masuk edit node setelah
  selesai; double-click juga masuk node edit.
- Quick transform: Flip H/V, Rotate ±90°, **Anchor point** (origin) 3×3 + X/Y.
- Animator tambahan yang kompatibel RONA: `fill-opacity`, `stroke-opacity`, `stroke-width`,
  `stroke-dashoffset`, geometri, dan `d` (Morph).
- Menu **Color** di toolbar + palette cepat di rail kiri + **gradient editor** (linear/radial, stop
  editor, preset) → diekspor sebagai `<defs><linearGradient|radialGradient>`.
- Elements search, timeline zoom + horizontal scroll, track visibility toggle, duplicate keyframe,
  timeline limit = durasi dokumen, prev/next keyframe, easing presets + graph editor.

Yang belum diadopsi karena keterbatasan runtime RONA / lingkup:

- Animasi **fill/stroke color** dan interpolasi gradient (runtime RONA hanya numerik + transform).
- Filters, mask, boolean ops, grouping, skew animator, library asset, trigger interaksi
  (click/hover/scroll), serta export Lottie/JS/CSS/video — output tetap satu file SVG SMIL.

## 6. Integrasi easing: Satisium Ease (v0.4)

Sumber: https://github.com/satisium/ease (MIT, commit `2b699ef5`). Subset `core/` yang di-vendor ke
`src/ease/`: solver cubic-Bézier (`bezier.ts`), solver ODE spring analitik (`spring-ode.ts`),
simplifikasi RDP + kompiler (`spring-compilers.ts`), 35 preset Bézier (`bezier-presets.ts`), dan
26 preset spring (`spring-presets.ts`). Kode matematika tidak diubah, hanya path import.

Keputusan integrasi:

- Model `Easing` diperluas: `'linear' | 'hold' | [x1,y1,x2,y2] | {type:'spring', mass, stiffness,
  damping, velocity}`.
- **Bézier y∈[0,1]** tetap native `calcMode="spline"` + `keySplines`.
- **Bézier overshoot** (Back In/Out/InOut, y di luar 0..1) dan **spring** tidak bisa dikirim native
  karena RONA/Qt men-clamp easing atau tidak mengenal spring → di-bake menjadi keyframe SMIL:
  spring memakai `sampleSpringCurve` 120 titik + `simplifySpringSamples` (RDP, extrema dikunci) +
  24 anchor uniform; Bézier overshoot 32 sampel. Endpoint segmen selalu nilai target eksak.
- Baking terjadi di `normalizeKeyframes` (sama seperti ekspansi `hold`), sehingga evaluator preview
  TS, validator, importer round-trip, dan compiler SMIL selalu identik.
- UI: select easing berisi 21 preset basic + grup Ease Bézier per kategori + grup Ease Spring per
  kategori + custom; editor spring (mass/stiffness/damping/velocity + slider), grafik kurva spring
  dan Bézier overshoot dengan sumbu dinamis, badge `ζ · overshoot · settle · baked N kf`.
- Lisensi: `src/ease/LICENSE-ease-MIT.txt` + atribusi di README proyek.

## 7. Pipeline Raster Image (v0.5)

- `io/imageImport.ts`: baca File → decode (`createImageBitmap`/HTMLImage) → hitung target ≤2048px sisi
  terpanjang (rasio aspek tetap) → gambar ke canvas `alpha:true` tanpa fill latar (alpha PNG utuh) →
  encode kandidat: WebP q0.82 (alpha didukung), PNG re-encode, JPEG fallback, file asli (bila tidak
  di-downscale) → pilih ukuran terkecil → hash konten + base64.
- Preview/kompositing memakai SVG `<image>` DOM; browser melakukan premultiplied-alpha compositing
  sehingga tidak ada halo/garis tepi saat bercampur objek vektor. Ekspor SVG menyertakan `href` dan
  `xlink:href` data URI.
- Asset Pool (`model/assets.ts`): `addAssetToPool` dedupe berdasarkan hash konten; elemen hanya
  menyimpan `assetId`. Duplikasi layer/paste tidak menyalin payload. `pruneUnusedAssets` membuang asset
  yang tidak direferensikan saat layer dihapus; clipboard menyimpan referensi asset agar cut→paste dan
  undo tetap aman.
- Migrasi otomatis: `<image href="data:…">` lama / hasil import SVG dipindahkan ke asset pool dan
  dideduplikasi.

## 8. Referensi

- SVGator — Parts of the interface: https://www.svgator.com/help/getting-started/parts-of-the-svgator-app-interface
- SVGator — Animators and keyframes: https://www.svgator.com/help/animation-and-interactivity/how-to-change-keyframe-values
- SVGator — How to animate an element: https://www.svgator.com/help/animation-and-interactivity/how-to-animate-an-element
- SVGator — Add/delete/duplicate keyframes: https://www.svgator.com/tutorials/add-delete-duplicate-keyframes
- SVGator — How to create a morph animation: https://www.svgator.com/help/animation-and-interactivity/how-to-create-a-morph-animation
- SVGator — Change the color of an element: https://www.svgator.com/help/getting-started/how-to-change-the-color-of-an-element
- Satisium Ease: https://github.com/satisium/ease (MIT) — live: https://ease.satisium.com
- SVG Edit Guide: https://svgedit.app/guide
- Pixodesk Edit Paths: https://pixodesk.com/docs/svga/editor/edit-paths
- Kittl Vector editing: https://help.kittl.com/editing-design/vector-editing
- SVG.design Edit nodes: https://svg.design/docs/edit-svg-nodes-and-bezier-handles
- Bjango Skala Pen tool: http://bjango.com/help/skala/pathediting
- Three.js Assets Studio keyframes: https://docs.threejsassets.com/studio/studio-character-keyframes-and-timeline
- IconKing Auto-animate: https://www.iconking.net/documentation/editor/animation-and-timeline
- SVGator timeline/keyframes: https://www.svgator.com/help/getting-started/parts-of-the-svgator-app-interface
- MDN keyTimes: https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/keyTimes
- MDN keySplines: https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/keySplines
- W3C SMIL Animation: https://www.w3.org/TR/smil-animation/
- MDN calcMode: https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Attribute/calcMode
