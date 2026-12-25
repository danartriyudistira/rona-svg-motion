import type { Keyframe, Easing } from '../model/types';

export type TidyStrength = 'gentle' | 'normal' | 'strong';

export interface TidySettings {
  /** Weighted moving-average passes applied to interior values. */
  passes: number;
  /** RDP tolerance as a fraction of the value range. */
  tolerancePct: number;
}

export const TIDY_PRESETS: Record<TidyStrength, TidySettings> = {
  gentle: { passes: 1, tolerancePct: 0.012 },
  normal: { passes: 2, tolerancePct: 0.02 },
  strong: { passes: 3, tolerancePct: 0.038 },
};

export interface TidyResult {
  keyframes: Keyframe[];
  before: number;
  after: number;
  changed: boolean;
  /** True when the keyframes are non-numeric (e.g. path d) and cannot be smoothed. */
  skipped: boolean;
}

function numericValue(k: Keyframe): number | null {
  if (typeof k.value === 'number') return Number.isFinite(k.value) ? k.value : null;
  if (typeof k.value === 'string' && k.value.trim() !== '') {
    const n = Number(k.value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Weighted [0.25, 0.5, 0.25] moving average on interior values; endpoints stay pinned. */
export function smoothNumericSeries(values: number[], passes: number): number[] {
  let cur = [...values];
  const count = cur.length;
  if (count <= 2) return cur;
  for (let pass = 0; pass < Math.max(0, passes); pass += 1) {
    const next = [...cur];
    for (let i = 1; i < count - 1; i += 1) {
      next[i] = cur[i - 1] * 0.25 + cur[i] * 0.5 + cur[i + 1] * 0.25;
    }
    cur = next;
  }
  return cur;
}

/**
 * Tidy recorded / rough keyframes: weighted smoothing on values followed by
 * Ramer–Douglas–Peucker simplification in the time→value plane. Endpoints and
 * timestamps are preserved; only redundant interior keys are removed and
 * interior values are gently smoothed so mouse-recorded motion becomes fluid.
 */
export function tidyKeyframes(
  keyframes: Keyframe[],
  strength: TidyStrength = 'normal',
  settingsOverride?: Partial<TidySettings>,
): TidyResult {
  const original = keyframes;
  const before = original.length;
  const skip = (): TidyResult => ({ keyframes: original, before, after: before, changed: false, skipped: true });
  if (before <= 2) return { keyframes: original, before, after: before, changed: false, skipped: false };

  const values = original.map(numericValue);
  if (values.some((v) => v === null)) return skip();
  const nums = values as number[];

  const settings = { ...TIDY_PRESETS[strength], ...settingsOverride };
  const smoothed = smoothNumericSeries(nums, settings.passes);

  let min = Infinity;
  let max = -Infinity;
  for (const v of smoothed) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min;

  // Constant / nearly constant track collapses to its endpoints.
  if (!(range > 1e-9)) {
    const result = [original[0], original[before - 1]];
    return { keyframes: result, before, after: result.length, changed: result.length !== before, skipped: false };
  }

  const tolerance = Math.max(1e-9, range * settings.tolerancePct);
  const times = original.map((k) => k.time);
  const keep = new Array<boolean>(before).fill(false);
  keep[0] = true;
  keep[before - 1] = true;
  const stack: [number, number][] = [[0, before - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a <= 1) continue;
    const ta = times[a];
    const tb = times[b];
    const va = smoothed[a];
    const vb = smoothed[b];
    const span = tb - ta;
    let maxErr = -1;
    let maxIdx = -1;
    for (let i = a + 1; i < b; i += 1) {
      const u = span > 0 ? (times[i] - ta) / span : 0;
      const expected = va + (vb - va) * u;
      const err = Math.abs(smoothed[i] - expected);
      if (err > maxErr) {
        maxErr = err;
        maxIdx = i;
      }
    }
    if (maxErr > tolerance && maxIdx > a && maxIdx < b) {
      keep[maxIdx] = true;
      stack.push([a, maxIdx], [maxIdx, b]);
    }
  }

  const round = (n: number) => Math.round(n * 10000) / 10000;
  const result: Keyframe[] = [];
  for (let i = 0; i < before; i += 1) {
    if (!keep[i]) continue;
    const src = original[i];
    const isEndpoint = i === 0 || i === before - 1;
    const nextValue = isEndpoint ? nums[i] : round(smoothed[i]);
    result.push({ ...src, value: nextValue, easing: src.easing as Easing });
  }
  // Ensure at least two keys (defensive; endpoints are always kept).
  if (result.length < 2) {
    return { keyframes: original, before, after: before, changed: false, skipped: false };
  }
  const changed =
    result.length !== before ||
    result.some((k, i) => k.value !== original[i].value || k.time !== original[i].time);
  return { keyframes: result, before, after: result.length, changed, skipped: false };
}
