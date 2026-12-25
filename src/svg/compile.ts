import { assetById, dataUriOf } from '../model/assets';
import { normalizeKeyframes } from '../animation/evaluate';
import {
  allocateDoodlePrefix,
  normalizeDoodleBrushData,
  renderDoodleLayerContent,
  renderDoodleMaskDef,
  renderDoodleStyleCss,
  renderDoodleStyleTag,
  type DoodleExportContext,
} from '../modules/doodle-brush';
import {
  baseBBox,
  decomposeMatrix,
  formatNumber,
  identityMatrix,
  isIdentityMatrix,
  matrixAttr,
  parentPivot,
  transformString,
  tupleToMatrix,
} from '../geometry/geometry';
import type { AnimatableProperty, ClipPathDef, MotionDocument, ShapeElement, Track, TransformProp } from '../model/types';
import { TRANSFORM_PROPS } from '../model/types';

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const attrNumber = (value: number) => formatNumber(value, 4);

interface TimingAttrs {
  begin: string;
  dur: string;
  repeat: string;
  calcMode: string;
  keyTimes: string;
  keySplines?: string;
  values: string;
}

function timingFromTrack(
  track: Track,
  duration: number,
  valueFormatter: (v: number | string) => string,
): TimingAttrs | null {
  const norm = normalizeKeyframes(track.keyframes, duration);
  if (!norm) return null;
  const out: TimingAttrs = {
    begin: '0s',
    dur: `${formatNumber(duration, 4)}s`,
    repeat: 'indefinite',
    calcMode: norm.calcMode,
    keyTimes: norm.times.map((t) => formatNumber(t, 5)).join(';'),
    values: norm.values.map(valueFormatter).join(';'),
  };
  if (norm.calcMode === 'spline') {
    out.keySplines = norm.splines.map((s) => s.map((n) => formatNumber(n, 4)).join(' ')).join(';');
  }
  return out;
}

function staticTiming(value: string, duration: number): TimingAttrs {
  return {
    begin: '0s',
    dur: `${formatNumber(duration, 4)}s`,
    repeat: 'indefinite',
    calcMode: 'linear',
    keyTimes: '0;1',
    values: `${value};${value}`,
  };
}

function renderAttrs(attrs: Record<string, string>): string {
  return Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(' ');
}

function animateTransformEl(
  type: 'translate' | 'rotate' | 'scale' | 'skewX',
  timing: TimingAttrs,
): string {
  return `<animateTransform ${renderAttrs({
    attributeName: 'transform',
    type,
    additive: 'sum',
    begin: timing.begin,
    dur: timing.dur,
    repeatCount: timing.repeat,
    fill: 'freeze',
    calcMode: timing.calcMode,
    keyTimes: timing.keyTimes,
    keySplines: timing.keySplines ?? '',
    values: timing.values,
  })} />`;
}

function animateEl(attributeName: string, timing: TimingAttrs): string {
  return `<animate ${renderAttrs({
    attributeName,
    begin: timing.begin,
    dur: timing.dur,
    repeatCount: timing.repeat,
    fill: 'freeze',
    calcMode: timing.calcMode,
    keyTimes: timing.keyTimes,
    keySplines: timing.keySplines ?? '',
    values: timing.values,
  })} />`;
}

function shapeAttrs(el: ShapeElement, doc: MotionDocument): Record<string, string> {
  const out: Record<string, string> = {};
  const a = el.attrs;
  if (el.type === 'image') {
    out.x = attrNumber(Number(a.x ?? 0));
    out.y = attrNumber(Number(a.y ?? 0));
    out.width = attrNumber(Number(a.width ?? 0));
    out.height = attrNumber(Number(a.height ?? 0));
    if (a.preserveAspectRatio) out.preserveAspectRatio = String(a.preserveAspectRatio);
    const asset = assetById(doc, el.assetId);
    const href = asset ? dataUriOf(asset) : String(a.href ?? '');
    out.href = href;
    out['xlink:href'] = href;
    out.opacity = attrNumber(el.opacity);
    if (el.blendMode && el.blendMode !== 'normal') out.style = `mix-blend-mode:${el.blendMode}`;
    return out;
  }
  const keysByType: Record<ShapeElement['type'], string[]> = {
    rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
    circle: ['cx', 'cy', 'r'],
    ellipse: ['cx', 'cy', 'rx', 'ry'],
    line: ['x1', 'y1', 'x2', 'y2'],
    polyline: ['points'],
    polygon: ['points'],
    path: ['d'],
    text: ['x', 'y', 'fontSize', 'fontFamily', 'fontWeight', 'textAnchor'],
    image: [],
    'doodle-brush': [],
  };
  const xmlName: Record<string, string> = {
    fontSize: 'font-size',
    fontFamily: 'font-family',
    fontWeight: 'font-weight',
    textAnchor: 'text-anchor',
  };
  for (const key of keysByType[el.type]) {
    const v = a[key];
    if (v === undefined || v === null) continue;
    if (typeof v === 'number') {
      if ((key === 'rx' || key === 'ry') && v === 0) continue;
      out[xmlName[key] ?? key] = attrNumber(v);
    } else {
      out[xmlName[key] ?? key] = v;
    }
  }
  out.fill = el.fill;
  if (el.fillOpacity !== undefined && el.fillOpacity !== 1) out['fill-opacity'] = attrNumber(el.fillOpacity);
  if (el.fillRule === 'evenodd') out['fill-rule'] = 'evenodd';
  out.stroke = el.stroke && el.stroke !== 'none' ? el.stroke : 'none';
  if (out.stroke !== 'none') {
    out['stroke-width'] = attrNumber(el.strokeWidth);
    if (el.strokeOpacity !== undefined && el.strokeOpacity !== 1) out['stroke-opacity'] = attrNumber(el.strokeOpacity);
    out['stroke-linecap'] = el.strokeLinecap ?? 'round';
    out['stroke-linejoin'] = el.strokeLinejoin ?? 'round';
    if (el.strokeDasharray && el.strokeDasharray.trim()) out['stroke-dasharray'] = el.strokeDasharray.trim();
    if (el.strokeDashoffset) out['stroke-dashoffset'] = attrNumber(el.strokeDashoffset);
  }
  out.opacity = attrNumber(el.opacity);
  if (el.blendMode && el.blendMode !== 'normal') out.style = `mix-blend-mode:${el.blendMode}`;
  return out;
}

function renderClipPaths(clipPaths: ClipPathDef[]): string[] {
  const lines: string[] = [];
  for (const cp of clipPaths) {
    lines.push(`    <clipPath id="${escapeXml(cp.id)}" clipPathUnits="userSpaceOnUse">`);
    for (const sh of cp.shapes) {
      const attrs: Record<string, string> = {};
      for (const [k, v] of Object.entries(sh.attrs)) {
        if (v === undefined || v === null || v === '') continue;
        attrs[k] = typeof v === 'number' ? attrNumber(v) : String(v);
      }
      if (sh.matrix) attrs.transform = matrixAttr(tupleToMatrix(sh.matrix));
      lines.push(`      <${sh.tag} ${renderAttrs(attrs)} />`);
    }
    lines.push('    </clipPath>');
  }
  return lines;
}

function renderDefs(doc: MotionDocument, doodlePrefixes?: Map<string, string>): string[] {
  const lines: string[] = [];
  const gradients = doc.gradients ?? [];
  const clipPaths = doc.clipPaths ?? [];
  const ctx: DoodleExportContext = {
    width: doc.width,
    height: doc.height,
    duration: doc.duration,
    loop: doc.loop,
  };
  const doodleMasks: string[] = [];
  if (doodlePrefixes) {
    for (const el of doc.elements) {
      if (el.type !== 'doodle-brush' || !el.visible) continue;
      const prefix = doodlePrefixes.get(el.id);
      if (!prefix) continue;
      doodleMasks.push(renderDoodleMaskDef(normalizeDoodleBrushData(el.doodle), prefix, ctx));
    }
  }
  if (!gradients.length && !clipPaths.length && !doodleMasks.length) return lines;
  lines.push('  <defs>');
  for (const g of gradients) {
    const stops = [...g.stops].sort((a, b) => a.offset - b.offset);
    const unitsAttr = g.units === 'userSpaceOnUse' ? ' gradientUnits="userSpaceOnUse"' : '';
    const attrs =
      g.type === 'radial'
        ? `id="${escapeXml(g.id)}"${unitsAttr} cx="${attrNumber(g.cx)}" cy="${attrNumber(g.cy)}" r="${attrNumber(g.r)}"`
        : `id="${escapeXml(g.id)}"${unitsAttr} x1="${attrNumber(g.x1)}" y1="${attrNumber(g.y1)}" x2="${attrNumber(g.x2)}" y2="${attrNumber(g.y2)}"`;
    const tag = g.type === 'radial' ? 'radialGradient' : 'linearGradient';
    lines.push(`    <${tag} ${attrs}>`);
    for (const stop of stops) {
      lines.push(
        `      <stop offset="${attrNumber(stop.offset)}" stop-color="${escapeXml(stop.color)}" stop-opacity="${attrNumber(stop.opacity)}" />`,
      );
    }
    lines.push(`    </${tag}>`);
  }
  lines.push(...renderClipPaths(clipPaths));
  lines.push(...doodleMasks);
  lines.push('  </defs>');
  return lines;
}

function renderElement(
  el: ShapeElement,
  tracks: Track[],
  doc: MotionDocument,
  doodleInfo?: { prefix: string; ctx: DoodleExportContext },
): string {
  if (!el.visible) return '';
  const duration = doc.duration;
  const isDoodle = el.type === 'doodle-brush';
  const attrs: Record<string, string> = isDoodle
    ? {
        id: el.id,
        class: `${doodleInfo?.prefix ?? 'doodle-layer'}-layer`,
        'data-layer-type': 'doodle-brush',
        'data-el-id': el.id,
        opacity: attrNumber(el.opacity),
      }
    : { id: el.id, ...shapeAttrs(el, doc) };
  if (el.blendMode && el.blendMode !== 'normal') attrs.style = `mix-blend-mode:${el.blendMode}`;

  const transformTracks = tracks.filter((t) => TRANSFORM_PROPS.includes(t.property as TransformProp));
  const animatedTransform = transformTracks.length > 0;
  const byProp = new Map<AnimatableProperty, Track>();
  for (const t of tracks) byProp.set(t.property, t);

  const hasBaseMatrix = !!el.matrix && !isIdentityMatrix(tupleToMatrix(el.matrix));
  const baseMatrix = hasBaseMatrix ? tupleToMatrix(el.matrix) : null;
  const { cx, cy } = parentPivot(el);

  if (!animatedTransform) {
    const transform = transformString(
      { tx: el.tx, ty: el.ty, rotation: el.rotation, scaleX: el.scaleX, scaleY: el.scaleY },
      cx,
      cy,
      baseMatrix,
    );
    if (transform) attrs.transform = transform;
  }

  const children: string[] = [];

  if (animatedTransform) {
    // Order mirrors buildTransformMatrix:
    // translate(tx,ty) translate(cx,cy) rotate(rot) scale(sx,sy) translate(-cx,-cy)
    const pushTranslate = (prop: 'tx' | 'ty') => {
      const track = byProp.get(prop);
      if (track) {
        const timing = timingFromTrack(track, duration, (v) => {
          const n = Number(v) || 0;
          return prop === 'tx' ? `${attrNumber(n)} 0` : `0 ${attrNumber(n)}`;
        });
        if (timing) children.push(animateTransformEl('translate', timing));
      } else {
        const base = prop === 'tx' ? el.tx : el.ty;
        if (base !== 0) {
          const value = prop === 'tx' ? `${attrNumber(base)} 0` : `0 ${attrNumber(base)}`;
          children.push(animateTransformEl('translate', staticTiming(value, duration)));
        }
      }
    };
    pushTranslate('tx');
    pushTranslate('ty');
    if (cx !== 0 || cy !== 0) {
      children.push(animateTransformEl('translate', staticTiming(`${attrNumber(cx)} ${attrNumber(cy)}`, duration)));
    }
    const rotTrack = byProp.get('rotation');
    if (rotTrack) {
      const timing = timingFromTrack(rotTrack, duration, (v) => attrNumber(Number(v) || 0));
      if (timing) children.push(animateTransformEl('rotate', timing));
    } else if (el.rotation !== 0) {
      children.push(animateTransformEl('rotate', staticTiming(attrNumber(el.rotation), duration)));
    }
    const pushScale = (prop: 'scaleX' | 'scaleY') => {
      const base = prop === 'scaleX' ? el.scaleX : el.scaleY;
      const toValues = (v: number | string) => {
        const n = Number(v);
        const safe = Number.isFinite(n) ? n : 1;
        return prop === 'scaleX' ? `${attrNumber(safe)} 1` : `1 ${attrNumber(safe)}`;
      };
      const track = byProp.get(prop);
      if (track) {
        const timing = timingFromTrack(track, duration, toValues);
        if (timing) children.push(animateTransformEl('scale', timing));
      } else if (base !== 1) {
        children.push(animateTransformEl('scale', staticTiming(toValues(base), duration)));
      }
    };
    pushScale('scaleX');
    pushScale('scaleY');
    if (cx !== 0 || cy !== 0) {
      children.push(animateTransformEl('translate', staticTiming(`${attrNumber(-cx)} ${attrNumber(-cy)}`, duration)));
    }
    if (baseMatrix) {
      // RONA only evaluates translate/rotate/scale/skewX/skewY transforms; decompose the
      // imported affine matrix into static constant tracks appended AFTER our tracks so
      // the combined transform equals ourTransform × baseMatrix.
      const d = decomposeMatrix(baseMatrix);
      if (d.translate[0] !== 0 || d.translate[1] !== 0) {
        children.push(
          animateTransformEl('translate', staticTiming(`${attrNumber(d.translate[0])} ${attrNumber(d.translate[1])}`, duration)),
        );
      }
      if (Math.abs(d.rotate) > 1e-6) {
        children.push(animateTransformEl('rotate', staticTiming(attrNumber(d.rotate), duration)));
      }
      if (Math.abs(d.skewX) > 1e-6) {
        children.push(animateTransformEl('skewX', staticTiming(attrNumber(d.skewX), duration)));
      }
      if (Math.abs(d.scale[0] - 1) > 1e-6 || Math.abs(d.scale[1] - 1) > 1e-6) {
        children.push(animateTransformEl('scale', staticTiming(`${attrNumber(d.scale[0])} ${attrNumber(d.scale[1])}`, duration)));
      }
    }
  }

  for (const track of tracks) {
    if (TRANSFORM_PROPS.includes(track.property as TransformProp)) continue;
    const prop = track.property;
    const attributeName =
      prop === 'strokeWidth'
        ? 'stroke-width'
        : prop === 'fillOpacity'
          ? 'fill-opacity'
          : prop === 'strokeOpacity'
            ? 'stroke-opacity'
            : prop === 'strokeDashoffset'
              ? 'stroke-dashoffset'
              : prop;
    const timing =
      prop === 'd'
        ? timingFromTrack(track, duration, (v) => String(v))
        : timingFromTrack(track, duration, (v) => attrNumber(Number(v) || 0));
    if (!timing) continue;
    if (prop !== 'd' && attrs[attributeName] === undefined) {
      attrs[attributeName] = prop === 'fillOpacity' || prop === 'strokeOpacity' ? '1' : '0';
    }
    children.push(animateEl(attributeName, timing));
  }

  const open = `${el.type} ${renderAttrs(attrs)}`;
  let xml: string;
  if (isDoodle) {
    const ctx: DoodleExportContext =
      doodleInfo?.ctx ?? { width: doc.width, height: doc.height, duration: doc.duration, loop: doc.loop };
    const content = renderDoodleLayerContent(
      el.id,
      normalizeDoodleBrushData(el.doodle),
      doodleInfo?.prefix ?? 'doodle-layer',
      ctx,
    );
    const parts: string[] = children.map((c) => `    ${c}`);
    parts.push(content);
    xml = `  <g ${renderAttrs(attrs)}>\n${parts.join('\n')}\n  </g>`;
  } else if (el.type === 'text') {
    const text = escapeXml(String(el.attrs.text ?? ''));
    if (children.length) {
      xml = `  <${open}>\n    ${children.join('\n    ')}\n    ${text}\n  </text>`;
    } else {
      xml = `  <${open}>${text}</text>`;
    }
  } else if (!children.length) {
    xml = `  <${open} />`;
  } else {
    xml = `  <${open}>\n    ${children.join('\n    ')}\n  </${el.type}>`;
  }

  const clips = el.clipPathIds ?? [];
  for (let i = clips.length - 1; i >= 0; i -= 1) {
    xml = `  <g clip-path="url(#${escapeXml(clips[i])})">\n${xml}\n  </g>`;
  }
  return xml;
}

export function compileToSvg(doc: MotionDocument): string {
  const lines: string[] = [];
  const w = attrNumber(doc.width);
  const h = attrNumber(doc.height);
  const hasImage = doc.elements.some((el) => el.type === 'image' && (el.assetId || el.attrs.href));
  const extraNs = hasImage ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '';
  const ctx: DoodleExportContext = {
    width: doc.width,
    height: doc.height,
    duration: doc.duration,
    loop: doc.loop,
  };
  const usedIds = new Set<string>();
  for (const g of doc.gradients ?? []) usedIds.add(g.id);
  for (const cp of doc.clipPaths ?? []) usedIds.add(cp.id);
  for (const el of doc.elements) usedIds.add(el.id);
  const doodlePrefixes = new Map<string, string>();
  for (const el of doc.elements) {
    if (el.type === 'doodle-brush') {
      doodlePrefixes.set(el.id, allocateDoodlePrefix(el.id, usedIds));
    }
  }
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"${extraNs}>`);
  lines.push(...renderDefs(doc, doodlePrefixes));
  for (const el of doc.elements) {
    if (el.type !== 'doodle-brush' || !el.visible) continue;
    const prefix = doodlePrefixes.get(el.id);
    if (!prefix) continue;
    lines.push(renderDoodleStyleTag(prefix, renderDoodleStyleCss(normalizeDoodleBrushData(el.doodle), prefix)));
  }
  if (doc.background && doc.background !== 'transparent') {
    lines.push(`  <rect x="0" y="0" width="${w}" height="${h}" fill="${escapeXml(doc.background)}" />`);
  }
  for (const el of doc.elements) {
    const tracks = doc.tracks.filter((t) => t.elementId === el.id && t.enabled !== false);
    const prefix = el.type === 'doodle-brush' ? doodlePrefixes.get(el.id) : undefined;
    const xml = renderElement(el, tracks, doc, prefix ? { prefix, ctx } : undefined);
    if (xml) lines.push(xml);
  }
  lines.push('</svg>');
  lines.push('');
  return lines.join('\n');
}
