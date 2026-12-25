import {
  base64ToBytes,
  bytesToBase64,
  hashBytes,
  normalizeMime,
  type ImageAssetInput,
} from '../model/assets';

export const MAX_IMAGE_SIDE = 2048;
export const WEBP_QUALITY = 0.82;
export const JPEG_FALLBACK_QUALITY = 0.86;
export const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg']);
export const ALLOWED_IMAGE_EXTENSIONS = /\.(png|jpe?g)$/i;

export function computeTargetSize(
  width: number,
  height: number,
  maxSide = MAX_IMAGE_SIDE,
): { width: number; height: number; scaled: boolean } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const longest = Math.max(w, h);
  if (!(maxSide > 0) || longest <= maxSide) return { width: w, height: h, scaled: false };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scaled: true,
  };
}

function fileMime(file: File): string {
  const declared = normalizeMime(file.type);
  if (ALLOWED_IMAGE_MIMES.has(declared)) return declared;
  if (/\.png$/i.test(file.name)) return 'image/png';
  if (/\.jpe?g$/i.test(file.name)) return 'image/jpeg';
  return declared;
}

export function isSupportedImageFile(file: File): boolean {
  const mime = fileMime(file);
  if (ALLOWED_IMAGE_MIMES.has(mime)) return true;
  return ALLOWED_IMAGE_EXTENSIONS.test(file.name);
}

async function loadImageSource(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      /* fall back to HTMLImageElement */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Gambar tidak dapat didekode.'));
      img.src = url;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    return { source: img, width, height, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), type, quality);
    } catch {
      resolve(null);
    }
  });
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

export interface PreparedImageResult {
  asset: ImageAssetInput;
  originalSize: number;
  finalSize: number;
  convertedFrom: string;
  convertedTo: string;
}

/**
 * Decodes an uploaded JPG/PNG, downscales it to max 2048px on the longest side
 * (aspect preserved), then re-encodes to a smaller embedded asset:
 * - prefers WebP (quality ~0.82) which preserves PNG alpha channel;
 * - falls back to optimized PNG (alpha preserved) / JPEG / original when smaller.
 * Never fills a background, so transparent PNG pixels remain transparent.
 */
export async function prepareImageFile(
  file: File,
  options: { maxSide?: number; webpQuality?: number } = {},
): Promise<PreparedImageResult> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Format tidak didukung. Pilih gambar .jpg / .jpeg atau .png.');
  }
  const originalMime = fileMime(file);
  const originalSize = file.size;
  const originalBytes = new Uint8Array(await file.arrayBuffer());
  const loaded = await loadImageSource(file);
  try {
    if (!(loaded.width > 0 && loaded.height > 0)) throw new Error('Ukuran gambar tidak valid.');
    const target = computeTargetSize(loaded.width, loaded.height, options.maxSide ?? MAX_IMAGE_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) throw new Error('Canvas 2D tidak tersedia untuk memproses gambar.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Transparent canvas: no background fill → PNG alpha survives untouched.
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(loaded.source, 0, 0, target.width, target.height);

    interface Candidate {
      mime: string;
      bytes: Uint8Array;
      label: string;
    }
    const candidates: Candidate[] = [];

    if (!target.scaled) {
      // Original file is allowed as a candidate when dimensions are unchanged.
      candidates.push({ mime: originalMime, bytes: originalBytes, label: 'original' });
    }

    const webp = await canvasToBlob(canvas, 'image/webp', options.webpQuality ?? WEBP_QUALITY);
    if (webp && webp.type === 'image/webp' && webp.size > 0) {
      candidates.push({ mime: 'image/webp', bytes: await blobBytes(webp), label: 'webp' });
    }

    // Alpha-preserving PNG optimization / fallback (also when WebP encoding is unavailable).
    if (originalMime === 'image/png' || !candidates.some((c) => c.mime === 'image/webp')) {
      const png = await canvasToBlob(canvas, 'image/png');
      if (png && png.type === 'image/png' && png.size > 0) {
        candidates.push({ mime: 'image/png', bytes: await blobBytes(png), label: 'png' });
      }
    }

    if (originalMime === 'image/jpeg' && !candidates.some((c) => c.mime === 'image/webp')) {
      const jpg = await canvasToBlob(canvas, 'image/jpeg', JPEG_FALLBACK_QUALITY);
      if (jpg && jpg.type === 'image/jpeg' && jpg.size > 0) {
        candidates.push({ mime: 'image/jpeg', bytes: await blobBytes(jpg), label: 'jpeg' });
      }
    }

    if (!candidates.length) throw new Error('Gagal mengompresi gambar.');

    // Prefer the smallest bytes; when untouched original is among candidates it wins ties
    // (keeps already-optimized files from growing).
    const chosen = candidates.reduce((best, cur) => (cur.bytes.length < best.bytes.length ? cur : best), candidates[0]);
    const hash = hashBytes(chosen.bytes);
    const data = bytesToBase64(chosen.bytes);
    const extension = chosen.mime === 'image/webp' ? '.webp' : chosen.mime === 'image/png' ? '.png' : '.jpg';
    const baseName = (file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
    return {
      asset: {
        hash,
        name: `${baseName}${extension}`,
        mime: chosen.mime,
        width: target.width,
        height: target.height,
        data,
        bytes: chosen.bytes.length,
        originalBytes: originalSize,
        originalWidth: loaded.width,
        originalHeight: loaded.height,
        originalMime,
      },
      originalSize,
      finalSize: chosen.bytes.length,
      convertedFrom: originalMime,
      convertedTo: chosen.mime,
    };
  } finally {
    loaded.close();
  }
}

/** Debug/test helper: decode an embedded asset back to bytes. */
export function decodeAssetData(asset: { data: string }): Uint8Array {
  return base64ToBytes(asset.data);
}
