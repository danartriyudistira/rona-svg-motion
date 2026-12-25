import { describe, expect, it } from 'vitest';
import { CANONICAL_BEZIER_PRESETS } from '../src/ease/presets/bezier-presets';
import { CANONICAL_SPRING_PRESETS } from '../src/ease/presets/spring-presets';
import { computeBezierExtremes, solveBezierAtTime } from '../src/ease/bezier';
import { computeSpringConstants, computeSpringSettleTimeMs, solveSpringAtTime } from '../src/ease/spring-ode';
import {
  bakeFrameCount,
  bakeInteriorSamples,
  bezierOvershootInfo,
  isOvershootBezier,
  makeSpringEasing,
  needsBake,
  springInfo,
} from '../src/animation/easingEngine';
import { evaluateTrackValue, normalizeKeyframes } from '../src/animation/evaluate';
import { compileToSvg } from '../src/svg/compile';
import { importSvgText } from '../src/svg/import';
import { validateSvgForRona } from '../src/svg/validate';
import { createBlankDocument, createElement, findTrack } from '../src/model/document';
import type { AnimatableProperty, Easing, Keyframe, MotionDocument, ShapeElement, Track } from '../src/model/types';
import {
  DEFAULT_CUSTOM_BEZIER,
  DEFAULT_CUSTOM_SPRING,
  EASE_BEZIER_OPTIONS,
  EASE_SPRING_OPTIONS,
  easingFromId,
  easingId,
  easingLabel,
} from '../src/ui/easing';

const kf = (id: string, time: number, value: number | string, easing: Easing = 'linear'): Keyframe => ({
  id,
  time,
  value,
  easing,
});

function rectDoc(tracks: Track[], duration = 1): MotionDocument {
  const doc = createBlankDocument(200, 200, duration);
  const rect: ShapeElement = createElement('rect', 100, 100, {
    id: 'r',
    attrs: { x: 0, y: 0, width: 20, height: 20, rx: 0, ry: 0 },
  });
  doc.elements = [rect];
  doc.tracks = tracks;
  return doc;
}

describe('vendored Satisium Ease core (MIT)', () => {
  it('ships the 35 Bézier and 26 spring presets', () => {
    expect(CANONICAL_BEZIER_PRESETS).toHaveLength(35);
    expect(CANONICAL_SPRING_PRESETS).toHaveLength(26);
    expect(CANONICAL_BEZIER_PRESETS.some((p) => p.id === 'back-out')).toBe(true);
    expect(CANONICAL_SPRING_PRESETS.some((p) => p.id === 'material-pop')).toBe(true);
  });

  it('solves overshoot Bézier curves outside 0..1', () => {
    const backOut = CANONICAL_BEZIER_PRESETS.find((p) => p.id === 'back-out')!;
    const ext = computeBezierExtremes(backOut.bezier);
    expect(ext.maxY).toBeGreaterThan(1.05);
    const peak = solveBezierAtTime(backOut.bezier, 0.75).value;
    expect(peak).toBeGreaterThan(1);
    const linear = { p1: { x: 0, y: 0 }, p2: { x: 1, y: 1 } };
    expect(solveBezierAtTime(linear, 0.5).value).toBeCloseTo(0.5, 5);
  });

  it('solves spring ODE regimes and settles analytically', () => {
    const bouncy = { mass: 1, stiffness: 280, damping: 18, velocity: 0 };
    const c = computeSpringConstants(bouncy);
    expect(c.regime).toBe('underdamped');
    expect(c.zeta).toBeGreaterThan(0);
    expect(c.zeta).toBeLessThan(1);
    let maxVal = 0;
    for (let i = 0; i <= 200; i += 1) {
      maxVal = Math.max(maxVal, solveSpringAtTime(bouncy, (i / 200) * 1200).value);
    }
    expect(maxVal).toBeGreaterThan(1.05);
    const settleMs = computeSpringSettleTimeMs(bouncy, 0.005);
    expect(settleMs).toBeGreaterThan(100);
    expect(Math.abs(solveSpringAtTime(bouncy, settleMs + 50).value - 1)).toBeLessThan(0.02);

    const overdamped = { mass: 1, stiffness: 100, damping: 40, velocity: 0 };
    expect(computeSpringConstants(overdamped).regime).toBe('overdamped');
    expect(computeSpringConstants({ mass: 1, stiffness: 100, damping: 20, velocity: 0 }).regime).toBe(
      'critically-damped',
    );
  });
});

describe('easing engine adapters', () => {
  it('detects spring and overshoot Bézier bakeries', () => {
    expect(needsBake('linear')).toBe(false);
    expect(needsBake([0.42, 0, 0.58, 1])).toBe(false);
    expect(needsBake([0.175, 0.885, 0.32, 1.275])).toBe(true);
    expect(isOvershootBezier([0.6, -0.28, 0.735, 0.045])).toBe(true);
    expect(isOvershootBezier([0.42, 0, 0.58, 1])).toBe(false);
    const spring = makeSpringEasing({ mass: 1, stiffness: 280, damping: 18 });
    expect(needsBake(spring)).toBe(true);
    expect(bezierOvershootInfo([0.175, 0.885, 0.32, 1.275]).overshootPercent).toBeGreaterThan(5);
    expect(springInfo(spring).overshootPercent).toBeGreaterThan(5);
    expect(springInfo(spring).regime).toBe('underdamped');
  });

  it('maps spring/Bézier presets to stable select ids', () => {
    const springOption = EASE_SPRING_OPTIONS.find((o) => o.id === 'ease-spring:material-pop')!;
    expect(springOption).toBeDefined();
    const resolved = easingFromId(springOption.id, DEFAULT_CUSTOM_BEZIER, DEFAULT_CUSTOM_SPRING);
    expect(easingId(resolved)).toBe('ease-spring:material-pop');
    expect(easingLabel(resolved)).toBe(springOption.label);

    const backOut = EASE_BEZIER_OPTIONS.find((o) => o.id === 'ease-bezier:back-out')!;
    const resolvedBack = easingFromId(backOut.id, DEFAULT_CUSTOM_BEZIER, DEFAULT_CUSTOM_SPRING);
    expect(easingId(resolvedBack)).toBe('ease-bezier:back-out');
    expect(easingLabel(resolvedBack)).toBe('Back Out');

    const customSpring = makeSpringEasing({ mass: 1.3, stiffness: 333, damping: 17 });
    expect(easingFromId('custom-spring', DEFAULT_CUSTOM_BEZIER, customSpring)).toEqual(customSpring);
    expect(easingId(customSpring)).toBe('custom-spring');
  });
});

describe('baking spring & overshoot easings into RONA-compatible SMIL keyframes', () => {
  it('bakes an overshoot Bézier into intermediate values > target', () => {
    const backOut: [number, number, number, number] = [0.175, 0.885, 0.32, 1.275];
    const track: Track = {
      id: 't',
      elementId: 'r',
      property: 'tx',
      keyframes: [kf('a', 0, 0, backOut), kf('b', 1, 100)],
    };
    const norm = normalizeKeyframes(track.keyframes, 1)!;
    expect(norm.calcMode).toBe('linear');
    expect(norm.times.length).toBe(bakeFrameCount(backOut));
    expect(norm.times.length).toBeGreaterThan(10);
    expect(Math.max(...norm.values.map(Number))).toBeGreaterThan(105);
    expect(norm.values[norm.values.length - 1]).toBe(100);
    expect(evaluateTrackValue(track, 0, 1, false)).toBeCloseTo(0, 6);
    expect(evaluateTrackValue(track, 1, 1, false)).toBeCloseTo(100, 3);
    const mid = evaluateTrackValue(track, 0.5, 1, false) as number;
    expect(mid).toBeGreaterThan(0);
    // increasing times
    for (let i = 1; i < norm.times.length; i += 1) expect(norm.times[i]).toBeGreaterThanOrEqual(norm.times[i - 1]);
  });

  it('bakes a spring easing into many sampled keyframes and exports valid SMIL', () => {
    const spring = makeSpringEasing({ mass: 1, stiffness: 280, damping: 18, velocity: 0 });
    expect(bakeInteriorSamples(spring)!.length).toBeGreaterThan(15);
    const track: Track = {
      id: 't',
      elementId: 'r',
      property: 'tx',
      keyframes: [kf('a', 0, 0, spring), kf('b', 1, 100)],
    };
    const norm = normalizeKeyframes(track.keyframes, 1)!;
    expect(norm.times.length).toBeGreaterThan(15);
    expect(norm.calcMode).toBe('linear');
    expect(Math.max(...norm.values.map(Number))).toBeGreaterThan(105);
    expect(norm.values[norm.values.length - 1]).toBe(100);
    expect(evaluateTrackValue(track, 0, 1, false)).toBeCloseTo(0, 6);
    expect(evaluateTrackValue(track, 1, 1, false)).toBeCloseTo(100, 3);
    // find an overshoot time
    let overshot = 0;
    for (let t = 0.05; t < 0.95; t += 0.05) {
      overshot = Math.max(overshot, evaluateTrackValue(track, t, 1, false) as number);
    }
    expect(overshot).toBeGreaterThan(105);

    const doc = rectDoc([track], 1);
    const svg = compileToSvg(doc);
    expect(svg).toContain('calcMode="linear"');
    const m = /<animateTransform[^>]*type="translate"[^>]*keyTimes="([^"]+)"[^>]*values="([^"]+)"/.exec(svg);
    expect(m).not.toBeNull();
    const keyTimes = m![1].split(';');
    const values = m![2].split(';');
    expect(keyTimes.length).toBeGreaterThan(15);
    expect(keyTimes.length).toBe(values.length);
    expect(values[0]).toBe('0 0');
    expect(values[values.length - 1]).toBe('100 0');
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(validation.ok).toBe(true);
  });

  it('round-trips baked spring keyframes through export → import', () => {
    const spring = makeSpringEasing({ stiffness: 200, damping: 12, mass: 1 });
    const doc = rectDoc(
      [{ id: 't', elementId: 'r', property: 'tx', keyframes: [kf('a', 0, 0, spring), kf('b', 1, 80)] }],
      1,
    );
    const svg = compileToSvg(doc);
    const { doc: imported, warnings } = importSvgText(svg);
    expect(warnings).toEqual([]);
    const tx = findTrack(imported, imported.elements[0].id, 'tx')!;
    expect(tx.keyframes.length).toBeGreaterThan(15);
    const values = tx.keyframes.map((k) => Number(k.value));
    expect(Math.max(...values)).toBeGreaterThan(85);
    expect(values[values.length - 1]).toBeCloseTo(80, 2);
    expect(compileToSvg(imported)).toContain('animateTransform');
  });

  it('bakes spring morph path values using path interpolation', () => {
    const spring = makeSpringEasing({ stiffness: 180, damping: 14, mass: 1 });
    const track: Track = {
      id: 'd',
      elementId: 'r',
      property: 'd',
      keyframes: [kf('a', 0, 'M 0 0 L 10 10', spring), kf('b', 1, 'M 10 20 L 30 40')],
    };
    const norm = normalizeKeyframes(track.keyframes, 1)!;
    expect(norm.times.length).toBeGreaterThan(10);
    expect(String(norm.values[norm.values.length - 1])).toBe('M 10 20 L 30 40');
    expect(String(norm.values[0])).toBe('M 0 0 L 10 10');
    // Interior baked values are path strings with the same token structure
    const interior = norm.values.slice(1, 5).map(String);
    for (const v of interior) expect(v.startsWith('M ')).toBe(true);
  });

  it('mixes spring, overshoot Bézier and native spline segments in one track', () => {
    const spring = makeSpringEasing({ stiffness: 300, damping: 18, mass: 1 });
    const overshoot: [number, number, number, number] = [0.175, 0.885, 0.32, 1.275];
    const easingIn: [number, number, number, number] = [0.42, 0, 1, 1];
    const track: Track = {
      id: 'm',
      elementId: 'r',
      property: 'tx',
      keyframes: [
        kf('a', 0, 0, spring),
        kf('b', 1, 100, overshoot),
        kf('c', 2, 50, easingIn),
        kf('d', 3, 0),
      ],
    };
    const norm = normalizeKeyframes(track.keyframes, 3)!;
    expect(norm.calcMode).toBe('spline');
    expect(norm.splines.length).toBe(norm.times.length - 1);
    // Every remaining easing is a 0..1 spline or linear (no spring/overshoot objects)
    for (const s of norm.splines) {
      for (const n of s) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(1);
      }
    }
    expect(norm.easings.every((e) => e === 'linear' || Array.isArray(e))).toBe(true);
    const doc = rectDoc([track], 3);
    const svg = compileToSvg(doc);
    expect(svg).toContain('calcMode="spline"');
    expect(svg).toContain('keySplines=');
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
    // Evaluate around each segment
    expect(evaluateTrackValue(track, 0.5, 3, false) as number).toBeGreaterThan(90);
    const second = evaluateTrackValue(track, 1.75, 3, false) as number;
    // b→c uses overshoot Bézier (100 → 50), so it undershoots below 50 mid-segment.
    expect(second).toBeLessThan(55);
    expect(second).toBeGreaterThan(0);
    expect(evaluateTrackValue(track, 3, 3, false) as number).toBeCloseTo(0, 4);
  });

  it('keeps plain in-range Bézier easings as native single spline (no baking)', () => {
    const track: Track = {
      id: 's',
      elementId: 'r',
      property: 'tx',
      keyframes: [kf('a', 0, 0, [0.42, 0, 0.58, 1]), kf('b', 1, 100)],
    };
    const norm = normalizeKeyframes(track.keyframes, 1)!;
    expect(norm.times).toEqual([0, 1]);
    expect(norm.calcMode).toBe('spline');
    expect(bakeFrameCount([0.42, 0, 0.58, 1])).toBe(0);
    const svg = compileToSvg(rectDoc([track], 1));
    expect(svg).toContain('keySplines="0.42 0 0.58 1"');
    expect(svg).toContain('keyTimes="0;1"');
  });

  it('keeps spring easing objects intact in project JSON sanitization', () => {
    const spring = makeSpringEasing({ stiffness: 333, damping: 17, mass: 1.2, velocity: 0.5 });
    const doc = rectDoc([{ id: 't', elementId: 'r', property: 'tx', keyframes: [kf('a', 0, 0, spring), kf('b', 1, 10)] }], 1);
    const parsed = JSON.parse(JSON.stringify(doc)) as MotionDocument;
    expect((parsed.tracks[0].keyframes[0].easing as typeof spring).type).toBe('spring');
    const norm = normalizeKeyframes(parsed.tracks[0].keyframes, 1)!;
    expect(norm.times.length).toBeGreaterThan(10);
  });

  it('evaluates spring easing for every spring preset without NaN', () => {
    for (const curve of CANONICAL_SPRING_PRESETS) {
      const easing = makeSpringEasing(curve.spring);
      const track: Track = {
        id: curve.id,
        elementId: 'r',
        property: 'opacity' as AnimatableProperty,
        keyframes: [kf('a', 0, 0, easing), kf('b', 1, 1)],
      };
      const norm = normalizeKeyframes(track.keyframes, 1)!;
      expect(norm.times.length).toBeGreaterThan(8);
      expect(norm.values.every((v) => Number.isFinite(Number(v)))).toBe(true);
      const mid = evaluateTrackValue(track, 0.4, 1, false) as number;
      expect(Number.isFinite(mid)).toBe(true);
    }
  });
});
