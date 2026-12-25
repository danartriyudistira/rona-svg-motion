import type { DoodleBrushStyleSpec } from './brushes';
import { normalizeExtraParams, isDoodleBrushTypeValue, isDoodleMotionValue } from './types';
import type {
  DoodleBrushData,
  DoodleBrushType,
  DoodleExtraParams,
  DoodleMotion,
  DoodleTemplateCategory,
} from './types';
import { createDoodleBrushData } from './types';

export interface BrushTemplateMotion {
  type: DoodleMotion;
  speed: number;
  intensity: number;
  duration: number;
  loopMode: 'once' | 'loop';
  boilFps: number;
  applyMotion?: boolean;
}

export interface BrushTemplate {
  id: string;
  name: string;
  category: DoodleTemplateCategory;
  tags: string[];
  isBuiltIn: boolean;
  brush: DoodleBrushStyleSpec;
  motion: BrushTemplateMotion;
}

export const TEMPLATE_STORAGE_KEY = 'rona.doodle-brush.templates.v1';
export const TEMPLATE_PACK_FORMAT = 'rona-doodle-brush-templates';
export const TEMPLATE_CATEGORIES: { id: DoodleTemplateCategory | 'all' | 'my'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'ink', label: 'Ink' },
  { id: 'neon', label: 'Neon' },
  { id: 'organic', label: 'Organic' },
  { id: 'playful', label: 'Playful' },
  { id: 'sketch', label: 'Sketch' },
  { id: 'my', label: 'My Templates' },
];

const CATEGORY_SET = new Set(['ink', 'neon', 'organic', 'playful', 'sketch', 'custom']);

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function num(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const BUILT_IN_BRUSH_TEMPLATES: BrushTemplate[] = [
  {
    id: 'builtin-comic-ink',
    name: 'Comic Ink',
    category: 'ink',
    tags: ['ink', 'comic', 'bold', 'boil'],
    isBuiltIn: true,
    brush: { type: 'brush_pen', size: 7, color: '#111111', opacity: 1 },
    motion: { type: 'wobble', speed: 1, intensity: 0.85, duration: 1.2, loopMode: 'loop', boilFps: 6, applyMotion: true },
  },
  {
    id: 'builtin-neon-comet',
    name: 'Neon Comet',
    category: 'neon',
    tags: ['neon', 'glow', 'gradient', 'comet'],
    isBuiltIn: true,
    brush: {
      type: 'pen',
      size: 7,
      color: '#22e6ff',
      gradientEndColor: '#ff3df2',
      opacity: 0.95,
      extraParams: { glow: true },
    },
    motion: { type: 'comet', speed: 1.1, intensity: 1.1, duration: 1.6, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-magic-wand',
    name: 'Magic Wand',
    category: 'playful',
    tags: ['magic', 'airbrush', 'purple', 'gold', 'sparkle'],
    isBuiltIn: true,
    brush: {
      type: 'airbrush',
      size: 9,
      color: '#8f5bff',
      gradientEndColor: '#ffd166',
      opacity: 0.95,
      extraParams: { sparkle: true },
    },
    motion: { type: 'sparkle', speed: 1, intensity: 1.1, duration: 1.8, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-chalk-boil',
    name: 'Chalk Boil',
    category: 'sketch',
    tags: ['chalk', 'crayon', 'cream', 'boil'],
    isBuiltIn: true,
    brush: {
      type: 'crayon',
      size: 9,
      color: '#f5f0e1',
      opacity: 0.95,
      extraParams: { grain: true },
    },
    motion: { type: 'wobble', speed: 1, intensity: 0.9, duration: 1.2, loopMode: 'loop', boilFps: 8, applyMotion: true },
  },
  {
    id: 'builtin-liquid-slime',
    name: 'Liquid Slime',
    category: 'organic',
    tags: ['slime', 'green', 'neon', 'goo'],
    isBuiltIn: true,
    brush: {
      type: 'solid',
      size: 16,
      color: '#7cff4f',
      opacity: 0.95,
      extraParams: { glow: true },
    },
    motion: { type: 'goo', speed: 0.7, intensity: 1.25, duration: 2.4, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-calligraphy-reveal',
    name: 'Calligraphy Reveal',
    category: 'ink',
    tags: ['calligraphy', 'gold', 'black', 'reveal', 'once'],
    isBuiltIn: true,
    brush: {
      type: 'calligraphy',
      size: 13,
      color: '#111111',
      gradientEndColor: '#d4af37',
      opacity: 1,
    },
    motion: { type: 'trace', speed: 1, intensity: 1, duration: 2, loopMode: 'once', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-quick-sketch',
    name: 'Quick Sketch',
    category: 'sketch',
    tags: ['pencil', 'graphite', 'sketch', 'scribble'],
    isBuiltIn: true,
    brush: {
      type: 'pencil',
      size: 4,
      color: '#6b6b6b',
      opacity: 0.9,
      extraParams: { grain: true },
    },
    motion: { type: 'scribble', speed: 1, intensity: 0.9, duration: 1, loopMode: 'loop', boilFps: 10, applyMotion: true },
  },
  {
    id: 'builtin-party-trail',
    name: 'Party Trail',
    category: 'playful',
    tags: ['confetti', 'colorful', 'party', 'flow'],
    isBuiltIn: true,
    brush: {
      type: 'confetti',
      size: 8,
      color: '#ff5e7e',
      gradientEndColor: '#ffd15c',
      opacity: 1,
      extraParams: { palette: ['#ff5e7e', '#ffd15c', '#4fe6da', '#8b7cff', '#7cff7a'] },
    },
    motion: { type: 'flow', speed: 1.2, intensity: 1, duration: 1.8, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-marching-stitch',
    name: 'Marching Stitch',
    category: 'ink',
    tags: ['dots', 'stitch', 'dashed', 'march'],
    isBuiltIn: true,
    brush: {
      type: 'dots',
      size: 7,
      color: '#f2e8cf',
      opacity: 1,
      extraParams: { stitch: true },
    },
    motion: { type: 'dash', speed: 1.1, intensity: 1, duration: 1.2, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-dry-sumi',
    name: 'Dry Sumi',
    category: 'ink',
    tags: ['sumi', 'dry', 'ink', 'static', 'artistic'],
    isBuiltIn: true,
    brush: {
      type: 'dry_ink',
      size: 11,
      color: '#0a0a0a',
      opacity: 0.95,
      extraParams: { dry: true },
    },
    motion: { type: 'none', speed: 1, intensity: 1, duration: 1.2, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-highlighter-pulse',
    name: 'Highlighter Pulse',
    category: 'playful',
    tags: ['highlighter', 'marker', 'yellow', 'pulse'],
    isBuiltIn: true,
    brush: {
      type: 'marker',
      size: 20,
      color: '#ffe94a',
      opacity: 0.55,
      extraParams: { highlighter: true },
    },
    motion: { type: 'pulse', speed: 0.9, intensity: 0.85, duration: 1.8, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
  {
    id: 'builtin-rainbow-ribbon',
    name: 'Rainbow Ribbon',
    category: 'organic',
    tags: ['rainbow', 'ribbon', 'gradient', 'flow'],
    isBuiltIn: true,
    brush: {
      type: 'brush_pen',
      size: 9,
      color: '#ff4f6d',
      gradientEndColor: '#7a6bff',
      opacity: 0.95,
      extraParams: { rainbow: true },
    },
    motion: { type: 'flow', speed: 1, intensity: 1, duration: 2, loopMode: 'loop', boilFps: 11, applyMotion: true },
  },
];

export function normalizeBrushTemplate(raw: unknown, opts: { forceCustom?: boolean; builtIn?: boolean } = {}): BrushTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Partial<BrushTemplate>;
  if (typeof src.name !== 'string' || !src.name.trim()) return null;
  const brushRaw = src.brush as Partial<BrushTemplate['brush']> | undefined;
  const motionRaw = src.motion as Partial<BrushTemplate['motion']> | undefined;
  if (!brushRaw || typeof brushRaw !== 'object') return null;
  if (!isDoodleBrushTypeValue(brushRaw.type)) return null;
  if (!motionRaw || !isDoodleMotionValue(motionRaw.type)) return null;
  const categoryRaw = src.category;
  const category: DoodleTemplateCategory =
    opts.forceCustom || !CATEGORY_SET.has(String(categoryRaw))
      ? 'custom'
      : (categoryRaw as DoodleTemplateCategory);
  const tags = Array.isArray(src.tags)
    ? src.tags.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim())
    : [];
  const color = typeof brushRaw.color === 'string' && brushRaw.color.trim() ? brushRaw.color.trim() : '#111111';
  const gradientEndColor =
    typeof brushRaw.gradientEndColor === 'string' && brushRaw.gradientEndColor.trim()
      ? brushRaw.gradientEndColor.trim()
      : undefined;
  const extra = normalizeExtraParams(brushRaw.extraParams);
  const brush: DoodleBrushStyleSpec = {
    type: brushRaw.type as DoodleBrushType,
    size: clamp(num(brushRaw.size, 6), 0.5, 120),
    color,
    opacity: clamp(num(brushRaw.opacity, 1), 0, 1),
  };
  if (gradientEndColor) brush.gradientEndColor = gradientEndColor;
  if (extra) brush.extraParams = extra as DoodleExtraParams;
  const motion: BrushTemplateMotion = {
    type: motionRaw.type,
    speed: clamp(num(motionRaw.speed, 1), 0.1, 5),
    intensity: clamp(num(motionRaw.intensity, 1), 0.1, 3),
    duration: clamp(num(motionRaw.duration, 1.6), 0.05, 20),
    loopMode: motionRaw.loopMode === 'once' ? 'once' : 'loop',
    boilFps: clamp(num(motionRaw.boilFps, motionRaw.type === 'scribble' ? 11 : 7), 3, 30),
    applyMotion: motionRaw.applyMotion !== false,
  };
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : createTemplateId(),
    name: src.name.trim().slice(0, 48),
    category,
    tags,
    isBuiltIn: opts.builtIn ?? false,
    brush,
    motion,
  };
}

let templateCounter = 0;
export function createTemplateId(): string {
  templateCounter += 1;
  return `custom-${Date.now().toString(36)}-${templateCounter.toString(36)}`;
}

export function makeTemplateFromData(name: string, data: DoodleBrushData): BrushTemplate {
  const anim = data.animation;
  const defaults = data.defaults;
  const motionType = anim.motion ?? 'none';
  return normalizeBrushTemplate(
    {
      id: createTemplateId(),
      name: name.trim() || 'My Brush',
      category: 'custom',
      tags: ['custom', motionType],
      isBuiltIn: false,
      brush: {
        type: defaults.type,
        size: defaults.width,
        color: defaults.color,
        gradientEndColor: defaults.gradientEndColor,
        opacity: defaults.opacity,
        extraParams: defaults.extraParams,
      },
      motion: {
        type: motionType,
        speed: anim.speed ?? 1,
        intensity: anim.intensity ?? 1,
        duration: anim.duration,
        loopMode: anim.loopMode ?? 'loop',
        boilFps: anim.boilFps ?? (motionType === 'scribble' ? 11 : 7),
        applyMotion: true,
      },
    },
    { forceCustom: true },
  )!;
}

export function duplicateTemplate(template: BrushTemplate): BrushTemplate {
  const copy = JSON.parse(JSON.stringify(template)) as BrushTemplate;
  copy.id = createTemplateId();
  copy.name = `${template.name} Copy`.slice(0, 48);
  copy.isBuiltIn = false;
  copy.category = 'custom';
  copy.tags = Array.from(new Set([...template.tags, 'custom']));
  return copy;
}

export function loadCustomTemplates(): BrushTemplate[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { templates?: unknown }).templates)
        ? (parsed as { templates: unknown[] }).templates
        : [];
    const out: BrushTemplate[] = [];
    const ids = new Set<string>();
    for (const item of list) {
      const tpl = normalizeBrushTemplate(item, { forceCustom: true });
      if (!tpl) continue;
      if (ids.has(tpl.id)) tpl.id = createTemplateId();
      ids.add(tpl.id);
      out.push(tpl);
    }
    return out;
  } catch {
    return [];
  }
}

export function saveCustomTemplates(templates: BrushTemplate[]): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
    return true;
  } catch {
    return false;
  }
}

export function serializeTemplatePack(templates: BrushTemplate[]): string {
  return JSON.stringify(
    {
      format: TEMPLATE_PACK_FORMAT,
      version: 1,
      name: 'Rona Doodle Brush Templates',
      exportedAt: new Date().toISOString(),
      templates: templates.map((t) => ({ ...t, isBuiltIn: false })),
    },
    null,
    2,
  );
}

export function parseTemplatePack(text: string): BrushTemplate[] {
  const parsed = JSON.parse(text) as unknown;
  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { templates?: unknown }).templates)
      ? (parsed as { templates: unknown[] }).templates
      : null;
  if (!rawList) throw new Error('Format template pack tidak dikenali.');
  const out: BrushTemplate[] = [];
  const ids = new Set<string>();
  for (const item of rawList) {
    const tpl = normalizeBrushTemplate(item, { forceCustom: true });
    if (!tpl) continue;
    if (ids.has(tpl.id)) tpl.id = createTemplateId();
    ids.add(tpl.id);
    out.push(tpl);
  }
  if (!out.length) throw new Error('Tidak ada template valid di dalam file.');
  return out;
}

export function templateToAnimation(template: BrushTemplate): DoodleBrushData['animation'] {
  const m = template.motion;
  return createDoodleBrushData({
    animation: {
      motion: m.type,
      duration: m.duration,
      speed: m.speed,
      intensity: m.intensity,
      loopMode: m.loopMode,
      boilFps: m.boilFps,
    },
  }).animation;
}

export function templatePreviewStroke(template: BrushTemplate) {
  const points: { x: number; y: number }[] = [];
  const n = 26;
  for (let i = 0; i < n; i += 1) {
    const t = i / (n - 1);
    points.push({
      x: 16 + 88 * t,
      y: 30 - 17 * Math.sin(t * Math.PI * 2),
    });
  }
  const b = template.brush;
  return {
    id: `tpl-${template.id}`,
    points,
    color: b.color,
    width: b.size * 0.72,
    opacity: b.opacity,
    brushType: b.type,
    gradientEndColor: b.gradientEndColor,
    extraParams: b.extraParams,
  };
}

export function templateToPreviewData(template: BrushTemplate): DoodleBrushData {
  return createDoodleBrushData({
    strokes: [templatePreviewStroke(template)],
    animation: { ...templateToAnimation(template) },
    defaults: {
      color: template.brush.color,
      width: template.brush.size,
      opacity: template.brush.opacity,
      type: template.brush.type,
      gradientEndColor: template.brush.gradientEndColor,
      extraParams: template.brush.extraParams,
    },
  });
}
