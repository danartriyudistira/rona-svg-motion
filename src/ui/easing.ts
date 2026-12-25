import { CANONICAL_BEZIER_PRESETS } from '../ease/presets/bezier-presets';
import { CANONICAL_SPRING_PRESETS } from '../ease/presets/spring-presets';
import type { EaseCurve } from '../ease/types';
import {
  bezierParamsOf,
  isBezierEasing,
  isSpringEasing,
  makeSpringEasing,
  springCacheKey,
  toSpringParams,
} from '../animation/easingEngine';
import type { BezierEasing, Easing, SpringEasing } from '../model/types';

type Bezier = BezierEasing;

/** Curated compact Bézier list kept for quick access (all in 0..1). */
export const EASING_PRESETS: { id: string; label: string; value: Easing }[] = [
  { id: 'linear', label: 'Linear', value: 'linear' },
  { id: 'hold', label: 'Hold (step)', value: 'hold' },
  { id: 'ease', label: 'Ease', value: [0.25, 0.1, 0.25, 1] },
  { id: 'ease-in', label: 'Ease In', value: [0.42, 0, 1, 1] },
  { id: 'ease-out', label: 'Ease Out', value: [0, 0, 0.58, 1] },
  { id: 'ease-in-out', label: 'Ease In Out', value: [0.42, 0, 0.58, 1] },
  { id: 'sine-in', label: 'Sine In', value: [0.12, 0, 0.39, 0] },
  { id: 'sine-out', label: 'Sine Out', value: [0.61, 1, 0.88, 1] },
  { id: 'sine-in-out', label: 'Sine In Out', value: [0.37, 0, 0.63, 1] },
  { id: 'quad-in', label: 'Quad In', value: [0.11, 0, 0.5, 0] },
  { id: 'quad-out', label: 'Quad Out', value: [0.5, 1, 0.89, 1] },
  { id: 'quad-in-out', label: 'Quad In Out', value: [0.45, 0, 0.55, 1] },
  { id: 'cubic-in', label: 'Cubic In', value: [0.32, 0, 0.67, 0] },
  { id: 'cubic-out', label: 'Cubic Out', value: [0.33, 1, 0.68, 1] },
  { id: 'cubic-in-out', label: 'Cubic In Out', value: [0.65, 0, 0.35, 1] },
  { id: 'expo-in', label: 'Expo In', value: [0.7, 0, 0.84, 0] },
  { id: 'expo-out', label: 'Expo Out', value: [0.16, 1, 0.3, 1] },
  { id: 'expo-in-out', label: 'Expo In Out', value: [0.87, 0, 0.13, 1] },
  { id: 'circ-in', label: 'Circ In', value: [0.55, 0, 1, 0.45] },
  { id: 'circ-out', label: 'Circ Out', value: [0, 0.55, 0.45, 1] },
  { id: 'circ-in-out', label: 'Circ In Out', value: [0.85, 0, 0.15, 1] },
];

/** Satisium Ease vendored presets (MIT) — 35 Bézier incl. Back overshoot curves. */
export const EASE_BEZIER_PRESETS: readonly EaseCurve[] = CANONICAL_BEZIER_PRESETS;
/** Satisium Ease vendored presets (MIT) — 26 analytical spring curves. */
export const EASE_SPRING_PRESETS: readonly EaseCurve[] = CANONICAL_SPRING_PRESETS;

export const DEFAULT_CUSTOM_BEZIER: Bezier = [0.42, 0, 0.58, 1];
export const DEFAULT_CUSTOM_SPRING: SpringEasing = makeSpringEasing({ mass: 1, stiffness: 320, damping: 22, velocity: 0 });

export const EASE_BEZIER_PREFIX = 'ease-bezier:';
export const EASE_SPRING_PREFIX = 'ease-spring:';
export const BASIC_SPRING_IDS = new Set(['custom-spring']);

export function easingFromEaseBezier(curve: EaseCurve): Bezier {
  return [curve.bezier.p1.x, curve.bezier.p1.y, curve.bezier.p2.x, curve.bezier.p2.y];
}

export function easingFromEaseSpring(curve: EaseCurve): SpringEasing {
  return {
    type: 'spring',
    mass: curve.spring.mass,
    stiffness: curve.spring.stiffness,
    damping: curve.spring.damping,
    velocity: curve.spring.velocity,
  };
}

export const EASE_BEZIER_OPTIONS: { id: string; label: string; value: Bezier; category: string; hint?: string }[] =
  EASE_BEZIER_PRESETS.map((c) => ({
    id: EASE_BEZIER_PREFIX + c.id,
    label: c.name,
    value: easingFromEaseBezier(c),
    category: c.category ?? 'Ease',
    hint: c.description,
  }));

export const EASE_SPRING_OPTIONS: { id: string; label: string; value: SpringEasing; category: string; hint?: string }[] =
  EASE_SPRING_PRESETS.map((c) => ({
    id: EASE_SPRING_PREFIX + c.id,
    label: c.name,
    value: easingFromEaseSpring(c),
    category: c.category ?? 'Spring',
    hint: c.description,
  }));

function tuplesEqual(a: Bezier, b: Bezier): boolean {
  return Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4 && Math.abs(a[2] - b[2]) < 1e-4 && Math.abs(a[3] - b[3]) < 1e-4;
}

function springsEqual(a: Easing, b: SpringEasing): boolean {
  if (!isSpringEasing(a)) return false;
  return springCacheKey(a) === springCacheKey(b);
}

export function easingId(easing: Easing): string {
  if (easing === 'linear' || easing === 'hold') return easing;
  if (isSpringEasing(easing)) {
    for (const opt of EASE_SPRING_OPTIONS) {
      if (springsEqual(easing, opt.value)) return opt.id;
    }
    return 'custom-spring';
  }
  if (isBezierEasing(easing)) {
    for (const p of EASING_PRESETS) {
      if (Array.isArray(p.value) && tuplesEqual(p.value, easing)) return p.id;
    }
    for (const opt of EASE_BEZIER_OPTIONS) {
      if (tuplesEqual(opt.value, easing)) return opt.id;
    }
    return 'custom';
  }
  return 'linear';
}

export function easingFromId(
  id: string,
  customBezier: Bezier,
  customSpring: SpringEasing = DEFAULT_CUSTOM_SPRING,
): Easing {
  if (id === 'custom') return customBezier;
  if (id === 'custom-spring') return customSpring;
  const basic = EASING_PRESETS.find((p) => p.id === id);
  if (basic) return basic.value;
  if (id.startsWith(EASE_BEZIER_PREFIX)) {
    const found = EASE_BEZIER_PRESETS.find((c) => EASE_BEZIER_PREFIX + c.id === id);
    if (found) return easingFromEaseBezier(found);
  }
  if (id.startsWith(EASE_SPRING_PREFIX)) {
    const found = EASE_SPRING_PRESETS.find((c) => EASE_SPRING_PREFIX + c.id === id);
    if (found) return easingFromEaseSpring(found);
  }
  return 'linear';
}

export function easingLabel(easing: Easing): string {
  const id = easingId(easing);
  if (id === 'custom') return 'Custom Bézier';
  if (id === 'custom-spring') return 'Custom Spring';
  const basic = EASING_PRESETS.find((p) => p.id === id);
  if (basic) return basic.label;
  const b = EASE_BEZIER_OPTIONS.find((o) => o.id === id);
  if (b) return b.label;
  const s = EASE_SPRING_OPTIONS.find((o) => o.id === id);
  if (s) return s.label;
  return 'Linear';
}

export function isBezier(easing: Easing): easing is Bezier {
  return isBezierEasing(easing);
}

export function isSpring(easing: Easing): easing is SpringEasing {
  return isSpringEasing(easing);
}

export function springParamsEqual(a: Easing, b: SpringEasing): boolean {
  return springsEqual(a, b);
}

export function bezierOfTuple(tuple: Bezier) {
  return bezierParamsOf(tuple);
}

export function describeSpring(easing: SpringEasing): string {
  const p = toSpringParams(easing);
  return `m ${p.mass} · k ${p.stiffness} · c ${p.damping}`;
}
