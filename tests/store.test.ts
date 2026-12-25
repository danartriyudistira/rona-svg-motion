import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createBlankDocument, createElement, findTrack } from '../src/model/document';
import { compileToSvg } from '../src/svg/compile';

function reset() {
  useEditor.setState({
    projectName: 'Test',
    doc: createBlankDocument(400, 300, 2),
    selection: [],
    selectedTrackId: null,
    selectedKeyframeId: null,
    tool: 'select',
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

function addRect(id = 'r1', cx = 200, cy = 150) {
  const el = createElement('rect', cx, cy, { id, attrs: { x: cx - 50, y: cy - 40, width: 100, height: 80, rx: 0, ry: 0 } });
  const store = useEditor.getState();
  useEditor.setState({ doc: { ...store.doc, elements: [...store.doc.elements, el] }, selection: [id] });
  return el;
}

describe('auto-key edits', () => {
  beforeEach(reset);

  it('edits base values when auto-key is off and there is no track', () => {
    const el = addRect();
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 30);
    const st = useEditor.getState();
    expect(findTrack(st.doc, el.id, 'tx')).toBeUndefined();
    expect(st.doc.elements[0].tx).toBe(30);
  });

  it('starts a new track with keys at 0s and the playhead when auto-key is on', () => {
    const el = addRect();
    useEditor.getState().toggleAutoKey();
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 50);
    const track = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    expect(track).toBeDefined();
    expect(track.keyframes.map((k) => [k.time, k.value])).toEqual([
      [0, 0],
      [1, 50],
    ]);
  });

  it('creates a single key at time 0 when the playhead is at the start', () => {
    const el = addRect();
    useEditor.getState().toggleAutoKey();
    useEditor.getState().setAnimatableValue(el.id, 'opacity', 0.5);
    const track = findTrack(useEditor.getState().doc, el.id, 'opacity')!;
    expect(track.keyframes).toHaveLength(1);
    expect(track.keyframes[0].value).toBe(0.5);
  });

  it('updates an existing keyframe at the playhead instead of duplicating it', () => {
    const el = addRect();
    useEditor.getState().toggleAutoKey();
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 50);
    useEditor.getState().setAnimatableValue(el.id, 'tx', 80);
    let track = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    expect(track.keyframes.map((k) => k.value)).toEqual([0, 80]);
    expect(track.keyframes).toHaveLength(2);
    expect(useEditor.getState().past.length).toBe(0);
  });

  it('inserts a keyframe when editing an animated property at a new time', () => {
    const el = addRect();
    useEditor.getState().toggleAutoKey();
    usePlayback.setState({ time: 2 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 100);
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 50);
    const track = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    expect(track.keyframes.map((k) => [k.time, k.value])).toEqual([
      [0, 0],
      [1, 50],
      [2, 100],
    ]);
  });

  it('always edits the track at the playhead when a track exists, even with auto-key off', () => {
    const el = addRect();
    useEditor.getState().addTrack(el.id, 'opacity');
    // SVGator workflow: the first keyframe lands at the playhead (here 0s).
    const initial = findTrack(useEditor.getState().doc, el.id, 'opacity')!;
    expect(initial.keyframes).toHaveLength(1);
    expect(initial.keyframes[0].time).toBe(0);
    usePlayback.setState({ time: 0.5 });
    useEditor.getState().setAnimatableValue(el.id, 'opacity', 0.4);
    const track = findTrack(useEditor.getState().doc, el.id, 'opacity')!;
    expect(track.keyframes).toHaveLength(2);
    const mid = track.keyframes.find((k) => k.time === 0.5)!;
    expect(mid.value).toBe(0.4);
  });

  it('places the first keyframe of a new animator at the current playhead', () => {
    const el = addRect();
    usePlayback.setState({ time: 1.25 });
    useEditor.getState().addTrack(el.id, 'tx');
    const track = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    expect(track.keyframes).toHaveLength(1);
    expect(track.keyframes[0].time).toBe(1.25);
    expect(track.keyframes[0].value).toBe(0);
    usePlayback.setState({ time: 2 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 60);
    const next = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    expect(next.keyframes.map((k) => [k.time, k.value])).toEqual([
      [1.25, 0],
      [2, 60],
    ]);
  });
});

describe('track, keyframe and clipboard actions', () => {
  beforeEach(reset);

  it('toggles track enablement and reflects it in export', () => {
    const el = addRect();
    useEditor.getState().toggleAutoKey();
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(el.id, 'tx', 50);
    const track = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    useEditor.getState().toggleTrackEnabled(track.id);
    expect(findTrack(useEditor.getState().doc, el.id, 'tx')!.enabled).toBe(false);
    expect(compileToSvg(useEditor.getState().doc)).not.toContain('animateTransform');
    useEditor.getState().toggleTrackEnabled(track.id);
    expect(compileToSvg(useEditor.getState().doc)).toContain('animateTransform');
  });

  it('duplicates a keyframe at the playhead when free', () => {
    const el = addRect();
    useEditor.getState().addTrack(el.id, 'tx');
    const track = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    const first = track.keyframes[0];
    usePlayback.setState({ time: 1 });
    useEditor.getState().duplicateKeyframe(track.id, first.id);
    const after = findTrack(useEditor.getState().doc, el.id, 'tx')!;
    expect(after.keyframes.map((k) => k.time)).toEqual([0, 1]);
    expect(after.keyframes[1].value).toBe(first.value);
  });

  it('copies, pastes and cuts elements with remapped tracks', () => {
    const el = addRect();
    useEditor.getState().addTrack(el.id, 'tx');
    useEditor.getState().copySelection();
    useEditor.getState().pasteClipboard();
    const st = useEditor.getState();
    expect(st.doc.elements).toHaveLength(2);
    expect(st.doc.tracks).toHaveLength(2);
    const copy = st.doc.elements[1];
    expect(copy.id).not.toBe(el.id);
    expect(copy.tx).toBe(el.tx + 16);
    expect(st.doc.tracks[1].elementId).toBe(copy.id);
    expect(st.selection).toEqual([copy.id]);
    useEditor.getState().cutSelection();
    expect(useEditor.getState().doc.elements).toHaveLength(1);
    expect(useEditor.getState().doc.tracks).toHaveLength(1);
    useEditor.getState().pasteClipboard();
    expect(useEditor.getState().doc.elements).toHaveLength(2);
  });

  it('adds keyframes on all tracks of an element at the playhead with K helper', () => {
    const el = addRect();
    useEditor.getState().addTrack(el.id, 'tx');
    useEditor.getState().addTrack(el.id, 'opacity');
    usePlayback.setState({ time: 1 });
    const added = useEditor.getState().addKeyframeAtPlayheadForElement(el.id);
    expect(added).toBe(2);
    expect(useEditor.getState().addKeyframeAtPlayheadForElement(el.id)).toBe(0);
  });
});

describe('vector and alignment actions', () => {
  beforeEach(reset);

  it('converts shapes to paths and drops incompatible geometry tracks', () => {
    const el = addRect();
    useEditor.getState().addTrack(el.id, 'x');
    useEditor.getState().addTrack(el.id, 'tx');
    useEditor.getState().convertSelectedToPath();
    const st = useEditor.getState();
    const converted = st.doc.elements[0];
    expect(converted.type).toBe('path');
    expect(String(converted.attrs.d)).toContain('M 150 110');
    expect(st.doc.tracks.map((t) => t.property)).toEqual(['tx']);
  });

  it('aligns elements by their layout box', () => {
    addRect('a', 100, 100);
    addRect('b', 300, 200);
    useEditor.getState().select(['a', 'b']);
    useEditor.getState().alignSelection('left');
    const st = useEditor.getState();
    const a = st.doc.elements.find((e) => e.id === 'a')!;
    const b = st.doc.elements.find((e) => e.id === 'b')!;
    // base x: a=50, b=250; align left moves b by -200 via tx
    expect(a.tx).toBe(0);
    expect(b.tx).toBe(-200);
    useEditor.getState().alignSelection('top');
    expect(useEditor.getState().doc.elements.find((e) => e.id === 'b')!.ty).toBe(-100);
  });

  it('distributes three elements evenly on X', () => {
    addRect('a', 60, 100);
    addRect('b', 120, 100);
    addRect('c', 360, 100);
    useEditor.getState().select(['a', 'b', 'c']);
    useEditor.getState().distributeSelection('h');
    const st = useEditor.getState();
    const centers = st.doc.elements.map((e) => e.attrs.x as number + (e.attrs.width as number) / 2 + e.tx);
    // centers: 60, 120, 360 -> distributed evenly between 60 and 360 => 60, 210, 360
    expect(centers[0]).toBeCloseTo(60);
    expect(centers[1]).toBeCloseTo(210);
    expect(centers[2]).toBeCloseTo(360);
  });

  it('enters node edit mode and deletes a selected node', () => {
    const path = createElement('path', 100, 100, { id: 'p1', attrs: { d: 'M 0 0 L 50 0 L 100 0 L 100 50' } });
    useEditor.setState({ doc: { ...useEditor.getState().doc, elements: [path] }, selection: ['p1'] });
    useEditor.getState().startNodeEdit('p1');
    expect(useEditor.getState().nodeEditId).toBe('p1');
    useEditor.getState().selectNode(1);
    useEditor.getState().deleteSelectedNode();
    const d = String(useEditor.getState().doc.elements[0].attrs.d);
    expect(d.split('L').length - 1).toBe(2);
    expect(useEditor.getState().selectedNodeIndex).toBe(1);
  });

  it('refuses node editing on shapes without path data and reports a toast', () => {
    const el = addRect();
    useEditor.getState().startNodeEdit(el.id);
    expect(useEditor.getState().nodeEditId).toBeNull();
    expect(useEditor.getState().toast?.kind).toBe('info');
  });

  it('edits path nodes through auto-key when a d track exists', () => {
    const path = createElement('path', 100, 100, { id: 'p2', attrs: { d: 'M 0 0 L 50 0 L 100 0' } });
    useEditor.getState().toggleAutoKey();
    usePlayback.setState({ time: 1 });
    useEditor.setState({ doc: { ...useEditor.getState().doc, elements: [path] }, selection: ['p2'] });
    // With auto-key on, editing d starts a track
    useEditor.getState().setAnimatableValue('p2', 'd', 'M 0 0 L 50 10 L 100 0');
    const track = findTrack(useEditor.getState().doc, 'p2', 'd')!;
    expect(track.keyframes.map((k) => k.time)).toEqual([0, 1]);
    expect(track.keyframes[1].value).toBe('M 0 0 L 50 10 L 100 0');
  });
});
