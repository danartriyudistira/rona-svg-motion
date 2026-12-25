import {
  type AttrValue,
  BLEND_MODES,
  type BlendMode,
  type ClipPathDef,
  type ElementType,
  ELEMENT_LABELS,
  type GradientDef,
  type GradientStop,
  type ImageAsset,
  type MatrixTuple,
  type MotionDocument,
  type ProjectFile,
  type ShapeElement,
  type Track,
  type AnimatableProperty,
} from './types';
import { migrateLegacyImageElements, normalizeMime } from './assets';
import { normalizeDoodleBrushData } from '../modules/doodle-brush/types';

let counter = 0;
export function uid(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export const FORMAT = 'rona-svg-motion' as const;
export const VERSION = 1 as const;

export function defaultAttrs(type: ElementType, cx: number, cy: number): Record<string, AttrValue> {
  switch (type) {
    case 'rect':
      return { x: round(cx - 60), y: round(cy - 40), width: 120, height: 80, rx: 12, ry: 12 };
    case 'circle':
      return { cx: round(cx), cy: round(cy), r: 48 };
    case 'ellipse':
      return { cx: round(cx), cy: round(cy), rx: 68, ry: 44 };
    case 'line':
      return { x1: round(cx - 60), y1: round(cy), x2: round(cx + 60), y2: round(cy) };
    case 'polyline':
      return { points: `${round(cx - 60)},${round(cy + 30)} ${round(cx)},${round(cy - 30)} ${round(cx + 60)},${round(cy + 30)}` };
    case 'polygon':
      return { points: `${round(cx)},${round(cy - 45)} ${round(cx + 50)},${round(cy + 35)} ${round(cx - 50)},${round(cy + 35)}` };
    case 'path':
      return { d: `M ${round(cx - 50)} ${round(cy)} L ${round(cx - 15)} ${round(cy - 40)} L ${round(cx + 20)} ${round(cy + 25)} L ${round(cx + 50)} ${round(cy - 25)}` };
    case 'text':
      return { x: round(cx), y: round(cy), text: 'Text', fontSize: 40, fontFamily: 'Segoe UI, sans-serif', fontWeight: 700, textAnchor: 'middle' };
    case 'image':
      return { x: round(cx - 60), y: round(cy - 60), width: 120, height: 120, href: '' };
    case 'doodle-brush':
      return { x: 0, y: 0, width: 640, height: 480 };
  }
}

export function createElement(
  type: ElementType,
  cx: number,
  cy: number,
  overrides: Partial<ShapeElement> = {},
): ShapeElement {
  return {
    id: uid('el'),
    name: defaultName(type),
    type,
    attrs: defaultAttrs(type, cx, cy),
    fill: type === 'line' || type === 'polyline' || type === 'doodle-brush' ? 'none' : '#80ffd2',
    stroke: type === 'line' || type === 'polyline' || type === 'path' ? '#e6fff8' : 'none',
    strokeWidth: type === 'doodle-brush' ? 0 : 4,
    opacity: 1,
    fillOpacity: 1,
    strokeOpacity: 1,
    strokeDashoffset: 0,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    strokeDasharray: '',
    anchorX: 0.5,
    anchorY: 0.5,
    tx: 0,
    ty: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    visible: true,
    locked: false,
    ...overrides,
  };
}

let nameCounters: Record<string, number> = {};
export function defaultName(type: ElementType): string {
  nameCounters[type] = (nameCounters[type] ?? 0) + 1;
  return `${ELEMENT_LABELS[type]} ${nameCounters[type]}`;
}

export function resetNameCounters(elements: ShapeElement[] = []) {
  nameCounters = {};
  for (const el of elements) {
    const match = /^(.+?) (\d+)$/.exec(el.name);
    if (match) {
      const key = match[1].toLowerCase();
      nameCounters[key] = Math.max(nameCounters[key] ?? 0, Number(match[2]));
    }
  }
}

export function normalizeBlendMode(raw: unknown): BlendMode | undefined {
  if (typeof raw !== 'string') return undefined;
  return (BLEND_MODES as string[]).includes(raw) ? (raw as BlendMode) : undefined;
}

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function createBlankDocument(width = 640, height = 480, duration = 3): MotionDocument {
  return {
    width,
    height,
    duration,
    loop: true,
    background: 'transparent',
    elements: [],
    tracks: [],
    gradients: [],
    clipPaths: [],
    assets: [],
  };
}

export function gradientIdFromPaint(paint: string): string | null {
  const m = /^\s*url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*$/.exec(paint ?? '');
  return m ? m[1] : null;
}

export function clamp01(n: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
}

export function normalizeGradient(raw: Partial<GradientDef>): GradientDef {
  const stopsRaw: Partial<GradientStop>[] = Array.isArray(raw.stops) ? raw.stops : [];
  let stops = stopsRaw.map((s, i) => ({
    id: typeof s.id === 'string' && s.id ? s.id : uid('gstop'),
    offset: clamp01(Number(s.offset ?? (stopsRaw.length > 1 ? i / (stopsRaw.length - 1) : 0))),
    color: typeof s.color === 'string' && s.color ? s.color : '#80ffd2',
    opacity: clamp01(Number(s.opacity ?? 1)),
  }));
  if (stops.length < 2) {
    stops = [
      { id: uid('gstop'), offset: 0, color: stops[0]?.color ?? '#80ffd2', opacity: stops[0]?.opacity ?? 1 },
      { id: uid('gstop'), offset: 1, color: '#4fe6da', opacity: 1 },
    ];
  }
  stops.sort((a, b) => a.offset - b.offset);
  const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid('grad'),
    type: raw.type === 'radial' ? 'radial' : 'linear',
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'Gradient',
    units: raw.units === 'userSpaceOnUse' ? 'userSpaceOnUse' : undefined,
    x1: num(raw.x1, 0),
    y1: num(raw.y1, 0),
    x2: num(raw.x2, 1),
    y2: num(raw.y2, 1),
    cx: num(raw.cx, 0.5),
    cy: num(raw.cy, 0.5),
    r: num(raw.r, 0.5),
    stops,
  };
}

function normalizeAssets(raw: unknown): ImageAsset[] {
  if (!Array.isArray(raw)) return [];
  const out: ImageAsset[] = [];
  const seenIds = new Set<string>();
  for (const item of raw as Partial<ImageAsset>[]) {
    if (!item || typeof item !== 'object') continue;
    if (typeof item.id !== 'string' || !item.id || typeof item.data !== 'string') continue;
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    const num = (v: unknown, fallback = 0) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : fallback);
    out.push({
      id: item.id,
      hash: typeof item.hash === 'string' ? item.hash : '',
      name: typeof item.name === 'string' && item.name ? item.name : 'Image',
      mime: normalizeMime(typeof item.mime === 'string' ? item.mime : 'image/png'),
      width: num(item.width),
      height: num(item.height),
      data: item.data,
      bytes: num(item.bytes, Math.floor((item.data.length * 3) / 4)),
      originalBytes: num(item.originalBytes, num(item.bytes, Math.floor((item.data.length * 3) / 4))),
      originalWidth: num(item.originalWidth, num(item.width)),
      originalHeight: num(item.originalHeight, num(item.height)),
      originalMime: normalizeMime(typeof item.originalMime === 'string' ? item.originalMime : 'image/png'),
    });
  }
  return out;
}

function normalizeClipPaths(raw: unknown): ClipPathDef[] {
  if (!Array.isArray(raw)) return [];
  const out: ClipPathDef[] = [];
  for (const cp of raw as Partial<ClipPathDef>[]) {
    if (!cp || typeof cp.id !== 'string' || !Array.isArray(cp.shapes)) continue;
    const shapes = cp.shapes
      .filter((s): s is NonNullable<typeof s> => !!s && typeof s.tag === 'string')
      .filter((s) => ['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'].includes(s.tag))
      .map((s) => ({
        tag: s.tag,
        attrs: s.attrs && typeof s.attrs === 'object' ? s.attrs : {},
        matrix: Array.isArray(s.matrix) && s.matrix.length >= 6 ? (s.matrix.slice(0, 6).map(Number) as MatrixTuple) : undefined,
      }));
    if (shapes.length) out.push({ id: cp.id, shapes });
  }
  return out;
}

export function referencedGradientIds(elements: ShapeElement[]): Set<string> {
  const ids = new Set<string>();
  for (const el of elements) {
    const f = gradientIdFromPaint(el.fill);
    if (f) ids.add(f);
    const s = gradientIdFromPaint(el.stroke);
    if (s) ids.add(s);
  }
  return ids;
}

/** Drops gradient definitions no element references anymore. */
export function pruneUnusedGradients(doc: MotionDocument): MotionDocument {
  if (!doc.gradients?.length) return doc;
  const used = referencedGradientIds(doc.elements);
  const gradients = doc.gradients.filter((g) => used.has(g.id));
  if (gradients.length === doc.gradients.length) return doc;
  return { ...doc, gradients };
}

export function createProject(doc?: MotionDocument, name = 'Untitled'): ProjectFile {
  return { format: FORMAT, version: VERSION, name, document: doc ?? createBlankDocument() };
}

/** Base (un-animated) value of an animatable property. */
export function getBaseValue(el: ShapeElement, property: AnimatableProperty): number | string {
  switch (property) {
    case 'tx':
    case 'ty':
    case 'rotation':
    case 'scaleX':
    case 'scaleY':
    case 'opacity':
    case 'fillOpacity':
    case 'strokeOpacity':
    case 'strokeWidth':
    case 'strokeDashoffset':
      return el[property];
    case 'd':
      return String(el.attrs.d ?? '');
    default:
      return Number(el.attrs[property] ?? 0);
  }
}

export function setElementBaseValue(el: ShapeElement, property: AnimatableProperty, value: number | string): ShapeElement {
  switch (property) {
    case 'tx':
    case 'ty':
    case 'rotation':
    case 'scaleX':
    case 'scaleY':
    case 'opacity':
    case 'fillOpacity':
    case 'strokeOpacity':
    case 'strokeWidth':
    case 'strokeDashoffset':
      return { ...el, [property]: typeof value === 'number' ? value : Number(value) };
    case 'd':
      return { ...el, attrs: { ...el.attrs, d: String(value) } };
    default:
      return { ...el, attrs: { ...el.attrs, [property]: typeof value === 'number' ? value : Number(value) } };
  }
}

export function tracksForElement(doc: MotionDocument, elementId: string): Track[] {
  return doc.tracks.filter((t) => t.elementId === elementId);
}

export function findTrack(doc: MotionDocument, elementId: string, property: AnimatableProperty): Track | undefined {
  return doc.tracks.find((t) => t.elementId === elementId && t.property === property);
}

export function sanitizeProject(input: unknown): ProjectFile {
  const obj = (input ?? {}) as Partial<ProjectFile>;
  if (obj.format !== FORMAT) throw new Error('File ini bukan proyek Rona SVG Motion (.svgm.json).');
  const doc = obj.document as Partial<MotionDocument> | undefined;
  if (!doc || !Array.isArray(doc.elements) || !Array.isArray(doc.tracks)) {
    throw new Error('Struktur dokumen proyek tidak valid.');
  }
  const rawElements: ShapeElement[] = doc.elements.map((el): ShapeElement => ({
    ...el,
    fillOpacity: typeof el.fillOpacity === 'number' ? el.fillOpacity : 1,
    strokeOpacity: typeof el.strokeOpacity === 'number' ? el.strokeOpacity : 1,
    strokeDashoffset: typeof el.strokeDashoffset === 'number' ? el.strokeDashoffset : 0,
    strokeLinecap: el.strokeLinecap ?? 'round',
    strokeLinejoin: el.strokeLinejoin ?? 'round',
    strokeDasharray: typeof el.strokeDasharray === 'string' ? el.strokeDasharray : '',
    anchorX: typeof el.anchorX === 'number' ? el.anchorX : 0.5,
    anchorY: typeof el.anchorY === 'number' ? el.anchorY : 0.5,
    matrix: Array.isArray(el.matrix) && el.matrix.length >= 6 ? (el.matrix.slice(0, 6).map(Number) as MatrixTuple) : undefined,
    fillRule: el.fillRule === 'evenodd' ? 'evenodd' : 'nonzero',
    clipPathIds: Array.isArray(el.clipPathIds) ? el.clipPathIds.filter((v) => typeof v === 'string') : undefined,
    assetId: typeof el.assetId === 'string' && el.assetId ? el.assetId : undefined,
    blendMode: normalizeBlendMode(el.blendMode),
    doodle: el.type === 'doodle-brush' ? normalizeDoodleBrushData(el.doodle) : undefined,
  }));
  // Legacy projects stored data URIs directly in image attrs.href → migrate into asset pool.
  const migrated = migrateLegacyImageElements(rawElements, normalizeAssets(doc.assets));
  const cleanDoc: MotionDocument = {
    width: Number(doc.width) || 640,
    height: Number(doc.height) || 480,
    duration: Math.max(0.1, Number(doc.duration) || 3),
    loop: doc.loop !== false,
    background: typeof doc.background === 'string' ? doc.background : 'transparent',
    elements: migrated.elements,
    tracks: doc.tracks.map((t) => ({ ...t, enabled: t.enabled !== false })),
    gradients: Array.isArray(doc.gradients) ? doc.gradients.map((g) => normalizeGradient(g)) : [],
    clipPaths: normalizeClipPaths(doc.clipPaths),
    assets: migrated.assets,
  };
  return {
    format: FORMAT,
    version: VERSION,
    name: typeof obj.name === 'string' ? obj.name : 'Untitled',
    document: cleanDoc,
  };
}
