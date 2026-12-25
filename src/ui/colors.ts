import { gradientIdFromPaint } from '../model/document';
import type { GradientDef } from '../model/types';
import type { GradientPreset } from '../state/store';

export interface SwatchGroup {
  name: string;
  colors: string[];
}

export const COLOR_GROUPS: SwatchGroup[] = [
  {
    name: 'RONA',
    colors: ['#0c0e10', '#14171a', '#1c2227', '#2b3137', '#8b96a1', '#dbe3ea', '#f3f6f9', '#ffffff'],
  },
  {
    name: 'Mint / Aqua',
    colors: ['#80ffd2', '#4fe6da', '#2bb6ad', '#3d7f6d', '#173a32', '#b8ffe9', '#0e5a52', '#062a27'],
  },
  {
    name: 'Warm',
    colors: ['#ff6b7f', '#ff5a72', '#ff9d5a', '#ffb454', '#ffd866', '#ffe9a8', '#ff5ea8', '#b388ff'],
  },
  {
    name: 'Cool',
    colors: ['#5aa9ff', '#7c6cff', '#38bdf8', '#a8ff60', '#2dd4bf', '#0ea5e9', '#6366f1', '#1e3a8a'],
  },
];

export const PALETTE_COLORS: string[] = COLOR_GROUPS.flatMap((g) => g.colors);

export const GRADIENT_PRESET_LIST: GradientPreset[] = [
  {
    name: 'Mint Fade',
    angle: 90,
    stops: [
      { offset: 0, color: '#80ffd2', opacity: 1 },
      { offset: 1, color: '#4fe6da', opacity: 0.12 },
    ],
  },
  {
    name: 'Aqua Glow',
    type: 'radial',
    stops: [
      { offset: 0, color: '#b8ffe9', opacity: 1 },
      { offset: 0.55, color: '#4fe6da', opacity: 0.85 },
      { offset: 1, color: '#062a27', opacity: 0.2 },
    ],
  },
  {
    name: 'Sunset',
    angle: 35,
    stops: [
      { offset: 0, color: '#ffd866', opacity: 1 },
      { offset: 0.5, color: '#ff5ea8', opacity: 1 },
      { offset: 1, color: '#7c6cff', opacity: 1 },
    ],
  },
  {
    name: 'Ocean',
    angle: 0,
    stops: [
      { offset: 0, color: '#4fe6da', opacity: 1 },
      { offset: 1, color: '#1e3a8a', opacity: 1 },
    ],
  },
  {
    name: 'Ember',
    angle: 90,
    stops: [
      { offset: 0, color: '#ffe9a8', opacity: 1 },
      { offset: 0.5, color: '#ff9d5a', opacity: 1 },
      { offset: 1, color: '#ff5a72', opacity: 1 },
    ],
  },
  {
    name: 'Chrome',
    angle: 90,
    stops: [
      { offset: 0, color: '#f3f6f9', opacity: 1 },
      { offset: 0.5, color: '#8b96a1', opacity: 1 },
      { offset: 1, color: '#2b3137', opacity: 1 },
    ],
  },
];

export function gradientCss(stops: { offset: number; color: string; opacity?: number }[], angle = 135): string {
  const parts = [...stops]
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `${hexToRgba(s.color, s.opacity ?? 1)} ${Math.round(s.offset * 100)}%`);
  return `linear-gradient(${angle}deg, ${parts.join(', ')})`;
}

export function hexToRgba(hex: string, opacity: number): string {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 0xff}, ${(n >> 8) & 0xff}, ${n & 0xff}, ${opacity})`;
}

export function presetCss(preset: GradientPreset): string {
  const stops = [...preset.stops]
    .sort((a, b) => a.offset - b.offset)
    .map((s) => `${hexToRgba(s.color, s.opacity ?? 1)} ${Math.round(s.offset * 100)}%`)
    .join(', ');
  if (preset.type === 'radial') return `radial-gradient(circle, ${stops})`;
  return `linear-gradient(${(preset.angle ?? 90) + 90}deg, ${stops})`;
}

export function paintPreview(paint: string, gradients: GradientDef[]): string {
  if (!paint || paint === 'none' || paint === 'transparent') {
    return 'repeating-conic-gradient(#2b3137 0% 25%, #171b21 0% 50%) 50% / 8px 8px';
  }
  const gid = gradientIdFromPaint(paint);
  if (gid) {
    const g = gradients.find((gd) => gd.id === gid);
    if (g) {
      const stops = [...g.stops]
        .sort((a, b) => a.offset - b.offset)
        .map((s) => `${hexToRgba(s.color, s.opacity)} ${Math.round(s.offset * 100)}%`)
        .join(', ');
      if (g.type === 'radial') {
        return `radial-gradient(circle at ${Math.round(g.cx * 100)}% ${Math.round(g.cy * 100)}%, ${stops})`;
      }
      const angle = (Math.atan2(g.x2 - g.x1, g.y2 - g.y1) * 180) / Math.PI;
      return `linear-gradient(${angle}deg, ${stops})`;
    }
    return '#555';
  }
  return paint;
}

export function isHexColor(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v);
}

const RECENT_KEY = 'rsm-recent-colors';

export function loadRecentColors(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === 'string' && isHexColor(c)).slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function pushRecentColor(color: string): void {
  if (!isHexColor(color)) return;
  const next = [color, ...loadRecentColors().filter((c) => c.toLowerCase() !== color.toLowerCase())].slice(0, 10);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}
