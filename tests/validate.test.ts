import { describe, expect, it } from 'vitest';
import { validateSvgForRona } from '../src/svg/validate';

const wrap = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">${body}</svg>`;

describe('validateSvgForRona', () => {
  it('accepts the supported SMIL subset', () => {
    const result = validateSvgForRona(
      wrap(`<rect x="0" y="0" width="10" height="10">
        <animateTransform attributeName="transform" type="rotate" begin="0s" dur="2s" repeatCount="indefinite" fill="freeze" values="0;90" keyTimes="0;1" calcMode="linear" />
        <animate attributeName="opacity" begin="0s" dur="2s" fill="freeze" values="1;0.2" />
      </rect>`),
    );
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('rejects animateMotion, set and animateColor', () => {
    const result = validateSvgForRona(
      wrap(`<rect x="0" y="0" width="10" height="10">
        <animateMotion dur="2s" path="M 0 0 L 10 10" />
        <set attributeName="fill" to="red" begin="1s" />
        <animateColor attributeName="fill" dur="1s" from="red" to="blue" />
      </rect>`),
    );
    expect(result.ok).toBe(false);
    const messages = result.issues.map((i) => i.message).join(' | ');
    expect(messages).toContain('animateMotion');
    expect(messages).toContain('<set>');
    expect(messages).toContain('animateColor');
  });

  it('rejects CSS animations and scripts', () => {
    const result = validateSvgForRona(
      wrap(`<style>@keyframes spin { to { transform: rotate(360deg); } } rect { animation: spin 2s linear infinite; }</style>
        <script>alert(1)</script><rect x="0" y="0" width="10" height="10" style="animation: spin 1s linear infinite" />`),
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('CSS'))).toBe(true);
    expect(result.issues.some((i) => i.message.includes('script'))).toBe(true);
  });

  it('rejects non-numeric attribute animations', () => {
    const result = validateSvgForRona(
      wrap(`<rect x="0" y="0" width="10" height="10"><animate attributeName="fill" dur="1s" values="red;blue" /></rect>`),
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('fill'))).toBe(true);
  });

  it('rejects event-based begin', () => {
    const result = validateSvgForRona(
      wrap(`<rect x="0" y="0" width="10" height="10"><animate attributeName="opacity" begin="click" dur="1s" values="1;0" /></rect>`),
    );
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.message.includes('event-based'))).toBe(true);
  });

  it('warns about a static SVG', () => {
    const result = validateSvgForRona(wrap(`<rect x="0" y="0" width="10" height="10" />`));
    expect(result.ok).toBe(true);
    expect(result.issues.some((i) => i.level === 'warning')).toBe(true);
  });

  it('reports malformed XML', () => {
    const result = validateSvgForRona('<svg><rect></svg>');
    expect(result.ok).toBe(false);
  });
});
