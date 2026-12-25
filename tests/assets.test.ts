import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/state/store';
import { usePlayback } from '../src/state/playback';
import { createElement } from '../src/model/document';
import { compileToSvg } from '../src/svg/compile';
import { validateSvgForRona } from '../src/svg/validate';
import { importSvgText } from '../src/svg/import';
import { evaluateElement } from '../src/animation/evaluate';
import {
  addAssetToPool,
  base64ToBytes,
  bytesToBase64,
  dataUriOf,
  hashBytes,
  parseDataUri,
  pruneUnusedAssets,
  type ImageAssetInput,
} from '../src/model/assets';
import { computeTargetSize, isSupportedImageFile } from '../src/io/imageImport';
import type { MotionDocument, Track } from '../src/model/types';
import type { ImageAsset } from '../src/model/types';

function pngBytes(label: string): Uint8Array {
  return new TextEncoder().encode(label);
}

function makeAssetInput(bytes: Uint8Array, overrides: Partial<ImageAssetInput> = {}): ImageAssetInput {
  const hash = hashBytes(bytes);
  return {
    hash,
    name: 'photo.png',
    mime: 'image/webp',
    width: 240,
    height: 120,
    data: bytesToBase64(bytes),
    bytes: bytes.length,
    originalBytes: bytes.length * 4,
    originalWidth: 3000,
    originalHeight: 1500,
    originalMime: 'image/png',
    ...overrides,
  };
}

function reset() {
  useEditor.setState({
    projectName: 'Test',
    doc: {
      ...useEditor.getState().doc,
      width: 400,
      height: 300,
      duration: 2,
      elements: [],
      tracks: [],
      gradients: [],
      clipPaths: [],
      assets: [],
    },
    selection: [],
    selectedTrackId: null,
    selectedKeyframeId: null,
    autoKey: false,
    nodeEditId: null,
    selectedNodeIndex: null,
    clipboard: null,
    toast: null,
    past: [],
    future: [],
  });
  usePlayback.setState({ time: 0, playing: false });
}

describe('embedded raster asset helpers', () => {
  it('hashes and round-trips base64/data URI deterministically', () => {
    const bytes = pngBytes('hello-alpha-png');
    const h1 = hashBytes(bytes);
    const h2 = hashBytes(pngBytes('hello-alpha-png'));
    const h3 = hashBytes(pngBytes('different'));
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toMatch(/^[0-9a-f]{24}$/);
    const b64 = bytesToBase64(bytes);
    expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(bytes));
    const parsed = parseDataUri(`data:image/png;base64,${b64}`);
    expect(parsed).not.toBeNull();
    expect(parsed!.mime).toBe('image/png');
    expect(Array.from(parsed!.bytes)).toEqual(Array.from(bytes));
    expect(parseDataUri('https://example.com/a.png')).toBeNull();
    expect(parseDataUri('data:image/png,raw')).toBeNull();
  });

  it('deduplicates identical assets by content hash in the pool', () => {
    const input = makeAssetInput(pngBytes('same-image'));
    const a = addAssetToPool([], input);
    expect(a.reused).toBe(false);
    expect(a.assets).toHaveLength(1);
    expect(a.asset.id.startsWith('asset-')).toBe(true);
    const b = addAssetToPool(a.assets, { ...input, id: 'other-id', name: 'copy.png' });
    expect(b.reused).toBe(true);
    expect(b.assets).toHaveLength(1);
    expect(b.asset.id).toBe(a.asset.id);
    expect(b.asset.name).toBe(input.name);
    const other = addAssetToPool(b.assets, makeAssetInput(pngBytes('other-image')));
    expect(other.assets).toHaveLength(2);
  });

  it('computes max-side 2048 downscale preserving aspect ratio', () => {
    expect(computeTargetSize(2400, 1200, 2048)).toEqual({ width: 2048, height: 1024, scaled: true });
    expect(computeTargetSize(1200, 3000, 2048)).toEqual({ width: 819, height: 2048, scaled: true });
    expect(computeTargetSize(2048, 1024, 2048)).toEqual({ width: 2048, height: 1024, scaled: false });
    expect(computeTargetSize(640, 480, 2048)).toEqual({ width: 640, height: 480, scaled: false });
    expect(computeTargetSize(1, 10000, 2048)).toEqual({ width: 1, height: 2048, scaled: true });
  });

  it('accepts only JPG/JPEG/PNG files', () => {
    expect(isSupportedImageFile(new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }))).toBe(true);
    expect(isSupportedImageFile(new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }))).toBe(true);
    expect(isSupportedImageFile(new File([new Uint8Array([1])], 'a.jpeg', { type: '' }))).toBe(true);
    expect(isSupportedImageFile(new File([new Uint8Array([1])], 'a.gif', { type: 'image/gif' }))).toBe(false);
    expect(isSupportedImageFile(new File([new Uint8Array([1])], 'a.webp', { type: 'image/webp' }))).toBe(false);
    expect(isSupportedImageFile(new File([new Uint8Array([1])], 'a.svg', { type: 'image/svg+xml' }))).toBe(false);
  });
});

describe('raster layers in store / timeline / export', () => {
  beforeEach(reset);

  it('adds an image layer centered with aspect preserved and embeds asset once', () => {
    const input = makeAssetInput(pngBytes('layer-1'), { width: 240, height: 120 });
    const res = useEditor.getState().addImageAsset(input)!;
    const doc = useEditor.getState().doc;
    expect(doc.assets).toHaveLength(1);
    expect(res.reused).toBe(false);
    const el = doc.elements[0];
    expect(el.type).toBe('image');
    expect(el.assetId).toBe(res.assetId);
    expect(el.name).toBe('photo');
    // fit within 80% of 400x300 → 240x120 fits naturally; centered at (80, 90)
    expect(el.attrs).toEqual({ x: 80, y: 90, width: 240, height: 120, preserveAspectRatio: 'none' });
    expect(el.fill).toBe('none');
    expect(el.stroke).toBe('none');
    expect(useEditor.getState().selection).toEqual([el.id]);
  });

  it('fits oversized images inside the canvas bounds on insert', () => {
    const input = makeAssetInput(pngBytes('big'), { width: 1600, height: 800 });
    const res = useEditor.getState().addImageAsset(input)!;
    const el = useEditor.getState().doc.elements[0];
    // 80% of 400x300 → 320x160 fits width first
    expect(el.attrs.width).toBe(320);
    expect(el.attrs.height).toBe(160);
    expect(el.attrs.x).toBe(40);
    expect(el.attrs.y).toBe(70);
    expect(res.reused).toBe(false);
  });

  it('reuses the same asset for duplicate imports (asset pool dedupe)', () => {
    const input = makeAssetInput(pngBytes('duplicate-me'));
    const a = useEditor.getState().addImageAsset(input)!;
    const b = useEditor.getState().addImageAsset({ ...input, name: 'second-copy.png' })!;
    const doc = useEditor.getState().doc;
    expect(a.reused).toBe(false);
    expect(b.reused).toBe(true);
    expect(b.assetId).toBe(a.assetId);
    expect(doc.assets).toHaveLength(1);
    expect(doc.elements).toHaveLength(2);
    expect(doc.elements.every((e) => e.assetId === a.assetId)).toBe(true);
    // Memory model: single asset payload shared by both layers.
    expect(doc.assets![0].data).toBe(input.data);
  });

  it('supports duplicate, transform, opacity and animator tracks on raster layers', () => {
    const res = useEditor.getState().addImageAsset(makeAssetInput(pngBytes('anim')))!;
    const elId = res.elementId;
    useEditor.getState().duplicateSelected();
    const doc0 = useEditor.getState().doc;
    expect(doc0.elements).toHaveLength(2);
    expect(doc0.assets).toHaveLength(1); // duplicate shares the pool asset
    expect(doc0.elements[1].assetId).toBe(res.assetId);

    // Select original and animate translate + rotation + opacity + width
    useEditor.getState().select([elId]);
    usePlayback.setState({ time: 0 });
    useEditor.getState().addTrack(elId, 'tx');
    useEditor.getState().addTrack(elId, 'rotation');
    useEditor.getState().addTrack(elId, 'opacity');
    useEditor.getState().addTrack(elId, 'width');
    usePlayback.setState({ time: 1 });
    useEditor.getState().setAnimatableValue(elId, 'tx', 60);
    useEditor.getState().setAnimatableValue(elId, 'rotation', 90);
    useEditor.getState().setAnimatableValue(elId, 'opacity', 0.5);
    useEditor.getState().setAnimatableValue(elId, 'width', 300);
    const st = useEditor.getState();
    const el = st.doc.elements.find((e) => e.id === elId)!;
    const tracks = st.doc.tracks.filter((t) => t.elementId === elId);
    expect(tracks.map((t) => t.property).sort()).toEqual(['opacity', 'rotation', 'tx', 'width']);
    const ev = evaluateElement(el, tracks, 0.5, 2, true);
    expect(ev.transform.tx).toBeCloseTo(30, 4);
    expect(ev.transform.rotation).toBeCloseTo(45, 4);
    expect(ev.opacity).toBeCloseTo(0.75, 4);
    expect(Number(ev.attrs.width)).toBeCloseTo(270, 1);

    const svg = compileToSvg(st.doc);
    expect(svg).toContain('<image');
    expect(svg).toContain('animateTransform');
    expect(svg).toContain('attributeName="opacity"');
    expect(svg).toContain('attributeName="width"');
    expect(svg).toContain(`href="${dataUriOf(res.asset)}"`);
    // Shared asset data is emitted for each placed image element in the exported SVG,
    // but the in-memory document stores the payload only once.
    expect(svg.match(/<image /g)?.length).toBe(2);
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('prunes unused assets on delete and restores them on undo', () => {
    const res = useEditor.getState().addImageAsset(makeAssetInput(pngBytes('delete-me')))!;
    useEditor.getState().addImageAsset({ ...makeAssetInput(pngBytes('delete-me')) });
    expect(useEditor.getState().doc.assets).toHaveLength(1);
    // Delete first layer: asset stays because second layer still references it.
    useEditor.getState().select([res.elementId]);
    useEditor.getState().deleteSelected();
    expect(useEditor.getState().doc.elements).toHaveLength(1);
    expect(useEditor.getState().doc.assets).toHaveLength(1);
    // Delete remaining layer (re-select it first): asset pruned from pool.
    useEditor.getState().selectAll();
    useEditor.getState().deleteSelected();
    expect(useEditor.getState().doc.elements).toHaveLength(0);
    expect(useEditor.getState().doc.assets).toHaveLength(0);
    // Undo restores element + embedded asset.
    useEditor.getState().undo();
    expect(useEditor.getState().doc.elements).toHaveLength(1);
    expect(useEditor.getState().doc.assets).toHaveLength(1);
  });

  it('keeps assets alive through cut/copy/paste clipboard', () => {
    const res = useEditor.getState().addImageAsset(makeAssetInput(pngBytes('clip')))!;
    useEditor.getState().cutSelection();
    expect(useEditor.getState().doc.elements).toHaveLength(0);
    expect(useEditor.getState().doc.assets).toHaveLength(0); // pruned from doc
    expect(useEditor.getState().clipboard?.assets).toHaveLength(1);
    useEditor.getState().pasteClipboard();
    const st = useEditor.getState();
    expect(st.doc.elements).toHaveLength(1);
    expect(st.doc.assets).toHaveLength(1);
    expect(st.doc.elements[0].assetId).toBe(st.doc.assets![0].id);
    expect(st.doc.elements[0].assetId).toBe(res.assetId);
    // Copy/paste should not duplicate the asset payload in the pool.
    useEditor.getState().pasteClipboard();
    expect(useEditor.getState().doc.elements).toHaveLength(2);
    expect(useEditor.getState().doc.assets).toHaveLength(1);
  });

  it('exports embedded image hrefs and survives project JSON save/load', () => {
    const input = makeAssetInput(pngBytes('save-load'));
    useEditor.getState().addImageAsset(input);
    const project = JSON.parse(JSON.stringify(useEditor.getState().toProjectFile()));
    expect(project.document.assets).toHaveLength(1);
    expect(project.document.assets[0].data).toBe(input.data);
    expect(project.document.assets[0].hash).toBe(input.hash);
    expect(project.document.elements[0].assetId).toBe(project.document.assets[0].id);
    useEditor.getState().newProject();
    expect(useEditor.getState().doc.assets).toHaveLength(0);
    useEditor.getState().loadProject(project);
    const st = useEditor.getState();
    expect(st.doc.assets).toHaveLength(1);
    expect(st.doc.assets![0].data).toBe(input.data);
    const svg = compileToSvg(st.doc);
    expect(svg).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(svg).toContain(`href="${dataUriOf(st.doc.assets![0])}"`);
    expect(svg).toContain(`xlink:href="${dataUriOf(st.doc.assets![0])}"`);
    const validation = validateSvgForRona(svg);
    expect(validation.issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('migrates legacy image href/data URI projects into assets and deduplicates', () => {
    const bytes = pngBytes('legacy');
    const href = `data:image/png;base64,${bytesToBase64(bytes)}`;
    const el1 = createElement('image', 0, 0, { id: 'i1', attrs: { x: 0, y: 0, width: 100, height: 80, href }, name: 'Legacy A' });
    const el2 = createElement('image', 0, 0, { id: 'i2', attrs: { x: 10, y: 10, width: 100, height: 80, href }, name: 'Legacy B' });
    const legacyDoc: MotionDocument = {
      width: 400,
      height: 300,
      duration: 2,
      loop: true,
      background: 'transparent',
      elements: [el1, el2],
      tracks: [],
      gradients: [],
    };
    const project = { format: 'rona-svg-motion', version: 1, name: 'Legacy', document: legacyDoc };
    useEditor.getState().loadProject(project as never);
    const st = useEditor.getState();
    expect(st.doc.assets).toHaveLength(1);
    expect(st.doc.elements).toHaveLength(2);
    expect(st.doc.elements[0].assetId).toBe(st.doc.assets![0].id);
    expect(st.doc.elements[1].assetId).toBe(st.doc.assets![0].id);
    expect(st.doc.elements[0].attrs.href).toBeUndefined();
    expect(st.doc.assets![0].data).toBe(bytesToBase64(bytes));
    expect(st.doc.assets![0].mime).toBe('image/png');
  });

  it('imports embedded SVG images into asset pool and exports them back', () => {
    const png = base64ToBytes(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    );
    const href = `data:image/png;base64,${bytesToBase64(png)}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80">
      <image x="10" y="10" width="100" height="60" href="${href}"/>
      <image x="0" y="0" width="50" height="30" href="${href}"/>
    </svg>`;
    const { doc } = importSvgText(svg);
    expect(doc.assets).toHaveLength(1);
    expect(doc.elements).toHaveLength(2);
    expect(doc.elements[0].assetId).toBe(doc.elements[1].assetId);
    expect(doc.assets![0].hash).toBe(hashBytes(png));
    const out = compileToSvg(doc);
    expect(out.match(/<image /g)).toHaveLength(2);
    expect(out).toContain(`href="${dataUriOf(doc.assets![0])}"`);
    expect(out).toContain(`xlink:href="${dataUriOf(doc.assets![0])}"`);
    expect(validateSvgForRona(out).issues.filter((i) => i.level === 'error')).toEqual([]);
  });

  it('pruneUnusedAssets helper keeps only referenced assets', () => {
    const a = addAssetToPool([], makeAssetInput(pngBytes('a')));
    const b = addAssetToPool(a.assets, makeAssetInput(pngBytes('b')));
    const el = createElement('image', 0, 0, { id: 'img', assetId: a.asset.id });
    const doc: MotionDocument = {
      width: 100,
      height: 100,
      duration: 1,
      loop: true,
      background: 'transparent',
      elements: [el],
      tracks: [],
      gradients: [],
      assets: b.assets,
    };
    const pruned = pruneUnusedAssets(doc);
    expect(pruned.assets).toHaveLength(1);
    expect(pruned.assets![0].id).toBe(a.asset.id);
  });
});

describe('image assets and tracks typing', () => {
  it('compiles image with spring rotation track baked for RONA', () => {
    const res = (() => {
      reset();
      return useEditor.getState().addImageAsset(makeAssetInput(pngBytes('spring-img')))!;
    })();
    const track: Track = {
      id: 't',
      elementId: res.elementId,
      property: 'rotation',
      keyframes: [
        { id: 'k1', time: 0, value: 0, easing: { type: 'spring', mass: 1, stiffness: 280, damping: 18, velocity: 0 } },
        { id: 'k2', time: 1, value: 90, easing: 'linear' },
      ],
    };
    useEditor.setState((s) => ({ doc: { ...s.doc, tracks: [track] } }));
    const svg = compileToSvg(useEditor.getState().doc);
    expect(svg).toMatch(/<image[^>]*>\s*<animateTransform/);
    expect(svg).toContain('attributeName="transform"');
    expect(validateSvgForRona(svg).issues.filter((i) => i.level === 'error')).toEqual([]);
  });
});
