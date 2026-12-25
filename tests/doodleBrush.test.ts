import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createElement, normalizeGradient, sanitizeProject } from '../src/model/document';
import { compileToSvg } from '../src/svg/compile';
import { importSvgText } from '../src/svg/import';
import { validateSvgForRona } from '../src/svg/validate';
import { createProject } from '../src/model/document';
import type { MotionDocument, ShapeElement } from '../src/model/types';
import {
  allocateDoodlePrefix,
  createDoodleBrushData,
  doodleRevealSpans,
  normalizeDoodleBrushData,
  parseDoodleMetadata,
  serializeDoodleMetadata,
  strokeRevealProgress,
  strokeToPathD,
  doodleDashConfig,
  DOODLE_MOTIONS,
  SCRIBBLE_FPS,
  WOBBLE_FPS,
  buildStrokeMotionPreview,
  doodleMotionCycleSeconds,
  sparkleSeeds,
  pulseFactors,
} from '../src/modules/doodle-brush';
import type { DoodleMotion, DoodleStroke } from '../src/modules/doodle-brush';

function reset() {
  useEditor.setState({
    projectName: 'Doodle Test',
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
    doodleMode: 'brush',
    nodeEditId: null,
    selectedNodeIndex: null,
    clipboard: null,
    toast: null,
    past: [],
    future: [],
  } as never);
  usePlayback.setState({ time: 0, playing: false });
}

function makeDoodleElement(id = 'el-doodle'): ShapeElement {
  const el = createElement('doodle-brush', 0, 0, {
    id,
    name: 'Doodle Brush 1',
    type: 'doodle-brush',
    attrs: { x: 0, y: 0, width: 400, height: 300 },
    fill: 'none',
    stroke: 'none',
    strokeWidth: 0,
    blendMode: 'multiply',
    doodle: createDoodleBrushData({
      strokes: [
        {
          id: 's1',
          points: [
            { x: 20, y: 30 },
            { x: 60, y: 50 },
            { x: 100, y: 40 },
          ],
          color: '#ff6600',
          width: 8,
          opacity: 0.9,
        },
        {
          id: 's2',
          points: [
            { x: 120, y: 80 },
            { x: 160, y: 120 },
          ],
          color: '#3399ff',
          width: 4,
          opacity: 1,
        },
      ],
      animation: { motion: 'trace', enabled: true, duration: 1.2 },
    }),
  });
  el.tx = 15;
  el.ty = -5;
  el.rotation = 12;
  el.opacity = 0.8;
  return el;
}

describe('doodle-brush module', () => {
  it('normalizes raw stroke data and keeps all points', () => {
    const data = normalizeDoodleBrushData({
      strokes: [
        { id: 'a', points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], color: '#fff', width: 5, opacity: 0.5 },
        { id: 'a', points: [{ x: 5, y: 6 }], color: 'bad', width: -2 },
        { id: 'empty', points: [] },
      ],
      animation: { enabled: true, duration: 999 },
      defaults: { color: '#123456', width: 10, opacity: 2 },
    });
    expect(data.strokes).toHaveLength(2);
    expect(data.strokes[0].points).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
    expect(data.strokes[1].id).toBe('a-2');
    expect(data.strokes[1].points).toEqual([{ x: 5, y: 6 }]);
    expect(data.animation).toMatchObject({ enabled: true, motion: 'trace', duration: 120 });
    expect(data.defaults).toMatchObject({ color: '#123456', width: 10, opacity: 1, type: 'pen' });
  });

  it('builds smooth SVG path data and serializes metadata round-trip', () => {
    const data = createDoodleBrushData({
      strokes: [
        {
          id: 's1',
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 20 },
            { x: 30, y: 5 },
          ],
          color: '#ff00aa',
          width: 6,
          opacity: 1,
        },
        { id: 'dot', points: [{ x: 4, y: 5 }], color: '#fff', width: 3, opacity: 1 },
      ],
      animation: { motion: 'trace', enabled: true, duration: 1.5 },
    });
    const d = strokeToPathD(data.strokes[0]);
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d).toContain('C ');
    expect(strokeToPathD(data.strokes[1])).toContain('M 4 5');
    const meta = serializeDoodleMetadata(data);
    const parsed = parseDoodleMetadata(meta);
    expect(parsed).not.toBeNull();
    expect(parsed!.strokes).toEqual(data.strokes);
    expect(parsed!.animation).toEqual(data.animation);
    expect(parseDoodleMetadata('{not-json')).toBeNull();
  });

  it('hidden dash offset sits strictly inside a gap wider than path + round cap (no stray dots)', () => {
    for (const stroke of [
      { id: 'short', points: [{ x: 0, y: 0 }, { x: 0.2, y: 0 }], color: '#fff', width: 12, opacity: 1 },
      { id: 'long', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], color: '#fff', width: 4, opacity: 1 },
    ]) {
      const cfg = doodleDashConfig(stroke);
      const [dash, gap] = cfg.dasharray.split(' ').map(Number);
      expect(dash).toBe(1);
      const period = dash + gap;
      const startPos = cfg.hiddenOffset;
      const endPos = cfg.hiddenOffset + 1; // path normalized length 1
      // Whole hidden path must lie inside the gap (dash region is [0, 1]).
      expect(startPos).toBeGreaterThan(1);
      expect(endPos).toBeLessThan(period);
      // Safety margin beyond the round-cap boundary on both sides.
      const len = Math.max(Math.abs(stroke.points[stroke.points.length - 1].x - stroke.points[0].x), 0.5);
      const capRadius = stroke.width / 2 / len;
      expect(startPos - 1).toBeGreaterThan(capRadius);
      expect(period - endPos).toBeGreaterThan(capRadius);
      expect(cfg.startOffset).toBe(1);
    }
  });

  it('computes sequential reveal spans/progress', () => {
    const spans = doodleRevealSpans(2, createDoodleBrushData({ animation: { motion: 'trace', duration: 1 } }).animation, 2);
    expect(spans).toEqual([
      { start: 0, end: 0.5 },
      { start: 0.5, end: 1 },
    ]);
    expect(strokeRevealProgress(spans[0], 0, 2, true)).toBe(0);
    expect(strokeRevealProgress(spans[0], 0.25, 2, true)).toBeCloseTo(0.5, 5);
    expect(strokeRevealProgress(spans[1], 0.75, 2, true)).toBeCloseTo(0.5, 5);
    expect(strokeRevealProgress(spans[1], 1.8, 2, true)).toBe(1);
  });
});

describe('doodle-brush export / import / project round-trip', () => {
  it('exports <defs>, unique <mask>, <style>, <metadata> and SMIL animation', () => {
    const el1 = makeDoodleElement('el1');
    const el2 = makeDoodleElement('el2');
    el2.doodle = { ...createDoodleBrushData({ strokes: [el1.doodle!.strokes[0]] }), animation: createDoodleBrushData({ animation: { motion: 'none', duration: 1 } }).animation };
    const doc: MotionDocument = {
      width: 400,
      height: 300,
      duration: 2,
      loop: true,
      background: 'transparent',
      elements: [el1, el2],
      tracks: [],
      gradients: [
        normalizeGradient({ id: 'doodle-el1-mask', name: 'Collision', stops: [{ id: 'g1', offset: 0, color: '#000', opacity: 1 }, { id: 'g2', offset: 1, color: '#fff', opacity: 1 }] }),
      ],
      clipPaths: [],
    };
    const svg = compileToSvg(doc);
    expect(svg).toContain('<defs>');
    expect(svg).toContain('data-layer-type="doodle-brush"');
    expect(svg).toContain('data-el-id="el1"');
    expect(svg).toContain('data-el-id="el2"');
    expect(svg).toMatch(/<mask id="doodle-el1-\d+-mask"/);
    expect(svg).toContain('<style id="doodle-el1-2-style">');
    expect(svg).toContain('mix-blend-mode:multiply');
    expect(svg).toContain('opacity="0.8"');
    expect(svg).toContain('animate attributeName="stroke-dashoffset"');
    expect(svg).toContain('repeatCount="indefinite"');
    // Draw-on reveal uses a gap-safe dash pattern so not-yet-started strokes
    // never leak round-cap dots at their start points.
    expect(svg).not.toContain('stroke-dasharray="1 1"');
    const maskPaths = [...svg.matchAll(/<path [^>]*stroke-dasharray="([^"]+)" stroke-dashoffset="([^"]+)"/g)];
    expect(maskPaths.length).toBe(2);
    for (const m of maskPaths) {
      const [dash, gap] = m[1].split(' ').map(Number);
      const hidden = Number(m[2]);
      expect(dash).toBe(1);
      expect(gap).toBeGreaterThan(1);
      expect(hidden).toBeGreaterThan(1);
      expect(hidden + 1).toBeLessThan(dash + gap);
    }
    const anims = [...svg.matchAll(/<animate attributeName="stroke-dashoffset"[^>]*keyTimes="([^"]+)" values="([^"]+)"/g)];
    expect(anims.length).toBe(2);
    for (const m of anims) {
      const keyTimes = m[1].split(';').map(Number);
      const values = m[2].split(';').map(Number);
      expect(keyTimes.length).toBe(values.length);
      expect(values[0]).toBeGreaterThan(1); // starts hidden inside gap
      expect(values[values.length - 1]).toBe(0); // finishes fully drawn
      for (let i = 1; i < keyTimes.length; i += 1) expect(keyTimes[i]).toBeGreaterThan(keyTimes[i - 1]);
    }
    expect(svg).toContain('data-format="doodle-brush-v1"');
    expect(svg).toContain('"x":20');
    expect(svg).toContain('"y":30');
    // Every XML id is unique (no collision between gradient, mask, metadata, style, layer).
    const dom = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const ids = Array.from(dom.querySelectorAll('[id]')).map((n) => n.getAttribute('id')!);
    expect(ids.length).toBeGreaterThanOrEqual(7);
    expect(new Set(ids).size).toBe(ids.length);
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('round-trips raw strokes through SVG export → import', () => {
    const el = makeDoodleElement('el-doodle');
    const doc: MotionDocument = {
      width: 400,
      height: 300,
      duration: 2,
      loop: true,
      background: 'transparent',
      elements: [el],
      tracks: [],
      gradients: [],
      clipPaths: [],
    };
    const svg = compileToSvg(doc);
    const { doc: imported } = importSvgText(svg);
    const importedEl = imported.elements.find((e) => e.type === 'doodle-brush');
    expect(importedEl).toBeTruthy();
    expect(importedEl!.doodle?.strokes).toEqual(el.doodle!.strokes);
    expect(importedEl!.doodle?.animation).toEqual(el.doodle!.animation);
    expect(importedEl!.blendMode).toBe('multiply');
    expect(importedEl!.opacity).toBeCloseTo(0.8, 5);
    // The composed layer transform (translate + rotate) is preserved as a base matrix.
    expect(importedEl!.matrix).toBeDefined();
    expect(importedEl!.matrix!.some((n, i) => Math.abs(n - [1, 0, 0, 1, 0, 0][i]) > 1e-4)).toBe(true);
    // Exported SMIL duration is detected on import.
    expect(imported.duration).toBeCloseTo(2, 3);
    // No stray stroke paths imported as regular vector elements besides the doodle layer.
    expect(imported.elements).toHaveLength(1);
  });

  it('sanitizeProject preserves raw doodle strokes, animation, defaults and blendMode', () => {
    const el = makeDoodleElement('el-doodle');
    const project = createProject(
      {
        width: 400,
        height: 300,
        duration: 2,
        loop: true,
        background: 'transparent',
        elements: [el],
        tracks: [],
        gradients: [],
        clipPaths: [],
      },
      'Doodle Project',
    );
    const rawJson = JSON.parse(JSON.stringify(project));
    const clean = sanitizeProject(rawJson);
    const sel = clean.document.elements[0];
    expect(sel.type).toBe('doodle-brush');
    expect(sel.blendMode).toBe('multiply');
    expect(sel.doodle?.strokes).toEqual(el.doodle!.strokes);
    expect(sel.doodle?.animation).toEqual(el.doodle!.animation);
    expect(sel.doodle?.defaults).toEqual(el.doodle!.defaults);
    // Draft elements without doodle data are normalized to empty doodle data.
    const legacy = sanitizeProject({
      ...rawJson,
      document: {
        ...rawJson.document,
        elements: [{ ...rawJson.document.elements[0], doodle: undefined }],
      },
    });
    expect(legacy.document.elements[0].doodle?.strokes).toEqual([]);
  });

  it('allocates collision-free prefixes', () => {
    const used = new Set(['doodle-el1-mask']);
    const p1 = allocateDoodlePrefix('el1', used);
    expect(p1).toBe('doodle-el1-2');
    expect(used.has('doodle-el1-2-mask')).toBe(true);
    const p2 = allocateDoodlePrefix('el1', used);
    expect(p2).not.toBe(p1);
  });
});

describe('doodle-brush 9 motions + None', () => {
  const waveStroke: DoodleStroke = {
    id: 'wave',
    points: Array.from({ length: 10 }, (_, i) => ({ x: 10 + i * 12, y: 40 + Math.sin(i * 0.8) * 14 })),
    color: '#ff8844',
    width: 8,
    opacity: 0.9,
  };

  function buildMotionSvg(motion: DoodleMotion, duration = 1.2): string {
    const data = createDoodleBrushData({
      strokes: [waveStroke, { ...waveStroke, id: 'wave2', points: waveStroke.points.slice(0, 4) }],
      animation: { motion, duration },
    });
    const el = createElement('doodle-brush', 0, 0, {
      id: 'el-motion',
      type: 'doodle-brush',
      attrs: { x: 0, y: 0, width: 400, height: 300 },
      fill: 'none',
      stroke: 'none',
      strokeWidth: 0,
      doodle: data,
    });
    return compileToSvg({
      width: 400,
      height: 300,
      duration: 2,
      loop: true,
      background: 'transparent',
      elements: [el],
      tracks: [],
      gradients: [],
      clipPaths: [],
    });
  }

  it('offers None + 9 motions in the module catalog', () => {
    expect(DOODLE_MOTIONS.map((m) => m.id)).toEqual([
      'none',
      'trace',
      'flow',
      'dash',
      'comet',
      'wobble',
      'scribble',
      'goo',
      'pulse',
      'sparkle',
    ]);
    expect(DOODLE_MOTIONS).toHaveLength(10);
  });

  it('migrates legacy animation.enabled=true to Trace motion', () => {
    const legacy = normalizeDoodleBrushData({ strokes: [waveStroke], animation: { enabled: true, duration: 1.2 } });
    expect(legacy.animation.motion).toBe('trace');
    expect(legacy.animation.enabled).toBe(true);
    const off = normalizeDoodleBrushData({ strokes: [waveStroke], animation: { enabled: false } });
    expect(off.animation.motion).toBe('none');
    expect(off.animation.enabled).toBe(false);
  });

  it('exports every motion with valid RONA SMIL and its own visual mechanism', () => {
    const svgNone = buildMotionSvg('none');
    expect(svgNone).not.toContain('<animate ');
    expect(svgNone).toContain('<mask ');

    const svgTrace = buildMotionSvg('trace');
    expect(svgTrace).toContain('animate attributeName="stroke-dashoffset"');
    expect(svgTrace).toContain('pathLength="1" stroke-dasharray="1 ');

    const svgFlow = buildMotionSvg('flow');
    expect(svgFlow).toContain('stroke-dasharray="');
    expect(svgFlow).toContain('animate attributeName="stroke-dashoffset"');

    const svgDash = buildMotionSvg('dash');
    expect(svgDash).toMatch(/stroke-dasharray="\d/);
    expect(svgDash).toContain('animate attributeName="stroke-dashoffset"');

    const svgComet = buildMotionSvg('comet');
    expect(svgComet).toContain('pathLength="1"');
    expect((svgComet.match(/animate attributeName="stroke-dashoffset"/g) ?? []).length).toBe(6);

    const svgWobble = buildMotionSvg('wobble');
    expect(svgWobble).toContain('animate attributeName="d"');
    expect(svgWobble).toContain('calcMode="discrete"');
    expect(svgWobble).toContain('dur="0.4286s"');

    const svgScribble = buildMotionSvg('scribble');
    expect(svgScribble).toContain('animate attributeName="d"');
    expect(svgScribble).toContain('dur="0.3636s"');
    expect(svgScribble).toContain('animate attributeName="opacity"');
    expect(svgScribble).toContain('calcMode="discrete"');

    const svgGoo = buildMotionSvg('goo');
    expect(svgGoo).toContain('animate attributeName="d"');
    expect(svgGoo).toContain('calcMode="linear"');
    expect(svgGoo).toContain('dur="1.2s"');

    const svgPulse = buildMotionSvg('pulse');
    expect(svgPulse).toContain('animate attributeName="stroke-width"');
    expect(svgPulse).toContain('animate attributeName="stroke-opacity"');

    const svgSparkle = buildMotionSvg('sparkle');
    expect(svgSparkle).toContain('sparkle');
    expect(svgSparkle).toContain('animate attributeName="opacity"');
    expect(svgSparkle).toContain('animateTransform attributeName="transform" type="scale"');

    const all = [
      svgNone,
      svgTrace,
      svgFlow,
      svgDash,
      svgComet,
      svgWobble,
      svgScribble,
      svgGoo,
      svgPulse,
      svgSparkle,
    ];
    for (const svg of all) {
      expect(validateSvgForRona(svg).issues.filter((i) => i.level === 'error')).toEqual([]);
      const dom = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const ids = Array.from(dom.querySelectorAll('[id]')).map((n) => n.getAttribute('id')!);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('uses 7 FPS for Wobble and 11 FPS for Scribble', () => {
    expect(WOBBLE_FPS).toBeGreaterThanOrEqual(6);
    expect(WOBBLE_FPS).toBeLessThanOrEqual(8);
    expect(SCRIBBLE_FPS).toBeGreaterThanOrEqual(10);
    expect(SCRIBBLE_FPS).toBeLessThanOrEqual(12);
    expect(doodleMotionCycleSeconds('wobble', 5)).toBeCloseTo(3 / 7, 6);
    expect(doodleMotionCycleSeconds('scribble', 5)).toBeCloseTo(4 / 11, 6);
  });

  it('previews every motion with evolving layers/sparkles', () => {
    const anim = (motion: DoodleMotion) =>
      createDoodleBrushData({
        strokes: [waveStroke],
        animation: { motion, duration: 1.2 },
      }).animation;

    expect(buildStrokeMotionPreview(waveStroke, anim('none'), 0.4, true).layers).toHaveLength(1);
    expect(buildStrokeMotionPreview(waveStroke, anim('trace'), 0.4, true).layers).toHaveLength(1);

    const flow = buildStrokeMotionPreview(waveStroke, anim('flow'), 0.3, true);
    expect(flow.layers).toHaveLength(2);
    expect(flow.layers[1].dashoffset).not.toBeCloseTo(
      buildStrokeMotionPreview(waveStroke, anim('flow'), 0.6, true).layers[1].dashoffset!,
      3,
    );

    const dashA = buildStrokeMotionPreview(waveStroke, anim('dash'), 0.3, true);
    expect(dashA.layers[0].dasharray).toBeTruthy();
    expect(dashA.layers[0].dashoffset).not.toBeCloseTo(
      buildStrokeMotionPreview(waveStroke, anim('dash'), 0.6, true).layers[0].dashoffset!,
      3,
    );

    const comet = buildStrokeMotionPreview(waveStroke, anim('comet'), 0.3, true);
    expect(comet.layers).toHaveLength(4); // base + 3 tail/head layers
    expect(comet.layers[1].pathLength).toBe(1);
    expect(comet.layers[1].dashoffset).not.toBeCloseTo(
      buildStrokeMotionPreview(waveStroke, anim('comet'), 0.6, true).layers[1].dashoffset!,
      3,
    );

    const wobble0 = buildStrokeMotionPreview(waveStroke, anim('wobble'), 0, true).layers[0].d;
    const wobble1 = buildStrokeMotionPreview(waveStroke, anim('wobble'), 1 / WOBBLE_FPS + 0.001, true).layers[0].d;
    expect(wobble0).not.toBe(wobble1);

    const scr0 = buildStrokeMotionPreview(waveStroke, anim('scribble'), 0, true);
    expect(scr0.layers).toHaveLength(1);
    const scrExtra = buildStrokeMotionPreview(waveStroke, anim('scribble'), 2 / SCRIBBLE_FPS + 0.001, true);
    expect(scrExtra.layers.length).toBeGreaterThanOrEqual(2);

    const goo0 = buildStrokeMotionPreview(waveStroke, anim('goo'), 0, true).layers[0].d;
    const gooQ = buildStrokeMotionPreview(waveStroke, anim('goo'), 0.3, true).layers[0].d;
    expect(goo0).not.toBe(gooQ);

    const pulse0 = buildStrokeMotionPreview(waveStroke, anim('pulse'), 0, true).layers[0];
    const pulseQ = buildStrokeMotionPreview(waveStroke, anim('pulse'), 0.3, true).layers[0];
    expect(pulseQ.width).toBeGreaterThan(pulse0.width);
    expect(pulseFactors(0.25).width).toBeCloseTo(1.25, 5);

    const sparklePeakPhase = (() => {
      const spec = sparkleSeeds(waveStroke)[0];
      return (spec.start + spec.window / 2) / 1;
    })();
    const sp0 = buildStrokeMotionPreview(waveStroke, anim('sparkle'), 0, true);
    expect(sp0.layers).toHaveLength(1);
    expect(sp0.sparkles).toHaveLength(0);
    const spPeak = buildStrokeMotionPreview(waveStroke, anim('sparkle'), sparklePeakPhase * 1.2, true);
    expect(spPeak.sparkles.length).toBeGreaterThan(0);
    expect(spPeak.sparkles[0].opacity).toBeGreaterThan(0.5);
  });

  it('store setDoodleAnimation switches motion and keeps enabled flag in sync', () => {
    reset();
    const el = useEditor.getState().addDoodleLayer();
    useEditor.getState().setDoodleAnimation(el.id, { motion: 'comet' });
    let a = useEditor.getState().doc.elements[0].doodle!.animation;
    expect(a.motion).toBe('comet');
    expect(a.enabled).toBe(true);
    useEditor.getState().setDoodleAnimation(el.id, { motion: 'none' });
    a = useEditor.getState().doc.elements[0].doodle!.animation;
    expect(a.motion).toBe('none');
    expect(a.enabled).toBe(false);
    // Legacy toggle still maps to Trace.
    useEditor.getState().setDoodleAnimation(el.id, { enabled: true });
    a = useEditor.getState().doc.elements[0].doodle!.animation;
    expect(a.motion).toBe('trace');
    expect(a.enabled).toBe(true);
  });
});

describe('doodle-brush store actions', () => {
  beforeEach(reset);

  it('addDoodleLayer creates and selects a doodle-brush layer with toolbar mode brush', () => {
    const el = useEditor.getState().addDoodleLayer();
    const st = useEditor.getState();
    expect(el.type).toBe('doodle-brush');
    expect(st.doc.elements).toHaveLength(1);
    expect(st.selection).toEqual([el.id]);
    expect(st.doodleMode).toBe('brush');
    expect(st.doc.elements[0].doodle?.strokes).toEqual([]);
    expect(st.doc.elements[0].attrs).toEqual({ x: 0, y: 0, width: 400, height: 300 });
    expect(st.toast?.kind).toBe('success');
  });

  it('records strokes with one undo step per stroke and supports undo/remove/clear', () => {
    const el = useEditor.getState().addDoodleLayer();
    useEditor.getState().setDoodleDefaults(el.id, { color: '#ff3366', width: 12 });
    const pastBefore = useEditor.getState().past.length;
    const sid = useEditor.getState().beginDoodleStroke(el.id, { x: 10, y: 20 })!;
    expect(sid).toBeTruthy();
    useEditor.getState().appendDoodlePoint(el.id, sid, { x: 30, y: 40 });
    useEditor.getState().appendDoodlePoint(el.id, sid, { x: 50, y: 25 });
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1);
    const stroke = st.doc.elements[0].doodle!.strokes[0];
    expect(stroke.points).toHaveLength(3);
    expect(stroke.color).toBe('#ff3366');
    expect(stroke.width).toBe(12);
    expect(stroke.opacity).toBe(1);

    // Second stroke, then remove last.
    const sid2 = useEditor.getState().beginDoodleStroke(el.id, { x: 80, y: 90 })!;
    useEditor.getState().appendDoodlePoint(el.id, sid2, { x: 90, y: 95 });
    expect(useEditor.getState().doc.elements[0].doodle!.strokes).toHaveLength(2);
    useEditor.getState().removeLastDoodleStroke(el.id);
    expect(useEditor.getState().doc.elements[0].doodle!.strokes).toHaveLength(1);
    // Undo restores the removed stroke, then clear empties all.
    useEditor.getState().undo();
    expect(useEditor.getState().doc.elements[0].doodle!.strokes).toHaveLength(2);
    useEditor.getState().clearDoodleLayer(el.id);
    expect(useEditor.getState().doc.elements[0].doodle!.strokes).toEqual([]);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.elements[0].doodle!.strokes).toHaveLength(2);
    // Undo all strokes returns to empty layer.
    useEditor.getState().undo(); // undo second begin
    useEditor.getState().undo(); // undo first begin
    expect(useEditor.getState().doc.elements[0].doodle!.strokes).toEqual([]);
  });

  it('blocks drawing on locked or hidden layers and updates animation settings', () => {
    const el = useEditor.getState().addDoodleLayer();
    useEditor.getState().updateElement(el.id, { locked: true });
    expect(useEditor.getState().beginDoodleStroke(el.id, { x: 1, y: 2 })).toBeNull();
    useEditor.getState().updateElement(el.id, { locked: false, visible: false });
    expect(useEditor.getState().beginDoodleStroke(el.id, { x: 1, y: 2 })).toBeNull();
    useEditor.getState().updateElement(el.id, { visible: true });
    useEditor.getState().setDoodleAnimation(el.id, { enabled: true, duration: 2.4 }, true);
    const d = useEditor.getState().doc.elements[0].doodle!;
    expect(d.animation).toMatchObject({ enabled: true, motion: 'trace', duration: 2.4 });
    // Project save keeps the raw strokes for non-destructive reopen.
    useEditor.getState().beginDoodleStroke(el.id, { x: 5, y: 6 });
    const saved = JSON.parse(JSON.stringify(useEditor.getState().toProjectFile()));
    const loaded = sanitizeProject(saved);
    expect(loaded.document.elements[0].doodle?.strokes[0].points).toEqual([{ x: 5, y: 6 }]);
  });
});
