import { buildBrushPlan, brushGradientStops, type BrushCap } from './brushes';
import { strokePolylineLength, strokeToPathD } from './geometry';
import {
  COMET_HEAD_DASH,
  PULSE_KEY_PHASES,
  SCRIBBLE_FRAMES,
  WOBBLE_FRAMES,
  cometLayerOffset,
  cometLayers,
  dashParams,
  doodleBoilFps,
  doodleEffectiveLoop,
  doodleMotionCycleSeconds,
  flowParams,
  gooPathValues,
  lightenColor,
  pulseFactors,
  sampleStrokeAt,
  scribbleExtraPaths,
  scribblePathValues,
  sparkleSeeds,
  starPathD,
  wobblePathValues,
} from './motion';
import { DOODLE_METADATA_ATTR, serializeDoodleMetadata } from './serialize';
import type { DoodleAnimation, DoodleBrushData, DoodleMotion, DoodleStroke } from './types';

export interface DoodleExportContext {
  width: number;
  height: number;
  duration: number;
  loop: boolean;
}

export interface DoodleRevealSpan {
  start: number;
  end: number;
}

function f(n: number, digits = 3): string {
  const r = Math.round(n * 10 ** digits) / 10 ** digits;
  return Number.isFinite(r) ? String(r) : '0';
}

export function escapeDoodleXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeDoodleText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeDoodleCss(css: string): string {
  return css.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

export function sanitizeDoodleIdPart(elId: string): string {
  const clean = (elId || 'layer').replace(/[^A-Za-z0-9_-]/g, '_');
  return clean || 'layer';
}

/**
 * Allocates a unique ID/class prefix for one doodle layer. Registers every
 * derived ID (<prefix>-mask, <prefix>-meta, <prefix>-style, <prefix>-layer) in
 * `usedIds` so masks/styles/defs/gradients never collide with existing defs.
 */
export function allocateDoodlePrefix(elId: string, usedIds: Set<string>): string {
  const base = `doodle-${sanitizeDoodleIdPart(elId)}`;
  const derived = (prefix: string) => [
    prefix,
    `${prefix}-mask`,
    `${prefix}-meta`,
    `${prefix}-style`,
    `${prefix}-layer`,
  ];
  const collides = (prefix: string) =>
    derived(prefix).some((id) => usedIds.has(id)) ||
    Array.from(usedIds).some((id) => id.startsWith(`${prefix}-`));
  let prefix = base;
  let n = 2;
  while (collides(prefix)) {
    prefix = `${base}-${n}`;
    n += 1;
  }
  for (const id of derived(prefix)) usedIds.add(id);
  return prefix;
}

/** Reveal timing window (seconds within document duration) per stroke. */
export function doodleRevealSpans(
  strokeCount: number,
  animation: DoodleAnimation,
  duration: number,
): DoodleRevealSpan[] {
  const n = Math.max(0, Math.floor(strokeCount));
  if (!n) return [];
  const total = Math.max(0.001, Number.isFinite(duration) ? duration : 3);
  const window = Math.min(total, Math.max(0.05, Number(animation.duration) || total));
  const slice = window / n;
  return Array.from({ length: n }, (_, i) => ({ start: i * slice, end: (i + 1) * slice }));
}

export function strokeRevealProgress(
  span: DoodleRevealSpan,
  time: number,
  duration: number,
  loop: boolean,
): number {
  if (!Number.isFinite(time)) return 0;
  const d = Math.max(0.0001, duration);
  const t = loop ? ((time % d) + d) % d : Math.min(d, Math.max(0, time));
  if (t <= span.start) return 0;
  if (t >= span.end) return 1;
  return (t - span.start) / Math.max(1e-6, span.end - span.start);
}

export interface DoodleDashConfig {
  /** pathLength normalized to 1: dash covers the whole path. */
  dasharray: string;
  /** Offset that hides the entire stroke strictly inside the gap (no round-cap dot leak). */
  hiddenOffset: number;
  /** Offset at which drawing starts (full path still hidden at the start point). */
  startOffset: number;
}

/**
 * Computes dash geometry in pathLength=1 units. The gap is made longer than the
 * path plus the round-cap radius so a hidden stroke sits strictly inside the gap
 * (using 1 1 / offset 1 with round linecap leaks a stray dot at the stroke start).
 */
export function doodleDashConfig(stroke: DoodleStroke): DoodleDashConfig {
  const len = Math.max(strokePolylineLength(stroke), 0.5);
  const width = Math.max(0.5, stroke.width);
  const capUnits = (width / 2) / len; // round-cap radius in normalized pathLength units
  const safety = 10 / len;
  const gap = 1 + 2 * capUnits + 2 * safety;
  return {
    dasharray: `1 ${f(gap, 4)}`,
    hiddenOffset: 1 + capUnits + safety,
    startOffset: 1,
  };
}

function revealTimingKeys(
  span: DoodleRevealSpan,
  duration: number,
  hiddenOffset: number,
  startOffset: number,
): { keyTimes: string; values: string } {
  const d = Math.max(1e-6, duration);
  const startFrac = Math.min(1, Math.max(0, span.start / d));
  let endFrac = Math.min(1, Math.max(startFrac, span.end / d));
  if (endFrac - startFrac < 1e-4) endFrac = Math.min(1, startFrac + 1e-4);
  const points: { t: number; v: number }[] = [];
  const push = (t: number, v: number) => {
    const tt = Math.min(1, Math.max(0, t));
    const last = points[points.length - 1];
    if (last && Math.abs(last.t - tt) <= 1e-7) {
      last.v = v;
      return;
    }
    points.push({ t: tt, v });
  };
  if (startFrac <= 1e-6) {
    const quick = Math.min(Math.max(endFrac * 0.25, 1e-5), Math.max(1e-5, endFrac * 0.5));
    push(0, hiddenOffset);
    push(quick, startOffset);
    push(endFrac, 0);
    push(1, 0);
  } else {
    push(0, hiddenOffset);
    push(startFrac, startOffset);
    push(endFrac, 0);
    push(1, 0);
  }
  return {
    keyTimes: points.map((p) => f(p.t, 5)).join(';'),
    values: points.map((p) => f(p.v, 4)).join(';'),
  };
}

function repeatFor(ctx: DoodleExportContext, animation: DoodleAnimation): string {
  if (animation.loopMode === 'once') return '1';
  return ctx.loop ? 'indefinite' : '1';
}

function gradientIdFor(prefix: string, stroke: DoodleStroke): string {
  return `${prefix}-grad-${sanitizeDoodleIdPart(stroke.id)}`;
}

/** Gradient defs (inside the layer <g>) for brushes with gradients/rainbow. */
export function renderDoodleGradientDefs(data: DoodleBrushData, prefix: string): string[] {
  const lines: string[] = [];
  for (const stroke of data.strokes) {
    const stops = brushGradientStops(stroke);
    if (!stops) continue;
    const id = gradientIdFor(prefix, stroke);
    lines.push(
      `      <linearGradient id="${id}" gradientUnits="objectBoundingBox" x1="0" y1="0" x2="1" y2="0">`,
    );
    stops.forEach((color, i) => {
      const offset = stops.length > 1 ? i / (stops.length - 1) : 0;
      lines.push(`        <stop offset="${f(offset, 4)}" stop-color="${escapeDoodleXml(color)}" />`);
    });
    lines.push('      </linearGradient>');
  }
  if (!lines.length) return [];
  return ['    <defs>', ...lines, '    </defs>'];
}

function inkAttrsFrom(opts: {
  color: string;
  width: number;
  opacity: number;
  cap: BrushCap;
  dasharray?: string;
  dashoffset?: number;
  pathLength?: number;
  extraAttrs?: string;
}): string {
  const parts = [
    'fill="none"',
    `stroke="${escapeDoodleXml(opts.color)}"`,
    `stroke-width="${f(opts.width, 2)}"`,
    `stroke-opacity="${f(opts.opacity, 3)}"`,
    `stroke-linecap="${opts.cap}"`,
    'stroke-linejoin="round"',
  ];
  if (opts.dasharray) parts.push(`stroke-dasharray="${escapeDoodleXml(opts.dasharray)}"`);
  if (opts.dashoffset !== undefined) parts.push(`stroke-dashoffset="${f(opts.dashoffset, 4)}"`);
  if (opts.pathLength !== undefined) parts.push(`pathLength="${opts.pathLength}"`);
  if (opts.extraAttrs) parts.push(opts.extraAttrs);
  return parts.join(' ');
}

function animateAttr(
  attr: string,
  dur: number,
  repeat: string,
  values: string,
  extra = '',
): string {
  return `<animate attributeName="${attr}" begin="0s" dur="${f(Math.max(0.01, dur), 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" values="${escapeDoodleXml(values)}"${extra} />`;
}

/**
 * Renders the <mask> definition for one doodle layer. Trace animates the mask
 * strokes with gap-safe dash reveal; all other motions use a full white mask
 * so overlays (Comet tails, Goo bulge, Sparkle stars, halos) are never clipped.
 */
export function renderDoodleMaskDef(
  data: DoodleBrushData,
  prefix: string,
  ctx: DoodleExportContext,
): string {
  const margin = 64;
  const x = -margin;
  const y = -margin;
  const w = Math.max(1, ctx.width) + margin * 2;
  const h = Math.max(1, ctx.height) + margin * 2;
  const lines: string[] = [];
  lines.push(
    `    <mask id="${prefix}-mask" maskUnits="userSpaceOnUse" x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" style="mask-type:luminance">`,
  );
  lines.push(`      <rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="#000000" />`);
  if (data.animation.motion !== 'trace') {
    lines.push(`      <rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="#ffffff" />`);
    lines.push('    </mask>');
    return lines.join('\n');
  }
  const spans = doodleRevealSpans(data.strokes.length, data.animation, ctx.duration);
  const repeat = repeatFor(ctx, data.animation);
  data.strokes.forEach((stroke, index) => {
    const d = strokeToPathD(stroke);
    if (!d) return;
    const plan = buildBrushPlan(stroke, { hasMotionDash: false });
    const widths: { width: number; cap: BrushCap }[] = [
      { width: Math.max(0.5, stroke.width * plan.widthMul), cap: plan.cap },
      ...plan.extraPasses
        .filter((p) => p.inheritDash)
        .map((p) => ({ width: Math.max(0.5, stroke.width * plan.widthMul * p.widthMul), cap: plan.cap })),
    ];
    for (const item of widths) {
      const maskStroke: DoodleStroke = { ...stroke, width: item.width };
      const dash = doodleDashConfig(maskStroke);
      const timing = revealTimingKeys(spans[index], ctx.duration, dash.hiddenOffset, dash.startOffset);
      lines.push(
        `      <path d="${escapeDoodleXml(d)}" fill="none" stroke="#ffffff" stroke-width="${f(item.width, 2)}" stroke-linecap="${item.cap}" stroke-linejoin="round" pathLength="1" stroke-dasharray="${dash.dasharray}" stroke-dashoffset="${f(dash.hiddenOffset, 4)}">`,
      );
      lines.push(
        `        <animate attributeName="stroke-dashoffset" begin="0s" dur="${f(Math.max(0.01, ctx.duration))}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" keyTimes="${timing.keyTimes}" values="${timing.values}" />`,
      );
      lines.push('      </path>');
    }
  });
  lines.push('    </mask>');
  return lines.join('\n');
}

/** Scoped static stylesheet for one doodle layer (no animations/transitions). */
export function renderDoodleStyleCss(_data: DoodleBrushData, prefix: string): string {
  return `.${prefix}-layer .${prefix}-ink path{fill:none;stroke-linejoin:round}`;
}

interface ExportSpec {
  d: string;
  color: string;
  width: number;
  opacity: number;
  dasharray?: string;
  dashoffset?: number;
  pathLength?: number;
  children: string[];
  passName: string;
}

function cloneSelectedAnimations(children: string[], allow: (attr: string) => boolean): string[] {
  return children.filter((child) => {
    const m = /attributeName="([^"]+)"/.exec(child);
    return m ? allow(m[1]) : false;
  });
}

function renderStrokeMotionLines(
  stroke: DoodleStroke,
  index: number,
  motion: DoodleMotion,
  animation: DoodleAnimation,
  ctx: DoodleExportContext,
  prefix: string,
): string[] {
  const baseD = strokeToPathD(stroke);
  if (!baseD) return [];
  const lines: string[] = [];
  const cls = `class="${prefix}-stroke"`;
  const sid = `data-stroke-id="${escapeDoodleXml(stroke.id)}"`;
  const cycle = doodleMotionCycleSeconds(motion, animation);
  const repeat = repeatFor(ctx, animation);
  const intensity = animation.intensity ?? 1;
  const gradStops = brushGradientStops(stroke);
  const gradUrl = gradStops ? `url(#${gradientIdFor(prefix, stroke)})` : null;

  const emitPath = (
    spec: ExportSpec,
    opts: {
      color: string;
      width: number;
      opacity: number;
      cap: BrushCap;
      dasharray?: string;
      dashoffset?: number;
      pathLength?: number;
      children: string[];
    },
  ) => {
    const attrs = inkAttrsFrom({
      color: opts.color,
      width: opts.width,
      opacity: opts.opacity,
      cap: opts.cap,
      dasharray: opts.dasharray,
      dashoffset: opts.dashoffset,
      pathLength: opts.pathLength,
    });
    if (opts.children.length) {
      lines.push(`      <path ${cls} ${sid} d="${escapeDoodleXml(spec.d)}" ${attrs}>`);
      for (const c of opts.children) lines.push(`        ${c}`);
      lines.push('      </path>');
    } else {
      lines.push(`      <path ${cls} ${sid} d="${escapeDoodleXml(spec.d)}" ${attrs} />`);
    }
  };

  /** Expands one motion layer into brush pass(es) with gradient/glow/texture. */
  const emitStyled = (spec: ExportSpec): void => {
    const hasMotionDash = !!spec.dasharray;
    const plan = buildBrushPlan(stroke, { hasMotionDash });
    // Confetti brush replaces the core with palette-colored dash bits.
    if (plan.confetti && !hasMotionDash) {
      const dAnim = cloneSelectedAnimations(spec.children, (a) => a === 'd');
      plan.confetti.forEach((cp, k) => {
        emitPath(
          { ...spec, passName: `${spec.passName}-${cp.key}` },
          {
            color: cp.color,
            width: spec.width * cp.widthMul,
            opacity: spec.opacity * cp.opacityMul,
            cap: 'round',
            dasharray: cp.dasharray,
            dashoffset: cp.baseOffset,
            pathLength: 1,
            children: dAnim,
          },
        );
        void k;
      });
      return;
    }
    const intrinsic = !hasMotionDash ? plan.intrinsicDash : undefined;
    const coreDasharray = spec.dasharray ?? intrinsic?.dasharray;
    const coreDashoffset = spec.dasharray ? spec.dashoffset : intrinsic?.dashoffset;
    const coreColor = gradUrl ?? spec.color;
    emitPath(spec, {
      color: coreColor,
      width: spec.width * plan.widthMul,
      opacity: spec.opacity * plan.opacityMul,
      cap: plan.cap,
      dasharray: coreDasharray,
      dashoffset: coreDashoffset,
      pathLength: spec.pathLength,
      children: spec.children,
    });
    for (const pass of plan.extraPasses) {
      if (pass.inheritDash) {
        const inheritedChildren = cloneSelectedAnimations(
          spec.children,
          (a) => a === 'd' || a === 'stroke-dashoffset',
        );
        const passColor = pass.gradient && gradUrl ? gradUrl : spec.color;
        emitPath({ ...spec, passName: `${spec.passName}-${pass.key}` }, {
          color: passColor,
          width: spec.width * pass.widthMul,
          opacity: spec.opacity * pass.opacityMul,
          cap: plan.cap,
          dasharray: coreDasharray,
          dashoffset: coreDashoffset,
          pathLength: spec.pathLength,
          children: inheritedChildren,
        });
      } else {
        const pathChildren = cloneSelectedAnimations(spec.children, (a) => a === 'd');
        const passColor = pass.gradient && gradUrl ? gradUrl : spec.color;
        emitPath({ ...spec, passName: `${spec.passName}-${pass.key}` }, {
          color: passColor,
          width: spec.width * pass.widthMul,
          opacity: spec.opacity * pass.opacityMul,
          cap: plan.cap,
          dasharray: pass.dasharray,
          dashoffset: pass.dashoffset,
          children: pathChildren,
        });
      }
    }
  };

  const baseSpec = (over: Partial<ExportSpec> = {}): ExportSpec => ({
    d: baseD,
    color: stroke.color,
    width: stroke.width,
    opacity: stroke.opacity,
    children: [],
    passName: 'base',
    ...over,
  });

  switch (motion) {
    case 'none':
    case 'trace': {
      emitStyled(baseSpec());
      break;
    }
    case 'flow': {
      // Party Trail: confetti palette flowing along the stroke.
      if (stroke.brushType === 'confetti') {
        const plan = buildBrushPlan(stroke, { hasMotionDash: false });
        if (plan.confetti) {
          for (const cp of plan.confetti) {
            const o0 = cp.baseOffset;
            const o1 = cp.baseOffset - cp.period;
            emitPath(baseSpec({ passName: `confetti-${cp.key}` }), {
              color: cp.color,
              width: stroke.width * cp.widthMul,
              opacity: stroke.opacity * cp.opacityMul,
              cap: 'round',
              dasharray: cp.dasharray,
              dashoffset: o0,
              pathLength: 1,
              children: [animateAttr('stroke-dashoffset', cycle, repeat, `${f(o0, 4)};${f(o1, 4)}`)],
            });
          }
          break;
        }
      }
      const p = flowParams(stroke);
      emitStyled(baseSpec({ opacity: stroke.opacity * 0.5, passName: 'flow-base' }));
      emitStyled(
        baseSpec({
          color: lightenColor(stroke.color, 0.35),
          passName: 'flow-overlay',
          dasharray: `${f(p.dash, 2)} ${f(p.gap, 2)}`,
          dashoffset: 0,
          children: [animateAttr('stroke-dashoffset', cycle, repeat, `0;-${f(p.period, 2)}`)],
        }),
      );
      break;
    }
    case 'dash': {
      const p = dashParams(stroke);
      emitStyled(
        baseSpec({
          passName: 'dash',
          dasharray: `${f(p.dash, 2)} ${f(p.gap, 2)}`,
          dashoffset: 0,
          children: [animateAttr('stroke-dashoffset', cycle, repeat, `0;-${f(p.period, 2)}`)],
        }),
      );
      break;
    }
    case 'comet': {
      emitStyled(baseSpec({ opacity: stroke.opacity * 0.24, passName: 'comet-base' }));
      cometLayers(stroke).forEach((spec, li) => {
        const o0 = cometLayerOffset(spec.dash, 0);
        const o1 = cometLayerOffset(spec.dash, 1);
        emitStyled(
          baseSpec({
            color: spec.color,
            width: stroke.width * spec.widthFactor,
            opacity: stroke.opacity * spec.opacity,
            pathLength: 1,
            dasharray: `${f(spec.dash, 4)} ${f(1 - spec.dash, 4)}`,
            dashoffset: o0,
            passName: `comet-${li}`,
            children: [animateAttr('stroke-dashoffset', cycle, repeat, `${f(o0, 4)};${f(o1, 4)}`)],
          }),
        );
      });
      break;
    }
    case 'wobble': {
      const values = wobblePathValues(stroke, intensity);
      const all = [...values, values[0]];
      const keyTimes = Array.from({ length: all.length }, (_, i) => f(i / (all.length - 1), 5)).join(';');
      emitStyled(
        baseSpec({
          d: values[0],
          passName: 'wobble',
          children: [
            `<animate attributeName="d" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="discrete" keyTimes="${keyTimes}" values="${escapeDoodleXml(all.join(';'))}" />`,
          ],
        }),
      );
      break;
    }
    case 'scribble': {
      const values = scribblePathValues(stroke, intensity);
      const all = [...values, values[0]];
      const keyTimes = Array.from({ length: all.length }, (_, i) => f(i / (all.length - 1), 5)).join(';');
      emitStyled(
        baseSpec({
          d: values[0],
          passName: 'scribble',
          children: [
            `<animate attributeName="d" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="discrete" keyTimes="${keyTimes}" values="${escapeDoodleXml(all.join(';'))}" />`,
          ],
        }),
      );
      for (const extraD of scribbleExtraPaths(stroke, intensity)) {
        emitPath(
          baseSpec({ d: extraD, width: Math.max(1, stroke.width * 0.85), opacity: stroke.opacity * 0.85, passName: 'scribble-extra' }),
          {
            color: stroke.color,
            width: Math.max(1, stroke.width * 0.85),
            opacity: stroke.opacity * 0.85,
            cap: 'round',
            children: [
              `<animate attributeName="opacity" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="discrete" keyTimes="0;0.25;0.5;0.75;1" values="0;0;1;1;0" />`,
            ],
          },
        );
      }
      break;
    }
    case 'goo': {
      const values = gooPathValues(stroke, intensity);
      const keyTimes = Array.from({ length: values.length }, (_, i) => f(i / (values.length - 1), 5)).join(';');
      emitStyled(
        baseSpec({
          d: values[0],
          passName: 'goo',
          children: [
            `<animate attributeName="d" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" keyTimes="${keyTimes}" values="${escapeDoodleXml(values.join(';'))}" />`,
          ],
        }),
      );
      break;
    }
    case 'pulse': {
      const widthVals: string[] = [];
      const opacityVals: string[] = [];
      for (const p of PULSE_KEY_PHASES) {
        const fct = pulseFactors(p, intensity);
        widthVals.push(f(stroke.width * fct.width, 3));
        opacityVals.push(f(stroke.opacity * fct.opacity, 3));
      }
      const keyTimes = PULSE_KEY_PHASES.map((p) => f(p, 3)).join(';');
      emitStyled(
        baseSpec({
          opacity: stroke.opacity * pulseFactors(0, intensity).opacity,
          passName: 'pulse',
          children: [
            `<animate attributeName="stroke-width" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" keyTimes="${keyTimes}" values="${widthVals.join(';')}" />`,
            `<animate attributeName="stroke-opacity" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" keyTimes="${keyTimes}" values="${opacityVals.join(';')}" />`,
          ],
        }),
      );
      break;
    }
    case 'sparkle': {
      emitStyled(baseSpec({ passName: 'sparkle-base' }));
      const specs = sparkleSeeds(stroke, intensity);
      specs.forEach((spec, si) => {
        const pos = sampleStrokeAt(stroke, spec.u);
        const keyTimes = [0, spec.start, spec.start + spec.window / 2, spec.start + spec.window, 1]
          .map((t) => f(Math.min(1, Math.max(0, t)), 5))
          .join(';');
        const opacityVals = [0, 0, stroke.opacity, 0, 0].map((v) => f(v, 3)).join(';');
        const scaleVals = '0.45;0.45;1.2;0.45;0.45';
        lines.push(
          `      <g transform="translate(${f(pos.x, 2)} ${f(pos.y, 2)}) rotate(${f(spec.rotation, 1)})">`,
        );
        lines.push(
          `        <path class="${prefix}-sparkle" data-sparkle-index="${si}" d="${escapeDoodleXml(starPathD(spec.radius))}" fill="${escapeDoodleXml(spec.color)}" stroke="none" opacity="0">`,
        );
        lines.push(
          `          <animate attributeName="opacity" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" keyTimes="${keyTimes}" values="${opacityVals}" />`,
        );
        lines.push(
          `          <animateTransform attributeName="transform" type="scale" begin="0s" dur="${f(cycle, 4)}s" repeatCount="${repeat}" fill="freeze" calcMode="linear" keyTimes="${keyTimes}" values="${scaleVals}" />`,
        );
        lines.push('        </path>');
        lines.push('      </g>');
      });
      break;
    }
    default: {
      emitStyled(baseSpec());
      break;
    }
  }
  return lines;
}

/** Metadata + gradient defs + masked ink group placed inside the layer <g>. */
export function renderDoodleLayerContent(
  elId: string,
  data: DoodleBrushData,
  prefix: string,
  ctx: DoodleExportContext,
): string {
  const metadataPayload = escapeDoodleText(serializeDoodleMetadata(data));
  const lines: string[] = [];
  lines.push(
    `    <metadata id="${prefix}-meta" ${DOODLE_METADATA_ATTR}="${escapeDoodleXml(elId)}" data-format="doodle-brush-v1">${metadataPayload}</metadata>`,
  );
  lines.push(...renderDoodleGradientDefs(data, prefix));
  lines.push(`    <g class="${prefix}-ink" mask="url(#${prefix}-mask)">`);
  const motion = data.animation.motion ?? 'none';
  data.strokes.forEach((stroke, index) => {
    lines.push(...renderStrokeMotionLines(stroke, index, motion, data.animation, ctx, prefix));
  });
  lines.push('    </g>');
  return lines.join('\n');
}

/** Style element XML for root export (unique id per layer). */
export function renderDoodleStyleTag(prefix: string, css: string): string {
  return `  <style id="${prefix}-style">${escapeDoodleCss(css)}</style>`;
}
