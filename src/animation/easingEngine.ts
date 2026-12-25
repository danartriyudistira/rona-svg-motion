import { computeBezierExtremes, solveBezierAtTime } from '../ease/bezier';
import {
  computeSpringConstants,
  computeSpringExtremes,
  computeSpringSettleTimeMs,
  sampleSpringCurve,
  solveSpringAtTime,
} from '../ease/spring-ode';
import { simplifySpringSamples } from '../ease/spring-compilers';
import type { BezierParams, SpringParams } from '../ease/types';
import type { BezierEasing, Easing, SpringEasing } from '../model/types';

export function isSpringEasing(e: Easing | null | undefined): e is SpringEasing {
  return !!e && typeof e === 'object' && !Array.isArray(e) && (e as SpringEasing).type === 'spring';
}

export function isBezierEasing(e: Easing | null | undefined): e is BezierEasing {
  return Array.isArray(e) && e.length >= 4 && e.every((n) => typeof n === 'number' && Number.isFinite(n));
}

/** True when a cubic-bezier needs overshoot/out-of-range Y values baked into keyframes. */
export function isOvershootBezier(e: Easing | null | undefined): e is BezierEasing {
  if (!isBezierEasing(e)) return false;
  const [x1, y1, x2, y2] = e;
  const eps = 1e-6;
  return (
    y1 < -eps || y1 > 1 + eps || y2 < -eps || y2 > 1 + eps || x1 < -eps || x1 > 1 + eps || x2 < -eps || x2 > 1 + eps
  );
}

/** Returns true when the easing must be sampled into frames for RONA-compatible SMIL. */
export function needsBake(easing: Easing): boolean {
  return isSpringEasing(easing) || isOvershootBezier(easing);
}

export function toSpringParams(easing: SpringEasing): SpringParams {
  return {
    mass: Math.max(1e-4, Number.isFinite(easing.mass) ? easing.mass : 1),
    stiffness: Math.max(1e-4, Number.isFinite(easing.stiffness) ? easing.stiffness : 300),
    damping: Math.max(0, Number.isFinite(easing.damping) ? easing.damping : 24),
    velocity: Number.isFinite(easing.velocity) ? Number(easing.velocity) : 0,
  };
}

export function makeSpringEasing(params: Partial<SpringEasing> = {}): SpringEasing {
  const p = toSpringParams({
    type: 'spring',
    mass: params.mass ?? 1,
    stiffness: params.stiffness ?? 300,
    damping: params.damping ?? 24,
    velocity: params.velocity ?? 0,
  });
  return { type: 'spring', ...p };
}

export function springCacheKey(e: SpringEasing): string {
  const p = toSpringParams(e);
  return [p.mass, p.stiffness, p.damping, p.velocity].map((n) => Number(n.toFixed(4))).join('|');
}

export function bezierParamsOf(tuple: BezierEasing): BezierParams {
  const clampX = (n: number) => Math.min(1, Math.max(0, n));
  return { p1: { x: clampX(tuple[0]), y: tuple[1] }, p2: { x: clampX(tuple[2]), y: tuple[3] } };
}

export interface SpringInfo {
  regime: 'underdamped' | 'critically-damped' | 'overdamped';
  zeta: number;
  omegaN: number;
  omegaD: number;
  settleMs: number;
  overshootPercent: number;
  undershootPercent: number;
  minY: number;
  maxY: number;
}

const springInfoCache = new Map<string, SpringInfo>();

export function springInfo(easing: SpringEasing): SpringInfo {
  const key = springCacheKey(easing);
  const cached = springInfoCache.get(key);
  if (cached) return cached;
  const spring = toSpringParams(easing);
  const c = computeSpringConstants(spring);
  const settleMs = Math.max(20, computeSpringSettleTimeMs(spring, 0.005));
  const extremes = computeSpringExtremes(spring, settleMs);
  const info: SpringInfo = {
    regime: c.regime,
    zeta: c.zeta,
    omegaN: c.omegaN,
    omegaD: c.omegaD,
    settleMs,
    overshootPercent: extremes.overshootPercent,
    undershootPercent: extremes.undershootPercent,
    minY: extremes.minY,
    maxY: extremes.maxY,
  };
  if (springInfoCache.size > 200) springInfoCache.clear();
  springInfoCache.set(key, info);
  return info;
}

/** Raw normalized spring curve samples for UI plotting (0..1 over settling time). */
export function sampleSpringNormalized(easing: SpringEasing, steps = 96): { t: number; value: number }[] {
  const spring = toSpringParams(easing);
  const settleMs = Math.max(20, computeSpringSettleTimeMs(spring, 0.005));
  const samples = sampleSpringCurve(spring, settleMs, Math.max(2, Math.min(240, steps)));
  return samples.map((s) => ({
    t: s.t,
    value: s.t >= 1 - 1e-9 ? 1 : s.value,
  }));
}

/**
 * Interior sample points (0 < t < 1) for baking a spring/overshoot easing into
 * SMIL keyframes. RDP simplification preserves overshoot extrema with fewer frames.
 */
const bakeCache = new Map<string, { t: number; v: number }[]>();

export function bakeInteriorSamples(easing: Easing): { t: number; v: number }[] | null {
  if (isSpringEasing(easing)) {
    const key = `spring:${springCacheKey(easing)}`;
    const cached = bakeCache.get(key);
    if (cached) return cached;
    const spring = toSpringParams(easing);
    const settleMs = Math.max(20, computeSpringSettleTimeMs(spring, 0.005));
    const raw = sampleSpringCurve(spring, settleMs, 120);
    const simplified = simplifySpringSamples(raw, 0.002);
    // Add a few uniform anchors in case RDP drops early high-frequency motion.
    const merged = new Map<number, number>();
    for (const pt of simplified) {
      if (pt.t > 1e-6 && pt.t < 1 - 1e-6) merged.set(Number(pt.t.toFixed(5)), pt.value);
    }
    for (let i = 1; i < 24; i += 1) {
      const t = i / 24;
      const keyT = Number(t.toFixed(5));
      if (!merged.has(keyT)) {
        merged.set(keyT, solveSpringAtTime(spring, t * settleMs).value);
      }
    }
    const points = [...merged.entries()]
      .map(([t, v]) => ({ t, v }))
      .filter((p) => p.t > 1e-5 && p.t < 1 - 1e-5)
      .sort((a, b) => a.t - b.t);
    if (bakeCache.size > 200) bakeCache.clear();
    bakeCache.set(key, points);
    return points;
  }
  if (isOvershootBezier(easing)) {
    const key = `bezier:${easing.join(',')}`;
    const cached = bakeCache.get(key);
    if (cached) return cached;
    const bp = bezierParamsOf(easing);
    const steps = 32;
    const points: { t: number; v: number }[] = [];
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      points.push({ t, v: solveBezierAtTime(bp, t).value });
    }
    if (bakeCache.size > 200) bakeCache.clear();
    bakeCache.set(key, points);
    return points;
  }
  return null;
}

export function bakeFrameCount(easing: Easing): number {
  const samples = bakeInteriorSamples(easing);
  return samples ? samples.length + 2 : 0;
}

export function bezierOvershootInfo(tuple: BezierEasing): { minY: number; maxY: number; overshootPercent: number } {
  const e = computeBezierExtremes(bezierParamsOf(tuple));
  return { minY: e.minY, maxY: e.maxY, overshootPercent: e.overshootPercent };
}

export function evaluateOvershootBezier(tuple: BezierEasing, t: number): number {
  return solveBezierAtTime(bezierParamsOf(tuple), t).value;
}
