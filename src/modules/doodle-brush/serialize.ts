import { normalizeDoodleBrushData, type DoodleBrushData } from './types';

export const DOODLE_METADATA_ATTR = 'data-doodle-brush';

/** Raw stroke payload embedded into SVG <metadata> (and easily re-imported). */
export function serializeDoodleMetadata(data: DoodleBrushData): string {
  const clean = normalizeDoodleBrushData(data);
  return JSON.stringify({
    version: 1,
    strokes: clean.strokes,
    animation: clean.animation,
    defaults: clean.defaults,
  });
}

export function parseDoodleMetadata(text: string | null | undefined): DoodleBrushData | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text) as unknown;
    if (!raw || typeof raw !== 'object') return null;
    if (!Array.isArray((raw as { strokes?: unknown }).strokes)) return null;
    return normalizeDoodleBrushData(raw);
  } catch {
    return null;
  }
}
