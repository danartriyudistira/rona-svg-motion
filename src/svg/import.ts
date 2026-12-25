import {
  formatNumber,
  identityMatrix,
  matrixToTuple,
  multiply,
  parseNumberList,
  parseTransformAttr,
  scaleMatrix,
  translateMatrix,
  tupleToMatrix,
  type Matrix,
} from '../geometry/geometry';
import {
  clamp01,
  createBlankDocument,
  defaultName,
  normalizeBlendMode,
  normalizeGradient,
  round,
  uid,
} from '../model/document';
import { migrateLegacyImageElements } from '../model/assets';
import { parseDoodleMetadata } from '../modules/doodle-brush';
import type {
  AnimatableProperty,
  AttrValue,
  ClipPathDef,
  ClipShape,
  Easing,
  ElementType,
  GradientDef,
  Keyframe,
  MatrixTuple,
  MotionDocument,
  ShapeElement,
  Track,
} from '../model/types';

export interface ImportResult {
  doc: MotionDocument;
  warnings: string[];
}

const SHAPE_TAGS = new Set<ElementType>([
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'image',
]);

const CLIP_SHAPE_TAGS = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const SMIL_TAGS = new Set([
  'animate',
  'animatetransform',
  'animatemotion',
  'animatecolor',
  'set',
  'mpath',
]);
const SUPPORTED_NUMERIC_ATTRS = new Set([
  'x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2',
  'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width', 'stroke-dashoffset', 'strokeWidth',
]);

const INHERITED_STYLE_KEYS = [
  'fill',
  'stroke',
  'stroke-width',
  'fill-opacity',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'fill-rule',
  'font-size',
  'font-family',
  'font-weight',
  'text-anchor',
];

function parseClock(raw: string | null, fallback = 0): number {
  let text = (raw ?? '').trim();
  if (!text || text === 'indefinite') return fallback;
  const sep = text.indexOf(';');
  if (sep >= 0) text = text.slice(0, sep).trim();
  let scale = 1;
  if (/ms$/i.test(text)) {
    scale = 0.001;
    text = text.slice(0, -2);
  } else if (/min$/i.test(text)) {
    scale = 60;
    text = text.slice(0, -3);
  } else if (/s$/i.test(text)) {
    text = text.slice(0, -1);
  }
  const value = Number(text.trim());
  return Number.isFinite(value) ? value * scale : fallback;
}

function styleMap(el: Element): Record<string, string> {
  const map: Record<string, string> = {};
  const raw = el.getAttribute('style');
  if (!raw) return map;
  for (const part of raw.split(';')) {
    const idx = part.indexOf(':');
    if (idx < 0) continue;
    map[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return map;
}

function attrOrStyle(el: Element, name: string): string | null {
  const style = styleMap(el);
  if (name in style) return style[name];
  return el.getAttribute(name);
}

function firstNumber(raw: string | null): number | null {
  if (raw === null) return null;
  const nums = parseNumberList(raw);
  return nums.length ? nums[0] : null;
}

function parseClipRefs(el: Element, clipMap: Map<string, string>): string[] {
  const raw = attrOrStyle(el, 'clip-path') ?? '';
  const out: string[] = [];
  const re = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const mapped = clipMap.get(m[1]);
    if (mapped) out.push(mapped);
  }
  return out;
}

function parseColorAndAlpha(rawColor: string, rawOpacity: string | null): { color: string; opacity: number } {
  let color = rawColor.trim();
  let opacity = rawOpacity !== null && rawOpacity !== undefined ? Number(rawOpacity) : 1;
  if (!Number.isFinite(opacity)) opacity = 1;
  const hex8 = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})$/.exec(color);
  if (hex8) {
    opacity *= parseInt(hex8[2], 16) / 255;
    color = `#${hex8[1]}`;
  } else if (/^#[0-9a-fA-F]{3}$/.test(color)) {
    color = `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
  }
  return { color, opacity: clamp01(opacity) };
}

/** Converts SVG-Edit's wrapped data URI back into a plain data URI. */
function normalizeImageHref(href: string): string {
  const text = href.trim();
  if (!text.startsWith('data:')) return text;
  const semi = text.indexOf(';');
  const media = semi > 0 ? text.slice(5, semi) : 'image/png';
  const idx = text.lastIndexOf(';base64,');
  if (idx >= 0) return `data:${media};base64,${text.slice(idx + 8)}`;
  return text;
}

function normalizeMapPaint(raw: string, gradientMap: Map<string, string>): string {
  const trimmed = raw.trim();
  const m = /^\s*url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*$/.exec(trimmed);
  if (!m) return trimmed;
  const mapped = gradientMap.get(m[1]);
  return mapped ? `url(#${mapped})` : trimmed;
}

interface ClipRef {
  clipId: string;
  matrix: Matrix;
}

interface InheritedState {
  matrix: Matrix;
  opacity: number;
  clips: ClipRef[];
  style: Record<string, string>;
}

export function importSvgText(text: string, fallbackDuration = 3): ImportResult {
  const parser = new DOMParser();
  const dom = parser.parseFromString(text, 'image/svg+xml');
  const parseError = dom.querySelector('parsererror');
  if (parseError) throw new Error('SVG tidak dapat dibaca: ' + (parseError.textContent ?? '').slice(0, 200));
  const root = dom.documentElement;
  if (!root || root.localName !== 'svg') throw new Error('Dokumen bukan elemen <svg>.');

  const warnings: string[] = [];
  const warnCounts = new Map<string, number>();
  const warn = (message: string) => warnCounts.set(message, (warnCounts.get(message) ?? 0) + 1);
  const warningCategories = new Set<string>();

  const vb = parseNumberList(root.getAttribute('viewBox') ?? '');
  const width = Math.max(1, round(parseNumberList(root.getAttribute('width') ?? '')[0] || vb[2] || 640));
  const height = Math.max(1, round(parseNumberList(root.getAttribute('height') ?? '')[0] || vb[3] || 480));

  /* ---------- Gradients ---------- */
  const gradientNodes = Array.from(root.querySelectorAll('linearGradient, radialGradient'));
  const gradientMap = new Map<string, string>();
  for (const gnode of gradientNodes) {
    const origId = gnode.getAttribute('id');
    if (origId && !gradientMap.has(origId)) gradientMap.set(origId, uid('grad'));
  }
  const gradientNodeById = new Map<string, Element>();
  for (const gnode of gradientNodes) {
    const origId = gnode.getAttribute('id');
    if (origId) gradientNodeById.set(origId, gnode);
  }
  const parseGradient = (gnode: Element, depth = 0): GradientDef | null => {
    const origId = gnode.getAttribute('id') ?? '';
    const newId = origId ? gradientMap.get(origId) ?? uid('grad') : uid('grad');
    if (origId && !gradientMap.has(origId)) gradientMap.set(origId, newId);
    const isRadial = gnode.localName === 'radialGradient';
    const units = (gnode.getAttribute('gradientUnits') ?? '').trim() === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox';
    const hrefRaw = gnode.getAttribute('href') ?? gnode.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? gnode.getAttribute('xlink:href') ?? '';
    const hrefId = hrefRaw.startsWith('#') ? hrefRaw.slice(1) : '';
    const parentNode = hrefId && depth < 4 ? gradientNodeById.get(hrefId) : undefined;
    const parentDef = parentNode ? parseGradient(parentNode, depth + 1) : null;

    const parseCoord = (name: string, fallback: number, allowPercent = true): number => {
      const raw = gnode.getAttribute(name);
      if (raw !== null && raw.trim() !== '') {
        const pct = raw.trim().endsWith('%');
        const n = parseNumberList(raw)[0];
        if (Number.isFinite(n)) return pct && allowPercent ? n / 100 : n;
      }
      if (parentDef) {
        const p = (parentDef as unknown as Record<string, number>)[name];
        if (typeof p === 'number') return p;
      }
      return fallback;
    };

    const stops: GradientDef['stops'] = [];
    for (const stopEl of Array.from(gnode.children).filter((c) => c.localName.toLowerCase() === 'stop')) {
      const style = styleMap(stopEl);
      const rawColor = style['stop-color'] ?? stopEl.getAttribute('stop-color') ?? '#000000';
      const rawOp = style['stop-opacity'] ?? stopEl.getAttribute('stop-opacity');
      const { color, opacity } = parseColorAndAlpha(rawColor, rawOp);
      const offRaw = (style['offset'] ?? stopEl.getAttribute('offset') ?? '').trim();
      let offset: number;
      if (offRaw.endsWith('%')) offset = (parseNumberList(offRaw)[0] ?? 0) / 100;
      else offset = parseNumberList(offRaw)[0];
      if (!Number.isFinite(offset)) offset = stopElsDefaultOffset(gnode, stopEl);
      if (Array.from(stopEl.children).some((c) => SMIL_TAGS.has(c.localName.toLowerCase()))) {
        warningCategories.add('color');
      }
      stops.push({ id: uid('gstop'), offset: clamp01(offset), color, opacity });
    }
    if (!stops.length && parentDef) stops.push(...parentDef.stops.map((s) => ({ ...s, id: uid('gstop') })));
    if (stops.length < 2) {
      warn(`Gradient "${origId}" kurang dari 2 stop dan dilewati.`);
      return null;
    }
    const linearX1 = units === 'userSpaceOnUse' ? (gnode.hasAttribute('x1') ? parseCoord('x1', 0) : parentDef?.x1 ?? 0) : parentDef && !gnode.hasAttribute('x1') ? parentDef.x1 : parseCoord('x1', 0);
    const linearY1 = gnode.hasAttribute('y1') ? parseCoord('y1', 0) : parentDef?.y1 ?? 0;
    const linearX2 = gnode.hasAttribute('x2') ? parseCoord('x2', units === 'userSpaceOnUse' ? 0 : 1) : parentDef?.x2 ?? (units === 'userSpaceOnUse' ? 0 : 1);
    const linearY2 = gnode.hasAttribute('y2') ? parseCoord('y2', 0) : parentDef?.y2 ?? 0;
    void linearX1;
    return normalizeGradient({
      id: newId,
      type: isRadial ? 'radial' : 'linear',
      name: origId || 'Gradient',
      units,
      x1: gnode.hasAttribute('x1') ? parseCoord('x1', 0) : parentDef?.x1 ?? 0,
      y1: linearY1,
      x2: linearX2,
      y2: linearY2,
      cx: gnode.hasAttribute('cx') ? parseCoord('cx', 0.5) : parentDef?.cx ?? 0.5,
      cy: gnode.hasAttribute('cy') ? parseCoord('cy', 0.5) : parentDef?.cy ?? 0.5,
      r: gnode.hasAttribute('r') ? parseCoord('r', 0.5) : parentDef?.r ?? 0.5,
      stops,
    });
  };
  const gradients: GradientDef[] = [];
  const builtGradientIds = new Set<string>();
  for (const gnode of gradientNodes) {
    const origId = gnode.getAttribute('id') ?? '';
    const mappedId = origId ? gradientMap.get(origId) : undefined;
    if (mappedId && builtGradientIds.has(mappedId)) continue;
    const def = parseGradient(gnode);
    if (def && !builtGradientIds.has(def.id)) {
      gradients.push(def);
      builtGradientIds.add(def.id);
    }
  }

  /* ---------- Clip paths (templates; materialised per usage matrix) ---------- */
  const clipMap = new Map<string, string>();
  const clipTemplates = new Map<string, ClipPathDef>();
  for (const cpEl of Array.from(root.querySelectorAll('clipPath'))) {
    const origId = cpEl.getAttribute('id');
    if (!origId) continue;
    const newId = uid('clip');
    clipMap.set(origId, newId);
    if ((cpEl.getAttribute('clipPathUnits') ?? '') === 'objectBoundingBox') {
      warn('clipPath dengan clipPathUnits="objectBoundingBox" diperlakukan sebagai userSpaceOnUse.');
    }
    const shapes: ClipShape[] = [];
    const collect = (node: Element, acc: Matrix) => {
      for (const child of Array.from(node.children)) {
        const tag = child.localName.toLowerCase();
        if (tag === 'g') {
          collect(child, multiply(acc, parseTransformAttr(child.getAttribute('transform') ?? '')));
          continue;
        }
        if (SMIL_TAGS.has(tag)) continue;
        if (!CLIP_SHAPE_TAGS.has(tag)) {
          warn(`Isi clipPath <${tag}> tidak didukung dan dilewati.`);
          continue;
        }
        const attrs: Record<string, string | number> = {};
        const geomKeys = ['d', 'x', 'y', 'width', 'height', 'cx', 'cy', 'r', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'points'];
        for (const key of geomKeys) {
          const raw = child.getAttribute(key);
          if (raw === null || raw === '') continue;
          if (key === 'd' || key === 'points') attrs[key] = raw;
          else {
            const n = parseNumberList(raw)[0];
            attrs[key] = Number.isFinite(n) ? n : raw;
          }
        }
        const fillRule = (attrOrStyle(child, 'fill-rule') ?? '').trim();
        const clipRule = (attrOrStyle(child, 'clip-rule') ?? '').trim();
        if (fillRule === 'evenodd') attrs['fill-rule'] = 'evenodd';
        if (clipRule === 'evenodd') attrs['clip-rule'] = 'evenodd';
        const m = multiply(acc, parseTransformAttr(child.getAttribute('transform') ?? ''));
        const isId = Math.abs(m.a - 1) < 1e-9 && Math.abs(m.b) < 1e-9 && Math.abs(m.c) < 1e-9 && Math.abs(m.d - 1) < 1e-9 && Math.abs(m.e) < 1e-9 && Math.abs(m.f) < 1e-9;
        shapes.push({
          tag: tag as ClipShape['tag'],
          attrs,
          matrix: isId ? undefined : matrixToTuple(m),
        });
      }
    };
    collect(cpEl, parseTransformAttr(cpEl.getAttribute('transform') ?? ''));
    if (shapes.length) clipTemplates.set(newId, { id: newId, shapes });
  }

  const clipPaths: ClipPathDef[] = [];
  const materializedClipCache = new Map<string, string>();
  const materializeClip = (baseClipId: string, usageMatrix: Matrix): string => {
    const template = clipTemplates.get(baseClipId);
    if (!template) return baseClipId;
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    const key = `${baseClipId}|${[usageMatrix.a, usageMatrix.b, usageMatrix.c, usageMatrix.d, usageMatrix.e, usageMatrix.f].map(round).join(',')}`;
    const cached = materializedClipCache.get(key);
    if (cached) return cached;
    const newId = uid('clip');
    const shapes: ClipShape[] = template.shapes.map((sh) => {
      const total = multiply(usageMatrix, tupleToMatrix(sh.matrix));
      const isId =
        Math.abs(total.a - 1) < 1e-9 &&
        Math.abs(total.b) < 1e-9 &&
        Math.abs(total.c) < 1e-9 &&
        Math.abs(total.d - 1) < 1e-9 &&
        Math.abs(total.e) < 1e-9 &&
        Math.abs(total.f) < 1e-9;
      return { ...sh, matrix: isId ? undefined : matrixToTuple(total) };
    });
    clipPaths.push({ id: newId, shapes });
    materializedClipCache.set(key, newId);
    return newId;
  };
  const makeClipRefs = (el: Element, matrix: Matrix): ClipRef[] =>
    parseClipRefs(el, clipMap).map((clipId) => ({ clipId, matrix }));

  /* ---------- Helpers for traversal ---------- */
  const usedIds = new Set<string>();
  const elements: ShapeElement[] = [];
  const pendingRawAnimations: { target: ShapeElement; el: Element }[] = [];
  const elementById = new Map<string, Element>();
  for (const node of Array.from(root.querySelectorAll('*'))) {
    const id = node.getAttribute('id');
    if (id) elementById.set(id, node);
  }
  const symbolNodes = Array.from(root.querySelectorAll('symbol'));

  const sanitizeId = (raw: string): string | null => {
    const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, '-');
    if (!cleaned || !/^[A-Za-z]/.test(cleaned)) return null;
    if (usedIds.has(cleaned)) return null;
    return cleaned;
  };

  const makeInheritedStyle = (el: Element, parent: Record<string, string>): Record<string, string> => {
    const next = { ...parent };
    for (const key of INHERITED_STYLE_KEYS) {
      const v = attrOrStyle(el, key);
      if (v !== null && v.trim() !== '') next[key] = v.trim();
    }
    return next;
  };

  const parseShapeElement = (child: Element, state: InheritedState, tag: ElementType) => {
    const ownTransform = parseTransformAttr(child.getAttribute('transform') ?? '');
    const total = multiply(state.matrix, ownTransform);
    const pureTranslate =
      Math.abs(total.a - 1) < 1e-9 &&
      Math.abs(total.b) < 1e-9 &&
      Math.abs(total.c) < 1e-9 &&
      Math.abs(total.d - 1) < 1e-9;
    const ownOpacity = firstNumber(attrOrStyle(child, 'opacity')) ?? 1;
    const style = makeInheritedStyle(child, state.style);
    // Clip paths on this element (or its style) live in the element's own user space
    // (after its transform), so materialise them with the element's accumulated matrix.
    const clipRefs = [...state.clips, ...makeClipRefs(child, total)];
    const clipPathIds = clipRefs.map((ref) => materializeClip(ref.clipId, ref.matrix));

    const attrs: Record<string, AttrValue> = {};
    const numericKeys: Record<ElementType, string[]> = {
      rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
      circle: ['cx', 'cy', 'r'],
      ellipse: ['cx', 'cy', 'rx', 'ry'],
      line: ['x1', 'y1', 'x2', 'y2'],
      polyline: [],
      polygon: [],
      path: [],
      image: ['x', 'y', 'width', 'height'],
      text: ['x', 'y', 'fontSize', 'fontWeight'],
      'doodle-brush': [],
    };
    for (const key of numericKeys[tag]) {
      const raw = style[key] ?? child.getAttribute(key);
      if (raw !== null && raw !== '') {
        const n = parseNumberList(raw)[0];
        if (Number.isFinite(n)) attrs[key] = key === 'fontSize' || key === 'fontWeight' ? n : round(n, 4);
      }
    }
    if (tag === 'rect') {
      attrs.x ??= 0;
      attrs.y ??= 0;
      attrs.width ??= 0;
      attrs.height ??= 0;
      attrs.rx ??= 0;
      attrs.ry ??= 0;
    } else if (tag === 'circle') {
      attrs.cx ??= 0;
      attrs.cy ??= 0;
      attrs.r ??= 0;
    } else if (tag === 'ellipse') {
      attrs.cx ??= 0;
      attrs.cy ??= 0;
      attrs.rx ??= 0;
      attrs.ry ??= 0;
    } else if (tag === 'polyline' || tag === 'polygon') {
      attrs.points = child.getAttribute('points') ?? '';
    } else if (tag === 'path') {
      attrs.d = child.getAttribute('d') ?? '';
    } else if (tag === 'image') {
      attrs.x ??= 0;
      attrs.y ??= 0;
      attrs.width ??= 0;
      attrs.height ??= 0;
      const rawHref =
        child.getAttribute('href') ??
        child.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
        child.getAttribute('xlink:href') ??
        '';
      attrs.href = normalizeImageHref(rawHref);
      attrs.preserveAspectRatio = child.getAttribute('preserveAspectRatio') ?? 'none';
    } else if (tag === 'text') {
      attrs.x ??= 0;
      attrs.y ??= 0;
      attrs.text = child.textContent ?? '';
      const fontSize = parseNumberList(style['font-size'] ?? '')[0];
      attrs.fontSize = Number.isFinite(fontSize) ? fontSize : 24;
      attrs.fontFamily = style['font-family'] ?? 'Segoe UI, sans-serif';
      const fontWeightRaw = style['font-weight'] ?? '400';
      attrs.fontWeight = /^\d+$/.test(fontWeightRaw) ? Number(fontWeightRaw) : fontWeightRaw === 'bold' ? 700 : 400;
      attrs.textAnchor = style['text-anchor'] ?? 'start';
    }

    const fillRaw = tag === 'image' ? 'none' : style.fill ?? '#000000';
    const strokeRaw = tag === 'image' ? 'none' : style.stroke ?? 'none';
    const fill = normalizeMapPaint(fillRaw, gradientMap);
    const stroke = normalizeMapPaint(strokeRaw, gradientMap);
    const strokeWidth = firstNumber(style['stroke-width'] ?? null) ?? 1;
    const fillOpacity = firstNumber(style['fill-opacity'] ?? null) ?? 1;
    const strokeOpacity = firstNumber(style['stroke-opacity'] ?? null) ?? 1;
    const dashOffset = firstNumber(style['stroke-dashoffset'] ?? null) ?? 0;
    const linecapRaw = (style['stroke-linecap'] ?? '').trim();
    const linejoinRaw = (style['stroke-linejoin'] ?? '').trim();
    const dashRaw = (style['stroke-dasharray'] ?? '').trim();
    const fillRule = (style['fill-rule'] ?? '').trim() === 'evenodd' ? 'evenodd' : 'nonzero';

    let id = sanitizeId(child.getAttribute('id') ?? '');
    if (!id) id = uid('el');
    usedIds.add(id);

    const element: ShapeElement = {
      id,
      name: defaultName(tag),
      type: tag,
      attrs,
      fill,
      stroke,
      strokeWidth: Number.isFinite(strokeWidth) ? strokeWidth : 1,
      opacity: clamp01(state.opacity * (Number.isFinite(ownOpacity) ? ownOpacity : 1)),
      fillOpacity: clamp01(fillOpacity),
      strokeOpacity: clamp01(strokeOpacity),
      strokeDashoffset: Number.isFinite(dashOffset) ? dashOffset : 0,
      strokeLinecap: linecapRaw === 'butt' || linecapRaw === 'square' ? linecapRaw : 'round',
      strokeLinejoin: linejoinRaw === 'miter' || linejoinRaw === 'bevel' ? linejoinRaw : 'round',
      strokeDasharray: dashRaw === 'none' ? '' : dashRaw,
      anchorX: 0.5,
      anchorY: 0.5,
      fillRule,
      matrix: pureTranslate ? undefined : matrixToTuple(total),
      tx: pureTranslate ? total.e : 0,
      ty: pureTranslate ? total.f : 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: true,
      locked: false,
      clipPathIds: clipPathIds.length ? clipPathIds : undefined,
    };
    elements.push(element);
    for (const anim of Array.from(child.children)) {
      const animTag = anim.localName.toLowerCase();
      if (SMIL_TAGS.has(animTag)) pendingRawAnimations.push({ target: element, el: anim });
    }
  };

  const visitNode = (node: Element, state: InheritedState, depth: number) => {
    if (depth > 12) {
      warn('Struktur <g>/<use> terlalu dalam dan dilewati.');
      return;
    }
    for (const child of Array.from(node.children)) {
      const rawTag = child.localName;
      const tag = rawTag.toLowerCase();
      if (tag === 'defs' || tag === 'title' || tag === 'desc' || tag === 'style' || tag === 'metadata' || tag === 'symbol' || tag === 'clippath' || tag === 'lineargradient' || tag === 'radialgradient' || tag === 'filter' || tag === 'mask') {
        continue;
      }
      if (SMIL_TAGS.has(tag)) continue;
      if (tag === 'g') {
        if ((child.getAttribute('data-layer-type') ?? '').trim() === 'doodle-brush') {
          const metaNodes = Array.from(child.querySelectorAll('metadata'));
          let dData = null as ReturnType<typeof parseDoodleMetadata>;
          for (const meta of metaNodes) {
            dData = parseDoodleMetadata(meta.textContent ?? '');
            if (dData) break;
          }
          if (!dData) {
            warn('<g data-layer-type="doodle-brush"> tanpa <metadata> stroke yang valid dilewati.');
            continue;
          }
          const groupTransform = parseTransformAttr(child.getAttribute('transform') ?? '');
          const total = multiply(state.matrix, groupTransform);
          const pureTranslate =
            Math.abs(total.a - 1) < 1e-9 &&
            Math.abs(total.b) < 1e-9 &&
            Math.abs(total.c) < 1e-9 &&
            Math.abs(total.d - 1) < 1e-9;
          const groupOpacity = firstNumber(attrOrStyle(child, 'opacity')) ?? 1;
          const gStyle = styleMap(child);
          const blendMode = normalizeBlendMode(gStyle['mix-blend-mode']);
          let id = sanitizeId(child.getAttribute('id') ?? '');
          if (!id) id = uid('el');
          usedIds.add(id);
          elements.push({
            id,
            name: defaultName('doodle-brush'),
            type: 'doodle-brush',
            attrs: { x: 0, y: 0, width, height },
            fill: 'none',
            stroke: 'none',
            strokeWidth: 0,
            opacity: clamp01(state.opacity * (Number.isFinite(groupOpacity) ? groupOpacity : 1)),
            fillOpacity: 1,
            strokeOpacity: 1,
            strokeDashoffset: 0,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            strokeDasharray: '',
            anchorX: 0.5,
            anchorY: 0.5,
            fillRule: 'nonzero',
            matrix: pureTranslate ? undefined : matrixToTuple(total),
            tx: pureTranslate ? total.e : 0,
            ty: pureTranslate ? total.f : 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            blendMode,
            doodle: dData,
          });
          continue;
        }
        const groupTransform = parseTransformAttr(child.getAttribute('transform') ?? '');
        const groupOpacity = firstNumber(attrOrStyle(child, 'opacity')) ?? 1;
        const smilChildren = Array.from(child.children).filter((c) => SMIL_TAGS.has(c.localName.toLowerCase()));
        for (const sc of smilChildren) {
          if (sc.localName.toLowerCase() === 'animatetransform') {
            warnCounts.set('Animasi pada <g> tidak diimpor (animateTransform).', (warnCounts.get('Animasi pada <g> tidak diimpor (animateTransform).') ?? 0) + 1);
          } else if (sc.localName.toLowerCase() === 'animatemotion') {
            warnCounts.set('Animasi pada <g> tidak diimpor (animateMotion).', (warnCounts.get('Animasi pada <g> tidak diimpor (animateMotion).') ?? 0) + 1);
          } else {
            warningCategories.add('color');
          }
        }
        const groupMatrix = multiply(state.matrix, groupTransform);
        visitNode(child, {
          matrix: groupMatrix,
          opacity: clamp01(state.opacity * (Number.isFinite(groupOpacity) ? groupOpacity : 1)),
          clips: [...state.clips, ...makeClipRefs(child, groupMatrix)],
          style: makeInheritedStyle(child, state.style),
        }, depth + 1);
        continue;
      }
      if (tag === 'use') {
        const href =
          child.getAttribute('href') ??
          child.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ??
          child.getAttribute('xlink:href') ??
          '';
        if (!href.startsWith('#')) {
          warn('Elemen <use> tanpa referensi lokal dilewati.');
          continue;
        }
        const targetId = href.slice(1);
        const useX = firstNumber(child.getAttribute('x')) ?? 0;
        const useY = firstNumber(child.getAttribute('y')) ?? 0;
        const useTransform = multiply(state.matrix, parseTransformAttr(child.getAttribute('transform') ?? ''));
        const useBase = multiply(useTransform, translateMatrix(useX, useY));
        const useOpacity = firstNumber(attrOrStyle(child, 'opacity')) ?? 1;
        const useState: InheritedState = {
          matrix: useBase,
          opacity: clamp01(state.opacity * (Number.isFinite(useOpacity) ? useOpacity : 1)),
          clips: [...state.clips, ...makeClipRefs(child, useBase)],
          style: makeInheritedStyle(child, state.style),
        };
        const target = symbolNodes.find((s) => s.getAttribute('id') === targetId) ?? elementById.get(targetId);
        if (!target) {
          warn(`<use> merujuk elemen "${targetId}" yang tidak ditemukan.`);
          continue;
        }
        const targetTag = target.localName.toLowerCase();
        if (targetTag === 'symbol') {
          const vbNums = parseNumberList(target.getAttribute('viewBox') ?? '');
          const vbX = vbNums[0] ?? 0;
          const vbY = vbNums[1] ?? 0;
          const vbW = vbNums[2] || parseNumberList(target.getAttribute('width') ?? '')[0] || width;
          const vbH = vbNums[3] || parseNumberList(target.getAttribute('height') ?? '')[0] || height;
          const useW = firstNumber(child.getAttribute('width')) ?? parseNumberList(target.getAttribute('width') ?? '')[0] ?? vbW;
          const useH = firstNumber(child.getAttribute('height')) ?? parseNumberList(target.getAttribute('height') ?? '')[0] ?? vbH;
          const par = (target.getAttribute('preserveAspectRatio') ?? child.getAttribute('preserveAspectRatio') ?? 'xMidYMid meet').trim();
          let sx = useW / vbW;
          let sy = useH / vbH;
          let offX = 0;
          let offY = 0;
          if (par !== 'none') {
            const scale = par.includes('slice') ? Math.max(sx, sy) : Math.min(sx, sy);
            sx = scale;
            sy = scale;
            offX = (useW - vbW * scale) / (par.includes('xMin') ? 0 : par.includes('xMax') ? 1 : 0.5);
            offY = (useH - vbH * scale) / (par.includes('YMin') ? 0 : par.includes('YMax') ? 1 : 0.5);
          }
          let symbolMatrix = multiply(useBase, translateMatrix(offX, offY));
          symbolMatrix = multiply(symbolMatrix, scaleMatrix(sx, sy));
          symbolMatrix = multiply(symbolMatrix, translateMatrix(-vbX, -vbY));
          visitNode(target, { ...useState, matrix: symbolMatrix }, depth + 1);
        } else if (targetTag === 'g' || targetTag === 'svg' || targetTag === 'symbol') {
          visitNode(target, useState, depth + 1);
        } else if (SHAPE_TAGS.has(targetTag as ElementType)) {
          parseShapeElement(target, useState, targetTag as ElementType);
        } else {
          warn(`<use> merujuk elemen <${targetTag}> yang belum didukung.`);
        }
        continue;
      }
      if (SHAPE_TAGS.has(tag as ElementType)) {
        parseShapeElement(child, state, tag as ElementType);
        continue;
      }
      warn(`Elemen <${tag}> tidak didukung dan dilewati.`);
    }
  };

  const rootMatrix = parseTransformAttr(root.getAttribute('transform') ?? '');
  const rootState: InheritedState = {
    matrix: rootMatrix,
    opacity: firstNumber(attrOrStyle(root, 'opacity')) ?? 1,
    clips: makeClipRefs(root, rootMatrix),
    style: makeInheritedStyle(root, {}),
  };
  visitNode(root, rootState, 0);

  /* ---------- Duration from any SMIL element ---------- */
  let maxDur = 0;
  for (const animEl of Array.from(root.querySelectorAll('animate, animateTransform, animateMotion'))) {
    const d = parseClock(animEl.getAttribute('dur'), 0);
    if (d > maxDur) maxDur = d;
  }
  const duration = round(maxDur > 0 ? maxDur : fallbackDuration, 3);

  /* ---------- Animations on imported shape elements ---------- */
  const tracks: Track[] = [];
  for (const { target, el } of pendingRawAnimations) {
    const tag = el.localName.toLowerCase();
    if (tag === 'set' || tag === 'animatecolor') {
      warn(`<${tag}> tidak dieksekusi RONA dan dilewati.`);
      continue;
    }
    if (tag === 'animatemotion' || tag === 'mpath') {
      warningCategories.add('motion');
      continue;
    }
    if (tag !== 'animate' && tag !== 'animatetransform') continue;
    const dur = parseClock(el.getAttribute('dur'), 0);
    if (!(dur > 0)) {
      warn(`<${tag}> tanpa dur valid dilewati.`);
      continue;
    }
    const begin = parseClock(el.getAttribute('begin'), 0);
    const calcMode = (el.getAttribute('calcMode') ?? 'linear').trim().toLowerCase();
    const keyTimesRaw = (el.getAttribute('keyTimes') ?? '').split(';').map((s) => s.trim()).filter(Boolean).map(Number);
    const splinesRaw = (el.getAttribute('keySplines') ?? '')
      .split(';')
      .map((part) => parseNumberList(part))
      .map((nums): Easing => (nums.length >= 4 ? [nums[0], nums[1], nums[2], nums[3]] : 'linear'));

    const valuesRaw: string[] = (() => {
      const values = (el.getAttribute('values') ?? '').split(';').map((s) => s.trim()).filter(Boolean);
      if (values.length) return values;
      const from = (el.getAttribute('from') ?? '').trim();
      const to = (el.getAttribute('to') ?? '').trim();
      if (from && to) return [from, to];
      const by = (el.getAttribute('by') ?? '').trim();
      if (from && by) {
        const a = parseNumberList(from);
        const b = parseNumberList(by);
        if (a.length === b.length && a.length) {
          return [from, a.map((n, i) => formatNumber(n + b[i])).join(' ')];
        }
      }
      return [];
    })();
    if (valuesRaw.length < 2) {
      warn(`<${tag}> tanpa cukup values dilewati.`);
      continue;
    }
    const timesNorm: number[] = [];
    if (keyTimesRaw.length === valuesRaw.length) {
      for (const t of keyTimesRaw) timesNorm.push(Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)));
    } else {
      for (let i = 0; i < valuesRaw.length; i += 1) timesNorm.push(i / (valuesRaw.length - 1));
    }

    const makeKeyframes = (values: (number | string)[]): Keyframe[] => {
      const kfs: Keyframe[] = [];
      for (let i = 0; i < values.length; i += 1) {
        const t = Math.min(duration, Math.max(0, begin + timesNorm[i] * dur));
        const easing: Easing = calcMode === 'spline' ? splinesRaw[Math.min(i, Math.max(0, splinesRaw.length - 1))] ?? 'linear' : 'linear';
        kfs.push({ id: uid('kf'), time: round(t, 4), value: values[i], easing: i === values.length - 1 ? 'linear' : easing });
      }
      return kfs;
    };

    const addTrack = (property: AnimatableProperty, keyframes: Keyframe[]) => {
      const firstVal = keyframes[0]?.value;
      if (keyframes.every((k) => k.value === firstVal)) return;
      tracks.push({ id: uid('tr'), elementId: target.id, property, enabled: true, keyframes });
    };

    if (tag === 'animatetransform') {
      const type = (el.getAttribute('type') ?? 'translate').trim();
      if (type === 'translate') {
        const frames = valuesRaw.map((v) => parseNumberList(v));
        const xs = frames.map((f) => f[0] ?? 0);
        const ys = frames.map((f) => f[1] ?? 0);
        if (ys.some((v) => v !== ys[0])) addTrack('ty', makeKeyframes(ys));
        if (xs.some((v) => v !== xs[0])) addTrack('tx', makeKeyframes(xs));
      } else if (type === 'scale') {
        const frames = valuesRaw.map((v) => parseNumberList(v));
        const xs = frames.map((f) => f[0] ?? 1);
        const ys = frames.map((f) => f[1] ?? f[0] ?? 1);
        if (xs.some((v) => v !== xs[0])) addTrack('scaleX', makeKeyframes(xs));
        if (ys.some((v) => v !== ys[0])) addTrack('scaleY', makeKeyframes(ys));
      } else if (type === 'rotate') {
        const angles = valuesRaw.map((v) => parseNumberList(v)[0] ?? 0);
        if (angles.some((v) => v !== angles[0])) addTrack('rotation', makeKeyframes(angles));
      } else {
        warn(`animateTransform type "${type}" tidak didukung dan dilewati.`);
      }
    } else if (tag === 'animate') {
      const attribute = (el.getAttribute('attributeName') ?? '').trim();
      if (attribute === 'fill' || attribute === 'stroke' || attribute === 'color' || attribute === 'stop-color' || attribute === 'filter') {
        warningCategories.add('color');
      } else if (attribute === 'd') {
        addTrack('d', makeKeyframes(valuesRaw));
      } else if (SUPPORTED_NUMERIC_ATTRS.has(attribute)) {
        const prop = (attribute === 'stroke-width' ? 'strokeWidth' : attribute) as AnimatableProperty;
        const nums = valuesRaw.map((v) => parseNumberList(v)[0]);
        if (nums.some((n) => !Number.isFinite(n))) {
          warn(`Nilai <animate attributeName="${attribute}"> bukan numerik, dilewati.`);
        } else {
          addTrack(prop, makeKeyframes(nums));
        }
      } else {
        warn(`<animate attributeName="${attribute}"> tidak dieksekusi RONA dan dilewati.`);
      }
    }
  }

  if (warningCategories.has('motion')) warn('<animateMotion> tidak didukung dan dilewati.');
  if (warningCategories.has('color')) {
    warn('Animasi warna (fill/stroke/stop-color) tidak didukung runtime RONA dan dilewati (warna statis dipakai).');
  }
  // Move embedded <image> data URIs into the deduplicated asset pool.
  const migratedImages = migrateLegacyImageElements(elements, []);
  for (const msg of migratedImages.warnings) warn(msg);
  for (const [message, count] of warnCounts) {
    warnings.push(count > 1 ? `${message} (x${count})` : message);
  }

  const doc: MotionDocument = {
    ...createBlankDocument(width, height, duration),
    loop: true,
    elements: migratedImages.elements,
    tracks,
    gradients,
    clipPaths,
    assets: migratedImages.assets,
  };
  if (!elements.length) warnings.push('Tidak ada elemen shape yang dikenali di SVG.');
  return { doc, warnings };
}

function stopElsDefaultOffset(gnode: Element, stopEl: Element): number {
  const stops = Array.from(gnode.children).filter((c) => c.localName.toLowerCase() === 'stop');
  const idx = stops.indexOf(stopEl);
  return stops.length > 1 ? idx / (stops.length - 1) : 0;
}
