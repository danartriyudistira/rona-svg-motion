import { describe, expect, it } from 'vitest';
import { evaluateElement, evaluateTrackValue, normalizeKeyframes } from '../src/animation/evaluate';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import { createBlankDocument, createElement } from '../src/model/document';
import type { Easing, Track } from '../src/model/types';

const kf = (id: string, time: number, value: number, easing: Easing = 'linear') => ({ id, time, value, easing });

describe('hold easing (discrete steps)', () => {
  const track: Track = {
    id: 't',
    elementId: 'e',
    property: 'opacity',
    keyframes: [kf('a', 0, 0.2, 'hold'), kf('b', 2, 1, 'linear')],
  };

  it('normalizes into a held frame plus a tiny ramp at the next keyframe', () => {
    const norm = normalizeKeyframes(track.keyframes, 2)!;
    expect(norm.times.length).toBe(3);
    expect(norm.times[0]).toBe(0);
    expect(norm.times[1]).toBeGreaterThan(0.99);
    expect(norm.times[1]).toBeLessThan(1);
    expect(norm.values).toEqual([0.2, 0.2, 1]);
    expect(norm.calcMode).toBe('linear');
  });

  it('holds the value through the segment and jumps near the end', () => {
    expect(evaluateTrackValue(track, 0.5, 2, false)).toBeCloseTo(0.2);
    expect(evaluateTrackValue(track, 1.5, 2, false)).toBeCloseTo(0.2);
    expect(evaluateTrackValue(track, 1.9, 2, false)).toBeCloseTo(0.2);
    const nearEnd = evaluateTrackValue(track, 1.999, 2, false) as number;
    expect(nearEnd).toBeGreaterThan(0.6);
    expect(evaluateTrackValue(track, 2, 2, false)).toBeCloseTo(1);
  });

  it('mixes hold with ease segments per keyframe', () => {
    const mixed: Track = {
      id: 'm',
      elementId: 'e',
      property: 'tx',
      keyframes: [kf('a', 0, 0, 'hold'), kf('b', 1, 100, [0.42, 0, 0.58, 1]), kf('c', 2, 200)],
    };
    const norm = normalizeKeyframes(mixed.keyframes, 2)!;
    expect(norm.calcMode).toBe('spline');
    expect(norm.splines.length).toBe(norm.times.length - 1);
    // Hold segment stays at 0 at t=0.5, then the eased segment runs 1 -> 2.
    expect(evaluateTrackValue(mixed, 0.5, 2, false)).toBeCloseTo(0);
    expect(evaluateTrackValue(mixed, 1.5, 2, false)).toBeCloseTo(150, 0);
  });

  it('compiles hold tracks into valid RONA SMIL', () => {
    const doc = createBlankDocument(200, 200, 2);
    const rect = createElement('rect', 100, 100, { id: 'e', attrs: { x: 0, y: 0, width: 20, height: 20, rx: 0, ry: 0 } });
    doc.elements = [rect];
    doc.tracks = [track];
    const svg = compileToSvg(doc);
    expect(svg).not.toContain('calcMode="discrete"');
    expect(svg).toContain('calcMode="linear"');
    const m = /attributeName="opacity"[^>]*keyTimes="([^"]+)"[^>]*values="([^"]+)"/.exec(svg);
    expect(m).not.toBeNull();
    const times = m![1].split(';').map(Number);
    expect(times).toHaveLength(3);
    expect(times[1]).toBeGreaterThan(0.99);
    expect(times[1]).toBeLessThan(1);
    expect(m![2]).toBe('0.2;0.2;1');
    expect(validateSvgForRona(svg).issues).toEqual([]);
  });
});

describe('disabled tracks', () => {
  const doc = createBlankDocument(200, 200, 2);
  const rect = createElement('rect', 100, 100, { id: 'r', attrs: { x: 0, y: 0, width: 20, height: 20, rx: 0, ry: 0 } });
  const track: Track = {
    id: 't',
    elementId: 'r',
    property: 'tx',
    enabled: false,
    keyframes: [kf('a', 0, 0), kf('b', 2, 100)],
  };
  const trackOn: Track = { ...track, id: 't2', enabled: true };

  it('are ignored by evaluation', () => {
    const off = evaluateElement(rect, [track], 1, 2, false);
    expect(off.transform.tx).toBe(0);
    const on = evaluateElement(rect, [trackOn], 1, 2, false);
    expect(on.transform.tx).toBe(50);
  });

  it('are ignored by export', () => {
    doc.elements = [rect];
    doc.tracks = [track];
    const svgOff = compileToSvg(doc);
    expect(svgOff).not.toContain('animateTransform');
    doc.tracks = [trackOn];
    const svgOn = compileToSvg(doc);
    expect(svgOn).toContain('animateTransform');
  });
});

describe('multi-keyframe padding and duplicate times', () => {
  it('keeps the last value when two keyframes share a timestamp', () => {
    const norm = normalizeKeyframes([kf('a', 0, 0), kf('b', 1, 5), kf('c', 1, 9), kf('d', 2, 10)], 2)!;
    expect(norm.times).toEqual([0, 0.5, 1]);
    expect(norm.values).toEqual([0, 9, 10]);
  });

  it('pads trailing duration after a hold segment end', () => {
    const track: Track = {
      id: 't',
      elementId: 'e',
      property: 'opacity',
      keyframes: [kf('a', 0.5, 0.2, 'hold'), kf('b', 1, 0.8)],
    };
    const norm = normalizeKeyframes(track.keyframes, 2)!;
    expect(norm.times[0]).toBe(0);
    expect(norm.times[norm.times.length - 1]).toBe(1);
    expect(evaluateTrackValue(track, 0.2, 2, false)).toBeCloseTo(0.2);
    expect(evaluateTrackValue(track, 2, 2, false)).toBeCloseTo(0.8);
  });
});
