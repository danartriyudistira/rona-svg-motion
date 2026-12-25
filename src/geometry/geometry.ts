import type { MatrixTuple, ShapeElement } from '../model/types';

export interface PathToken {
  isCommand: boolean;
  command?: string;
  value?: number;
}

export function parseNumberList(text: string): number[] {
  const cleaned = text.replace(/,/g, ' ').replace(/;/g, ' ');
  const out: number[] = [];
  const re = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) {
    const v = Number(m[0]);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/** Tokenizes SVG path data exactly like RONA's svg_animation.cpp. Returns null when unsupported. */
export function parsePathTokens(input: string): PathToken[] | null {
  const out: PathToken[] = [];
  const text = input.trim();
  let i = 0;
  const n = text.length;
  const isCommand = (c: string) => 'MmLlHhVvCcSsQqTtAaZz'.includes(c);
  while (i < n) {
    const c = text[i];
    if (c === ' ' || c === ',' || c === '\t' || c === '\n' || c === '\r') {
      i += 1;
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      if (!isCommand(c)) return null;
      out.push({ isCommand: true, command: c });
      i += 1;
      continue;
    }
    const start = i;
    if (c === '+' || c === '-') i += 1;
    let sawDigit = false;
    while (i < n && text[i] >= '0' && text[i] <= '9') {
      sawDigit = true;
      i += 1;
    }
    if (i < n && text[i] === '.') {
      i += 1;
      while (i < n && text[i] >= '0' && text[i] <= '9') {
        sawDigit = true;
        i += 1;
      }
    }
    if (!sawDigit) return null;
    if (i < n && (text[i] === 'e' || text[i] === 'E')) {
      const expStart = i;
      i += 1;
      if (i < n && (text[i] === '+' || text[i] === '-')) i += 1;
      let expDigit = false;
      while (i < n && text[i] >= '0' && text[i] <= '9') {
        expDigit = true;
        i += 1;
      }
      if (!expDigit) i = expStart;
    }
    const value = Number(text.slice(start, i));
    if (!Number.isFinite(value)) return null;
    out.push({ isCommand: false, value });
  }
  return out.length ? out : null;
}

export function formatNumber(value: number, digits = 3): string {
  if (!Number.isFinite(value)) value = 0;
  if (Math.abs(value) < 5e-7) value = 0;
  let text = value.toFixed(digits);
  if (text.includes('.')) {
    text = text.replace(/0+$/, '').replace(/\.$/, '');
  }
  if (text === '-0') text = '0';
  return text;
}

export function samePathStructure(a: PathToken[], b: PathToken[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].isCommand !== b[i].isCommand) return false;
    if (a[i].isCommand && a[i].command !== b[i].command) return false;
  }
  return true;
}

export function interpolatePathFrames(rawA: string, rawB: string, fraction: number): string {
  const a = parsePathTokens(rawA);
  const b = parsePathTokens(rawB);
  if (!a || !b || !samePathStructure(a, b)) return rawA;
  let out = '';
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].isCommand) {
      out += a[i].command;
      continue;
    }
    const av = a[i].value ?? 0;
    const bv = b[i].value ?? 0;
    out += ` ${formatNumber(av + (bv - av) * fraction)}`;
  }
  return out;
}

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const CURVE_ARGS: Record<string, number> = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0 };

/** Rough bounding box of path data (absolute/relative commands; curves use their control points). */
export function pathBBox(d: string): BBox {
  const tokens = parsePathTokens(d);
  if (!tokens) return { x: 0, y: 0, width: 0, height: 0 };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const nums: number[] = [];
  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  const flush = () => {
    if (!cmd) return;
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    if (up === 'Z') {
      cx = sx;
      cy = sy;
      nums.length = 0;
      return;
    }
    const argc = CURVE_ARGS[up] ?? 0;
    if (!argc) {
      nums.length = 0;
      return;
    }
    let idx = 0;
    while (idx + argc <= nums.length) {
      const args = nums.slice(idx, idx + argc);
      idx += argc;
      if (up === 'H') {
        cx = rel ? cx + args[0] : args[0];
        include(cx, cy);
      } else if (up === 'V') {
        cy = rel ? cy + args[0] : args[0];
        include(cx, cy);
      } else if (up === 'A') {
        cx = rel ? cx + args[5] : args[5];
        cy = rel ? cy + args[6] : args[6];
        include(cx, cy);
      } else {
        for (let k = 0; k + 1 < argc; k += 2) {
          const px = rel ? cx + args[k] : args[k];
          const py = rel ? cy + args[k + 1] : args[k + 1];
          include(px, py);
          if (k + 2 >= argc) {
            cx = px;
            cy = py;
          }
        }
        if (up === 'M' && idx === argc) {
          sx = cx;
          sy = cy;
          cmd = rel ? 'l' : 'L';
        }
      }
    }
  };
  for (const t of tokens) {
    if (t.isCommand) {
      flush();
      nums.length = 0;
      cmd = t.command ?? '';
      if (cmd.toUpperCase() === 'Z') {
        cx = sx;
        cy = sy;
        include(cx, cy);
      }
    } else if (typeof t.value === 'number') {
      nums.push(t.value);
      if (nums.length >= (CURVE_ARGS[cmd.toUpperCase()] ?? 0) * 4 + 8) flush();
    }
  }
  flush();
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

function num(el: ShapeElement, key: string, fallback = 0): number {
  const v = Number(el.attrs[key]);
  return Number.isFinite(v) ? v : fallback;
}

export function pointsBBox(points: string): BBox {
  const list = parseNumberList(points);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < list.length; i += 2) {
    minX = Math.min(minX, list[i]);
    maxX = Math.max(maxX, list[i]);
    minY = Math.min(minY, list[i + 1]);
    maxY = Math.max(maxY, list[i + 1]);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Bounding box of the raw geometry before the element transform. */
export function baseBBox(el: ShapeElement): BBox {
  switch (el.type) {
    case 'rect':
      return { x: num(el, 'x'), y: num(el, 'y'), width: num(el, 'width'), height: num(el, 'height') };
    case 'circle': {
      const r = num(el, 'r');
      return { x: num(el, 'cx') - r, y: num(el, 'cy') - r, width: r * 2, height: r * 2 };
    }
    case 'ellipse': {
      const rx = num(el, 'rx');
      const ry = num(el, 'ry');
      return { x: num(el, 'cx') - rx, y: num(el, 'cy') - ry, width: rx * 2, height: ry * 2 };
    }
    case 'line':
      return {
        x: Math.min(num(el, 'x1'), num(el, 'x2')),
        y: Math.min(num(el, 'y1'), num(el, 'y2')),
        width: Math.abs(num(el, 'x2') - num(el, 'x1')),
        height: Math.abs(num(el, 'y2') - num(el, 'y1')),
      };
    case 'polyline':
    case 'polygon':
      return pointsBBox(String(el.attrs.points ?? ''));
    case 'path':
      return pathBBox(String(el.attrs.d ?? ''));
    case 'text': {
      const fontSize = num(el, 'fontSize', 40);
      const text = String(el.attrs.text ?? '');
      const width = Math.max(fontSize * 0.6 * text.length, fontSize * 0.5);
      const x = num(el, 'x');
      const y = num(el, 'y');
      const anchor = String(el.attrs.textAnchor ?? 'start');
      const ox = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
      return { x: ox, y: y - fontSize * 0.8, width, height: fontSize * 1.1 };
    }
    case 'image':
    case 'doodle-brush':
      return { x: num(el, 'x'), y: num(el, 'y'), width: Math.max(0, num(el, 'width')), height: Math.max(0, num(el, 'height')) };
  }
}

export interface TransformParts {
  tx: number;
  ty: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export function multiply(m1: Matrix, m2: Matrix): Matrix {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

export function translateMatrix(x: number, y: number): Matrix {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

export function rotateMatrix(deg: number): Matrix {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

export function scaleMatrix(sx: number, sy: number): Matrix {
  return { a: sx, b: 0, c: 0, d: sy, e: 0, f: 0 };
}

export function applyMatrix(m: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

export function invertMatrix(m: Matrix): Matrix | null {
  const det = m.a * m.d - m.b * m.c;
  if (Math.abs(det) < 1e-12) return null;
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det,
  };
}

/** Builds the element transform matrix: translate(tx ty) translate(cx cy) rotate(rot) scale(sx sy) translate(-cx -cy). */
export function buildTransformMatrix(parts: TransformParts, cx: number, cy: number): Matrix {
  let m = translateMatrix(parts.tx, parts.ty);
  m = multiply(m, translateMatrix(cx, cy));
  m = multiply(m, rotateMatrix(parts.rotation));
  m = multiply(m, scaleMatrix(parts.scaleX, parts.scaleY));
  m = multiply(m, translateMatrix(-cx, -cy));
  return m;
}

export function identityMatrix(): Matrix {
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

export function isIdentityMatrix(m: Matrix): boolean {
  return (
    Math.abs(m.a - 1) < 1e-9 &&
    Math.abs(m.b) < 1e-9 &&
    Math.abs(m.c) < 1e-9 &&
    Math.abs(m.d - 1) < 1e-9 &&
    Math.abs(m.e) < 1e-9 &&
    Math.abs(m.f) < 1e-9
  );
}

export function tupleToMatrix(tuple?: MatrixTuple | null): Matrix {
  if (!tuple || tuple.length < 6) return identityMatrix();
  const [a, b, c, d, e, f] = tuple;
  return { a, b, c, d, e, f };
}

export function matrixToTuple(m: Matrix): MatrixTuple {
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return [r(m.a), r(m.b), r(m.c), r(m.d), r(m.e), r(m.f)];
}

export function matrixAttr(m: Matrix): string {
  return `matrix(${formatNumber(m.a, 6)} ${formatNumber(m.b, 6)} ${formatNumber(m.c, 6)} ${formatNumber(m.d, 6)} ${formatNumber(m.e, 4)} ${formatNumber(m.f, 4)})`;
}

export function baseMatrixOf(el: ShapeElement): Matrix {
  return tupleToMatrix(el.matrix);
}

/** Parses any standard SVG transform list into one affine matrix. */
export function parseTransformAttr(text: string): Matrix {
  let result = identityMatrix();
  if (!text) return result;
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const name = m[1].toLowerCase();
    const nums = parseNumberList(m[2]);
    let fn: Matrix | null = null;
    if (name === 'matrix' && nums.length >= 6) {
      fn = { a: nums[0], b: nums[1], c: nums[2], d: nums[3], e: nums[4], f: nums[5] };
    } else if (name === 'translate') {
      fn = translateMatrix(nums[0] ?? 0, nums[1] ?? 0);
    } else if (name === 'scale') {
      fn = scaleMatrix(nums[0] ?? 1, nums[1] ?? nums[0] ?? 1);
    } else if (name === 'rotate') {
      const angle = nums[0] ?? 0;
      const rot = rotateMatrix(angle);
      if (nums.length >= 3) {
        fn = multiply(multiply(translateMatrix(nums[1], nums[2]), rot), translateMatrix(-nums[1], -nums[2]));
      } else {
        fn = rot;
      }
    } else if (name === 'skewx') {
      fn = { a: 1, b: 0, c: Math.tan((nums[0] ?? 0) * Math.PI / 180), d: 1, e: 0, f: 0 };
    } else if (name === 'skewy') {
      fn = { a: 1, b: Math.tan((nums[0] ?? 0) * Math.PI / 180), c: 0, d: 1, e: 0, f: 0 };
    }
    if (fn) result = multiply(result, fn);
  }
  return result;
}

export interface MatrixDecomposition {
  translate: [number, number];
  rotate: number;
  skewX: number;
  scale: [number, number];
}

/**
 * QR-style decomposition used when exporting imported affine matrices as
 * RONA-compatible animateTransform tracks (translate, rotate, skewX, scale).
 */
export function decomposeMatrix(m: Matrix): MatrixDecomposition {
  const sx = Math.hypot(m.a, m.b);
  const rotateRad = sx > 1e-9 ? Math.atan2(m.b, m.a) : 0;
  const cos = Math.cos(rotateRad);
  const sin = Math.sin(rotateRad);
  const det = m.a * m.d - m.b * m.c;
  let sy = sx > 1e-9 ? det / sx : m.d;
  if (!Number.isFinite(sy)) sy = 1;
  const ts = m.c * cos + m.d * sin;
  const skewRad = Math.abs(sy) > 1e-12 ? Math.atan(ts / sy) : 0;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  return {
    translate: [m.e, m.f],
    rotate: toDeg(rotateRad),
    skewX: toDeg(skewRad),
    scale: [sx, sy],
  };
}

/** Pivot in parent/canvas space: local anchor point transformed by the imported base matrix. */
export function parentPivot(el: ShapeElement, attrs: Record<string, string | number> = el.attrs): { cx: number; cy: number } {
  const bb = baseBBox({ ...el, attrs });
  const ax = typeof el.anchorX === 'number' ? el.anchorX : 0.5;
  const ay = typeof el.anchorY === 'number' ? el.anchorY : 0.5;
  const localX = bb.x + bb.width * ax;
  const localY = bb.y + bb.height * ay;
  if (!el.matrix) return { cx: localX, cy: localY };
  const base = baseMatrixOf(el);
  const p = applyMatrix(base, localX, localY);
  return { cx: p.x, cy: p.y };
}

/** SVG transform attribute for the authored transform (no animation) incl. imported matrix. */
export function authoredTransformString(el: ShapeElement): string {
  const { cx, cy } = parentPivot(el);
  const base = el.matrix ? baseMatrixOf(el) : null;
  return transformString(
    { tx: el.tx, ty: el.ty, rotation: el.rotation, scaleX: el.scaleX, scaleY: el.scaleY },
    cx,
    cy,
    base,
  );
}

/** SVG transform attribute string matching buildTransformMatrix (+ optional imported base matrix). */
export function transformString(parts: TransformParts, cx: number, cy: number, baseMatrix?: Matrix | null): string {
  const pieces: string[] = [];
  if (parts.tx !== 0 || parts.ty !== 0) pieces.push(`translate(${formatNumber(parts.tx)} ${formatNumber(parts.ty)})`);
  const hasRotOrScale = parts.rotation !== 0 || parts.scaleX !== 1 || parts.scaleY !== 1;
  if (hasRotOrScale) {
    if (cx !== 0 || cy !== 0) pieces.push(`translate(${formatNumber(cx)} ${formatNumber(cy)})`);
    if (parts.rotation !== 0) pieces.push(`rotate(${formatNumber(parts.rotation)})`);
    if (parts.scaleX !== 1 || parts.scaleY !== 1) pieces.push(`scale(${formatNumber(parts.scaleX)} ${formatNumber(parts.scaleY)})`);
    if (cx !== 0 || cy !== 0) pieces.push(`translate(${formatNumber(-cx)} ${formatNumber(-cy)})`);
  }
  if (baseMatrix && !isIdentityMatrix(baseMatrix)) pieces.push(matrixAttr(baseMatrix));
  return pieces.join(' ');
}

export function transformedBBox(bb: BBox, m: Matrix): BBox {
  const corners = [
    applyMatrix(m, bb.x, bb.y),
    applyMatrix(m, bb.x + bb.width, bb.y),
    applyMatrix(m, bb.x + bb.width, bb.y + bb.height),
    applyMatrix(m, bb.x, bb.y + bb.height),
  ];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}
