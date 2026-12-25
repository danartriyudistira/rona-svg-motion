import type { DoodleBrushType, DoodleExtraParams, DoodleStroke } from './types';
import { isDoodleBrushTypeValue } from './types';

export type BrushCap = 'round' | 'butt' | 'square';

export const DEFAULT_CONFETTI_PALETTE = ['#ff5e7e', '#ffd15c', '#4fe6da', '#8b7cff', '#7cff7a'];
export const RAINBOW_STOPS = ['#ff4f6d', '#ffb84f', '#ffe66d', '#5cff8f', '#4fd8ff', '#7a6bff', '#ff5edb'];

function f(n: number, digits = 2): string {
  const r = Math.round(n * 10 ** digits) / 10 ** digits;
  return Number.isFinite(r) ? String(r) : '0';
}

export function normalizeBrushType(raw: unknown, fallback: DoodleBrushType = 'pen'): DoodleBrushType {
  return isDoodleBrushTypeValue(raw) ? raw : fallback;
}

export function extraParamsOf(stroke: Pick<DoodleStroke, 'extraParams'>): DoodleExtraParams {
  return stroke.extraParams ?? {};
}

/** Gradient stroke stops: explicit gradientStops → rainbow flag → color→gradientEndColor. */
export function brushGradientStops(stroke: Pick<DoodleStroke, 'color' | 'gradientEndColor' | 'extraParams'>): string[] | null {
  const extra = extraParamsOf(stroke);
  if (Array.isArray(extra.gradientStops) && extra.gradientStops.length >= 2) {
    return extra.gradientStops as string[];
  }
  if (extra.rainbow === true) return [...RAINBOW_STOPS];
  if (stroke.gradientEndColor && stroke.gradientEndColor !== stroke.color) {
    return [stroke.color, stroke.gradientEndColor];
  }
  return null;
}

export function brushCap(stroke: Pick<DoodleStroke, 'brushType'>): BrushCap {
  switch (stroke.brushType) {
    case 'marker':
    case 'calligraphy':
      return 'butt';
    case 'solid':
      return 'round';
    default:
      return 'round';
  }
}

export function brushWidthMul(stroke: Pick<DoodleStroke, 'brushType'>): number {
  switch (stroke.brushType) {
    case 'brush_pen':
      return 1.12;
    case 'solid':
      return 1.16;
    case 'calligraphy':
      return 1.1;
    case 'pencil':
      return 0.85;
    case 'dry_ink':
      return 1.06;
    default:
      return 1;
  }
}

export function brushOpacityMul(stroke: Pick<DoodleStroke, 'brushType'>): number {
  switch (stroke.brushType) {
    case 'crayon':
      return 0.82;
    case 'pencil':
      return 0.85;
    case 'dry_ink':
      return 0.88;
    case 'airbrush':
      return 0.92;
    default:
      return 1;
  }
}

export interface BrushExtraPass {
  key: string;
  widthMul: number;
  opacityMul: number;
  /** Inherit core layer color (or gradient when present). */
  inheritColor: boolean;
  color?: string;
  gradient?: boolean;
  /** Intrinsic texture dash pattern (actual units); omitted for halo passes. */
  dasharray?: string;
  dashoffset?: number;
  /** Halo passes inherit the core motion dasharray/dashoffset/animation. */
  inheritDash: boolean;
  /** Texture passes follow path `d` motion animations. */
  inheritPathMotion: boolean;
}

export interface ConfettiPass {
  key: string;
  color: string;
  widthMul: number;
  opacityMul: number;
  dasharray: string;
  baseOffset: number;
  period: number;
}

export interface BrushPlan {
  cap: BrushCap;
  widthMul: number;
  opacityMul: number;
  gradientStops: string[] | null;
  /** Intrinsic dash pattern applied only when the motion layer itself has no dash. */
  intrinsicDash?: { dasharray: string; dashoffset: number; period: number };
  extraPasses: BrushExtraPass[];
  /** When set (and the layer has no motion dash), the core is replaced by colored confetti bits. */
  confetti: ConfettiPass[] | null;
}

function paletteOf(stroke: DoodleStroke): string[] {
  const raw = extraParamsOf(stroke).palette;
  if (Array.isArray(raw) && raw.length >= 2) return raw;
  return DEFAULT_CONFETTI_PALETTE;
}

/**
 * Builds a style plan for one stroke. Motion layer builders expand every layer
 * through this plan so preview and export share identical brush behavior.
 */
export function buildBrushPlan(stroke: DoodleStroke, opts: { hasMotionDash: boolean }): BrushPlan {
  const type = stroke.brushType ?? 'pen';
  const w = Math.max(0.5, stroke.width);
  const extra = extraParamsOf(stroke);
  const plan: BrushPlan = {
    cap: brushCap(stroke),
    widthMul: brushWidthMul(stroke),
    opacityMul: brushOpacityMul(stroke),
    gradientStops: brushGradientStops(stroke),
    extraPasses: [],
    confetti: null,
  };

  if (!opts.hasMotionDash) {
    switch (type) {
      case 'dots': {
        const gap = Math.max(3, w * 1.8);
        plan.intrinsicDash = { dasharray: `0.01 ${f(gap)}`, dashoffset: 0, period: 0.01 + gap };
        break;
      }
      case 'confetti': {
        const palette = paletteOf(stroke);
        const bit = 0.055;
        const gap = 0.045;
        const step = bit + gap;
        const period = step * palette.length;
        plan.confetti = palette.map((color, k) => ({
          key: `confetti-${k}`,
          color,
          widthMul: 0.95,
          opacityMul: 1,
          dasharray: `${f(bit, 4)} ${f(period - bit, 4)}`,
          baseOffset: -k * step,
          period,
        }));
        break;
      }
      case 'crayon': {
        plan.extraPasses.push({
          key: 'crayon-grain',
          widthMul: 0.86,
          opacityMul: 0.55,
          inheritColor: true,
          dasharray: `${f(Math.max(1.2, w * 0.75))} ${f(Math.max(0.9, w * 0.42))}`,
          dashoffset: 0,
          inheritDash: false,
          inheritPathMotion: true,
        });
        break;
      }
      case 'pencil': {
        plan.extraPasses.push({
          key: 'pencil-grain',
          widthMul: 0.72,
          opacityMul: 0.5,
          inheritColor: true,
          dasharray: `0.5 ${f(Math.max(1.2, w * 0.55))}`,
          dashoffset: 0.8,
          inheritDash: false,
          inheritPathMotion: true,
        });
        break;
      }
      case 'dry_ink': {
        plan.extraPasses.push({
          key: 'dry-1',
          widthMul: 0.86,
          opacityMul: 0.5,
          inheritColor: true,
          dasharray: `${f(Math.max(3, w * 1.6))} ${f(Math.max(1.2, w * 0.4))}`,
          dashoffset: 0,
          inheritDash: false,
          inheritPathMotion: true,
        });
        plan.extraPasses.push({
          key: 'dry-2',
          widthMul: 0.62,
          opacityMul: 0.4,
          inheritColor: true,
          dasharray: `${f(Math.max(2, w * 0.9))} ${f(Math.max(1.5, w * 0.55))}`,
          dashoffset: w * 0.7,
          inheritDash: false,
          inheritPathMotion: true,
        });
        break;
      }
      default:
        break;
    }
  }

  // Soft halos for airbrush and glow=true brushes (e.g. Neon Comet).
  if (type === 'airbrush') {
    plan.extraPasses.push({
      key: 'air-halo-1',
      widthMul: 2.6,
      opacityMul: 0.16,
      inheritColor: true,
      gradient: !!plan.gradientStops,
      inheritDash: true,
      inheritPathMotion: true,
    });
    plan.extraPasses.push({
      key: 'air-halo-2',
      widthMul: 1.65,
      opacityMul: 0.28,
      inheritColor: true,
      gradient: !!plan.gradientStops,
      inheritDash: true,
      inheritPathMotion: true,
    });
  }
  if (extra.glow === true && type !== 'airbrush') {
    plan.extraPasses.push({
      key: 'glow-1',
      widthMul: 2.5,
      opacityMul: 0.16,
      inheritColor: true,
      gradient: !!plan.gradientStops,
      inheritDash: true,
      inheritPathMotion: true,
    });
    plan.extraPasses.push({
      key: 'glow-2',
      widthMul: 1.65,
      opacityMul: 0.26,
      inheritColor: true,
      gradient: !!plan.gradientStops,
      inheritDash: true,
      inheritPathMotion: true,
    });
  }
  return plan;
}

/** Stroke style from a template/brush snapshot (used when saving current brush). */
export interface DoodleBrushStyleSpec {
  type: DoodleBrushType;
  size: number;
  color: string;
  gradientEndColor?: string;
  opacity: number;
  extraParams?: DoodleExtraParams;
}
