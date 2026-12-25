export type DoodleMode = 'brush' | 'animate';

export type DoodleMotion =
  | 'none'
  | 'trace'
  | 'flow'
  | 'dash'
  | 'comet'
  | 'wobble'
  | 'scribble'
  | 'goo'
  | 'pulse'
  | 'sparkle';

export type DoodleBrushType =
  | 'pen'
  | 'brush_pen'
  | 'solid'
  | 'marker'
  | 'calligraphy'
  | 'airbrush'
  | 'crayon'
  | 'pencil'
  | 'confetti'
  | 'dots'
  | 'dry_ink';

export const DOODLE_BRUSH_TYPES: DoodleBrushType[] = [
  'pen',
  'brush_pen',
  'solid',
  'marker',
  'calligraphy',
  'airbrush',
  'crayon',
  'pencil',
  'confetti',
  'dots',
  'dry_ink',
];

export type DoodleExtraValue = string | number | boolean | string[];
export type DoodleExtraParams = Record<string, DoodleExtraValue>;

export type DoodleTemplateCategory = 'ink' | 'neon' | 'organic' | 'playful' | 'sketch' | 'custom';

export interface DoodlePoint {
  x: number;
  y: number;
}

export interface DoodleStroke {
  id: string;
  points: DoodlePoint[];
  color: string;
  width: number;
  opacity: number;
  /** Brush type (normalized data always sets this; optional for legacy raw literals). */
  brushType?: DoodleBrushType;
  gradientEndColor?: string;
  extraParams?: DoodleExtraParams;
}

export interface DoodleAnimation {
  /** Backwards-compatible flag: true when `motion !== 'none'`. */
  enabled: boolean;
  /** Motion preset: None + 9 Doodle Brush motions. */
  motion: DoodleMotion;
  /** Reveal window / cycle length in seconds (Wobble & Scribble use boilFps). */
  duration: number;
  /** Playback speed multiplier for non-boil motions. */
  speed: number;
  /** Motion amplitude/intensity multiplier. */
  intensity: number;
  /** Line-boil FPS for Wobble/Scribble (optional: defaults 7 / 11). */
  boilFps?: number;
  /** Loop mode for this layer motion (e.g. Calligraphy Reveal is 'once'). */
  loopMode: 'once' | 'loop';
}

export interface DoodleDefaults {
  color: string;
  width: number;
  opacity: number;
  type: DoodleBrushType;
  gradientEndColor?: string;
  extraParams?: DoodleExtraParams;
}

export interface DoodleBrushData {
  version: 1;
  strokes: DoodleStroke[];
  animation: DoodleAnimation;
  defaults: DoodleDefaults;
}

export const DOODLE_DATA_VERSION = 1 as const;
export const DOODLE_DEFAULT_COLOR = '#80ffd2';
export const DOODLE_DEFAULT_WIDTH = 6;
export const DOODLE_DEFAULT_OPACITY = 1;
export const DOODLE_DEFAULT_BRUSH_TYPE: DoodleBrushType = 'pen';
export const DOODLE_DEFAULT_ANIMATION_DURATION = 1.6;
export const DOODLE_DEFAULT_MOTION: DoodleMotion = 'none';

export interface DoodleBrushDataInput {
  version?: 1;
  strokes?: Array<Partial<DoodleStroke> & Pick<DoodleStroke, 'points'>>;
  animation?: Partial<DoodleAnimation>;
  defaults?: Partial<DoodleDefaults>;
}

export function isDoodleMotionValue(raw: unknown): raw is DoodleMotion {
  return (
    raw === 'none' ||
    raw === 'trace' ||
    raw === 'flow' ||
    raw === 'dash' ||
    raw === 'comet' ||
    raw === 'wobble' ||
    raw === 'scribble' ||
    raw === 'goo' ||
    raw === 'pulse' ||
    raw === 'sparkle'
  );
}

export function isDoodleBrushTypeValue(raw: unknown): raw is DoodleBrushType {
  return (DOODLE_BRUSH_TYPES as string[]).includes(raw as string);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function finiteOr(n: unknown, fallback: number): number {
  const v = Number(n);
  return Number.isFinite(v) ? v : fallback;
}

function validColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const text = raw.trim();
  if (!text || text === 'none' || text === 'transparent') return fallback;
  return text;
}

function optionalColor(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (!text || text === 'none' || text === 'transparent') return undefined;
  return text;
}

export function normalizeExtraParams(raw: unknown): DoodleExtraParams | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: DoodleExtraParams = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
    } else if (Array.isArray(value)) {
      const arr = value.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
      if (arr.length) out[key] = arr;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeDefaults(raw: Partial<DoodleDefaults> | undefined): DoodleDefaults {
  const defaults: DoodleDefaults = {
    color: validColor(raw?.color, DOODLE_DEFAULT_COLOR),
    width: clamp(finiteOr(raw?.width, DOODLE_DEFAULT_WIDTH), 0.5, 200),
    opacity: clamp(finiteOr(raw?.opacity, DOODLE_DEFAULT_OPACITY), 0, 1),
    type: isDoodleBrushTypeValue(raw?.type) ? raw!.type! : DOODLE_DEFAULT_BRUSH_TYPE,
  };
  const gradientEnd = optionalColor(raw?.gradientEndColor);
  if (gradientEnd) defaults.gradientEndColor = gradientEnd;
  const extra = normalizeExtraParams(raw?.extraParams);
  if (extra) defaults.extraParams = extra;
  return defaults;
}

function normalizeAnimation(raw: Partial<DoodleAnimation> | undefined): DoodleAnimation {
  let motion: DoodleMotion;
  if (isDoodleMotionValue(raw?.motion)) {
    motion = raw!.motion!;
  } else if (raw?.enabled === true) {
    // Backwards compatibility: old projects only stored `enabled` for draw-on Trace.
    motion = 'trace';
  } else {
    motion = DOODLE_DEFAULT_MOTION;
  }
  const animation: DoodleAnimation = {
    enabled: motion !== 'none',
    motion,
    duration: clamp(finiteOr(raw?.duration, DOODLE_DEFAULT_ANIMATION_DURATION), 0.05, 120),
    speed: clamp(finiteOr(raw?.speed, 1), 0.1, 5),
    intensity: clamp(finiteOr(raw?.intensity, 1), 0.1, 3),
    loopMode: raw?.loopMode === 'once' ? 'once' : 'loop',
  };
  const boil = Number(raw?.boilFps);
  if (Number.isFinite(boil) && boil > 0) animation.boilFps = clamp(boil, 3, 30);
  return animation;
}

export function createDoodleBrushData(input?: DoodleBrushDataInput): DoodleBrushData {
  const defaults = normalizeDefaults(input?.defaults);
  const rawStrokes = Array.isArray(input?.strokes) ? input!.strokes : [];
  const strokes: DoodleStroke[] = rawStrokes
    .filter((s) => s && Array.isArray(s.points) && s.points.length > 0)
    .map((s, index) => {
      const stroke: DoodleStroke = {
        id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `stroke-${index + 1}`,
        points: s.points.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)),
        color: validColor(s.color, defaults.color),
        width: clamp(finiteOr(s.width, defaults.width), 0.5, 200),
        opacity: clamp(finiteOr(s.opacity, defaults.opacity), 0, 1),
        brushType: isDoodleBrushTypeValue(s.brushType) ? s.brushType : defaults.type,
      };
      const gradientEnd = optionalColor(s.gradientEndColor) ?? defaults.gradientEndColor;
      if (gradientEnd) stroke.gradientEndColor = gradientEnd;
      const extra = normalizeExtraParams(s.extraParams) ?? defaults.extraParams;
      if (extra) stroke.extraParams = extra;
      return stroke;
    });
  return {
    version: DOODLE_DATA_VERSION,
    strokes,
    animation: normalizeAnimation(input?.animation),
    defaults,
  };
}

/** Sanitizes raw persisted / imported doodle data without dropping stroke points. */
export function normalizeDoodleBrushData(raw: unknown): DoodleBrushData {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<DoodleBrushData>;
  const defaults = normalizeDefaults(src.defaults);
  const rawStrokes = Array.isArray(src.strokes) ? src.strokes : [];
  const seen = new Set<string>();
  const strokes: DoodleStroke[] = [];
  rawStrokes.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const rawPoints = Array.isArray(item.points) ? item.points : [];
    const points: DoodlePoint[] = [];
    for (const p of rawPoints) {
      if (!p || typeof p !== 'object') continue;
      const x = Number((p as DoodlePoint).x);
      const y = Number((p as DoodlePoint).y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push({ x, y });
    }
    if (!points.length) return;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `stroke-${index + 1}`;
    if (seen.has(id)) {
      let n = 2;
      while (seen.has(`${id}-${n}`)) n += 1;
      id = `${id}-${n}`;
    }
    seen.add(id);
    const stroke: DoodleStroke = {
      id,
      points,
      color: validColor(item.color, defaults.color),
      width: clamp(finiteOr(item.width, defaults.width), 0.5, 200),
      opacity: clamp(finiteOr(item.opacity, defaults.opacity), 0, 1),
      brushType: isDoodleBrushTypeValue(item.brushType) ? item.brushType : defaults.type,
    };
    const gradientEnd = optionalColor(item.gradientEndColor) ?? defaults.gradientEndColor;
    if (gradientEnd) stroke.gradientEndColor = gradientEnd;
    const extra = normalizeExtraParams(item.extraParams) ?? defaults.extraParams;
    if (extra) stroke.extraParams = extra;
    strokes.push(stroke);
  });
  return {
    version: DOODLE_DATA_VERSION,
    strokes,
    animation: normalizeAnimation(src.animation),
    defaults,
  };
}
