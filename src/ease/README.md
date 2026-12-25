# Vendored Satisium Ease core (MIT)

Subset yang di-vendor dari [satisium/ease](https://github.com/satisium/ease)
(commit `2b699ef581197c09805d7cbfc13a1670a895d3eb`):

- `bezier.ts` — cubic-Bézier solver + extrema analitik (`core/math/bezier.ts`)
- `spring-ode.ts` — solver ODE spring analitik (`core/math/spring-ode.ts`)
- `spring-compilers.ts` — simplifikasi RDP + kompiler CSS `linear()`/SVG path (`core/math/spring-compilers.ts`)
- `presets/bezier-presets.ts` — 35 preset Bézier (`core/presets/bezier-presets.ts`)
- `presets/spring-presets.ts` — 26 preset spring (`core/presets/spring-presets.ts`)
- `types.ts` — potongan tipe dari `core/schema.ts`

Perubahan dari upstream: hanya path import yang disesuaikan dengan struktur
folder proyek ini. Kode matematika & data preset tidak diubah.

Lisensi asli: MIT — Copyright (c) 2026 Satishkumar (Satisium).
Lihat `LICENSE-ease-MIT.txt` di folder ini.
