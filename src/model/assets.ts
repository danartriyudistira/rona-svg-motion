import type { ImageAsset, MotionDocument, ShapeElement } from './types';

/** Fast deterministic 64-bit fingerprint (two 32-bit hashes) over raw bytes. */
export function hashBytes(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ b, 0x85ebca6b);
    h2 ^= h2 >>> 13;
  }
  h1 >>>= 0;
  h2 >>>= 0;
  const len = bytes.length >>> 0;
  return (
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    len.toString(16).padStart(8, '0').slice(-8)
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  // btoa is available in browsers and Node 16+ (also in jsdom tests).
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64.replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export interface ParsedDataUri {
  mime: string;
  base64: string;
  bytes: Uint8Array;
}

export function normalizeMime(mime: string): string {
  const m = (mime || '').toLowerCase().split(';')[0].trim();
  if (m === 'image/jpg') return 'image/jpeg';
  return m || 'application/octet-stream';
}

/** Parses a base64 data URI (image/png, image/jpeg, image/webp, …). */
export function parseDataUri(uri: string): ParsedDataUri | null {
  const text = (uri ?? '').trim();
  const m = /^data:([^,]*?),(.*)$/s.exec(text);
  if (!m) return null;
  const header = m[1];
  const payload = m[2];
  if (!/;base64/i.test(header)) return null;
  const mime = normalizeMime(header.split(';')[0] || 'application/octet-stream');
  try {
    const base64 = payload.replace(/\s+/g, '');
    const bytes = base64ToBytes(base64);
    return { mime, base64, bytes };
  } catch {
    return null;
  }
}

export function dataUriOf(asset: ImageAsset): string {
  return `data:${asset.mime};base64,${asset.data}`;
}

export function assetById(doc: MotionDocument, assetId: string | undefined | null): ImageAsset | undefined {
  if (!assetId) return undefined;
  return (doc.assets ?? []).find((a) => a.id === assetId);
}

export function referencedAssetIds(elements: ShapeElement[]): Set<string> {
  const ids = new Set<string>();
  for (const el of elements) if (el.assetId) ids.add(el.assetId);
  return ids;
}

/** Drops embedded image assets no element references anymore (frees data + decoded texture). */
export function pruneUnusedAssets(doc: MotionDocument): MotionDocument {
  if (!doc.assets?.length) return doc;
  const used = referencedAssetIds(doc.elements);
  const assets = doc.assets.filter((a) => used.has(a.id));
  if (assets.length === doc.assets.length) return doc;
  return { ...doc, assets };
}

export function uniqueAssetId(seed: string, existing: ImageAsset[]): string {
  const base = `asset-${seed.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 20)}`;
  const ids = new Set(existing.map((a) => a.id));
  if (!ids.has(base)) return base;
  let n = 2;
  while (ids.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export type ImageAssetInput = Omit<ImageAsset, 'id'> & { id?: string };

export interface AssetPoolResult {
  asset: ImageAsset;
  assets: ImageAsset[];
  reused: boolean;
}

/** Adds an asset to the pool or reuses an existing entry with the same content hash. */
export function addAssetToPool(pool: ImageAsset[], input: ImageAssetInput): AssetPoolResult {
  const existing = pool.find((a) => a.hash === input.hash);
  if (existing) return { asset: existing, assets: pool, reused: true };
  const id =
    input.id && !pool.some((a) => a.id === input.id) ? input.id : uniqueAssetId(input.hash.slice(0, 12), pool);
  const asset: ImageAsset = {
    id,
    hash: input.hash,
    name: input.name || 'Image',
    mime: normalizeMime(input.mime),
    width: Math.max(0, Math.round(input.width || 0)),
    height: Math.max(0, Math.round(input.height || 0)),
    data: input.data,
    bytes: Math.max(0, Math.round(input.bytes || 0)),
    originalBytes: Math.max(0, Math.round(input.originalBytes || input.bytes || 0)),
    originalWidth: Math.max(0, Math.round(input.originalWidth || input.width || 0)),
    originalHeight: Math.max(0, Math.round(input.originalHeight || input.height || 0)),
    originalMime: normalizeMime(input.originalMime || input.mime),
  };
  return { asset, assets: [...pool, asset], reused: false };
}

/**
 * Migrates legacy `<image href="data:…">` elements (pre-asset-pool projects/imports)
 * into the embedded asset pool, deduplicating identical bytes.
 */
export function migrateLegacyImageElements(
  elements: ShapeElement[],
  existingAssets: ImageAsset[],
): { elements: ShapeElement[]; assets: ImageAsset[]; warnings: string[] } {
  let pool = existingAssets;
  const warnings: string[] = [];
  let warnedExternal = false;
  const out = elements.map((el) => {
    if (el.type !== 'image' || el.assetId || !el.attrs.href) return el;
    const href = String(el.attrs.href);
    const parsed = parseDataUri(href);
    if (!parsed) {
      if (href && !href.startsWith('data:') && !warnedExternal) {
        warnedExternal = true;
        warnings.push('Gambar <image> dengan URL eksternal tidak dapat di-embed otomatis; gunakan file lokal.');
      }
      return el;
    }
    const hash = hashBytes(parsed.bytes);
    const w = Number(el.attrs.width) || 0;
    const hgt = Number(el.attrs.height) || 0;
    const res = addAssetToPool(pool, {
      hash,
      name: el.name || 'Image',
      mime: parsed.mime,
      width: w,
      height: hgt,
      data: parsed.base64,
      bytes: parsed.bytes.length,
      originalBytes: parsed.bytes.length,
      originalWidth: w,
      originalHeight: hgt,
      originalMime: parsed.mime,
    });
    pool = res.assets;
    const attrs = { ...el.attrs };
    delete attrs.href;
    return { ...el, assetId: res.asset.id, attrs };
  });
  return { elements: out, assets: pool, warnings };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
