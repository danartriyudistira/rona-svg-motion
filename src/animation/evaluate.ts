import {
  getBaseValue,
  setElementBaseValue,
} from '../model/document';
import type {
  AnimatableProperty,
  Easing,
  Keyframe,
  MotionDocument,
  ShapeElement,
  Track,
} from '../model/types';
import {
  applyMatrix,
  baseBBox,
  baseMatrixOf,
  buildTransformMatrix,
  formatNumber,
  identityMatrix,
  interpolatePathFrames,
  multiply,
  type Matrix,
  transformString,
  type TransformParts,
} from '../geometry/geometry';
import { bakeInteriorSamples, needsBake } from './easingEngine';

export const LINEAR_SPLINE: [number, number, number, number] = [0, 0, 1, 1];

/** Cubic bezier easing identical to RONA's cubicBezierEase (24-step binary search). */
export function cubicBezierEase(x1: number, y1: number, x2: number, y2: number, x: number): number {
  x = Math.min(1, Math.max(0, x));
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bezier = (s: number, p1: number, p2: number) => {
    const inv = 1 - s;
    return 3 * inv * inv * s * p1 + 3 * inv * s * s * p2 + s * s * s;
  };
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (bezier(mid, x1, x2) < x) lo = mid;
    else hi = mid;
  }
  const s = 0.5 * (lo + hi);
  return Math.min(1, Math.max(0, bezier(s, y1, y2)));
}

export interface NormalizedTrack {
  times: number[]; // normalized 0..1, length >= 2, first 0 last 1
  values: (number | string)[];
  easings: Easing[]; // length = values.length - 1 (segment i -> i+1)
  calcMode: 'linear' | 'spline';
  splines: [number, number, number, number][];
}

export function normalizeKeyframes(keyframes: Keyframe[], duration: number): NormalizedTrack | null {
  if (!keyframes.length) return null;
  const dur = Math.max(duration, 1e-6);
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);

  // Group frames with the same time (last one wins).
  const uniq: { time: number; value: number | string; easing: Easing }[] = [];
  for (const k of sorted) {
    const time = Math.min(1, Math.max(0, k.time / dur));
    const prev = uniq[uniq.length - 1];
    if (prev && Math.abs(prev.time - time) < 1e-9) {
      prev.value = k.value;
      prev.easing = k.easing;
    } else {
      uniq.push({ time, value: k.value, easing: k.easing });
    }
  }

  if (uniq.length === 1) {
    return {
      times: [0, 1],
      values: [uniq[0].value, uniq[0].value],
      easings: ['linear'],
      calcMode: 'linear',
      splines: [LINEAR_SPLINE],
    };
  }

  // Expand 'hold' segments into a flat step followed by a tiny ramp before the
  // next keyframe. SMIL has no per-segment discrete mode, so this gives exact
  // hold semantics in linear/spline tracks (and in RONA's evaluator).
  const frames: { time: number; value: number | string; easing: Easing }[] = [];
  if (uniq[0].time > 1e-6) {
    frames.push({ time: 0, value: uniq[0].value, easing: 'linear' });
  }
  for (let i = 0; i < uniq.length; i += 1) {
    const f = uniq[i];
    const next = uniq[i + 1];
    // Bake spring physics and overshoot Bézier easings into sampled keyframes so
    // preview and SMIL export reproduce the exact curve (RONA only supports
    // 0..1 keySplines and has no spring timing).
    if (needsBake(f.easing) && next) {
      const span = next.time - f.time;
      if (span > 1e-6) {
        const samples = bakeInteriorSamples(f.easing) ?? [];
        frames.push({ time: f.time, value: f.value, easing: 'linear' });
        const aNum = Number(f.value);
        const bNum = Number(next.value);
        const numericA = typeof f.value === 'number' || (typeof f.value === 'string' && f.value.trim() !== '');
        const numericB = typeof next.value === 'number' || (typeof next.value === 'string' && next.value.trim() !== '');
        const bothFinite = numericA && numericB && Number.isFinite(aNum) && Number.isFinite(bNum);
        for (const sample of samples) {
          const t = f.time + span * sample.t;
          if (t <= f.time + 1e-9 || t >= next.time - 1e-9) continue;
          let value: number | string;
          if (bothFinite) value = aNum + (bNum - aNum) * sample.v;
          else value = interpolatePathFrames(String(f.value), String(next.value), sample.v);
          frames.push({ time: t, value, easing: 'linear' });
        }
        continue;
      }
    }
    if (f.easing === 'hold' && next) {
      const span = next.time - f.time;
      if (span > 1e-6) {
        const eps = Math.min(Math.max(span * 0.002, Math.min(1e-4, span * 0.4)), span * 0.4);
        frames.push({ time: f.time, value: f.value, easing: 'linear' });
        frames.push({ time: next.time - eps, value: f.value, easing: 'linear' });
      }
    } else {
      const native = Array.isArray(f.easing) ? f.easing : 'linear';
      frames.push({ time: f.time, value: f.value, easing: f.easing === 'hold' ? 'linear' : native });
    }
  }
  const lastFrame = frames[frames.length - 1];
  if (lastFrame.time < 1 - 1e-9) {
    frames.push({ time: 1, value: lastFrame.value, easing: 'linear' });
  }
  // Remove accidental duplicate timestamps while keeping the later value.
  const times: number[] = [];
  const values: (number | string)[] = [];
  const frameEasings: Easing[] = [];
  for (const f of frames) {
    if (times.length && f.time <= times[times.length - 1] + 1e-12) {
      values[values.length - 1] = f.value;
      frameEasings[frameEasings.length - 1] = f.easing;
    } else {
      times.push(f.time);
      values.push(f.value);
      frameEasings.push(f.easing);
    }
  }
  if (times.length < 2) {
    times.push(1);
    values.push(values[0]);
    frameEasings.push('linear');
  }
  const segCount = times.length - 1;
  const segEasings: Easing[] = [];
  for (let i = 0; i < segCount; i += 1) segEasings.push(frameEasings[i] ?? 'linear');
  const usesSpline = segEasings.some((e) => Array.isArray(e));
  const splines = segEasings.map((e) => (Array.isArray(e) ? e : LINEAR_SPLINE));
  return {
    times,
    values,
    easings: segEasings,
    calcMode: usesSpline ? 'spline' : 'linear',
    splines,
  };
}

export function locateSegment(times: number[], splines: [number, number, number, number][], calcMode: string, progress: number) {
  const count = times.length;
  const p = Math.min(1, Math.max(0, progress));
  if (p <= times[0]) return { index: 0, fraction: 0 };
  if (p >= times[count - 1]) return { index: count - 2, fraction: 1 };
  let index = 0;
  while (index + 2 < count && p >= times[index + 1]) index += 1;
  const t0 = times[index];
  const t1 = times[index + 1];
  let u = t1 > t0 ? (p - t0) / (t1 - t0) : 0;
  u = Math.min(1, Math.max(0, u));
  if (calcMode === 'spline' && index < splines.length) {
    const s = splines[index];
    u = cubicBezierEase(s[0], s[1], s[2], s[3], u);
  }
  return { index, fraction: u };
}

function interpolateValue(a: number | string, b: number | string, fraction: number, isPath: boolean): number | string {
  if (isPath) return interpolatePathFrames(String(a), String(b), fraction);
  const an = Number(a);
  const bn = Number(b);
  if (!Number.isFinite(an) || !Number.isFinite(bn)) return fraction >= 1 ? b : a;
  return an + (bn - an) * fraction;
}

/** Evaluates a track's value at absolute time (seconds), or null when the track has no keyframes. */
export function evaluateTrackValue(track: Track, time: number, duration: number, loop: boolean, isPath = false): number | string | null {
  const norm = normalizeKeyframes(track.keyframes, duration);
  if (!norm) return null;
  const dur = Math.max(duration, 1e-6);
  let progress: number;
  if (loop) {
    progress = (((time % dur) + dur) % dur) / dur;
  } else {
    progress = Math.min(1, Math.max(0, time / dur));
  }
  const seg = locateSegment(norm.times, norm.splines, norm.calcMode, progress);
  const i0 = Math.min(norm.values.length - 1, Math.max(0, seg.index));
  const i1 = Math.min(i0 + 1, norm.values.length - 1);
  return interpolateValue(norm.values[i0], norm.values[i1], seg.fraction, isPath);
}

export interface EvaluatedElement {
  el: ShapeElement;
  attrs: Record<string, string | number>;
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  strokeDashoffset: number;
  strokeLinecap: 'butt' | 'round' | 'square';
  strokeLinejoin: 'miter' | 'round' | 'bevel';
  strokeDasharray: string;
  fillRule: 'nonzero' | 'evenodd';
  clipPathIds: string[];
  transform: TransformParts;
  cx: number;
  cy: number;
  matrix: Matrix;
  transformAttr: string;
  /** Values for every track that targets this element. */
  trackValues: Record<string, number | string>;
}

export function evaluateElement(
  el: ShapeElement,
  tracks: Track[],
  time: number,
  duration: number,
  loop: boolean,
): EvaluatedElement {
  let cur: ShapeElement = { ...el, attrs: { ...el.attrs } };
  const trackValues: Record<string, number | string> = {};

  for (const track of tracks) {
    if (track.elementId !== el.id || track.enabled === false) continue;
    const isPath = track.property === 'd';
    const value = evaluateTrackValue(track, time, duration, loop, isPath);
    if (value === null) continue;
    trackValues[track.property] = value;
    cur = setElementBaseValue(cur, track.property as AnimatableProperty, value);
  }

  // Pivot is derived from the authored base geometry + anchor, transformed by the
  // imported base matrix when present, so preview matches the exported fixed pivot.
  const bb = baseBBox(el);
  const ax = typeof el.anchorX === 'number' ? el.anchorX : 0.5;
  const ay = typeof el.anchorY === 'number' ? el.anchorY : 0.5;
  const baseM = el.matrix ? baseMatrixOf(el) : identityMatrix();
  const localPivotX = bb.x + bb.width * ax;
  const localPivotY = bb.y + bb.height * ay;
  const pivot = el.matrix ? applyMatrix(baseM, localPivotX, localPivotY) : { x: localPivotX, y: localPivotY };
  const cx = pivot.x;
  const cy = pivot.y;
  const transform: TransformParts = {
    tx: cur.tx,
    ty: cur.ty,
    rotation: cur.rotation,
    scaleX: cur.scaleX,
    scaleY: cur.scaleY,
  };
  const localTransform = buildTransformMatrix(transform, cx, cy);
  const fullMatrix = el.matrix ? multiply(localTransform, baseM) : localTransform;
  const transformAttr = transformString(transform, cx, cy, el.matrix ? baseM : null);
  return {
    el,
    attrs: cur.attrs,
    fill: cur.fill,
    stroke: cur.stroke,
    strokeWidth: cur.strokeWidth,
    opacity: cur.opacity,
    fillOpacity: cur.fillOpacity ?? 1,
    strokeOpacity: cur.strokeOpacity ?? 1,
    strokeDashoffset: cur.strokeDashoffset ?? 0,
    strokeLinecap: cur.strokeLinecap ?? 'round',
    strokeLinejoin: cur.strokeLinejoin ?? 'round',
    strokeDasharray: cur.strokeDasharray ?? '',
    fillRule: cur.fillRule ?? 'nonzero',
    clipPathIds: el.clipPathIds ?? [],
    transform,
    cx,
    cy,
    matrix: fullMatrix,
    transformAttr,
    trackValues,
  };
}

export function evaluateDocument(doc: MotionDocument, time: number): Map<string, EvaluatedElement> {
  const out = new Map<string, EvaluatedElement>();
  for (const el of doc.elements) {
    out.set(el.id, evaluateElement(el, doc.tracks, time, doc.duration, doc.loop));
  }
  return out;
}

/** All values a track would produce at its keyframe times (used for tests and previews). */
export function sampleTrack(track: Track, times: number[], duration: number, loop: boolean): (number | string | null)[] {
  return times.map((t) => evaluateTrackValue(track, t, duration, loop, track.property === 'd'));
}

export function formatValue(value: number | string, property: AnimatableProperty): string {
  if (property === 'd') return String(value);
  const n = Number(value);
  return Number.isFinite(n) ? formatNumber(n) : String(value);
}

export { getBaseValue, setElementBaseValue };
