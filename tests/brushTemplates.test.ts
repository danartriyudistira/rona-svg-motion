import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createElement } from '../src/model/document';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import {
  BUILT_IN_BRUSH_TEMPLATES,
  TEMPLATE_STORAGE_KEY,
  createDoodleBrushData,
  duplicateTemplate,
  loadCustomTemplates,
  makeTemplateFromData,
  normalizeBrushTemplate,
  parseTemplatePack,
  saveCustomTemplates,
  serializeTemplatePack,
  templateToAnimation,
  templateToPreviewData,
  type BrushTemplate,
} from '../src/modules/doodle-brush';
import type { DoodleBrushData } from '../src/modules/doodle-brush';

function reset() {
  useEditor.setState({
    projectName: 'Template Test',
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

function compileWithTemplate(template: BrushTemplate, includeAnimation = true): string {
  reset();
  const layer = useEditor.getState().addDoodleLayer();
  const sid = useEditor.getState().beginDoodleStroke(layer.id, { x: 40, y: 40 })!;
  useEditor.getState().appendDoodlePoint(layer.id, sid, { x: 90, y: 80 });
  useEditor.getState().appendDoodlePoint(layer.id, sid, { x: 140, y: 50 });
  useEditor.getState().appendDoodlePoint(layer.id, sid, { x: 190, y: 95 });
  useEditor.getState().applyBrushTemplate(layer.id, template, includeAnimation);
  return compileToSvg(useEditor.getState().doc);
}

describe('brush templates: 12 built-in presets', () => {
  it('defines 12 complete built-in templates with unique ids', () => {
    expect(BUILT_IN_BRUSH_TEMPLATES).toHaveLength(12);
    const names = BUILT_IN_BRUSH_TEMPLATES.map((t) => t.name);
    expect(names).toEqual([
      'Comic Ink',
      'Neon Comet',
      'Magic Wand',
      'Chalk Boil',
      'Liquid Slime',
      'Calligraphy Reveal',
      'Quick Sketch',
      'Party Trail',
      'Marching Stitch',
      'Dry Sumi',
      'Highlighter Pulse',
      'Rainbow Ribbon',
    ]);
    expect(new Set(BUILT_IN_BRUSH_TEMPLATES.map((t) => t.id)).size).toBe(12);
    for (const tpl of BUILT_IN_BRUSH_TEMPLATES) {
      expect(tpl.isBuiltIn).toBe(true);
      expect(tpl.tags.length).toBeGreaterThan(0);
      expect(tpl.brush.size).toBeGreaterThan(0);
      expect(tpl.motion.duration).toBeGreaterThan(0);
      expect(['ink', 'neon', 'organic', 'playful', 'sketch']).toContain(tpl.category);
    }
    const byName = Object.fromEntries(BUILT_IN_BRUSH_TEMPLATES.map((t) => [t.name, t]));
    expect(byName['Comic Ink'].brush).toMatchObject({ type: 'brush_pen', color: '#111111' });
    expect(byName['Comic Ink'].motion).toMatchObject({ type: 'wobble', boilFps: 6 });
    expect(byName['Neon Comet'].brush).toMatchObject({ type: 'pen', color: '#22e6ff', gradientEndColor: '#ff3df2' });
    expect(byName['Neon Comet'].brush.extraParams).toMatchObject({ glow: true });
    expect(byName['Neon Comet'].motion.type).toBe('comet');
    expect(byName['Magic Wand'].brush).toMatchObject({ type: 'airbrush', color: '#8f5bff', gradientEndColor: '#ffd166' });
    expect(byName['Magic Wand'].motion.type).toBe('sparkle');
    expect(byName['Chalk Boil'].brush.type).toBe('crayon');
    expect(byName['Chalk Boil'].motion).toMatchObject({ type: 'wobble', boilFps: 8 });
    expect(byName['Liquid Slime'].brush.type).toBe('solid');
    expect(byName['Liquid Slime'].motion.type).toBe('goo');
    expect(byName['Calligraphy Reveal'].brush.type).toBe('calligraphy');
    expect(byName['Calligraphy Reveal'].motion).toMatchObject({ type: 'trace', loopMode: 'once' });
    expect(byName['Quick Sketch'].brush.type).toBe('pencil');
    expect(byName['Quick Sketch'].motion).toMatchObject({ type: 'scribble', boilFps: 10 });
    expect(byName['Party Trail'].brush.type).toBe('confetti');
    expect(byName['Party Trail'].motion.type).toBe('flow');
    expect(byName['Marching Stitch'].brush.type).toBe('dots');
    expect(byName['Marching Stitch'].motion.type).toBe('dash');
    expect(byName['Dry Sumi'].brush.type).toBe('dry_ink');
    expect(byName['Dry Sumi'].motion.type).toBe('none');
    expect(byName['Highlighter Pulse'].brush).toMatchObject({ type: 'marker', opacity: 0.55 });
    expect(byName['Highlighter Pulse'].motion.type).toBe('pulse');
    expect(byName['Rainbow Ribbon'].brush.type).toBe('brush_pen');
    expect(byName['Rainbow Ribbon'].brush.extraParams).toMatchObject({ rainbow: true });
    expect(byName['Rainbow Ribbon'].motion.type).toBe('flow');
  });

  it('builds real engine preview data for every template (S-curve stroke + brush + motion)', () => {
    for (const tpl of BUILT_IN_BRUSH_TEMPLATES) {
      const data = templateToPreviewData(tpl);
      expect(data.strokes).toHaveLength(1);
      expect(data.strokes[0].points.length).toBeGreaterThan(15);
      expect(data.strokes[0].brushType).toBe(tpl.brush.type);
      expect(data.animation.motion).toBe(tpl.motion.type);
      expect(data.animation.duration).toBe(tpl.motion.duration);
      expect(data.animation.speed).toBe(tpl.motion.speed);
      expect(data.animation.intensity).toBe(tpl.motion.intensity);
      expect(data.animation.loopMode).toBe(tpl.motion.loopMode);
      if (tpl.motion.type === 'wobble' || tpl.motion.type === 'scribble') {
        expect(data.animation.boilFps).toBe(tpl.motion.boilFps);
      }
    }
  });

  it('exports every template package as valid RONA SVG with gradients/glow/boil/dash/etc', () => {
    const byName = Object.fromEntries(BUILT_IN_BRUSH_TEMPLATES.map((t) => [t.name, t]));
    for (const tpl of BUILT_IN_BRUSH_TEMPLATES) {
      const svg = compileWithTemplate(tpl, true);
      expect(validateSvgForRona(svg).issues.filter((i) => i.level === 'error')).toEqual([]);
      const dom = new DOMParser().parseFromString(svg, 'image/svg+xml');
      const ids = Array.from(dom.querySelectorAll('[id]')).map((n) => n.getAttribute('id')!);
      expect(new Set(ids).size).toBe(ids.length);
      expect(svg).toContain('data-layer-type="doodle-brush"');
      expect(svg).toContain('<defs>');
      expect(svg).toContain('<mask ');
      expect(svg).toContain('<style id=');
    }
    // Spot-check distinct template mechanisms.
    const comic = compileWithTemplate(byName['Comic Ink']);
    expect(comic).toContain('stroke-width="7.84"'); // brush_pen widthMul 1.12
    expect(comic).toContain('dur="0.5s"'); // 3 frames at 6 FPS
    expect(comic).toContain('calcMode="discrete"');

    const neon = compileWithTemplate(byName['Neon Comet']);
    expect(neon).toContain('<linearGradient id="doodle-');
    expect(neon).toContain('#22e6ff');
    expect(neon).toContain('#ff3df2');
    expect(neon).toContain('stroke="url(#doodle-');
    expect(neon).toContain('attributeName="stroke-dashoffset"');
    expect((neon.match(/<path /g) ?? []).length).toBeGreaterThan(5); // core + glow passes

    const wand = compileWithTemplate(byName['Magic Wand']);
    expect(wand).toContain('#8f5bff');
    expect(wand).toContain('#ffd166');
    expect(wand).toContain('sparkle');
    expect(wand).toContain('animateTransform attributeName="transform" type="scale"');

    const chalk = compileWithTemplate(byName['Chalk Boil']);
    expect(chalk).toContain('#f5f0e1');
    expect(chalk).toContain('dur="0.375s"'); // 3 frames at 8 FPS
    expect(chalk).toContain('stroke-dasharray="'); // crayon grain pass

    const slime = compileWithTemplate(byName['Liquid Slime']);
    expect(slime).toContain('#7cff4f');
    expect(slime).toContain('attributeName="d"');
    expect(slime).toContain('dur="3.4286s"'); // 2.4 / speed 0.7

    const calli = compileWithTemplate(byName['Calligraphy Reveal']);
    expect(calli).toContain('#111111');
    expect(calli).toContain('#d4af37');
    expect(calli).toContain('stroke-linecap="butt"');
    expect(calli).toMatch(/repeatCount="1"[^>]*keyTimes="0;0\.[0-9]+;/); // loopMode once in mask

    const sketch = compileWithTemplate(byName['Quick Sketch']);
    expect(sketch).toContain('dur="0.4s"'); // 4 frames at 10 FPS
    expect(sketch).toContain('attributeName="opacity"'); // extra scribble stroke

    const party = compileWithTemplate(byName['Party Trail']);
    for (const c of ['#ff5e7e', '#ffd15c', '#4fe6da', '#8b7cff', '#7cff7a']) expect(party).toContain(c);
    expect((party.match(/pathLength="1"/g) ?? []).length).toBeGreaterThanOrEqual(5);
    expect(party).toContain('attributeName="stroke-dashoffset"');

    const stitch = compileWithTemplate(byName['Marching Stitch']);
    expect(stitch).toContain('stroke-dasharray="0.01 ');
    expect(stitch).toContain('attributeName="stroke-dashoffset"');

    const sumi = compileWithTemplate(byName['Dry Sumi']);
    expect(sumi).not.toContain('<animate ');
    expect((sumi.match(/<path /g) ?? []).length).toBeGreaterThanOrEqual(3); // main + dry bristle passes

    const hilite = compileWithTemplate(byName['Highlighter Pulse']);
    expect(hilite).toContain('#ffe94a');
    expect(hilite).toContain('stroke-opacity="0.484"'); // 0.55 * 0.88 baseline
    expect(hilite).toContain('stroke-linecap="butt"');
    expect(hilite).toContain('attributeName="stroke-width"');
    expect(hilite).toContain('attributeName="stroke-opacity"');

    const rainbow = compileWithTemplate(byName['Rainbow Ribbon']);
    expect(rainbow).toContain('#ff4f6d');
    expect(rainbow).toContain('#ff5edb');
    expect(rainbow).toContain('attributeName="stroke-dashoffset"');
  });
});

describe('brush templates: apply to layer, custom storage, pack import/export', () => {
  beforeEach(() => {
    reset();
    try {
      localStorage.clear();
    } catch {
      /* localStorage may be unavailable */
    }
  });

  it('applies brush + motion in one click and restyles existing strokes', () => {
    const layer = useEditor.getState().addDoodleLayer();
    const sid = useEditor.getState().beginDoodleStroke(layer.id, { x: 10, y: 20 })!;
    useEditor.getState().appendDoodlePoint(layer.id, sid, { x: 40, y: 60 });
    const pastBefore = useEditor.getState().past.length;
    const comic = BUILT_IN_BRUSH_TEMPLATES.find((t) => t.name === 'Comic Ink')!;
    useEditor.getState().applyBrushTemplate(layer.id, comic, true);
    const st = useEditor.getState();
    expect(st.past.length).toBe(pastBefore + 1);
    const d = st.doc.elements[0].doodle!;
    expect(d.defaults).toMatchObject({ type: 'brush_pen', color: '#111111', width: 7, opacity: 1 });
    expect(d.strokes[0]).toMatchObject({ brushType: 'brush_pen', color: '#111111', width: 7 });
    expect(d.animation).toMatchObject({ motion: 'wobble', enabled: true, boilFps: 6, intensity: 0.85 });
    expect(st.toast?.kind).toBe('success');
    expect(st.toast?.text).toContain('Comic Ink');
    expect(st.toast?.text).toContain('wobble');
    // Undo restores previous pen stroke + motion.
    useEditor.getState().undo();
    const prev = useEditor.getState().doc.elements[0].doodle!;
    expect(prev.strokes[0].brushType).toBe('pen');
    expect(prev.animation.motion).toBe('none');
  });

  it('Include Animation OFF applies brush style only and keeps the current motion', () => {
    const layer = useEditor.getState().addDoodleLayer();
    useEditor.getState().setDoodleAnimation(layer.id, { motion: 'sparkle', duration: 2.2, intensity: 1.4 });
    const slime = BUILT_IN_BRUSH_TEMPLATES.find((t) => t.name === 'Liquid Slime')!;
    useEditor.getState().applyBrushTemplate(layer.id, slime, false);
    const d = useEditor.getState().doc.elements[0].doodle!;
    expect(d.defaults).toMatchObject({ type: 'solid', color: '#7cff4f', width: 16 });
    expect(d.animation.motion).toBe('sparkle');
    expect(d.animation.duration).toBe(2.2);
    expect(d.animation.intensity).toBe(1.4);
    // New strokes use template brush defaults.
    const sid = useEditor.getState().beginDoodleStroke(layer.id, { x: 5, y: 6 })!;
    expect(useEditor.getState().doc.elements[0].doodle!.strokes[0]).toMatchObject({
      id: sid,
      brushType: 'solid',
      color: '#7cff4f',
      width: 16,
    });
  });

  it('template.motion.applyMotion=false keeps motion even when Include Animation is ON', () => {
    const layer = useEditor.getState().addDoodleLayer();
    useEditor.getState().setDoodleAnimation(layer.id, { motion: 'pulse' });
    const tpl = normalizeBrushTemplate({ ...BUILT_IN_BRUSH_TEMPLATES[0], motion: { ...BUILT_IN_BRUSH_TEMPLATES[0].motion, applyMotion: false } }, { builtIn: true })!;
    useEditor.getState().applyBrushTemplate(layer.id, tpl, true);
    const d = useEditor.getState().doc.elements[0].doodle!;
    expect(d.defaults.type).toBe('brush_pen');
    expect(d.animation.motion).toBe('pulse');
  });

  it('saves current brush + motion as a custom template and round-trips via localStorage', () => {
    const layer = useEditor.getState().addDoodleLayer();
    const neon = BUILT_IN_BRUSH_TEMPLATES.find((t) => t.name === 'Neon Comet')!;
    useEditor.getState().applyBrushTemplate(layer.id, neon, true);
    const data = useEditor.getState().doc.elements[0].doodle!;
    const custom = makeTemplateFromData('My Neon', data);
    expect(custom.isBuiltIn).toBe(false);
    expect(custom.category).toBe('custom');
    expect(custom.name).toBe('My Neon');
    expect(custom.brush.type).toBe('pen');
    expect(custom.brush.gradientEndColor).toBe('#ff3df2');
    expect(custom.motion.type).toBe('comet');
    expect(custom.motion.speed).toBe(neon.motion.speed);
    expect(custom.motion.intensity).toBe(neon.motion.intensity);
    expect(saveCustomTemplates([custom])).toBe(true);
    expect(localStorage.getItem(TEMPLATE_STORAGE_KEY)).toContain('My Neon');
    const loaded = loadCustomTemplates();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe('My Neon');
    expect(loaded[0].brush).toEqual(custom.brush);
    expect(loaded[0].motion).toEqual(custom.motion);
  });

  it('exports/imports template pack JSON and duplicates templates as custom', () => {
    const custom = makeTemplateFromData('Pack Brush', createDoodleBrushData({
      defaults: { type: 'crayon', color: '#f5f0e1', width: 9, opacity: 0.9 },
      animation: { motion: 'wobble', duration: 1.2, boilFps: 8, intensity: 0.9 },
    }));
    const pack = serializeTemplatePack([custom]);
    const parsed = JSON.parse(pack);
    expect(parsed.format).toBe('rona-doodle-brush-templates');
    expect(parsed.templates).toHaveLength(1);
    expect(parsed.templates[0].isBuiltIn).toBe(false);
    const imported = parseTemplatePack(pack);
    expect(imported).toHaveLength(1);
    expect(imported[0].name).toBe('Pack Brush');
    expect(imported[0].brush.type).toBe('crayon');
    expect(imported[0].motion.type).toBe('wobble');
    expect(imported[0].motion.boilFps).toBe(8);
    expect(imported[0].category).toBe('custom');
    expect(() => parseTemplatePack('{"foo":1}')).toThrow();
    expect(() => parseTemplatePack('not json')).toThrow();

    const dup = duplicateTemplate(BUILT_IN_BRUSH_TEMPLATES[1]);
    expect(dup.id).not.toBe(BUILT_IN_BRUSH_TEMPLATES[1].id);
    expect(dup.name).toBe('Neon Comet Copy');
    expect(dup.isBuiltIn).toBe(false);
    expect(dup.category).toBe('custom');
    expect(dup.brush).toEqual(BUILT_IN_BRUSH_TEMPLATES[1].brush);
    expect(dup.motion).toEqual(BUILT_IN_BRUSH_TEMPLATES[1].motion);
  });

  it('templateToAnimation maps speed/intensity/boilFps/loopMode into layer animation', () => {
    const calli = BUILT_IN_BRUSH_TEMPLATES.find((t) => t.name === 'Calligraphy Reveal')!;
    const anim = templateToAnimation(calli);
    expect(anim).toMatchObject({ motion: 'trace', enabled: true, loopMode: 'once', duration: 2 });
    expect(anim.speed).toBe(1);
    expect(anim.intensity).toBe(1);
    const comic = templateToAnimation(BUILT_IN_BRUSH_TEMPLATES[0]);
    expect(comic.boilFps).toBe(6);
    expect(comic.intensity).toBe(0.85);
  });
});
