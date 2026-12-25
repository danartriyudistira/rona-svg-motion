export interface ValidationIssue {
  level: 'error' | 'warning';
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: ValidationIssue[];
}

const NUMERIC_ANIMATE_ATTRS = new Set([
  'x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2',
  'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dashoffset',
  'strokeWidth', 'fillOpacity', 'strokeOpacity', 'strokeDashoffset', 'd',
]);

const SUPPORTED_TRANSFORM_TYPES = new Set(['translate', 'scale', 'rotate', 'skewX', 'skewY']);

function isClockValue(raw: string): boolean {
  const first = raw.split(';')[0]?.trim() ?? '';
  if (!first) return true;
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?\s*(?:ms|s|min|h)?$/i.test(first)) return true;
  return false;
}

/**
 * Checks whether an SVG only uses animation features that RONA's svg_animation.cpp
 * runtime evaluates. Returns the issues RONA would ignore or render differently.
 */
export function validateSvgForRona(svgText: string): ValidationResult {
  const issues: ValidationIssue[] = [];
  const parser = new DOMParser();
  const dom = parser.parseFromString(svgText, 'image/svg+xml');
  const parseError = dom.querySelector('parsererror');
  if (parseError) {
    return { ok: false, issues: [{ level: 'error', message: 'SVG tidak valid secara XML: ' + (parseError.textContent ?? '').slice(0, 160) }] };
  }
  const root = dom.documentElement;
  if (!root || root.localName !== 'svg') {
    return { ok: false, issues: [{ level: 'error', message: 'Root elemen bukan <svg>.' }] };
  }

  const all: Element[] = Array.from(root.querySelectorAll('*'));
  for (const el of [root, ...all]) {
    const tag = el.localName;
    if (tag === 'script') {
      issues.push({ level: 'error', message: '<script> tidak dieksekusi oleh renderer SVG RONA.' });
    } else if (tag === 'style') {
      const css = el.textContent ?? '';
      if (/@keyframes|animation\s*:|animation-name|transition\s*:/i.test(css)) {
        issues.push({ level: 'error', message: '<style> memakai animasi/transisi CSS — RONA hanya menjalankan animasi SMIL.' });
      }
    } else if (tag === 'animateMotion' || tag === 'mpath') {
      issues.push({ level: 'error', message: `<${tag}> tidak dieksekusi runtime RONA (gunakan path morph atau track translate).` });
    } else if (tag === 'set' || tag === 'animateColor') {
      issues.push({ level: 'error', message: `<${tag}> tidak dieksekusi runtime RONA.` });
    } else if (tag === 'animateTransform') {
      const attribute = (el.getAttribute('attributeName') ?? 'transform').trim();
      const type = (el.getAttribute('type') ?? 'translate').trim();
      if (attribute !== 'transform') {
        issues.push({ level: 'error', message: `<animateTransform attributeName="${attribute}"> tidak didukung RONA.` });
      }
      if (!SUPPORTED_TRANSFORM_TYPES.has(type)) {
        issues.push({ level: 'error', message: `animateTransform type "${type}" tidak didukung RONA.` });
      }
      checkTiming(el, issues);
    } else if (tag === 'animate') {
      const attribute = (el.getAttribute('attributeName') ?? '').trim();
      if (!attribute) {
        issues.push({ level: 'error', message: '<animate> tanpa attributeName.' });
      } else if (!NUMERIC_ANIMATE_ATTRS.has(attribute)) {
        issues.push({
          level: 'error',
          message: `<animate attributeName="${attribute}"> bukan atribut numerik/${'d'} — runtime RONA tidak mengevaluasinya.`,
        });
      }
      checkTiming(el, issues);
    }
    const style = el.getAttribute('style') ?? '';
    if (/(?:^|;)\s*(?:animation|transition)\s*[-:]/i.test(style)) {
      issues.push({ level: 'warning', message: `Atribut style dengan animasi CSS pada <${tag}> tidak dijalankan RONA.` });
    }
  }

  if (!all.some((el) => el.localName === 'animate' || el.localName === 'animateTransform')) {
    issues.push({ level: 'warning', message: 'Tidak ada elemen <animate>/<animateTransform>: SVG ini statis.' });
  }

  return { ok: !issues.some((i) => i.level === 'error'), issues };
}

function checkTiming(el: Element, issues: ValidationIssue[]): void {
  const begin = el.getAttribute('begin');
  if (begin !== null && begin.trim() !== '' && !isClockValue(begin)) {
    issues.push({ level: 'error', message: `begin="${begin}" bukan time clock (event-based begin tidak didukung RONA).` });
  }
  const end = el.getAttribute('end');
  if (end !== null && end.trim() !== '' && !isClockValue(end)) {
    issues.push({ level: 'error', message: `end="${end}" bukan time clock (tidak didukung RONA).` });
  }
  const repeat = (el.getAttribute('repeatCount') ?? '').trim();
  if (repeat && repeat !== 'indefinite' && !Number.isFinite(Number(repeat))) {
    issues.push({ level: 'warning', message: `repeatCount="${repeat}" tidak dikenali RONA (dianggap 1).` });
  }
  const dur = (el.getAttribute('dur') ?? '').trim();
  if (!dur || dur === 'indefinite') {
    issues.push({ level: 'warning', message: 'Animasi tanpa dur valid dilewati RONA.' });
  }
  const values = (el.getAttribute('values') ?? '').split(';').filter((s) => s.trim() !== '');
  const keyTimes = (el.getAttribute('keyTimes') ?? '').split(';').filter((s) => s.trim() !== '');
  if (keyTimes.length && values.length && keyTimes.length !== values.length) {
    issues.push({ level: 'warning', message: `Jumlah keyTimes (${keyTimes.length}) tidak sama dengan values (${values.length}).` });
  }
}
