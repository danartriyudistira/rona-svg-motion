import { describe, expect, it } from 'vitest';
import { compileToSvg } from '../src/svg/compile';
import { importSvgText } from '../src/svg/import';
import { validateSvgForRona } from '../src/svg/validate';
import { createBlankDocument, createElement } from '../src/model/document';

describe('importSvgText', () => {
  it('imports shapes, styles and SMIL animations', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240" viewBox="0 0 320 240">
      <rect id="box" x="20" y="30" width="80" height="60" fill="#ff0000" stroke="#000" stroke-width="2">
        <animateTransform attributeName="transform" type="translate" begin="0s" dur="2s" repeatCount="indefinite" values="0 0;40 20" keyTimes="0;1" calcMode="linear" />
        <animate attributeName="opacity" dur="2s" values="1;0.25" />
      </rect>
      <circle cx="200" cy="120" r="30" fill="none" stroke="#80ffd2" />
    </svg>`;
    const { doc, warnings } = importSvgText(svg);
    expect(warnings).toEqual([]);
    expect(doc.width).toBe(320);
    expect(doc.height).toBe(240);
    expect(doc.duration).toBe(2);
    expect(doc.elements).toHaveLength(2);
    const box = doc.elements[0];
    expect(box.type).toBe('rect');
    expect(box.fill).toBe('#ff0000');
    expect(box.stroke).toBe('#000');
    expect(box.strokeWidth).toBe(2);
    const props = doc.tracks.map((t) => t.property).sort();
    expect(props).toEqual(['opacity', 'tx', 'ty']);
    const tx = doc.tracks.find((t) => t.property === 'tx')!;
    expect(tx.keyframes.map((k) => k.value)).toEqual([0, 40]);
    expect(tx.keyframes.map((k) => k.time)).toEqual([0, 2]);
    const circle = doc.elements[1];
    expect(circle.type).toBe('circle');
    expect(circle.attrs.r).toBe(30);
  });

  it('keeps nested group transforms as an exact affine matrix', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <g transform="translate(10 20) rotate(45)">
        <rect x="0" y="0" width="10" height="10" />
      </g>
    </svg>`;
    const { doc, warnings } = importSvgText(svg);
    expect(warnings).toEqual([]);
    const el = doc.elements[0];
    // translate(10 20) * rotate(45) = [cos, sin, -sin, cos, 10, 20]
    expect(el.matrix).toBeDefined();
    const [a, b, c, d, e, f] = el.matrix!;
    expect(a).toBeCloseTo(Math.SQRT1_2, 4);
    expect(b).toBeCloseTo(Math.SQRT1_2, 4);
    expect(c).toBeCloseTo(-Math.SQRT1_2, 4);
    expect(d).toBeCloseTo(Math.SQRT1_2, 4);
    expect(e).toBeCloseTo(10, 4);
    expect(f).toBeCloseTo(20, 4);
  });

  it('folds pure translations into tx/ty', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <g transform="translate(30 40)"><rect x="5" y="6" width="10" height="10" /></g>
    </svg>`;
    const { doc } = importSvgText(svg);
    expect(doc.elements[0].matrix).toBeUndefined();
    expect(doc.elements[0].tx).toBe(30);
    expect(doc.elements[0].ty).toBe(40);
  });

  it('warns and skips unsupported animations', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">
      <rect x="0" y="0" width="10" height="10">
        <animateMotion dur="1s" path="M 0 0 L 10 10" />
        <animate attributeName="fill" dur="1s" values="red;blue" />
      </rect>
    </svg>`;
    const { doc, warnings } = importSvgText(svg);
    expect(doc.tracks).toEqual([]);
    expect(warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('round-trips our own exported SVG', () => {
    const source = createBlankDocument(400, 300, 2);
    const rect = createElement('rect', 200, 150, { id: 'r1', attrs: { x: 100, y: 80, width: 120, height: 80, rx: 0, ry: 0 } });
    const circle = createElement('circle', 300, 100, { id: 'c1', attrs: { cx: 300, cy: 100, r: 30 } });
    source.elements = [rect, circle];
    source.tracks = [
      {
        id: 't1',
        elementId: 'r1',
        property: 'tx',
        keyframes: [
          { id: 'a', time: 0, value: 0, easing: 'linear' },
          { id: 'b', time: 1, value: 80, easing: [0.42, 0, 0.58, 1] },
          { id: 'c', time: 2, value: 0, easing: 'linear' },
        ],
      },
      {
        id: 't2',
        elementId: 'c1',
        property: 'opacity',
        keyframes: [
          { id: 'a', time: 0, value: 1, easing: 'linear' },
          { id: 'b', time: 2, value: 0.2, easing: 'linear' },
        ],
      },
    ];
    const exported = compileToSvg(source);
    const { doc: imported, warnings } = importSvgText(exported);
    expect(warnings).toEqual([]);
    expect(imported.width).toBe(400);
    expect(imported.height).toBe(300);
    expect(imported.duration).toBe(2);
    expect(imported.elements).toHaveLength(2);
    const tx = imported.tracks.find((t) => t.property === 'tx')!;
    expect(tx.keyframes.map((k) => Math.round(Number(k.value)))).toEqual([0, 80, 0]);
    expect(tx.keyframes.map((k) => k.time)).toEqual([0, 1, 2]);
    const opacity = imported.tracks.find((t) => t.property === 'opacity')!;
    expect(opacity.keyframes.map((k) => Number(k.value))).toEqual([1, 0.2]);
    // Re-exported SVG still validates cleanly for RONA.
    const reexported = compileToSvg(imported);
    const validation = validateSvgForRona(reexported);
    expect(validation.issues).toEqual([]);
    expect(validation.ok).toBe(true);
  });
});
