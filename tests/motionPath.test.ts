import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createElement } from '../src/model/document';
import { evaluateElement } from '../src/animation/evaluate';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import type { Keyframe, MotionDocument, Track } from '../src/model/types';

function kf(id: string, time: number, value: number): Keyframe {
  return { id, time, value, easing: 'linear' };
}

function reset() {
  useEditor.setState({
    projectName: 'Motion Path Test',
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

function seedMotionPath(withTy = true): { tx: Track; ty: Track | null } {
  const el = createElement('rect', 0, 0, {
    id: 'el1',
    name: 'Box',
    attrs: { x: 160, y: 120, width: 80, height: 60 },
  });
  const tx: Track = {
    id: 't-tx',
    elementId: 'el1',
    property: 'tx',
    enabled: true,
    keyframes: [kf('tx0', 0, 0), kf('tx1', 0.5, 100), kf('tx2', 1, 200)],
  };
  const ty: Track | null = withTy
    ? {
        id: 't-ty',
        elementId: 'el1',
        property: 'ty',
        enabled: true,
        keyframes: [kf('ty0', 0, 0), kf('ty1', 0.5, 50), kf('ty2', 1, 100)],
      }
    : null;
  const doc: MotionDocument = {
    ...useEditor.getState().doc,
    elements: [el],
    tracks: ty ? [tx, ty] : [tx],
  };
  useEditor.setState({ doc, selection: ['el1'] });
  return { tx, ty };
}

describe('motion path editing actions', () => {
  beforeEach(reset);

  it('setMotionPathPoint updates tx & ty keyframes at the selected marker time', () => {
    seedMotionPath();
    const pastBefore = useEditor.getState().past.length;
    useEditor.getState().setMotionPathPoint('el1', 0.5, 140, 80, false);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore);
    const tx = st.doc.tracks.find((t) => t.id === 't-tx')!;
    const ty = st.doc.tracks.find((t) => t.id === 't-ty')!;
    expect(tx.keyframes.find((k) => Math.abs(k.time - 0.5) < 1e-6)!.value).toBe(140);
    expect(ty.keyframes.find((k) => Math.abs(k.time - 0.5) < 1e-6)!.value).toBe(80);
    // Untouched keyframes stay put.
    expect(tx.keyframes.find((k) => k.time === 0)!.value).toBe(0);
    expect(tx.keyframes.find((k) => k.time === 1)!.value).toBe(200);
    const ev = evaluateElement(st.doc.elements[0], st.doc.tracks, 0.5, st.doc.duration, st.doc.loop);
    expect(ev.transform.tx).toBeCloseTo(140, 5);
    expect(ev.transform.ty).toBeCloseTo(80, 5);
  });

  it('setMotionPathPoint pushes one history snapshot when requested; undo restores the path', () => {
    seedMotionPath();
    useEditor.getState().setMotionPathPoint('el1', 0.5, 140, 80, true);
    const pastAfter = useEditor.getState().past.length;
    expect(pastAfter).toBeGreaterThan(0);
    // Subsequent live drag updates reuse the same snapshot.
    useEditor.getState().setMotionPathPoint('el1', 0.5, 160, 90, false);
    expect(useEditor.getState().past.length).toBe(pastAfter);
    useEditor.getState().undo();
    const st = useEditor.getState();
    const tx = st.doc.tracks.find((t) => t.id === 't-tx')!;
    const ty = st.doc.tracks.find((t) => t.id === 't-ty')!;
    expect(tx.keyframes.find((k) => Math.abs(k.time - 0.5) < 1e-6)!.value).toBe(100);
    expect(ty.keyframes.find((k) => Math.abs(k.time - 0.5) < 1e-6)!.value).toBe(50);
  });

  it('creates a missing ty track seeded along the path so only the dragged point bends', () => {
    seedMotionPath(false);
    useEditor.getState().setMotionPathPoint('el1', 0.5, 100, 75, false);
    const st = useEditor.getState();
    const ty = st.doc.tracks.find((t) => t.property === 'ty')!;
    expect(ty).toBeTruthy();
    expect(ty.enabled).toBe(true);
    expect(ty.keyframes.map((k) => k.time)).toEqual([0, 0.5, 1]);
    expect(ty.keyframes.map((k) => k.value)).toEqual([0, 75, 0]);
    expect(st.doc.tracks.find((t) => t.property === 'tx')!.keyframes.map((k) => k.value)).toEqual([0, 100, 200]);
    const at = (t: number) => evaluateElement(st.doc.elements[0], st.doc.tracks, t, st.doc.duration, st.doc.loop).transform;
    expect(at(0).ty).toBeCloseTo(0, 5);
    expect(at(0.5).ty).toBeCloseTo(75, 5);
    expect(at(1).ty).toBeCloseTo(0, 5);
  });

  it('addMotionPathPoint inserts evaluated keys on both tx & ty and selects the new point', () => {
    seedMotionPath();
    const pastBefore = useEditor.getState().past.length;
    const t = useEditor.getState().addMotionPathPoint('el1', 0.25);
    expect(t).toBeCloseTo(0.25, 5);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1);
    const tx = st.doc.tracks.find((t) => t.id === 't-tx')!;
    const ty = st.doc.tracks.find((t) => t.id === 't-ty')!;
    expect(tx.keyframes.map((k) => k.time)).toEqual([0, 0.25, 0.5, 1]);
    expect(ty.keyframes.map((k) => k.time)).toEqual([0, 0.25, 0.5, 1]);
    expect(tx.keyframes.find((k) => Math.abs(k.time - 0.25) < 1e-6)!.value).toBeCloseTo(50, 5);
    expect(ty.keyframes.find((k) => Math.abs(k.time - 0.25) < 1e-6)!.value).toBeCloseTo(25, 5);
    expect(st.selectedTrackId).toBe('t-tx');
    const newKf = tx.keyframes.find((k) => Math.abs(k.time - 0.25) < 1e-6)!;
    expect(st.selectedKeyframeId).toBe(newKf.id);
    expect(st.toast?.kind).toBe('success');
    expect(st.toast?.text).toContain('Titik path ditambahkan @ 0.25s');

    // Adding again at the same time just selects the existing point (no new key, no history).
    const past2 = st.past.length;
    useEditor.getState().addMotionPathPoint('el1', 0.25);
    expect(useEditor.getState().doc.tracks.find((t) => t.id === 't-tx')!.keyframes).toHaveLength(4);
    expect(useEditor.getState().past.length).toBe(past2);
  });

  it('removeMotionPathPoint removes tx & ty keys at the time and cleans empty tracks', () => {
    seedMotionPath();
    const pastBefore = useEditor.getState().past.length;
    useEditor.getState().removeMotionPathPoint('el1', 0.5);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1);
    const tx = st.doc.tracks.find((t) => t.id === 't-tx')!;
    const ty = st.doc.tracks.find((t) => t.id === 't-ty')!;
    expect(tx.keyframes.map((k) => k.time)).toEqual([0, 1]);
    expect(ty.keyframes.map((k) => k.time)).toEqual([0, 1]);
    expect(st.toast?.kind).toBe('info');
    expect(st.toast?.text).toContain('Titik path dihapus @ 0.50s');
    const ev = evaluateElement(st.doc.elements[0], st.doc.tracks, 0.5, st.doc.duration, st.doc.loop);
    expect(ev.transform.tx).toBeCloseTo(100, 5);
    expect(ev.transform.ty).toBeCloseTo(50, 5);

    // Remove all remaining points: both translate tracks are pruned.
    useEditor.getState().removeMotionPathPoint('el1', 0);
    useEditor.getState().removeMotionPathPoint('el1', 1);
    expect(useEditor.getState().doc.tracks.filter((t) => t.property === 'tx' || t.property === 'ty')).toHaveLength(0);
  });

  it('exports edited motion path as valid RONA SMIL', () => {
    seedMotionPath();
    useEditor.getState().setMotionPathPoint('el1', 0.5, 140, 80, true);
    const st = useEditor.getState();
    const svg = compileToSvg(st.doc);
    expect(svg).toContain('animateTransform');
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
    const values = [...svg.matchAll(/values="([^"]+)"/g)].map((m) => m[1]);
    expect(values.some((v) => v.includes('140'))).toBe(true);
    expect(values.some((v) => v.includes('80'))).toBe(true);
  });
});
