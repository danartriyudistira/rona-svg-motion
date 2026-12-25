import { describe, expect, it } from 'vitest';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import { createBlankDocument, createElement } from '../src/model/document';
import type { MotionDocument, Track } from '../src/model/types';

function makeDoc(): { doc: MotionDocument; tracks: Track[] } {
  const rect = createElement('rect', 200, 150, {
    id: 'rect1',
    attrs: { x: 100, y: 80, width: 120, height: 80, rx: 0, ry: 0 },
    fill: '#80ffd2',
    stroke: 'none',
    opacity: 1,
  });
  const circle = createElement('circle', 400, 150, {
    id: 'circle1',
    attrs: { cx: 400, cy: 150, r: 40 },
    fill: '#ff5a72',
    stroke: 'none',
  });
  return {
    doc: { ...createBlankDocument(640, 480, 2), elements: [rect, circle] },
    tracks: [
      {
        id: 'tr-tx',
        elementId: 'rect1',
        property: 'tx',
        keyframes: [
          { id: 'a', time: 0, value: 0, easing: 'linear' },
          { id: 'b', time: 1, value: 50, easing: [0.42, 0, 0.58, 1] },
          { id: 'c', time: 2, value: 0, easing: 'linear' },
        ],
      },
      {
        id: 'tr-op',
        elementId: 'circle1',
        property: 'opacity',
        keyframes: [
          { id: 'a', time: 0.5, value: 1, easing: 'linear' },
          { id: 'b', time: 2, value: 0.2, easing: 'linear' },
        ],
      },
    ],
  };
}

describe('compileToSvg', () => {
  it('emits RONA-compatible SMIL for transform tracks', () => {
    const { doc, tracks } = makeDoc();
    doc.tracks = tracks;
    const svg = compileToSvg(doc);

    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">');
    expect(svg).toContain('id="rect1"');
    expect(svg).toContain('<animateTransform attributeName="transform" type="translate" additive="sum"');
    expect(svg).toContain('dur="2s"');
    expect(svg).toContain('repeatCount="indefinite"');
    expect(svg).toContain('fill="freeze"');
    expect(svg).toContain('calcMode="spline"');
    expect(svg).toContain('keySplines="0 0 1 1;0.42 0 0.58 1"');
    expect(svg).toContain('values="0 0;50 0;0 0"');
    // Element with animated transform must not keep a base transform attribute.
    const rectLine = svg.split('\n').find((l) => l.includes('id="rect1"'))!;
    expect(rectLine).not.toContain('transform=');
    // Pivot translate tracks wrap the animated components.
    expect(svg).toContain('values="160 120;160 120"');
    expect(svg).toContain('values="-160 -120;-160 -120"');
  });

  it('pads keyframes that do not span the full duration', () => {
    const { doc, tracks } = makeDoc();
    doc.tracks = [tracks[1]];
    const svg = compileToSvg(doc);
    expect(svg).toContain('attributeName="opacity"');
    expect(svg).toContain('keyTimes="0;0.25;1"');
    expect(svg).toContain('values="1;1;0.2"');
  });

  it('keeps a static transform attribute for non-animated elements', () => {
    const { doc } = makeDoc();
    doc.elements[0].tx = 10;
    doc.elements[0].rotation = 30;
    doc.elements[0].scaleX = 1.5;
    const svg = compileToSvg(doc);
    expect(svg).toContain('id="rect1"');
    expect(svg).toContain('transform="translate(10 0) translate(160 120) rotate(30) scale(1.5 1) translate(-160 -120)"');
    expect(svg).not.toContain('animateTransform');
  });

  it('emits animate for path morph tracks', () => {
    const path = createElement('path', 200, 150, { id: 'path1', attrs: { d: 'M 0 0 L 10 10' } });
    const { doc } = makeDoc();
    doc.elements = [path];
    doc.tracks = [
      {
        id: 'tr-d',
        elementId: 'path1',
        property: 'd',
        keyframes: [
          { id: 'a', time: 0, value: 'M 0 0 L 10 10', easing: 'linear' },
          { id: 'b', time: 2, value: 'M 10 20 L 30 40', easing: 'linear' },
        ],
      },
    ];
    const svg = compileToSvg(doc);
    expect(svg).toContain('<animate attributeName="d"');
    expect(svg).toContain('values="M 0 0 L 10 10;M 10 20 L 30 40"');
  });

  it('passes RONA validation without issues', () => {
    const { doc, tracks } = makeDoc();
    doc.tracks = tracks;
    const result = validateSvgForRona(compileToSvg(doc));
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('escapes text content and attributes', () => {
    const text = createElement('text', 100, 100, {
      id: 'txt',
      attrs: { x: 100, y: 100, text: 'A & B < C', fontSize: 32, fontFamily: 'Arial', fontWeight: 700, textAnchor: 'middle' },
      fill: '#fff',
    });
    const { doc } = makeDoc();
    doc.elements = [text];
    const svg = compileToSvg(doc);
    expect(svg).toContain('A &amp; B &lt; C');
    expect(svg).toContain('font-size="32"');
    expect(svg).toContain('text-anchor="middle"');
  });

  it('fills a static background rect when background is not transparent', () => {
    const { doc } = makeDoc();
    doc.background = '#000000';
    doc.elements = [];
    const svg = compileToSvg(doc);
    expect(svg).toContain('<rect x="0" y="0" width="640" height="480" fill="#000000" />');
  });
});
