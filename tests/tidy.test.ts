import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createElement } from '../src/model/document';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import { evaluateElement } from '../src/animation/evaluate';
import {
  TIDY_PRESETS,
  smoothNumericSeries,
  tidyKeyframes,
} from '../src/animation/keyframeTidy';
import type { Keyframe, MotionDocument, Track } from '../src/model/types';

function kf(id: string, time: number, value: number | string): Keyframe {
  return { id, time, value, easing: 'linear' };
}

function lineKeys(count = 2): Keyframe[] {
  return Array.from({ length: count }, (_, i) => kf(`k${i}`, i / (count - 1), i * 10));
}

function roughKeys(): Keyframe[] {
  // 31 samples (≈30 fps over 1s) with deterministic jitter and a real arc.
  const out: Keyframe[] = [];
  let seed = 12345;
  for (let i = 0; i < 31; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const jitter = ((seed % 1000) / 1000 - 0.5) * 14;
    const t = i / 30;
    const value = Math.sin(t * Math.PI) * 120 + jitter;
    out.push(kf(`k${i}`, Math.round(t * 1000) / 1000, Math.round(value * 100) / 100));
  }
  return out;
}

function jitterMetric(keys: Keyframe[]): number {
  const v = keys.map((k) => Number(k.value));
  let sum = 0;
  for (let i = 1; i < v.length - 1; i += 1) {
    sum += Math.abs(v[i] - (v[i - 1] + v[i + 1]) / 2);
  }
  return sum;
}

function reset() {
  useEditor.setState({
    projectName: 'Tidy Test',
    doc: {
      width: 400,
      height: 300,
      duration: 2,
      loop: true,
      background: 'transparent',
      elements: [],
      tracks: [],
      gradients: [],
      clipPaths: [],
      assets: [],
    },
    selection: [],
    selectedTrackId: null,
    selectedKeyframeId: null,
    autoKey: false,
    nodeEditId: null,
    selectedNodeIndex: null,
    clipboard: null,
    toast: null,
    past: [],
    future: [],
  });
  usePlayback.setState({ time: 0, playing: false });
}

describe('smoothNumericSeries', () => {
  it('pins endpoints and reduces jitter in interior points', () => {
    const noisy = [0, 10, 0, 10, 0, 10, 20];
    const out = smoothNumericSeries(noisy, 1);
    expect(out[0]).toBe(0);
    expect(out[out.length - 1]).toBe(20);
    expect(jitterMetric(out.map((v, i) => kf(`k${i}`, i, v)))).toBeLessThan(
      jitterMetric(noisy.map((v, i) => kf(`k${i}`, i, v))),
    );
  });

  it('leaves 1–2 point series untouched', () => {
    expect(smoothNumericSeries([1], 3)).toEqual([1]);
    expect(smoothNumericSeries([1, 5], 3)).toEqual([1, 5]);
  });
});

describe('tidyKeyframes', () => {
  it('simplifies rough recorded series while preserving curve and endpoints', () => {
    const rough = roughKeys();
    const res = tidyKeyframes(rough, 'normal');
    expect(res.skipped).toBe(false);
    expect(res.changed).toBe(true);
    expect(res.before).toBe(31);
    expect(res.after).toBeLessThan(res.before / 2);
    // Endpoints keep exact time and value.
    expect(res.keyframes[0].time).toBe(rough[0].time);
    expect(res.keyframes[0].value).toBe(rough[0].value);
    const last = res.keyframes[res.keyframes.length - 1];
    expect(last.time).toBe(rough[rough.length - 1].time);
    expect(last.value).toBe(rough[rough.length - 1].value);
    // Keyframes stay sorted in time with unique ids.
    const ids = new Set(res.keyframes.map((k) => k.id));
    expect(ids.size).toBe(res.keyframes.length);
    for (let i = 1; i < res.keyframes.length; i += 1) {
      expect(res.keyframes[i].time).toBeGreaterThan(res.keyframes[i - 1].time);
    }
    // Smoothed result has less local jitter than raw recording.
    expect(jitterMetric(res.keyframes)).toBeLessThan(jitterMetric(rough));
  });

  it('stronger presets simplify at least as aggressively as gentler ones', () => {
    const rough = roughKeys();
    const gentle = tidyKeyframes(rough, 'gentle');
    const normal = tidyKeyframes(rough, 'normal');
    const strong = tidyKeyframes(rough, 'strong');
    expect(gentle.after).toBeLessThan(gentle.before);
    expect(strong.after).toBeLessThanOrEqual(normal.after);
    expect(normal.after).toBeLessThanOrEqual(gentle.after);
    expect(TIDY_PRESETS.strong.passes).toBeGreaterThan(TIDY_PRESETS.gentle.passes);
  });

  it('skips non-numeric keyframes (path d) untouched', () => {
    const path = [kf('a', 0, 'M0 0 L10 10'), kf('b', 0.5, 'M0 5 L20 10'), kf('c', 1, 'M0 0 L30 0')];
    const res = tidyKeyframes(path, 'strong');
    expect(res.skipped).toBe(true);
    expect(res.changed).toBe(false);
    expect(res.keyframes).toBe(path);
  });

  it('collapses constant tracks to endpoints', () => {
    const flat = Array.from({ length: 12 }, (_, i) => kf(`f${i}`, i / 11, 42));
    const res = tidyKeyframes(flat, 'normal');
    expect(res.skipped).toBe(false);
    expect(res.changed).toBe(true);
    expect(res.keyframes).toHaveLength(2);
    expect(res.keyframes[0].time).toBe(0);
    expect(res.keyframes[1].time).toBe(1);
    expect(res.keyframes.every((k) => k.value === 42)).toBe(true);
  });

  it('does nothing for clean 2-key tracks', () => {
    const keys = lineKeys(2);
    const res = tidyKeyframes(keys, 'normal');
    expect(res.changed).toBe(false);
    expect(res.after).toBe(2);
    expect(res.keyframes).toBe(keys);
  });

  it('keeps a straight multi-key line simplified to endpoints', () => {
    const keys = lineKeys(11);
    const res = tidyKeyframes(keys, 'gentle');
    expect(res.keyframes).toHaveLength(2);
    expect(res.keyframes[0].value).toBe(0);
    expect(res.keyframes[1].value).toBe(100);
  });
});

describe('store tidy actions + recording integration', () => {
  beforeEach(reset);

  function seedTracks(): { elementId: string; tx: Track; ty: Track } {
    const el = createElement('rect', 0, 0, { id: 'el1', name: 'Box', attrs: { x: 120, y: 100, width: 80, height: 60 } });
    const tx: Track = { id: 't-tx', elementId: 'el1', property: 'tx', enabled: true, keyframes: roughKeys() };
    const ty: Track = {
      id: 't-ty',
      elementId: 'el1',
      property: 'ty',
      enabled: true,
      keyframes: roughKeys().map((k, i) => ({ ...k, id: `ty${i}`, value: Number(k.value) / 2 })),
    };
    const doc: MotionDocument = {
      ...useEditor.getState().doc,
      elements: [el],
      tracks: [tx, ty],
    };
    useEditor.setState({ doc, selection: ['el1'] });
    return { elementId: 'el1', tx, ty };
  }

  it('tidyTrack pushes one history entry, shows a toast, and undo restores rough keys', () => {
    seedTracks();
    const before = useEditor.getState().doc.tracks[0].keyframes.length;
    const pastBefore = useEditor.getState().past.length;
    const res = useEditor.getState().tidyTrack('t-tx', 'normal')!;
    expect(res.before).toBe(before);
    expect(res.after).toBeLessThan(before);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1);
    expect(st.doc.tracks.find((t) => t.id === 't-tx')!.keyframes).toHaveLength(res.after);
    expect(st.toast?.kind).toBe('success');
    expect(st.toast?.text).toContain(`Smooth & tidy: ${res.before} → ${res.after}`);
    // Other track untouched.
    expect(st.doc.tracks.find((t) => t.id === 't-ty')!.keyframes).toHaveLength(before);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.tracks.find((t) => t.id === 't-tx')!.keyframes).toHaveLength(before);
  });

  it('tidyTrack reports info toast for non-numeric path track', () => {
    const el = createElement('path', 0, 0, { id: 'p1', name: 'Path' });
    const dTrack: Track = {
      id: 't-d',
      elementId: 'p1',
      property: 'd',
      enabled: true,
      keyframes: [kf('a', 0, 'M0 0 L1 1'), kf('b', 0.5, 'M0 5 L2 2'), kf('c', 1, 'M0 0 L3 3')],
    };
    useEditor.setState((s) => ({ doc: { ...s.doc, elements: [el], tracks: [dTrack] } }));
    const pastBefore = useEditor.getState().past.length;
    const res = useEditor.getState().tidyTrack('t-d', 'normal')!;
    expect(res.before).toBe(3);
    expect(res.after).toBe(3);
    expect(useEditor.getState().past.length).toBe(pastBefore);
    expect(useEditor.getState().toast?.kind).toBe('info');
  });

  it('tidyElementTracks tidies every track in one history step', () => {
    seedTracks();
    const pastBefore = useEditor.getState().past.length;
    const res = useEditor.getState().tidyElementTracks('el1', 'strong');
    expect(res.before).toBe(62);
    expect(res.after).toBeLessThan(31);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1);
    expect(st.toast?.text).toContain('Smooth & tidy 2 track');
    for (const t of st.doc.tracks) expect(t.keyframes.length).toBeLessThan(31);
    useEditor.getState().undo();
    for (const t of useEditor.getState().doc.tracks) expect(t.keyframes).toHaveLength(31);
  });

  it('tidyAfterRecording tidies selected tracks without adding a history entry', () => {
    seedTracks();
    const stBefore = useEditor.getState();
    const pastBefore = stBefore.past.length;
    // Undo snapshot from gesture pointerdown is represented by a pushHistory.
    stBefore.pushHistory();
    const res = useEditor.getState().tidyAfterRecording('el1', ['tx', 'ty'], 'normal');
    expect(res.before).toBe(62);
    expect(res.after).toBeLessThan(res.before);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1); // only the gesture snapshot
    expect(st.toast).toBeNull();
    // One undo returns to pre-gesture state (tracks absent/untouched snapshot).
    const tx = st.doc.tracks.find((t) => t.id === 't-tx')!;
    expect(tx.keyframes.length).toBe(res.after - st.doc.tracks.find((t) => t.id === 't-ty')!.keyframes.length);
  });

  it('recorded + tidied tracks evaluate smoothly and export valid RONA SMIL', () => {
    const { elementId } = seedTracks();
    useEditor.getState().tidyAfterRecording(elementId, ['tx', 'ty'], 'normal');
    const st = useEditor.getState();
    const el = st.doc.elements[0];
    const ev = evaluateElement(el, st.doc.tracks, 0.5, st.doc.duration, st.doc.loop);
    expect(Number.isFinite(ev.transform.tx)).toBe(true);
    expect(Number.isFinite(ev.transform.ty)).toBe(true);
    const svg = compileToSvg(st.doc);
    const keyTimes = [...svg.matchAll(/keyTimes="([^"]+)"/g)].map((m) => m[1].split(';').length);
    expect(keyTimes.length).toBeGreaterThan(0);
    // Simplified track has far fewer SMIL samples than the 31-sample raw recording.
    expect(Math.max(...keyTimes)).toBeLessThan(16);
    expect(svg).toContain('animateTransform');
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});
