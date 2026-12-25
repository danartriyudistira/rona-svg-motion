import type { DoodleBrushData, DoodlePoint, DoodleStroke } from './types';

function num(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isFinite(r) ? String(r) : '0';
}

/**
 * Converts a raw freehand stroke into a smooth SVG path (Catmull-Rom converted to
 * cubic Bézier). Single-point strokes become a tiny round-capped dot.
 */
export function strokeToPathD(stroke: DoodleStroke): string {
  const pts = stroke.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!pts.length) return '';
  if (pts.length === 1) {
    const p = pts[0];
    return `M ${num(p.x)} ${num(p.y)} L ${num(p.x + 0.01)} ${num(p.y)}`;
  }
  let d = `M ${num(pts[0].x)} ${num(pts[0].y)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1: DoodlePoint = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    const c2: DoodlePoint = { x: p2.x - (p3.x - p1.x) / 6, y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${num(c1.x)} ${num(c1.y)} ${num(c2.x)} ${num(c2.y)} ${num(p2.x)} ${num(p2.y)}`;
  }
  return d;
}

/** Approximate stroke length (polyline through raw points) used for safe dash spacing. */
export function strokePolylineLength(stroke: DoodleStroke): number {
  let total = 0;
  for (let i = 1; i < stroke.points.length; i += 1) {
    const a = stroke.points[i - 1];
    const b = stroke.points[i];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

export interface DoodleBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Bounding box of all drawn strokes including half stroke width, or null when empty. */
export function doodleContentBounds(data: DoodleBrushData): DoodleBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  for (const stroke of data.strokes) {
    const pad = Math.max(0, stroke.width) / 2;
    for (const p of stroke.points) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      any = true;
      minX = Math.min(minX, p.x - pad);
      minY = Math.min(minY, p.y - pad);
      maxX = Math.max(maxX, p.x + pad);
      maxY = Math.max(maxY, p.y + pad);
    }
  }
  if (!any) return null;
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}
