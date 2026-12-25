import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sanitizeProject } from '../src/model/document';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';

describe('examples/demo.svgm.json', () => {
  it('loads, compiles and validates cleanly for RONA', () => {
    const file = path.resolve(__dirname, '../examples/demo.svgm.json');
    const project = sanitizeProject(JSON.parse(fs.readFileSync(file, 'utf8')));
    expect(project.document.elements).toHaveLength(4);
    expect(project.document.tracks).toHaveLength(6);
    const svg = compileToSvg(project.document);
    expect(svg).toContain('animateTransform');
    const result = validateSvgForRona(svg);
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
