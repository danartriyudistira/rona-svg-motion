import { beforeEach, describe, expect, it } from 'vitest';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import { importSvgText } from '../src/svg/import';
import { evaluateElement } from '../src/animation/evaluate';
import { ANIMATOR_PRESETS } from '../src/animation/animatorPresets';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createBlankDocument, createElement, findTrack, gradientIdFromPaint } from '../src/model/document';
import { GRADIENT_PRESET_LIST } from '../src/ui/colors';
import type { ShapeElement } from '../src/model/types';

function reset() {
  useEditor.setState({
    projectName: 'Test',
    doc: createBlankDocument(400, 300, 2),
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

function addRect(id = 'r1'): ShapeElement {
  const el = createElement('rect', 200, 150, {
    id,
    attrs: { x: 150, y: 110, width: 100, height: 80, rx: 0, ry: 0 },
    fill: '#80ffd2',
  });
  useEditor.setState((s) => ({ doc: { ...s.doc, elements: [...s.doc.elements, el] }, selection: [id] }));
  return el;
}

describe('gradient fill / stroke', () => {
  beforeEach(reset);

  it('applies a gradient preset to the selection and exports RONA-compatible defs', () => {
    addRect();
    const id = useEditor.getState().applyGradientToSelection('fill', GRADIENT_PRESET_LIST[2]); // Sunset
    expect(id).toBeTruthy();
    const st = useEditor.getState();
    const el = st.doc.elements[0];
    expect(gradientIdFromPaint(el.fill)).toBe(id);
    const grad = st.doc.gradients.find((g) => g.id === id)!;
    expect(grad.stops).toHaveLength(3);
    expect(grad.name).toBe('Sunset');
    const svg = compileToSvg(st.doc);
    expect(svg).toContain('<defs>');
    expect(svg).toContain(`<linearGradient id="${id}"`);
    expect(svg).toContain('<stop offset="0" stop-color="#ffd866" stop-opacity="1" />');
    expect(svg).toContain(`fill="url(#${id})"`);
    expect(svg).toContain('</defs>');
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(validation.ok).toBe(true);
  });

  it('supports radial gradients and live stop edits', () => {
    addRect();
    const id = useEditor.getState().applyGradientToSelection('fill', GRADIENT_PRESET_LIST[1])!; // Aqua Glow radial
    let grad = useEditor.getState().doc.gradients.find((g) => g.id === id)!;
    expect(grad.type).toBe('radial');
    useEditor.getState().updateGradient(id, { cx: 0.3, cy: 0.4, r: 0.7 });
    const firstStop = grad.stops[0];
    useEditor.getState().updateGradientStop(id, firstStop.id, { color: '#ffffff', opacity: 0.5, offset: 0.2 });
    grad = useEditor.getState().doc.gradients.find((g) => g.id === id)!;
    expect(grad.cx).toBe(0.3);
    expect(grad.r).toBe(0.7);
    const edited = grad.stops.find((s) => s.id === firstStop.id)!;
    expect(edited.color).toBe('#ffffff');
    expect(edited.opacity).toBe(0.5);
    expect(edited.offset).toBe(0.2);
    const svg = compileToSvg(useEditor.getState().doc);
    expect(svg).toContain('<radialGradient');
    expect(svg).toContain('cx="0.3" cy="0.4" r="0.7"');
  });

  it('adds and removes stops while keeping at least two', () => {
    addRect();
    const id = useEditor.getState().applyGradientToSelection('fill', GRADIENT_PRESET_LIST[3])!; // Ocean 2 stops
    useEditor.getState().addGradientStop(id);
    let grad = useEditor.getState().doc.gradients.find((g) => g.id === id)!;
    expect(grad.stops).toHaveLength(3);
    for (const s of [...grad.stops]) {
      if (useEditor.getState().doc.gradients.find((g) => g.id === id)!.stops.length > 2) {
        useEditor.getState().removeGradientStop(id, s.id);
      }
    }
    grad = useEditor.getState().doc.gradients.find((g) => g.id === id)!;
    expect(grad.stops).toHaveLength(2);
  });

  it('removes a gradient from the selection, falls back to solid and prunes unused defs', () => {
    addRect();
    const id = useEditor.getState().applyGradientToSelection('fill', GRADIENT_PRESET_LIST[0])!;
    useEditor.getState().removeGradientFromSelection('fill');
    const st = useEditor.getState();
    expect(st.doc.elements[0].fill).toBe('#80ffd2');
    expect(st.doc.gradients.find((g) => g.id === id)).toBeUndefined();
  });

  it('supports gradient stroke too', () => {
    addRect();
    const id = useEditor.getState().applyGradientToSelection('stroke', GRADIENT_PRESET_LIST[0])!;
    const el = useEditor.getState().doc.elements[0];
    expect(gradientIdFromPaint(el.stroke)).toBe(id);
    expect(compileToSvg(useEditor.getState().doc)).toContain(`stroke="url(#${id})"`);
  });

  it('round-trips gradients through import/export', () => {
    addRect();
    const id = useEditor.getState().applyGradientToSelection('fill', GRADIENT_PRESET_LIST[2])!;
    const svg = compileToSvg(useEditor.getState().doc);
    const { doc: imported, warnings } = importSvgText(svg);
    expect(warnings).toEqual([]);
    expect(imported.gradients).toHaveLength(1);
    const g = imported.gradients[0];
    expect(g.stops).toHaveLength(3);
    expect(g.stops[0].color).toBe('#ffd866');
    expect(gradientIdFromPaint(imported.elements[0].fill)).toBe(g.id);
    expect(imported.elements[0].fill).not.toBe(`url(#${id})`); // remapped to fresh id
    const reexport = compileToSvg(imported);
    expect(reexport).toContain(`<linearGradient id="${g.id}"`);
    expect(validateSvgForRona(reexport).ok).toBe(true);
  });
});

describe('SVGator-style workflow additions', () => {
  beforeEach(reset);

  it('applies animator presets relative to the current pose (Pop In)', () => {
    const el = addRect();
    // Pre-existing rotation must be preserved by the pop-in preset.
    useEditor.getState().updateElement(el.id, { rotation: 30 });
    useEditor.getState().applyAnimatorPreset(el.id, 'pop-in');
    const st = useEditor.getState();
    const props = st.doc.tracks.map((t) => t.property).sort();
    expect(props).toEqual(['opacity', 'scaleX', 'scaleY']);
    const evMid = evaluateElement(st.doc.elements[0], st.doc.tracks, 0, 2, true);
    expect(evMid.opacity).toBe(0);
    const evEnd = evaluateElement(st.doc.elements[0], st.doc.tracks, 1, 2, true);
    expect(evEnd.opacity).toBe(1);
    expect(evEnd.transform.scaleX).toBe(1);
    expect(evEnd.transform.rotation).toBe(30);
  });

  it('presets replace existing tracks on the same property', () => {
    const el = addRect();
    useEditor.getState().applyAnimatorPreset(el.id, 'fade-in');
    useEditor.getState().applyAnimatorPreset(el.id, 'fade-out');
    const tracks = useEditor.getState().doc.tracks.filter((t) => t.elementId === el.id && t.property === 'opacity');
    expect(tracks).toHaveLength(1);
    expect(tracks[0].keyframes.at(-1)!.value).toBe(0);
  });

  it('every preset builds valid keyframes and evaluates', () => {
    const el = addRect();
    for (const preset of ANIMATOR_PRESETS) {
      useEditor.getState().applyAnimatorPreset(el.id, preset.id);
      const st = useEditor.getState();
      for (const t of st.doc.tracks.filter((tr) => tr.elementId === el.id)) {
        expect(t.keyframes.length).toBeGreaterThanOrEqual(1);
        for (const k of t.keyframes) {
          expect(k.time).toBeGreaterThanOrEqual(0);
          expect(k.time).toBeLessThanOrEqual(st.doc.duration);
          expect(Number.isFinite(Number(k.value))).toBe(true);
        }
      }
      expect(compileToSvg(st.doc)).toContain('<animate');
    }
  });

  it('animates fill-opacity, stroke-opacity, stroke width and stroke-offset with RONA-compatible attributes', () => {
    const el = addRect();
    const st0 = useEditor.getState();
    st0.addTrack(el.id, 'fillOpacity');
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(el.id, 'fillOpacity', 0.2);
    useEditor.getState().addTrack(el.id, 'strokeDashoffset');
    usePlayback.setState({ time: 2 });
    useEditor.getState().setAnimatableValue(el.id, 'strokeDashoffset', -60);
    const doc = useEditor.getState().doc;
    expect(findTrack(doc, el.id, 'fillOpacity')!.keyframes).toHaveLength(2);
    const svg = compileToSvg(doc);
    expect(svg).toContain('attributeName="fill-opacity"');
    expect(svg).toContain('attributeName="stroke-dashoffset"');
    expect(validateSvgForRona(svg).issues).toEqual([]);
  });

  it('uses the anchor point as rotate/scale pivot in evaluation and export', () => {
    const el = addRect(); // x 150..250, y 110..190
    useEditor.getState().updateElement(el.id, { anchorX: 0, anchorY: 0.5, rotation: 90 });
    const ev = evaluateElement(useEditor.getState().doc.elements[0], [], 0, 2, false);
    expect(ev.cx).toBe(150);
    expect(ev.cy).toBe(150);
    const svg = compileToSvg(useEditor.getState().doc);
    expect(svg).toContain('translate(150 150)');
    expect(svg).toContain('translate(-150 -150)');
  });

  it('swaps fill/stroke and edits all selected elements at once', () => {
    addRect('a');
    addRect('b');
    useEditor.getState().select(['a', 'b']);
    useEditor.getState().swapSelectedPaints();
    const els = useEditor.getState().doc.elements;
    expect(els[0].fill).toBe('none');
    expect(els[0].stroke).toBe('#80ffd2');
    useEditor.getState().updateSelectedElements({ fill: '#ff5a72' });
    expect(useEditor.getState().doc.elements.every((e) => e.fill === '#ff5a72')).toBe(true);
  });

  it('exports style attributes for linecaps, dashes and opacities', () => {
    const el = addRect();
    useEditor.getState().updateElement(el.id, {
      stroke: '#ffffff',
      strokeWidth: 6,
      strokeLinecap: 'square',
      strokeLinejoin: 'bevel',
      strokeDasharray: '12 8',
      strokeDashoffset: 4,
      fillOpacity: 0.5,
      strokeOpacity: 0.75,
    });
    const svg = compileToSvg(useEditor.getState().doc);
    expect(svg).toContain('stroke-linecap="square"');
    expect(svg).toContain('stroke-linejoin="bevel"');
    expect(svg).toContain('stroke-dasharray="12 8"');
    expect(svg).toContain('stroke-dashoffset="4"');
    expect(svg).toContain('fill-opacity="0.5"');
    expect(svg).toContain('stroke-opacity="0.75"');
    expect(validateSvgForRona(svg).ok).toBe(true);
  });
});
