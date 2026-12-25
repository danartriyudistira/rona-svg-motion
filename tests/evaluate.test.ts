import { describe, expect, it } from 'vitest';
import {
  cubicBezierEase,
  evaluateElement,
  evaluateTrackValue,
  normalizeKeyframes,
} from '../src/animation/evaluate';
import { createElement } from '../src/model/document';
import type { Track } from '../src/model/types';

const kf = (id: string, time: number, value: number | string, easing: Track['keyframes'][number]['easing'] = 'linear') => ({
  id,
  time,
  value,
  easing,
});

describe('cubicBezierEase', () => {
  it('is identity-ish for the linear spline', () => {
    expect(cubicBezierEase(0, 0, 1, 1, 0)).toBe(0);
    expect(cubicBezierEase(0, 0, 1, 1, 1)).toBe(1);
    expect(cubicBezierEase(0, 0, 1, 1, 0.5)).toBeCloseTo(0.5, 4);
    expect(cubicBezierEase(0, 0, 1, 1, 0.25)).toBeCloseTo(0.25, 4);
  });

  it('ease-out rises faster than linear early on', () => {
    expect(cubicBezierEase(0, 0, 0.58, 1, 0.25)).toBeGreaterThan(0.35);
  });

  it('ease-in stays below linear early on', () => {
    expect(cubicBezierEase(0.42, 0, 1, 1, 0.25)).toBeLessThan(0.15);
  });

  it('clamps input and output', () => {
    expect(cubicBezierEase(0.42, 0, 0.58, 1, -1)).toBe(0);
    expect(cubicBezierEase(0.42, 0, 0.58, 1, 2)).toBe(1);
  });
});

describe('normalizeKeyframes', () => {
  it('pads leading and trailing holds to span the document duration', () => {
    const norm = normalizeKeyframes([kf('a', 0.5, 10), kf('b', 1.5, 20)], 2)!;
    expect(norm.times).toEqual([0, 0.25, 0.75, 1]);
    expect(norm.values).toEqual([10, 10, 20, 20]);
    expect(norm.calcMode).toBe('linear');
  });

  it('sorts unordered keyframes', () => {
    const norm = normalizeKeyframes([kf('b', 2, 100), kf('a', 0, 0)], 2)!;
    expect(norm.values).toEqual([0, 100]);
    expect(norm.times).toEqual([0, 1]);
  });

  it('single keyframe becomes a constant track', () => {
    const norm = normalizeKeyframes([kf('a', 1, 5)], 2)!;
    expect(norm.times).toEqual([0, 1]);
    expect(norm.values).toEqual([5, 5]);
  });

  it('uses spline calcMode when any easing is a bezier', () => {
    const norm = normalizeKeyframes(
      [kf('a', 0, 0, [0.42, 0, 0.58, 1]), kf('b', 2, 100)],
      2,
    )!;
    expect(norm.calcMode).toBe('spline');
    expect(norm.splines.length).toBe(1);
    expect(norm.splines[0]).toEqual([0.42, 0, 0.58, 1]);
  });

  it('returns null for an empty track', () => {
    expect(normalizeKeyframes([], 2)).toBeNull();
  });
});

describe('evaluateTrackValue', () => {
  const track: Track = {
    id: 't',
    elementId: 'e',
    property: 'tx',
    keyframes: [kf('a', 0, 0), kf('b', 1, 10), kf('c', 2, 0)],
  };

  it('interpolates linearly across segments', () => {
    expect(evaluateTrackValue(track, 0, 2, false)).toBeCloseTo(0);
    expect(evaluateTrackValue(track, 0.5, 2, false)).toBeCloseTo(5);
    expect(evaluateTrackValue(track, 1, 2, false)).toBeCloseTo(10);
    expect(evaluateTrackValue(track, 1.5, 2, false)).toBeCloseTo(5);
    expect(evaluateTrackValue(track, 2, 2, false)).toBeCloseTo(0);
  });

  it('holds the last value past the duration when not looping', () => {
    expect(evaluateTrackValue(track, 5, 2, false)).toBeCloseTo(0);
    expect(evaluateTrackValue(track, -1, 2, false)).toBeCloseTo(0);
  });

  it('wraps time when looping', () => {
    const wrap: Track = {
      id: 'w',
      elementId: 'e',
      property: 'opacity',
      keyframes: [kf('a', 0, 0), kf('b', 1, 100)],
    };
    expect(evaluateTrackValue(wrap, 1.25, 1, true)).toBeCloseTo(25);
    expect(evaluateTrackValue(wrap, 2.5, 1, true)).toBeCloseTo(50);
  });

  it('applies cubic-bezier easing to the segment', () => {
    const eased: Track = {
      id: 'e',
      elementId: 'e',
      property: 'tx',
      keyframes: [kf('a', 0, 0, [0, 0, 0.58, 1]), kf('b', 2, 100)],
    };
    const mid = evaluateTrackValue(eased, 1, 2, false) as number;
    expect(mid).toBeGreaterThan(65);
  });

  it('morphs matching path structures numerically', () => {
    const pathTrack: Track = {
      id: 'p',
      elementId: 'e',
      property: 'd',
      keyframes: [kf('a', 0, 'M 0 0 L 10 10'), kf('b', 1, 'M 10 20 L 30 40')],
    };
    expect(evaluateTrackValue(pathTrack, 0.5, 1, false, true)).toBe('M 5 10L 20 25');
  });

  it('keeps the previous frame when path structures differ', () => {
    const pathTrack: Track = {
      id: 'p',
      elementId: 'e',
      property: 'd',
      keyframes: [kf('a', 0, 'M 0 0 L 10 10'), kf('b', 1, 'M 0 0 C 1 2 3 4 5 6')],
    };
    expect(evaluateTrackValue(pathTrack, 0.5, 1, false, true)).toBe('M 0 0 L 10 10');
  });
});

describe('evaluateElement', () => {
  it('uses the base geometry pivot and applies track values', () => {
    const el = createElement('rect', 150, 100, {
      id: 'r1',
      attrs: { x: 100, y: 50, width: 100, height: 100, rx: 0, ry: 0 },
    });
    const tracks: Track[] = [
      { id: 't1', elementId: 'r1', property: 'rotation', keyframes: [kf('a', 0, 0), kf('b', 1, 90)] },
      { id: 't2', elementId: 'r1', property: 'opacity', keyframes: [kf('a', 0, 1), kf('b', 1, 0.5)] },
    ];
    const ev = evaluateElement(el, tracks, 0.5, 1, false);
    expect(ev.cx).toBe(150);
    expect(ev.cy).toBe(100);
    expect(ev.transform.rotation).toBeCloseTo(45);
    expect(ev.opacity).toBeCloseTo(0.75);
    // Top-left corner (100,50) rotated 45deg around (150,100)
    const p = { x: 100, y: 50 };
    const rx = 150 + (p.x - 150) * Math.cos(Math.PI / 4) - (p.y - 100) * Math.sin(Math.PI / 4);
    const ry = 100 + (p.x - 150) * Math.sin(Math.PI / 4) + (p.y - 100) * Math.cos(Math.PI / 4);
    expect(ev.matrix.a * p.x + ev.matrix.c * p.y + ev.matrix.e).toBeCloseTo(rx, 5);
    expect(ev.matrix.b * p.x + ev.matrix.d * p.y + ev.matrix.f).toBeCloseTo(ry, 5);
  });
});
