import { buildBrushPlan } from './brushes';
import type { BrushCap } from './brushes';
import { strokePolylineLength, strokeToPathD } from './geometry';
import type { DoodleAnimation, DoodleMotion, DoodlePoint, DoodleStroke } from './types';

export interface DoodleMotionOption {
  id: DoodleMotion;
  label: string;
  hint: string;
}

export const DOODLE_MOTIONS: DoodleMotionOption[] = [
  { id: 'none', label: 'None', hint: 'Statis — tanpa animasi stroke.' },
  {
    id: 'trace',
    label: 'Trace',
    hint: 'Menggambar dirinya sendiri (sekali, atau berulang mengikuti Loop).',
  },
  { id: 'flow', label: 'Flow', hint: 'Tinta/pola mengalir sepanjang garis.' },
  { id: 'dash', label: 'Dash', hint: 'Garis putus-putus berjalan.' },
  { id: 'comet', label: 'Comet', hint: 'Kepala terang dengan ekor memudar di jalur stroke.' },
  { id: 'wobble', label: 'Wobble', hint: 'Hand-drawn line boil lembut 6–8 FPS, bukan gemetar.' },
  { id: 'scribble', label: 'Scribble', hint: 'Gambar ulang cepat 10–12 FPS + goresan ekstra sesekali.' },
  { id: 'goo', label: 'Goo', hint: 'Cairan lambat menggelembung & berkelok mulus.' },
  { id: 'pulse', label: 'Pulse', hint: 'Seluruh stroke bernapas halus.' },
  { id: 'sparkle', label: 'Sparkle', hint: 'Butiran bintang berkilau sepanjang tinta.' },
];

export function isDoodleMotion(raw: unknown): raw is DoodleMotion {
  return DOODLE_MOTIONS.some((m) => m.id === raw);
}

export function doodleMotionHint(motion: DoodleMotion): string {
  return DOODLE_MOTIONS.find((m) => m.id === motion)?.hint ?? '';
}

export const WOBBLE_FPS = 7;
export const WOBBLE_FRAMES = 3;
export const SCRIBBLE_FPS = 11;
export const SCRIBBLE_FRAMES = 4;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 9973 / 97;
}

function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function normalsOf(points: DoodlePoint[]): [number, number][] {
  const out: [number, number][] = [];
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty);
    if (len < 1e-6) {
      tx = 1;
      ty = 0;
    } else {
      tx /= len;
      ty /= len;
    }
    out.push([-ty, tx]);
  }
  return out;
}

export function lightenColor(color: string, amount: number): string {
  const hex = color.trim();
  let r: number;
  let g: number;
  let b: number;
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(hex);
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(hex);
  if (m6) {
    r = parseInt(m6[1].slice(0, 2), 16);
    g = parseInt(m6[1].slice(2, 4), 16);
    b = parseInt(m6[1].slice(4, 6), 16);
  } else if (m3) {
    r = parseInt(m3[1][0] + m3[1][0], 16);
    g = parseInt(m3[1][1] + m3[1][1], 16);
    b = parseInt(m3[1][2] + m3[1][2], 16);
  } else {
    return color;
  }
  const mix = (c: number) => Math.round(c + (255 - c) * clamp(amount, 0, 1));
  return `#${[mix(r), mix(g), mix(b)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

function smoothWave(x: number, seed: number): number {
  return Math.sin(x + seed) * 0.62 + Math.sin(x * 1.9 + seed * 2.3) * 0.38;
}

export function doodleBoilFps(motion: DoodleMotion, animation?: Pick<DoodleAnimation, 'boilFps'>): number {
  const raw = Number(animation?.boilFps);
  if (Number.isFinite(raw) && raw > 0) return clamp(raw, 3, 30);
  return motion === 'scribble' ? SCRIBBLE_FPS : WOBBLE_FPS;
}

/** Cycle length for non-Trace motions (Wobble & Scribble use boilFps). */
export function doodleMotionCycleSeconds(
  motion: DoodleMotion,
  animationOrDuration: number | DoodleAnimation,
): number {
  const isObj = typeof animationOrDuration === 'object' && animationOrDuration !== null;
  const duration = isObj ? animationOrDuration.duration : animationOrDuration;
  const speed = isObj ? clamp(animationOrDuration.speed ?? 1, 0.1, 5) : 1;
  if (motion === 'wobble') return WOBBLE_FRAMES / doodleBoilFps(motion, isObj ? animationOrDuration : undefined);
  if (motion === 'scribble') return SCRIBBLE_FRAMES / doodleBoilFps(motion, isObj ? animationOrDuration : undefined);
  return Math.max(0.05, (Number.isFinite(duration) ? duration : 1.6) / speed);
}

/** Local cycle time: loops with document Loop, otherwise freezes at cycle end. */
export function doodleMotionLocalTime(time: number, cycle: number, loop: boolean): number {
  const c = Math.max(0.01, cycle);
  if (!Number.isFinite(time)) return 0;
  if (loop) return ((time % c) + c) % c;
  return Math.min(c, Math.max(0, time));
}

export function doodleMotionPhase(time: number, cycle: number, loop: boolean): number {
  return doodleMotionLocalTime(time, cycle, loop) / Math.max(0.01, cycle);
}

export function doodleEffectiveLoop(animation: Pick<DoodleAnimation, 'loopMode'>, loop: boolean): boolean {
  return loop && animation.loopMode !== 'once';
}

/** Gentle hand-drawn boil variant (low-frequency normal displacement, 0 = original). */
export function wobbleVariantPath(stroke: DoodleStroke, variant: number, intensity = 1): string {
  if (variant === 0 || stroke.points.length < 2) return strokeToPathD(stroke);
  const pts = stroke.points;
  const normals = normalsOf(pts);
  const n = pts.length;
  const amp = Math.min(2.4, Math.max(0.6, stroke.width * 0.16)) * clamp(intensity, 0.1, 3);
  const seed = seedOf(stroke.id) + variant * 1.71;
  const perturbed = pts.map((p, i) => {
    const u = n > 1 ? i / (n - 1) : 0;
    const env = 0.35 + 0.65 * Math.sin(Math.PI * u);
    const off = amp * smoothWave(u * Math.PI * 2.1 + seed, seed) * env;
    return { x: p.x + normals[i][0] * off, y: p.y + normals[i][1] * off };
  });
  return strokeToPathD({ ...stroke, points: perturbed });
}

export function wobblePathValues(stroke: DoodleStroke, intensity = 1): string[] {
  return Array.from({ length: WOBBLE_FRAMES }, (_, i) => wobbleVariantPath(stroke, i, intensity));
}

/** Scribble base frame: fast redraw with slightly stronger line jitter than Wobble. */
export function scribbleVariantPath(stroke: DoodleStroke, frame: number, intensity = 1): string {
  if (stroke.points.length < 2) return strokeToPathD(stroke);
  if (frame === 0) return strokeToPathD(stroke);
  const pts = stroke.points;
  const normals = normalsOf(pts);
  const n = pts.length;
  const amp = Math.min(3.1, Math.max(0.8, stroke.width * 0.21)) * clamp(intensity, 0.1, 3);
  const seed = seedOf(stroke.id) + 4.2 + frame * 2.37;
  const perturbed = pts.map((p, i) => {
    const u = n > 1 ? i / (n - 1) : 0;
    const off = amp * smoothWave(u * Math.PI * 3.4 + seed, seed) * (0.55 + 0.45 * Math.sin(Math.PI * u));
    const along = amp * 0.35 * Math.sin(u * Math.PI * 4.2 + seed * 1.4);
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(n - 1, i + 1)];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    return {
      x: p.x + normals[i][0] * off + tx * along,
      y: p.y + normals[i][1] * off + ty * along,
    };
  });
  return strokeToPathD({ ...stroke, points: perturbed });
}

export function scribblePathValues(stroke: DoodleStroke, intensity = 1): string[] {
  return Array.from({ length: SCRIBBLE_FRAMES }, (_, i) => scribbleVariantPath(stroke, i, intensity));
}

/** Occasional extra scribble stroke drawn near the tail of the stroke. */
export function scribbleExtraPaths(stroke: DoodleStroke, intensity = 1): string[] {
  const pts = stroke.points;
  if (!pts.length) return [];
  const seed = seedOf(stroke.id);
  const amp = Math.min(18, Math.max(4, stroke.width * 1.6 + 4)) * clamp(intensity, 0.3, 2);
  if (pts.length < 2) {
    const p = pts[0];
    const ptsLoop: DoodlePoint[] = [
      { x: p.x - amp, y: p.y + amp * 0.2 },
      { x: p.x, y: p.y - amp * 0.7 },
      { x: p.x + amp, y: p.y + amp * 0.1 },
      { x: p.x + amp * 0.3, y: p.y + amp * 0.8 },
      { x: p.x - amp * 0.4, y: p.y + amp * 0.2 },
    ];
    return [strokeToPathD({ ...stroke, points: ptsLoop })];
  }
  const baseFrac = 0.42 + hash01(seed + 9.1) * 0.28;
  const fracs = [
    baseFrac,
    Math.min(0.97, baseFrac + 0.16),
    Math.max(0.05, baseFrac - 0.05),
    Math.min(0.99, baseFrac + 0.25),
    Math.min(0.99, baseFrac + 0.12),
  ];
  const signs = [1, -1, 1, -1, 0.35];
  const loopPts: DoodlePoint[] = fracs.map((frac, i) => {
    const s = sampleStrokeAt(stroke, clamp(frac, 0.02, 0.99));
    const off = amp * signs[i] * (0.8 + hash01(seed + i * 4.7) * 0.4);
    return { x: s.x + s.nx * off, y: s.y + s.ny * off };
  });
  return [strokeToPathD({ ...stroke, points: loopPts })];
}

/** Smooth liquid bulge/meander at a continuous phase (0..1, periodic). */
export function gooPathAt(stroke: DoodleStroke, phase: number, intensity = 1): string {
  if (stroke.points.length < 2) return strokeToPathD(stroke);
  const pts = stroke.points;
  const normals = normalsOf(pts);
  const n = pts.length;
  const amp = Math.min(9, Math.max(1.5, stroke.width * 0.55)) * clamp(intensity, 0.1, 3);
  const seed = seedOf(stroke.id);
  const p = phase * Math.PI * 2;
  const perturbed = pts.map((pt, i) => {
    const u = n > 1 ? i / (n - 1) : 0;
    const wave =
      Math.sin(p + u * Math.PI * 2.0 + seed) * 0.62 +
      Math.sin(p * 2 + u * Math.PI * 3.1 + seed * 0.7) * 0.28;
    const env = 0.55 + 0.45 * Math.sin(Math.PI * u);
    const off = amp * wave * env;
    return { x: pt.x + normals[i][0] * off, y: pt.y + normals[i][1] * off };
  });
  return strokeToPathD({ ...stroke, points: perturbed });
}

export const GOO_SAMPLES = 8;

export function gooPathValues(stroke: DoodleStroke, intensity = 1): string[] {
  const out: string[] = [];
  for (let i = 0; i < GOO_SAMPLES; i += 1) out.push(gooPathAt(stroke, i / GOO_SAMPLES, intensity));
  out.push(gooPathAt(stroke, 0, intensity));
  return out;
}

export interface DashParams {
  dash: number;
  gap: number;
  period: number;
}

export function flowParams(stroke: DoodleStroke): DashParams {
  if (stroke.brushType === 'dots') {
    const gap = Math.max(3, stroke.width * 1.8);
    return { dash: 0.01, gap, period: 0.01 + gap };
  }
  const dash = Math.max(4, stroke.width * 2.1);
  const gap = Math.max(3, stroke.width * 1.5);
  return { dash, gap, period: dash + gap };
}

export function dashParams(stroke: DoodleStroke): DashParams {
  if (stroke.brushType === 'dots') {
    const gap = Math.max(3, stroke.width * 1.8);
    return { dash: 0.01, gap, period: 0.01 + gap };
  }
  const dash = Math.max(5, stroke.width * 2.6);
  const gap = Math.max(4, stroke.width * 1.8);
  return { dash, gap, period: dash + gap };
}

export interface CometLayerSpec {
  dash: number; // normalized length along pathLength=1
  opacity: number;
  color: string;
  widthFactor: number;
}

export const COMET_HEAD_DASH = 0.07;

export function cometLayers(stroke: DoodleStroke): CometLayerSpec[] {
  const bright = lightenColor(stroke.color, 0.62);
  const mid = lightenColor(stroke.color, 0.25);
  return [
    { dash: COMET_HEAD_DASH, opacity: 1, color: bright, widthFactor: 1.08 },
    { dash: 0.17, opacity: 0.45, color: mid, widthFactor: 0.92 },
    { dash: 0.3, opacity: 0.2, color: stroke.color, widthFactor: 0.8 },
  ];
}

/** Dash offset (normalized pathLength units) aligning each layer's head at phase. */
export function cometLayerOffset(dash: number, phase: number): number {
  return dash - COMET_HEAD_DASH - phase;
}

export interface PulseFactors {
  width: number;
  opacity: number;
}

export function pulseFactors(phase: number, intensity = 1): PulseFactors {
  const s = Math.sin(phase * Math.PI * 2);
  const k = clamp(intensity, 0.1, 3);
  return { width: 1 + 0.25 * k * s, opacity: 0.88 + 0.12 * k * s };
}

export const PULSE_KEY_PHASES = [0, 0.25, 0.5, 0.75, 1];

export interface SparkleSpec {
  u: number;
  radius: number;
  rotation: number;
  color: string;
  start: number;
  window: number;
}

export interface SparkleState {
  opacity: number;
  scale: number;
}

export function sparkleSeeds(stroke: DoodleStroke, intensity = 1): SparkleSpec[] {
  const seed = seedOf(stroke.id);
  const len = Math.max(strokePolylineLength(stroke), 0.5);
  const count = clamp(Math.round(len / Math.max(34, stroke.width * 5)), 1, 5);
  const color = stroke.gradientEndColor
    ? lightenColor(stroke.gradientEndColor, 0.35)
    : lightenColor(stroke.color, 0.72);
  const sizeK = clamp(intensity, 0.4, 2);
  const out: SparkleSpec[] = [];
  for (let k = 0; k < count; k += 1) {
    const spread = (k + 0.5) / count;
    const jitter = (hash01(seed + k * 13.7) - 0.5) * (0.5 / count);
    const u = clamp(spread + jitter, 0.06, 0.94);
    const radius = clamp((stroke.width * 0.85 + 2.2) * sizeK, 2.5, 14);
    const rotation = (hash01(seed + k * 7.3) - 0.5) * 70;
    const windowLen = 0.4 + hash01(seed + k * 3.9) * 0.18;
    const start = 0.03 + hash01(seed + k * 5.1) * (1 - windowLen - 0.06);
    out.push({ u, radius, rotation, color, start, window: windowLen });
  }
  return out;
}

export function sparkleStateAt(spec: SparkleSpec, phase: number): SparkleState {
  const t = phase - spec.start;
  if (t <= 0 || t >= spec.window) return { opacity: 0, scale: 0.45 };
  const k = t / spec.window;
  const s = Math.sin(Math.PI * k);
  const opacity = s * s;
  return { opacity, scale: 0.45 + 0.75 * opacity };
}

export interface StrokeSample {
  x: number;
  y: number;
  nx: number;
  ny: number;
}

/** Samples a point + normal along the raw stroke at arc fraction u (0..1). */
export function sampleStrokeAt(stroke: DoodleStroke, u: number): StrokeSample {
  const pts = stroke.points;
  if (!pts.length) return { x: 0, y: 0, nx: 1, ny: 0 };
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, nx: 1, ny: 0 };
  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segLens.push(l);
    total += l;
  }
  if (total < 1e-6) return { x: pts[0].x, y: pts[0].y, nx: 1, ny: 0 };
  let target = clamp(u, 0, 1) * total;
  let idx = 0;
  while (idx < segLens.length - 1 && target > segLens[idx]) {
    target -= segLens[idx];
    idx += 1;
  }
  const a = pts[idx];
  const b = pts[idx + 1];
  const l = segLens[idx] || 1;
  const frac = clamp(target / l, 0, 1);
  const tx = (b.x - a.x) / l;
  const ty = (b.y - a.y) / l;
  return { x: a.x + (b.x - a.x) * frac, y: a.y + (b.y - a.y) * frac, nx: -ty, ny: tx };
}

export function starPathD(r: number): string {
  const f = (n: number) => Math.round(n * 100) / 100;
  return `M 0 ${f(-r)} Q 0 0 ${f(r)} 0 Q 0 0 0 ${f(r)} Q 0 0 ${f(-r)} 0 Q 0 0 0 ${f(-r)} Z`;
}

export interface PreviewStrokeLayer {
  key: string;
  d: string;
  color: string;
  width: number;
  opacity: number;
  dasharray?: string;
  dashoffset?: number;
  pathLength?: number;
  cap?: BrushCap;
  gradient?: boolean;
}

export interface PreviewSparkle {
  key: string;
  x: number;
  y: number;
  radius: number;
  rotation: number;
  color: string;
  opacity: number;
  scale: number;
}

export interface StrokePreviewResult {
  layers: PreviewStrokeLayer[];
  sparkles: PreviewSparkle[];
}

function expandLayersWithBrush(
  stroke: DoodleStroke,
  layers: PreviewStrokeLayer[],
  motion: DoodleMotion,
  phase: number,
): PreviewStrokeLayer[] {
  const out: PreviewStrokeLayer[] = [];
  for (const layer of layers) {
    const hasMotionDash = !!layer.dasharray;
    const plan = buildBrushPlan(stroke, { hasMotionDash });
    if (plan.confetti && !hasMotionDash) {
      const flowMove = motion === 'flow';
      for (const cp of plan.confetti) {
        out.push({
          key: `${layer.key}-${cp.key}`,
          d: layer.d,
          color: cp.color,
          width: layer.width * cp.widthMul,
          opacity: layer.opacity * cp.opacityMul,
          pathLength: 1,
          dasharray: cp.dasharray,
          dashoffset: cp.baseOffset - (flowMove ? phase * cp.period : 0),
          cap: 'round',
        });
      }
      continue;
    }
    const intrinsic = !hasMotionDash ? plan.intrinsicDash : undefined;
    const mainDasharray = layer.dasharray ?? intrinsic?.dasharray;
    const mainDashoffset = layer.dasharray ? layer.dashoffset : intrinsic?.dashoffset;
    out.push({
      ...layer,
      width: layer.width * plan.widthMul,
      opacity: layer.opacity * plan.opacityMul,
      dasharray: mainDasharray,
      dashoffset: mainDashoffset,
      cap: layer.cap ?? plan.cap,
      gradient: !!plan.gradientStops,
    });
    for (const pass of plan.extraPasses) {
      if (pass.inheritDash) {
        out.push({
          key: `${layer.key}-${pass.key}`,
          d: layer.d,
          color: layer.color,
          width: layer.width * pass.widthMul,
          opacity: layer.opacity * pass.opacityMul,
          dasharray: layer.dasharray,
          dashoffset: layer.dashoffset,
          pathLength: layer.pathLength,
          cap: plan.cap,
          gradient: pass.inheritColor && !!plan.gradientStops,
        });
      } else {
        out.push({
          key: `${layer.key}-${pass.key}`,
          d: layer.d,
          color: layer.color,
          width: layer.width * pass.widthMul,
          opacity: layer.opacity * pass.opacityMul,
          dasharray: pass.dasharray,
          dashoffset: pass.dashoffset,
          cap: plan.cap,
          gradient: pass.inheritColor && !!plan.gradientStops,
        });
      }
    }
  }
  return out;
}

/** Static (un-animated) brush-styled layers for Trace preview and template cards. */
export function buildStaticStrokePreviewLayers(stroke: DoodleStroke): PreviewStrokeLayer[] {
  const baseD = strokeToPathD(stroke);
  return expandLayersWithBrush(
    stroke,
    [{ key: 'base', d: baseD, color: stroke.color, width: stroke.width, opacity: stroke.opacity }],
    'none',
    0,
  );
}

/**
 * Time-based preview for motions (Trace keeps its mask-like reveal in the
 * layer component, using buildStaticStrokePreviewLayers for brush styling).
 */
export function buildStrokeMotionPreview(
  stroke: DoodleStroke,
  animation: DoodleAnimation,
  time: number,
  loop: boolean,
): StrokePreviewResult {
  const motion = animation.motion;
  const cycle = doodleMotionCycleSeconds(motion, animation);
  const effLoop = doodleEffectiveLoop(animation, loop);
  const local = doodleMotionLocalTime(time, cycle, effLoop);
  const phase = local / cycle;
  const intensity = animation.intensity ?? 1;
  let layers: PreviewStrokeLayer[] = [];
  const sparkles: PreviewSparkle[] = [];
  const baseD = strokeToPathD(stroke);

  switch (motion) {
    case 'flow': {
      const p = flowParams(stroke);
      if (stroke.brushType === 'confetti') {
        const plan = buildBrushPlan(stroke, { hasMotionDash: false });
        if (plan.confetti) {
          return {
            layers: plan.confetti.map((cp) => ({
              key: `flow-${cp.key}`,
              d: baseD,
              color: cp.color,
              width: stroke.width * cp.widthMul,
              opacity: stroke.opacity * cp.opacityMul,
              pathLength: 1,
              dasharray: cp.dasharray,
              dashoffset: cp.baseOffset - phase * cp.period,
              cap: 'round' as const,
            })),
            sparkles: [],
          };
        }
      }
      layers.push({
        key: 'base',
        d: baseD,
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity * 0.5,
      });
      layers.push({
        key: 'flow',
        d: baseD,
        color: lightenColor(stroke.color, 0.35),
        width: stroke.width,
        opacity: stroke.opacity,
        dasharray: `${p.dash} ${p.gap}`,
        dashoffset: -phase * p.period,
      });
      break;
    }
    case 'dash': {
      const p = dashParams(stroke);
      layers.push({
        key: 'dash',
        d: baseD,
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity,
        dasharray: `${p.dash} ${p.gap}`,
        dashoffset: -phase * p.period,
      });
      break;
    }
    case 'comet': {
      layers.push({
        key: 'base',
        d: baseD,
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity * 0.24,
      });
      cometLayers(stroke).forEach((spec, idx) => {
        layers.push({
          key: `comet-${idx}`,
          d: baseD,
          color: spec.color,
          width: stroke.width * spec.widthFactor,
          opacity: stroke.opacity * spec.opacity,
          pathLength: 1,
          dasharray: `${spec.dash} ${1 - spec.dash}`,
          dashoffset: cometLayerOffset(spec.dash, phase),
        });
      });
      break;
    }
    case 'wobble': {
      const fps = doodleBoilFps(motion, animation);
      const frame = Math.floor(local * fps) % WOBBLE_FRAMES;
      layers.push({
        key: 'wobble',
        d: wobbleVariantPath(stroke, frame, intensity),
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity,
      });
      break;
    }
    case 'scribble': {
      const fps = doodleBoilFps(motion, animation);
      const frame = Math.floor(local * fps) % SCRIBBLE_FRAMES;
      layers.push({
        key: 'scribble',
        d: scribbleVariantPath(stroke, frame, intensity),
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity,
      });
      if (frame >= 2) {
        scribbleExtraPaths(stroke, intensity).forEach((d, i) => {
          layers.push({
            key: `scribble-extra-${i}`,
            d,
            color: stroke.color,
            width: Math.max(1, stroke.width * 0.85),
            opacity: stroke.opacity * 0.85,
          });
        });
      }
      break;
    }
    case 'goo': {
      layers.push({
        key: 'goo',
        d: gooPathAt(stroke, phase, intensity),
        color: stroke.color,
        width: stroke.width,
        opacity: stroke.opacity,
      });
      break;
    }
    case 'pulse': {
      const fct = pulseFactors(phase, intensity);
      layers.push({
        key: 'pulse',
        d: baseD,
        color: stroke.color,
        width: stroke.width * fct.width,
        opacity: stroke.opacity * fct.opacity,
      });
      break;
    }
    case 'sparkle': {
      layers.push({ key: 'base', d: baseD, color: stroke.color, width: stroke.width, opacity: stroke.opacity });
      sparkleSeeds(stroke, intensity).forEach((spec, idx) => {
        const st = sparkleStateAt(spec, phase);
        if (st.opacity <= 0.001) return;
        const pos = sampleStrokeAt(stroke, spec.u);
        sparkles.push({
          key: `sparkle-${idx}`,
          x: pos.x,
          y: pos.y,
          radius: spec.radius,
          rotation: spec.rotation,
          color: spec.color,
          opacity: stroke.opacity * st.opacity,
          scale: st.scale,
        });
      });
      break;
    }
    default:
      layers.push({ key: 'base', d: baseD, color: stroke.color, width: stroke.width, opacity: stroke.opacity });
  }

  // Extra scribble paths get plain stroke styling (not brush-expanded).
  const brushable = layers.filter((l) => !l.key.startsWith('scribble-extra-'));
  const extras = layers.filter((l) => l.key.startsWith('scribble-extra-'));
  layers = [...expandLayersWithBrush(stroke, brushable, motion, phase), ...extras];
  return { layers, sparkles };
}
