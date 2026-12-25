import { describe, expect, it } from 'vitest';
import { importSvgText } from '../src/svg/import';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import { evaluateElement } from '../src/animation/evaluate';
import {
  decomposeMatrix,
  identityMatrix,
  multiply,
  rotateMatrix,
  scaleMatrix,
  translateMatrix,
} from '../src/geometry/geometry';
import { gradientIdFromPaint, sanitizeProject, createProject } from '../src/model/document';

const COMPLEX_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
  <defs>
    <clipPath id="cp1"><path d="M 10 10 L 100 10 L 100 100 Z" clip-rule="evenodd"/></clipPath>
    <clipPath id="cp2"><rect x="0" y="0" width="50" height="50" transform="translate(20 20)"/></clipPath>
    <linearGradient id="g-user" gradientUnits="userSpaceOnUse" x1="20" y1="40" x2="120" y2="80">
      <stop stop-color="#ffd728" offset="0"/>
      <stop stop-color="#ff321300" offset="1"/>
    </linearGradient>
    <linearGradient id="g-base"><stop stop-color="#112233"/><stop stop-color="#445566" offset="1"/></linearGradient>
    <linearGradient id="g-inherit" href="#g-base" x1="0" y1="0" x2="0" y2="1"/>
    <radialGradient id="g-rad" gradientUnits="userSpaceOnUse" cx="100" cy="200" r="80">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#000000"/>
    </radialGradient>
    <symbol id="sym1" viewBox="0 0 160 161" preserveAspectRatio="none">
      <image x="0" y="0" width="160" height="161" href="data:image/png;svgedit_url=data%3Aimage%2Fpng%3Bbase64%2CAAA%3D%3D;base64,AAAA"/>
    </symbol>
  </defs>
  <g clip-path="url(&#x27;#cp1&#x27;)" transform="translate(100 50)">
    <g transform="matrix(2 0 0 2 5 5)" opacity="0.5">
      <path d="M 0 0 L 40 0 L 40 40 Z" fill="url(&#x27;#g-user&#x27;)" fill-rule="evenodd">
        <animateTransform attributeName="transform" type="rotate" dur="2s" repeatCount="indefinite" values="0;90" keyTimes="0;1" calcMode="linear"/>
        <animate attributeName="fill" dur="2s" values="#f00;#0f0"/>
        <animateMotion dur="2s" path="M 0 0 L 10 10"/>
      </path>
    </g>
    <rect x="5" y="5" width="30" height="20" fill="url('#g-inherit')" clip-path="url('#cp2')"/>
  </g>
  <use href="#sym1" transform="matrix(1.1 0 0 1.1 120 130)" width="160" height="161" clip-path="url(#cp2)"/>
  <circle cx="300" cy="100" r="40" fill="url(#g-rad)"/>
  <text x="20" y="280" font-size="18" fill="#333">Hello</text>
</svg>`;

describe('complex SVG import (SVG-Edit / RONA export style)', () => {
  it('imports groups with matrices, clip paths, gradients, symbols and styles faithfully', () => {
    const { doc, warnings } = importSvgText(COMPLEX_SVG);
    const joined = warnings.join(' | ');
    expect(doc.width).toBe(400);
    expect(doc.height).toBe(300);
    expect(doc.duration).toBe(2);
    // cp1 @ group matrix, cp2 @ group matrix, cp2 @ use matrix (usage transforms are baked in)
    expect(doc.clipPaths).toHaveLength(3);
    expect(doc.gradients).toHaveLength(4);
    // Group SMIL warnings are aggregated, not spammed.
    expect(warnings.length).toBeLessThanOrEqual(4);
    expect(joined).toMatch(/animateMotion/);
    expect(joined).toMatch(/warna|color/i);

    const elements = doc.elements;
    expect(elements).toHaveLength(5);

    // 1) path: matrix = translate(100,50) * matrix(2,0,0,2,5,5) = [2,0,0,2,105,55]
    const path = elements[0];
    expect(path.type).toBe('path');
    expect(path.matrix).toEqual([2, 0, 0, 2, 105, 55]);
    expect(path.opacity).toBe(0.5);
    expect(path.fillRule).toBe('evenodd');
    expect(path.clipPathIds).toHaveLength(1);
    expect(path.clipPathIds![0]).toBe(doc.clipPaths![0].id);
    const userGradId = gradientIdFromPaint(path.fill)!;
    const userGrad = doc.gradients.find((g) => g.id === userGradId)!;
    expect(userGrad.units).toBe('userSpaceOnUse');
    expect(userGrad.x1).toBe(20);
    expect(userGrad.y1).toBe(40);
    expect(userGrad.x2).toBe(120);
    expect(userGrad.y2).toBe(80);
    expect(userGrad.stops).toHaveLength(2);
    expect(userGrad.stops[0].color).toBe('#ffd728');
    expect(userGrad.stops[1].color).toBe('#ff3213');
    expect(userGrad.stops[1].opacity).toBe(0);

    // 2) rect inside group: parent translate folded to tx/ty, two clip paths (outer + own)
    const rect = elements[1];
    expect(rect.type).toBe('rect');
    expect(rect.matrix).toBeUndefined();
    expect(rect.tx).toBe(100);
    expect(rect.ty).toBe(50);
    expect(rect.clipPathIds).toHaveLength(2);
    expect(rect.clipPathIds![0]).toBe(doc.clipPaths![0].id);
    expect(rect.clipPathIds![1]).toBe(doc.clipPaths![1].id);
    expect(rect.tx).toBe(100);
    expect(rect.ty).toBe(50);
    const inheritGradId = gradientIdFromPaint(rect.fill)!;
    const inheritGrad = doc.gradients.find((g) => g.id === inheritGradId)!;
    // href inheritance from g-base
    expect(inheritGrad.stops.map((s) => s.color)).toEqual(['#112233', '#445566']);
    expect(inheritGrad.x2).toBe(0);
    expect(inheritGrad.y2).toBe(1);

    // 3) image expanded from <symbol> + <use>, with SVG-Edit wrapped data URI normalised
    const image = elements[2];
    expect(image.type).toBe('image');
    expect(image.matrix).toEqual([1.1, 0, 0, 1.1, 120, 130]);
    // Image data URI is migrated into the content-addressed asset pool (not kept per element).
    expect(doc.assets).toHaveLength(1);
    const asset = doc.assets![0];
    expect(image.assetId).toBe(asset.id);
    expect(asset.mime).toBe('image/png');
    expect(asset.data).toBe('AAAA');
    expect(asset.bytes).toBe(3);
    expect(image.attrs.href).toBeUndefined();
    expect(image.attrs.x).toBe(0);
    expect(image.attrs.width).toBe(160);
    expect(image.attrs.height).toBe(161);
    expect(image.clipPathIds).toHaveLength(1);
    expect(image.clipPathIds![0]).toBe(doc.clipPaths![2].id);

    // 4) radial gradient user space
    const circle = elements[3];
    const radGrad = doc.gradients.find((g) => g.id === gradientIdFromPaint(circle.fill))!;
    expect(radGrad.type).toBe('radial');
    expect(radGrad.units).toBe('userSpaceOnUse');
    expect(radGrad.cx).toBe(100);
    expect(radGrad.cy).toBe(200);
    expect(radGrad.r).toBe(80);
    expect(radGrad.stops.map((s) => s.offset)).toEqual([0, 1]);

    // 5) text
    const text = elements[4];
    expect(text.type).toBe('text');
    expect(text.attrs.text).toBe('Hello');
    expect(text.attrs.fontSize).toBe(18);
    expect(text.fill).toBe('#333');

    // clip path shapes have the usage matrix baked in (group translate(100 50) * local)
    const cp1 = doc.clipPaths![0];
    expect(cp1.shapes).toHaveLength(1);
    expect(cp1.shapes[0].tag).toBe('path');
    expect(cp1.shapes[0].attrs['clip-rule']).toBe('evenodd');
    // cp1 was defined in the group's user space (translated by 100,50)
    expect(cp1.shapes[0].matrix).toEqual([1, 0, 0, 1, 100, 50]);
    const cp2 = doc.clipPaths![1];
    expect(cp2.shapes[0].tag).toBe('rect');
    // cp2 local rect transform translate(20 20) + group usage translate(100 50)
    expect(cp2.shapes[0].matrix).toEqual([1, 0, 0, 1, 120, 70]);
    // use-materialised cp2: scale 1.1, translate(120 130) * translate(20 20)
    const cp2Use = doc.clipPaths![2];
    expect(cp2Use.shapes[0].matrix).toEqual([1.1, 0, 0, 1.1, 142, 152]);

    // animateTransform on the path was imported; color/motion were skipped with warnings
    expect(doc.tracks).toHaveLength(1);
    expect(doc.tracks[0].elementId).toBe(path.id);
    expect(doc.tracks[0].property).toBe('rotation');
    expect(doc.tracks[0].keyframes.map((k) => k.value)).toEqual([0, 90]);
  });

  it('exports the imported complex document as valid RONA-compatible SVG', () => {
    const { doc } = importSvgText(COMPLEX_SVG);
    const svg = compileToSvg(doc);
    expect(svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(svg).toContain('<clipPath id="');
    expect(svg).toContain('clipPathUnits="userSpaceOnUse"');
    expect(svg).toContain('clip-rule="evenodd"');
    expect(svg).toContain('gradientUnits="userSpaceOnUse"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain('clip-path="url(#');
    expect(svg).toContain('xlink:href="data:image/png;base64,AAAA"');
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    // animated path with imported base matrix: rotated track + decomposed base matrix tracks
    expect(svg).toContain('type="rotate"');
    expect(svg).toContain('values="105 55;105 55"');
    expect(svg).toContain('values="2 2;2 2"');
    // non-animated image keeps its matrix in the transform attribute
    expect(svg).toMatch(/<image[^>]*transform="[^"]*matrix\(1\.1 0 0 1\.1 120 130\)"/);
    // radial gradient retains user-space coords
    expect(svg).toContain('<radialGradient');
    expect(svg).toContain('cx="100" cy="200" r="80"');
    // stop opacity from 8-digit hex
    expect(svg).toContain('stop-color="#ff3213" stop-opacity="0"');
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(validation.ok).toBe(true);
  });

  it('round-trips the complex document through import → export → import', () => {
    const first = importSvgText(COMPLEX_SVG).doc;
    const exported = compileToSvg(first);
    const second = importSvgText(exported).doc;
    expect(second.elements).toHaveLength(first.elements.length);
    expect(second.clipPaths).toHaveLength(first.clipPaths!.length);
    expect(second.gradients).toHaveLength(first.gradients.length);
    const image2 = second.elements.find((e) => e.type === 'image')!;
    expect(second.assets).toHaveLength(1);
    expect(image2.assetId).toBe(second.assets![0].id);
    expect(second.assets![0].data).toBe('AAAA');
    // Exporting again keeps the nested clip structure and matrix tracks.
    const exported2 = compileToSvg(second);
    expect(exported2).toContain('clip-path="url(#');
    expect(validateSvgForRona(exported2).ok).toBe(true);
  });

  it('sanitizeProject keeps clipPaths/matrix/fillRule for saved projects', () => {
    const { doc } = importSvgText(COMPLEX_SVG);
    const project = JSON.parse(JSON.stringify(createProject(doc, 'Complex')));
    const clean = sanitizeProject(project);
    expect(clean.document.clipPaths).toHaveLength(3);
    expect(clean.document.elements[0].matrix).toEqual([2, 0, 0, 2, 105, 55]);
    expect(clean.document.elements[0].fillRule).toBe('evenodd');
    expect(clean.document.elements[2].clipPathIds).toHaveLength(1);
    expect(clean.document.assets).toHaveLength(1);
    expect(clean.document.elements[2].assetId).toBe(clean.document.assets![0].id);
  });
});

describe('base matrix evaluation + decomposition', () => {
  it('applies our transform around the matrix-transformed anchor (evaluateElement)', () => {
    const { doc } = importSvgText(
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
        <rect x="0" y="0" width="10" height="10" transform="translate(10 20)">
          <animateTransform attributeName="transform" type="rotate" dur="2s" values="0;90" keyTimes="0;1"/>
        </rect>
      </svg>`,
    );
    const el = doc.elements[0];
    // Static translate got folded into tx/ty, so force a matrix case:
    el.tx = 0;
    el.ty = 0;
    el.matrix = [1, 0, 0, 1, 10, 20];
    const ev = evaluateElement(el, doc.tracks, 0, 2, true);
    // anchor at local center (5,5) mapped through matrix -> (15,25)
    expect(ev.cx).toBe(15);
    expect(ev.cy).toBe(25);
    expect(ev.transformAttr).toContain('matrix(1 0 0 1 10 20)');
    // center of geometry maps to pivot
    const center = { x: ev.matrix.a * 5 + ev.matrix.c * 5 + ev.matrix.e, y: ev.matrix.b * 5 + ev.matrix.d * 5 + ev.matrix.f };
    expect(center.x).toBeCloseTo(15, 6);
    expect(center.y).toBeCloseTo(25, 6);
  });

  it('decomposes affine matrices into translate/rotate/skewX/scale', () => {
    const skew = { a: 1, b: 0, c: Math.tan((15 * Math.PI) / 180), d: 1, e: 0, f: 0 };
    const m = multiply(
      translateMatrix(12, -7),
      multiply(rotateMatrix(33), multiply(skew, scaleMatrix(2, 0.5))),
    );
    const d = decomposeMatrix(m);
    const rebuilt = multiply(
      translateMatrix(d.translate[0], d.translate[1]),
      multiply(
        rotateMatrix(d.rotate),
        multiply({ a: 1, b: 0, c: Math.tan((d.skewX * Math.PI) / 180), d: 1, e: 0, f: 0 }, scaleMatrix(d.scale[0], d.scale[1])),
      ),
    );
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f'] as const) {
      expect(rebuilt[k]).toBeCloseTo(m[k], 5);
    }
    // identity stays neutral
    const id = decomposeMatrix(identityMatrix());
    expect(id.translate).toEqual([0, 0]);
    expect(id.rotate).toBeCloseTo(0, 6);
    expect(id.scale[0]).toBeCloseTo(1, 6);
    expect(id.scale[1]).toBeCloseTo(1, 6);
  });
});
