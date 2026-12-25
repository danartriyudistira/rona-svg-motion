import { create } from 'zustand';
import { evaluateElement, evaluateTrackValue } from '../animation/evaluate';
import { ANIMATOR_PRESETS } from '../animation/animatorPresets';
import { tidyKeyframes, type TidyStrength } from '../animation/keyframeTidy';
import {
  createDoodleBrushData,
  normalizeDoodleBrushData,
  type BrushTemplate,
  type DoodleAnimation,
  type DoodleBrushData,
  type DoodleDefaults,
  type DoodleMode,
  type DoodlePoint,
  type DoodleStroke,
} from '../modules/doodle-brush';
import { baseBBox, transformedBBox, tupleToMatrix, type BBox } from '../geometry/geometry';
import {
  clamp01,
  createBlankDocument,
  createElement,
  createProject,
  defaultName,
  findTrack,
  getBaseValue,
  gradientIdFromPaint,
  normalizeGradient,
  pruneUnusedGradients,
  resetNameCounters,
  sanitizeProject,
  setElementBaseValue,
  uid,
} from '../model/document';
import {
  addAssetToPool,
  pruneUnusedAssets,
  referencedAssetIds,
  type ImageAssetInput,
} from '../model/assets';
import {
  attrFromPath,
  deleteNodeAt,
  pathsFromElement,
  shapeToPathData,
} from '../vector/pathNodes';
import { usePlayback } from './playback';
import type {
  AnimatableProperty,
  AttrValue,
  Easing,
  ElementType,
  GradientDef,
  GradientStop,
  ImageAsset,
  Keyframe,
  MotionDocument,
  ProjectFile,
  ShapeElement,
  Tool,
  Track,
} from '../model/types';

export interface GradientPreset {
  name: string;
  type?: 'linear' | 'radial';
  angle?: number;
  stops: { offset: number; color: string; opacity?: number }[];
}

function linearCoords(angleDeg: number): { x1: number; y1: number; x2: number; y2: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * 0.5;
  const dy = Math.sin(rad) * 0.5;
  const r = (n: number) => Math.round((0.5 + n) * 1000) / 1000;
  return { x1: r(-dx), y1: r(-dy), x2: r(dx), y2: r(dy) };
}

export interface Toast {
  kind: 'info' | 'success' | 'error';
  text: string;
  details?: string[];
}

interface Snapshot {
  projectName: string;
  doc: MotionDocument;
}

function cloneDoc(doc: MotionDocument): MotionDocument {
  return structuredClone(doc);
}

/** Approximate layout box in canvas space (base geometry incl. imported matrix + translate). */
function elementLayoutBox(el: ShapeElement): BBox {
  const local = baseBBox(el);
  const box = el.matrix ? transformedBBox(local, tupleToMatrix(el.matrix)) : local;
  return { x: box.x + el.tx, y: box.y + el.ty, width: box.width, height: box.height };
}

let imageNameCounter = 0;

function defaultImageName(): string {
  imageNameCounter += 1;
  return `Image ${imageNameCounter}`;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function mixHex(a: string, b: string, t: number): string {
  const pa = /^#([0-9a-fA-F]{6})$/.exec(a);
  const pb = /^#([0-9a-fA-F]{6})$/.exec(b);
  if (!pa || !pb) return a;
  const ca = parseInt(pa[1], 16);
  const cb = parseInt(pb[1], 16);
  const channel = (shift: number) => {
    const av = (ca >> shift) & 0xff;
    const bv = (cb >> shift) & 0xff;
    return Math.round(av + (bv - av) * t);
  };
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(channel(16))}${hex(channel(8))}${hex(channel(0))}`;
}

/** Time tolerance (seconds) for treating an edit as hitting an existing keyframe. */
export const KEY_TIME_EPS = 0.012;

function upsertKeyframeValue(
  keyframes: Keyframe[],
  time: number,
  value: number | string,
  duration: number,
): Keyframe[] {
  const t = Math.min(duration, Math.max(0, time));
  const existing = keyframes.find((k) => Math.abs(k.time - t) <= KEY_TIME_EPS);
  if (existing) {
    return keyframes.map((k) => (k.id === existing.id ? { ...k, value } : k));
  }
  // Inherit the easing of the segment we are splitting so timing feels continuous.
  let inherited: Easing = 'linear';
  const prev = [...keyframes].sort((a, b) => a.time - b.time).filter((k) => k.time <= t).pop();
  if (prev) inherited = prev.easing;
  const kf: Keyframe = { id: uid('kf'), time: Math.round(t * 1000) / 1000, value, easing: inherited };
  return [...keyframes, kf].sort((a, b) => a.time - b.time);
}

/**
 * Upserts translate (tx / ty) keyframe values for a motion-path point at `time`.
 * Missing translate tracks are created and seeded with evaluated values at the
 * other motion-path times so only the dragged point moves (the rest of the path
 * keeps its previous shape).
 */
function upsertMotionPathTracks(
  doc: MotionDocument,
  el: ShapeElement,
  time: number,
  txValue?: number,
  tyValue?: number,
): Track[] {
  const t = Math.min(doc.duration, Math.max(0, round3(time)));
  const targets: ('tx' | 'ty')[] = [];
  if (txValue !== undefined) targets.push('tx');
  if (tyValue !== undefined) targets.push('ty');
  if (!targets.length) return doc.tracks;

  const enabledTranslate = doc.tracks.filter(
    (tr) => tr.elementId === el.id && tr.enabled !== false && (tr.property === 'tx' || tr.property === 'ty'),
  );
  const seedSet = new Set<number>();
  for (const tr of enabledTranslate) {
    for (const k of tr.keyframes) seedSet.add(round3(k.time));
  }
  seedSet.add(t);
  const missingAny = targets.some(
    (prop) => !doc.tracks.some((tr) => tr.elementId === el.id && tr.property === prop),
  );
  if (missingAny) seedSet.add(0);
  const seedTimes = [...seedSet]
    .filter((x) => x >= 0 && x <= doc.duration)
    .sort((a, b) => a - b);

  let tracks = doc.tracks;
  for (const target of targets) {
    const value = round3(Number(target === 'tx' ? txValue : tyValue));
    const existing = tracks.find((tr) => tr.elementId === el.id && tr.property === target);
    if (!existing) {
      const keyframes: Keyframe[] = seedTimes.map((st) => {
        const v =
          Math.abs(st - t) <= 1e-9
            ? value
            : evaluateElement(el, doc.tracks, st, doc.duration, doc.loop).transform[target];
        return { id: uid('kf'), time: st, value: round3(Number(v)), easing: 'linear' as Easing };
      });
      const track: Track = { id: uid('tr'), elementId: el.id, property: target, enabled: true, keyframes };
      tracks = [...tracks, track];
    } else {
      const keyframes = upsertKeyframeValue(existing.keyframes, t, value, doc.duration);
      tracks = tracks.map((tr) => (tr.id === existing.id ? { ...tr, keyframes } : tr));
    }
  }
  return tracks;
}

export interface EditorState {
  projectName: string;
  doc: MotionDocument;
  selection: string[];
  selectedTrackId: string | null;
  selectedKeyframeId: string | null;
  tool: Tool;
  zoom: number;
  showGrid: boolean;
  snapToGrid: boolean;
  autoKey: boolean;
  /** Contextual Doodle Brush toolbar mode (only meaningful while a doodle layer is selected). */
  doodleMode: DoodleMode;
  showMotionPath: boolean;
  showOnionSkin: boolean;
  nodeEditId: string | null;
  selectedNodeIndex: number | null;
  clipboard: { elements: ShapeElement[]; tracks: Track[]; assets: ImageAsset[] } | null;
  toast: Toast | null;
  past: Snapshot[];
  future: Snapshot[];

  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
  setToast: (toast: Toast | null) => void;
  setTool: (tool: Tool) => void;
  setZoom: (zoom: number) => void;
  toggleGrid: () => void;
  toggleSnap: () => void;
  toggleAutoKey: () => void;
  setDoodleMode: (mode: DoodleMode) => void;
  toggleMotionPath: () => void;
  toggleOnionSkin: () => void;
  setProjectName: (name: string) => void;
  setDocSettings: (patch: Partial<Pick<MotionDocument, 'width' | 'height' | 'duration' | 'loop' | 'background'>>) => void;

  select: (ids: string[], additive?: boolean) => void;
  selectAll: () => void;
  selectTrack: (trackId: string | null, keyframeId?: string | null) => void;

  addElement: (type: ElementType, cx: number, cy: number, attrsOverride?: Record<string, AttrValue>) => ShapeElement;
  /** Adds a dedicated Doodle Brush layer (`type: "doodle-brush"`, `data-layer-type` group in SVG). */
  addDoodleLayer: () => ShapeElement;
  setDoodleDefaults: (elementId: string, patch: Partial<DoodleDefaults>, history?: boolean) => void;
  setDoodleAnimation: (elementId: string, patch: Partial<DoodleAnimation>, history?: boolean) => void;
  /** Starts a new raw stroke (pushes history once) and returns its id. */
  beginDoodleStroke: (elementId: string, point: DoodlePoint) => string | null;
  /** Appends a point to an in-progress stroke without adding history. */
  appendDoodlePoint: (elementId: string, strokeId: string, point: DoodlePoint) => void;
  removeLastDoodleStroke: (elementId: string) => void;
  clearDoodleLayer: (elementId: string) => void;
  /** Applies a Brush Template (style; optionally its motion package) to a Doodle layer. */
  applyBrushTemplate: (elementId: string, template: BrushTemplate, includeAnimation?: boolean) => void;
  /** Adds an embedded raster layer; identical asset hashes share one pool entry (no duplicated texture/data). */
  addImageAsset: (
    input: ImageAssetInput,
  ) => { assetId: string; elementId: string; reused: boolean; asset: ImageAsset } | null;
  updateElement: (id: string, patch: Partial<ShapeElement>, history?: boolean) => void;
  updateElementAttrs: (id: string, attrs: Record<string, AttrValue>, history?: boolean) => void;
  updateSelectedElements: (patch: Partial<ShapeElement>, history?: boolean) => void;
  swapSelectedPaints: () => void;
  updateElementBaseValue: (id: string, property: AnimatableProperty, value: number | string, history?: boolean) => void;
  /** Auto-key aware edit: updates/creates a keyframe on a tracked property, else the base value. */
  setAnimatableValue: (id: string, property: AnimatableProperty, value: number | string, history?: boolean) => void;
  deleteSelected: () => void;
  duplicateSelected: () => void;
  reorderElement: (id: string, direction: -1 | 1) => void;
  copySelection: () => void;
  cutSelection: () => void;
  pasteClipboard: () => void;
  convertSelectedToPath: () => void;
  alignSelection: (mode: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') => void;
  distributeSelection: (axis: 'h' | 'v') => void;

  startNodeEdit: (elementId: string) => void;
  stopNodeEdit: () => void;
  selectNode: (index: number | null) => void;
  deleteSelectedNode: () => void;

  applyGradientToSelection: (target: 'fill' | 'stroke', preset?: GradientPreset) => string | null;
  updateGradient: (gradientId: string, patch: Partial<GradientDef>, history?: boolean) => void;
  updateGradientStop: (
    gradientId: string,
    stopId: string,
    patch: Partial<GradientStop>,
    history?: boolean,
  ) => void;
  addGradientStop: (gradientId: string) => void;
  removeGradientStop: (gradientId: string, stopId: string) => void;
  removeGradientFromSelection: (target: 'fill' | 'stroke') => void;

  addTrack: (elementId: string, property: AnimatableProperty) => void;
  applyAnimatorPreset: (elementId: string, presetId: string) => void;
  removeTrack: (trackId: string) => void;
  toggleTrackEnabled: (trackId: string) => void;
  addKeyframe: (trackId: string, time?: number) => string | null;
  duplicateKeyframe: (trackId: string, keyframeId: string) => void;
  addKeyframeAtPlayheadForElement: (elementId: string) => number;
  updateKeyframe: (trackId: string, keyframeId: string, patch: Partial<Keyframe>, history?: boolean) => void;
  removeKeyframe: (trackId: string, keyframeId: string) => void;
  selectKeyframe: (trackId: string, keyframeId: string) => void;
  /** Smooth + simplify one track's numeric keyframes (RDP + moving average). */
  tidyTrack: (trackId: string, strength?: TidyStrength) => { before: number; after: number } | null;
  /** Smooth + simplify every track owned by an element. */
  tidyElementTracks: (elementId: string, strength?: TidyStrength) => { before: number; after: number };
  /** Called right after gesture recording: tidies recorded tracks without adding an extra undo step. */
  tidyAfterRecording: (
    elementId: string,
    properties: AnimatableProperty[],
    strength?: TidyStrength,
  ) => { before: number; after: number };
  /** Moves a motion-path keyframe point: upserts tx & ty values at `time` (creates missing translate tracks). */
  setMotionPathPoint: (elementId: string, time: number, tx: number, ty: number, history?: boolean) => void;
  /** Inserts a new motion-path point at `time` using the evaluated position and selects it. */
  addMotionPathPoint: (elementId: string, time: number) => number | null;
  /** Removes the motion-path point (tx & ty keyframes) at `time`. */
  removeMotionPathPoint: (elementId: string, time: number) => void;

  newProject: () => void;
  loadProject: (project: ProjectFile) => void;
  replaceDoc: (doc: MotionDocument, warnings?: string[]) => void;
  toProjectFile: () => ProjectFile;
}

const MAX_HISTORY = 80;

export const useEditor = create<EditorState>((set, get) => ({
  projectName: 'Untitled',
  doc: createBlankDocument(),
  selection: [],
  selectedTrackId: null,
  selectedKeyframeId: null,
  tool: 'select',
  zoom: 1,
  showGrid: true,
  snapToGrid: false,
  autoKey: false,
  doodleMode: 'brush',
  showMotionPath: true,
  showOnionSkin: false,
  nodeEditId: null,
  selectedNodeIndex: null,
  clipboard: null,
  toast: null,
  past: [],
  future: [],

  pushHistory: () => {
    const { projectName, doc, past, future } = get();
    const nextPast = [...past, { projectName, doc: cloneDoc(doc) }];
    if (nextPast.length > MAX_HISTORY) nextPast.shift();
    set({ past: nextPast, future: [] });
  },

  undo: () => {
    const { past, future, projectName, doc } = get();
    if (!past.length) return;
    const prev = past[past.length - 1];
    set({
      past: past.slice(0, -1),
      future: [{ projectName, doc: cloneDoc(doc) }, ...future].slice(0, MAX_HISTORY),
      projectName: prev.projectName,
      doc: prev.doc,
      selection: get().selection.filter((id) => prev.doc.elements.some((e) => e.id === id)),
      selectedKeyframeId: null,
    });
  },

  redo: () => {
    const { past, future, projectName, doc } = get();
    if (!future.length) return;
    const next = future[0];
    set({
      future: future.slice(1),
      past: [...past, { projectName, doc: cloneDoc(doc) }].slice(-MAX_HISTORY),
      projectName: next.projectName,
      doc: next.doc,
      selection: get().selection.filter((id) => next.doc.elements.some((e) => e.id === id)),
      selectedKeyframeId: null,
    });
  },

  setToast: (toast) => set({ toast }),
  setTool: (tool) => {
    if (tool === 'edit') {
      set({ tool: 'edit' });
      const { selection, nodeEditId } = get();
      if (selection.length === 1 && nodeEditId !== selection[0]) {
        get().startNodeEdit(selection[0]);
      }
      return;
    }
    if (tool === 'select') {
      set({ tool: 'select', nodeEditId: null, selectedNodeIndex: null });
      return;
    }
    set({ tool, nodeEditId: null, selectedNodeIndex: null });
  },
  setZoom: (zoom) => set({ zoom: Math.min(4, Math.max(0.2, zoom)) }),
  toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),
  toggleSnap: () => set((s) => ({ snapToGrid: !s.snapToGrid })),
  toggleAutoKey: () => {
    set((s) => ({ autoKey: !s.autoKey }));
    const on = get().autoKey;
    get().setToast({ kind: 'info', text: on ? 'Auto-key ON — edit properti di playhead akan membuat/memperbarui keyframe.' : 'Auto-key OFF — edit properti tanpa track mengubah nilai dasar.' });
  },
  setDoodleMode: (mode) => set({ doodleMode: mode }),
  toggleMotionPath: () => set((s) => ({ showMotionPath: !s.showMotionPath })),
  toggleOnionSkin: () => set((s) => ({ showOnionSkin: !s.showOnionSkin })),
  setProjectName: (name) => set({ projectName: name }),

  setDocSettings: (patch) => {
    get().pushHistory();
    set((s) => {
      const next: MotionDocument = { ...s.doc, ...patch };
      next.duration = Math.max(0.1, Number(next.duration) || 1);
      next.width = Math.max(16, Number(next.width) || 640);
      next.height = Math.max(16, Number(next.height) || 480);
      next.tracks = next.tracks.map((t) => ({
        ...t,
        keyframes: t.keyframes.map((k) => ({ ...k, time: Math.min(next.duration, Math.max(0, k.time)) })),
      }));
      return { doc: next };
    });
  },

  select: (ids, additive = false) => {
    set((s) => {
      const next = additive ? Array.from(new Set([...s.selection, ...ids])) : ids;
      // Clicking an already-selected item with additive toggles it off.
      const final = additive && ids.length === 1 && s.selection.includes(ids[0]) ? s.selection.filter((id) => id !== ids[0]) : next;
      const keepNode = !!s.nodeEditId && final.length === 1 && final[0] === s.nodeEditId;
      return {
        selection: final,
        selectedTrackId: null,
        selectedKeyframeId: null,
        nodeEditId: keepNode ? s.nodeEditId : null,
        selectedNodeIndex: keepNode ? s.selectedNodeIndex : null,
      };
    });
  },

  selectTrack: (trackId, keyframeId = null) =>
    set((s) => ({
      selectedTrackId: trackId,
      selectedKeyframeId: trackId === s.selectedTrackId ? keyframeId : keyframeId,
      selection: trackId && !keyframeId ? s.selection : s.selection,
    })),

  addElement: (type, cx, cy, attrsOverride) => {
    get().pushHistory();
    const el = createElement(type, cx, cy);
    if (attrsOverride) {
      el.attrs = { ...el.attrs, ...attrsOverride };
      // Normalize degenerate shapes created by a single click.
      if (type === 'rect') {
        if (Number(el.attrs.width) < 4) el.attrs.width = 120;
        if (Number(el.attrs.height) < 4) el.attrs.height = 80;
      }
    }
    set((s) => ({
      doc: { ...s.doc, elements: [...s.doc.elements, el] },
      selection: [el.id],
      selectedTrackId: null,
      selectedKeyframeId: null,
      nodeEditId: null,
      selectedNodeIndex: null,
      tool: 'select',
    }));
    return el;
  },

  addDoodleLayer: () => {
    const { doc } = get();
    get().pushHistory();
    const el = createElement('doodle-brush', 0, 0, {
      name: defaultName('doodle-brush'),
      type: 'doodle-brush',
      attrs: { x: 0, y: 0, width: doc.width, height: doc.height },
      fill: 'none',
      stroke: 'none',
      strokeWidth: 0,
      doodle: createDoodleBrushData(),
    });
    set((s) => ({
      doc: { ...s.doc, elements: [...s.doc.elements, el] },
      selection: [el.id],
      selectedTrackId: null,
      selectedKeyframeId: null,
      nodeEditId: null,
      selectedNodeIndex: null,
      tool: 'select',
      doodleMode: 'brush',
    }));
    get().setToast({
      kind: 'success',
      text: 'Layer Doodle Brush ditambahkan — drag di kanvas untuk melukis stroke.',
    });
    return el;
  },

  setDoodleDefaults: (elementId, patch, history = false) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => {
          if (el.id !== elementId || el.type !== 'doodle-brush') return el;
          const data = normalizeDoodleBrushData(el.doodle);
          const next = createDoodleBrushData({
            ...data,
            defaults: { ...data.defaults, ...patch },
          });
          return { ...el, doodle: next };
        }),
      },
    }));
  },

  setDoodleAnimation: (elementId, patch, history = false) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => {
          if (el.id !== elementId || el.type !== 'doodle-brush') return el;
          const data = normalizeDoodleBrushData(el.doodle);
          const currentMotion = data.animation.motion;
          let nextMotion = patch.motion ?? currentMotion;
          if (patch.motion === undefined && patch.enabled !== undefined) {
            // Backwards compatibility with old callers toggling `enabled`.
            nextMotion = patch.enabled === false ? 'none' : currentMotion === 'none' ? 'trace' : currentMotion;
          }
          let nextBoil = patch.boilFps ?? data.animation.boilFps;
          if (patch.motion !== undefined && patch.boilFps === undefined) {
            if (patch.motion === 'wobble') nextBoil = 7;
            else if (patch.motion === 'scribble') nextBoil = 11;
            else nextBoil = undefined;
          }
          const next = createDoodleBrushData({
            ...data,
            animation: { ...data.animation, ...patch, motion: nextMotion, boilFps: nextBoil },
          });
          return { ...el, doodle: next };
        }),
      },
    }));
  },

  beginDoodleStroke: (elementId, point) => {
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el || el.type !== 'doodle-brush' || el.locked || !el.visible) return null;
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const data = normalizeDoodleBrushData(el.doodle);
    const stroke: DoodleStroke = {
      id: uid('dstroke'),
      points: [{ x: round3(point.x), y: round3(point.y) }],
      color: data.defaults.color,
      width: data.defaults.width,
      opacity: data.defaults.opacity,
      brushType: data.defaults.type ?? 'pen',
      ...(data.defaults.gradientEndColor ? { gradientEndColor: data.defaults.gradientEndColor } : {}),
      ...(data.defaults.extraParams
        ? { extraParams: JSON.parse(JSON.stringify(data.defaults.extraParams)) as DoodleStroke['extraParams'] }
        : {}),
    };
    get().pushHistory();
    const nextData: DoodleBrushData = { ...data, strokes: [...data.strokes, stroke] };
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((e) =>
          e.id === elementId && e.type === 'doodle-brush' ? { ...e, doodle: nextData } : e,
        ),
      },
    }));
    return stroke.id;
  },

  appendDoodlePoint: (elementId, strokeId, point) => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => {
          if (el.id !== elementId || el.type !== 'doodle-brush' || !el.doodle) return el;
          const strokes = el.doodle.strokes.map((st) =>
            st.id === strokeId
              ? { ...st, points: [...st.points, { x: round3(point.x), y: round3(point.y) }] }
              : st,
          );
          return { ...el, doodle: { ...el.doodle, strokes } };
        }),
      },
    }));
  },

  removeLastDoodleStroke: (elementId) => {
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el || el.type !== 'doodle-brush') return;
    const data = normalizeDoodleBrushData(el.doodle);
    if (!data.strokes.length) return;
    get().pushHistory();
    const strokes = data.strokes.slice(0, -1);
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((e) =>
          e.id === elementId && e.type === 'doodle-brush' ? { ...e, doodle: { ...data, strokes } } : e,
        ),
      },
    }));
    get().setToast({ kind: 'info', text: `Stroke terakhir dihapus (${strokes.length} tersisa).` });
  },

  clearDoodleLayer: (elementId) => {
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el || el.type !== 'doodle-brush') return;
    const data = normalizeDoodleBrushData(el.doodle);
    if (!data.strokes.length) return;
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((e) =>
          e.id === elementId && e.type === 'doodle-brush' ? { ...e, doodle: { ...data, strokes: [] } } : e,
        ),
      },
    }));
    get().setToast({ kind: 'info', text: 'Doodle layer dikosongkan.' });
  },

  applyBrushTemplate: (elementId, template, includeAnimation = true) => {
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el || el.type !== 'doodle-brush') return;
    const data = normalizeDoodleBrushData(el.doodle);
    const b = template.brush;
    const m = template.motion;
    const applyMotion = includeAnimation && m.applyMotion !== false;
    const cloneExtra = () =>
      b.extraParams ? (JSON.parse(JSON.stringify(b.extraParams)) as DoodleDefaults['extraParams']) : undefined;
    const defaults: DoodleDefaults = {
      color: b.color,
      width: b.size,
      opacity: b.opacity,
      type: b.type,
      ...(b.gradientEndColor ? { gradientEndColor: b.gradientEndColor } : {}),
      ...(b.extraParams ? { extraParams: cloneExtra() } : {}),
    };
    const strokes: DoodleStroke[] = data.strokes.map((s) => {
      const {
        gradientEndColor: _oldGradient,
        extraParams: _oldExtra,
        ...rest
      } = s;
      void _oldGradient;
      void _oldExtra;
      return {
        ...rest,
        color: b.color,
        width: b.size,
        opacity: b.opacity,
        brushType: b.type,
        ...(b.gradientEndColor ? { gradientEndColor: b.gradientEndColor } : {}),
        ...(b.extraParams ? { extraParams: cloneExtra() } : {}),
      };
    });
    let animation = data.animation;
    if (applyMotion) {
      animation = createDoodleBrushData({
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
    const nextData = createDoodleBrushData({ ...data, strokes, defaults, animation });
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((e) =>
          e.id === elementId && e.type === 'doodle-brush' ? { ...e, doodle: nextData } : e,
        ),
      },
    }));
    get().setToast({
      kind: 'success',
      text: applyMotion
        ? `Template "${template.name}" diterapkan: brush + motion ${m.type}.`
        : `Template "${template.name}" diterapkan (brush saja).`,
    });
  },

  addImageAsset: (input) => {
    const { doc } = get();
    const poolResult = addAssetToPool(doc.assets ?? [], input);
    const asset = poolResult.asset;
    const iw = asset.width || Math.max(1, Number(input.width) || 256);
    const ih = asset.height || Math.max(1, Number(input.height) || 256);
    const fit = Math.min(1, (doc.width * 0.8) / Math.max(1, iw), (doc.height * 0.8) / Math.max(1, ih));
    const displayW = Math.max(1, Math.round(iw * fit));
    const displayH = Math.max(1, Math.round(ih * fit));
    const x = Math.round((doc.width - displayW) / 2);
    const y = Math.round((doc.height - displayH) / 2);
    const stem = (asset.name || '').replace(/\.[^.]+$/, '').trim();
    const name = stem || defaultImageName();
    get().pushHistory();
    const el = createElement('image', 0, 0, {
      id: uid('el'),
      name,
      type: 'image',
      attrs: { x, y, width: displayW, height: displayH, preserveAspectRatio: 'none' },
      fill: 'none',
      stroke: 'none',
      strokeWidth: 0,
      opacity: 1,
      assetId: asset.id,
    });
    set((s) => ({
      doc: {
        ...s.doc,
        assets: poolResult.assets,
        elements: [...s.doc.elements, el],
      },
      selection: [el.id],
      selectedTrackId: null,
      selectedKeyframeId: null,
      nodeEditId: null,
      selectedNodeIndex: null,
      tool: 'select',
    }));
    return { assetId: asset.id, elementId: el.id, reused: poolResult.reused, asset };
  },

  updateElement: (id, patch, history = true) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)),
      },
    }));
  },

  updateElementAttrs: (id, attrs, history = true) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => (el.id === id ? { ...el, attrs: { ...el.attrs, ...attrs } } : el)),
      },
    }));
  },

  updateSelectedElements: (patch, history = true) => {
    const { selection } = get();
    if (!selection.length) return;
    if (history) get().pushHistory();
    const selected = new Set(selection);
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => (selected.has(el.id) ? { ...el, ...patch } : el)),
      },
    }));
  },

  swapSelectedPaints: () => {
    const { selection } = get();
    if (!selection.length) return;
    get().pushHistory();
    const selected = new Set(selection);
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) =>
          selected.has(el.id)
            ? { ...el, fill: el.stroke, stroke: el.fill, fillOpacity: el.strokeOpacity, strokeOpacity: el.fillOpacity }
            : el,
        ),
      },
    }));
  },

  updateElementBaseValue: (id, property, value, history = true) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((el) => {
          if (el.id !== id) return el;
          switch (property) {
            case 'tx':
            case 'ty':
            case 'rotation':
            case 'scaleX':
            case 'scaleY':
            case 'opacity':
            case 'strokeWidth':
              return { ...el, [property]: Number(value) };
            default:
              return { ...el, attrs: { ...el.attrs, [property]: typeof value === 'number' ? value : Number(value) || 0 } };
          }
        }),
      },
    }));
  },

  setAnimatableValue: (id, property, value, history = false) => {
    if (history) get().pushHistory();
    const { doc, autoKey } = get();
    const el = doc.elements.find((e) => e.id === id);
    if (!el) return;
    const time = usePlayback.getState().time;
    const track = findTrack(doc, id, property);
    if (track) {
      set((s) => ({
        doc: {
          ...s.doc,
          tracks: s.doc.tracks.map((t) =>
            t.id === track.id
              ? { ...t, enabled: t.enabled !== false, keyframes: upsertKeyframeValue(t.keyframes, time, value, doc.duration) }
              : t,
          ),
        },
      }));
      return;
    }
    const oldValue = getBaseValue(el, property);
    if (autoKey && oldValue !== value) {
      const entries: Keyframe[] =
        time <= KEY_TIME_EPS
          ? [{ id: uid('kf'), time: 0, value, easing: 'linear' }]
          : [
              { id: uid('kf'), time: 0, value: oldValue, easing: 'linear' },
              { id: uid('kf'), time: Math.min(doc.duration, time), value, easing: 'linear' },
            ];
      const newTrack: Track = { id: uid('tr'), elementId: id, property, enabled: true, keyframes: entries };
      set((s) => ({
        doc: { ...s.doc, tracks: [...s.doc.tracks, newTrack] },
        selectedTrackId: newTrack.id,
        selectedKeyframeId: entries[entries.length - 1].id,
      }));
      return;
    }
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((e) => (e.id === id ? setElementBaseValue(e, property, value) : e)),
      },
    }));
  },

  deleteSelected: () => {
    const { selection, doc, nodeEditId } = get();
    if (!selection.length) return;
    get().pushHistory();
    const drop = new Set(selection);
    // Prune unreferenced raster assets so deleted image data/textures are released.
    const nextDoc = pruneUnusedAssets({
      ...doc,
      elements: doc.elements.filter((e) => !drop.has(e.id)),
      tracks: doc.tracks.filter((t) => !drop.has(t.elementId)),
    });
    set({
      doc: nextDoc,
      selection: [],
      selectedTrackId: null,
      selectedKeyframeId: null,
      nodeEditId: nodeEditId && drop.has(nodeEditId) ? null : nodeEditId,
      selectedNodeIndex: nodeEditId && drop.has(nodeEditId) ? null : get().selectedNodeIndex,
    });
  },

  duplicateSelected: () => {
    const { selection, doc } = get();
    if (!selection.length) return;
    get().pushHistory();
    const newIds: string[] = [];
    const newElements: ShapeElement[] = [];
    const newTracks: Track[] = [];
    for (const src of doc.elements) {
      if (!selection.includes(src.id)) continue;
      const id = uid('el');
      const copy: ShapeElement = {
        ...structuredClone(src),
        id,
        name: `${src.name} copy`,
        tx: src.tx + 20,
        ty: src.ty + 20,
      };
      newElements.push(copy);
      newIds.push(id);
      for (const t of doc.tracks.filter((t) => t.elementId === src.id)) {
        newTracks.push({
          ...structuredClone(t),
          id: uid('tr'),
          elementId: id,
          keyframes: t.keyframes.map((k) => ({ ...k, id: uid('kf') })),
        });
      }
    }
    set((s) => ({
      doc: { ...s.doc, elements: [...s.doc.elements, ...newElements], tracks: [...s.doc.tracks, ...newTracks] },
      selection: newIds,
      nodeEditId: null,
      selectedNodeIndex: null,
    }));
  },

  reorderElement: (id, direction) => {
    const { doc } = get();
    const idx = doc.elements.findIndex((e) => e.id === id);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= doc.elements.length) return;
    get().pushHistory();
    const elements = [...doc.elements];
    const [item] = elements.splice(idx, 1);
    elements.splice(target, 0, item);
    set({ doc: { ...doc, elements } });
  },

  selectAll: () =>
    set((s) => ({
      selection: s.doc.elements.map((e) => e.id),
      selectedTrackId: null,
      selectedKeyframeId: null,
      nodeEditId: null,
      selectedNodeIndex: null,
    })),

  copySelection: () => {
    const { selection, doc } = get();
    if (!selection.length) return;
    const elements = doc.elements.filter((e) => selection.includes(e.id)).map((e) => structuredClone(e));
    const ids = new Set(elements.map((e) => e.id));
    const tracks = doc.tracks.filter((t) => ids.has(t.elementId)).map((t) => structuredClone(t));
    const usedAssets = referencedAssetIds(elements);
    const assets = (doc.assets ?? []).filter((a) => usedAssets.has(a.id)).map((a) => ({ ...a }));
    set({ clipboard: { elements, tracks, assets } });
  },

  cutSelection: () => {
    get().copySelection();
    get().deleteSelected();
  },

  pasteClipboard: () => {
    const { clipboard } = get();
    if (!clipboard || !clipboard.elements.length) return;
    get().pushHistory();
    const idMap = new Map<string, string>();
    const newElements: ShapeElement[] = clipboard.elements.map((src) => {
      const id = uid('el');
      idMap.set(src.id, id);
      return {
        ...structuredClone(src),
        id,
        name: `${src.name} copy`,
        tx: src.tx + 16,
        ty: src.ty + 16,
      };
    });
    const newTracks: Track[] = clipboard.tracks
      .filter((t) => idMap.has(t.elementId))
      .map((t) => ({
        ...structuredClone(t),
        id: uid('tr'),
        elementId: idMap.get(t.elementId)!,
        keyframes: t.keyframes.map((k) => ({ ...k, id: uid('kf') })),
      }));
    set((s) => {
      // Restore/pool assets referenced by pasted elements without duplicating existing entries.
      let pool = s.doc.assets ?? [];
      for (const asset of clipboard.assets ?? []) {
        if (pool.some((a) => a.id === asset.id || (asset.hash && a.hash === asset.hash))) continue;
        pool = [...pool, { ...asset }];
      }
      return {
        doc: {
          ...s.doc,
          assets: pool,
          elements: [...s.doc.elements, ...newElements],
          tracks: [...s.doc.tracks, ...newTracks],
        },
        selection: newElements.map((e) => e.id),
        nodeEditId: null,
        selectedNodeIndex: null,
      };
    });
    get().setToast({ kind: 'info', text: `${newElements.length} elemen ditempel.` });
  },

  convertSelectedToPath: () => {
    const { selection, doc } = get();
    const convertible = new Set(['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
    const targets = doc.elements.filter((e) => selection.includes(e.id) && convertible.has(e.type));
    if (!targets.length) {
      get().setToast({ kind: 'info', text: 'Pilih minimal satu shape (rect/circle/ellipse/line/polyline/polygon) untuk dikonversi.' });
      return;
    }
    get().pushHistory();
    const allowed: AnimatableProperty[] = [
      'tx', 'ty', 'rotation', 'scaleX', 'scaleY', 'opacity', 'strokeWidth', 'd',
    ];
    let removedTracks = 0;
    const elements = doc.elements.map((el) => {
      if (!targets.includes(el)) return el;
      const d = shapeToPathData(el);
      if (!d) return el;
      return { ...el, type: 'path' as const, attrs: { d } };
    });
    const convertedIds = new Set(targets.map((t) => t.id));
    const tracks = doc.tracks.filter((t) => {
      if (!convertedIds.has(t.elementId)) return true;
      if (allowed.includes(t.property)) return true;
      removedTracks += 1;
      return false;
    });
    set({ doc: { ...doc, elements, tracks }, nodeEditId: null, selectedNodeIndex: null });
    get().setToast({
      kind: 'success',
      text:
        `${targets.length} elemen dikonversi ke path.` +
        (removedTracks ? ` ${removedTracks} track geometri lama dihapus karena tidak berlaku untuk path.` : ''),
    });
  },

  alignSelection: (mode) => {
    const { selection, doc } = get();
    const targets = doc.elements.filter((e) => selection.includes(e.id));
    if (targets.length < 2) return;
    get().pushHistory();
    const times = targets.map((e) => ({ el: e, bb: elementLayoutBox(e) }));
    const minX = Math.min(...times.map((t) => t.bb.x));
    const maxX = Math.max(...times.map((t) => t.bb.x + t.bb.width));
    const minY = Math.min(...times.map((t) => t.bb.y));
    const maxY = Math.max(...times.map((t) => t.bb.y + t.bb.height));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const set = get().setAnimatableValue;
    for (const { el, bb } of times) {
      let dx = 0;
      let dy = 0;
      if (mode === 'left') dx = minX - bb.x;
      else if (mode === 'hcenter') dx = centerX - (bb.x + bb.width / 2);
      else if (mode === 'right') dx = maxX - (bb.x + bb.width);
      else if (mode === 'top') dy = minY - bb.y;
      else if (mode === 'vcenter') dy = centerY - (bb.y + bb.height / 2);
      else if (mode === 'bottom') dy = maxY - (bb.y + bb.height);
      if (dx) set(el.id, 'tx', round3(el.tx + dx));
      if (dy) set(el.id, 'ty', round3(el.ty + dy));
    }
  },

  distributeSelection: (axis) => {
    const { selection, doc } = get();
    const targets = doc.elements.filter((e) => selection.includes(e.id));
    if (targets.length < 3) return;
    get().pushHistory();
    const items = targets
      .map((el) => ({ el, bb: elementLayoutBox(el) }))
      .sort((a, b) => (axis === 'h' ? a.bb.x - b.bb.x : a.bb.y - b.bb.y));
    const first = items[0].bb;
    const last = items[items.length - 1].bb;
    const startCenter = axis === 'h' ? first.x + first.width / 2 : first.y + first.height / 2;
    const endCenter = axis === 'h' ? last.x + last.width / 2 : last.y + last.height / 2;
    const step = (endCenter - startCenter) / (items.length - 1);
    const set = get().setAnimatableValue;
    items.forEach(({ el, bb }, i) => {
      const wanted = startCenter + step * i;
      const current = axis === 'h' ? bb.x + bb.width / 2 : bb.y + bb.height / 2;
      const delta = wanted - current;
      if (Math.abs(delta) < 0.001) return;
      if (axis === 'h') set(el.id, 'tx', round3(el.tx + delta));
      else set(el.id, 'ty', round3(el.ty + delta));
    });
  },

  startNodeEdit: (elementId) => {
    const el = get().doc.elements.find((e) => e.id === elementId);
    if (!el) return;
    if (!['path', 'polyline', 'polygon'].includes(el.type)) {
      get().setToast({ kind: 'info', text: 'Node editing tersedia untuk path, polyline, dan polygon. Konversi shape dulu ke path.' });
      return;
    }
    if (!pathsFromElement(el)) {
      get().setToast({
        kind: 'error',
        text: 'Path ini memakai arc/multi-subpath sehingga belum bisa diedit per node.',
        details: ['Hapus arc atau pecah path menjadi satu subpath M/L/C/Q dulu.'],
      });
      return;
    }
    set({ nodeEditId: elementId, selectedNodeIndex: null, selection: [elementId], tool: 'edit', selectedTrackId: null, selectedKeyframeId: null });
  },

  stopNodeEdit: () => set((s) => ({ nodeEditId: null, selectedNodeIndex: null, tool: s.tool === 'edit' ? 'select' : s.tool })),

  selectNode: (index) => set({ selectedNodeIndex: index }),

  deleteSelectedNode: () => {
    const { nodeEditId, selectedNodeIndex, doc } = get();
    if (!nodeEditId || selectedNodeIndex === null) return;
    const el = doc.elements.find((e) => e.id === nodeEditId);
    if (!el) return;
    const path = pathsFromElement(el);
    if (!path) return;
    const next = deleteNodeAt(path, selectedNodeIndex);
    if (next === path) return;
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        elements: s.doc.elements.map((e) => (e.id === el.id ? { ...e, attrs: { ...e.attrs, ...attrFromPath(el.type, next) } } : e)),
      },
      selectedNodeIndex: Math.min(selectedNodeIndex, next.nodes.length - 1),
    }));
  },

  applyGradientToSelection: (target, preset) => {
    const { selection, doc } = get();
    if (!selection.length) {
      get().setToast({ kind: 'info', text: 'Pilih elemen dulu untuk memberi gradient.' });
      return null;
    }
    get().pushHistory();
    const first = doc.elements.find((e) => selection.includes(e.id));
    const basePaint = first ? first[target] : '#80ffd2';
    const baseColor = /^#[0-9a-fA-F]{6}$/.test(basePaint) ? basePaint : '#80ffd2';
    const angle = preset?.angle ?? 90;
    const coords = linearCoords(angle);
    const stops = preset?.stops?.length
      ? preset.stops.map((s) => ({
          id: uid('gstop'),
          offset: clamp01(s.offset),
          color: s.color,
          opacity: clamp01(s.opacity ?? 1),
        }))
      : [
          { id: uid('gstop'), offset: 0, color: baseColor, opacity: 1 },
          { id: uid('gstop'), offset: 1, color: '#4fe6da', opacity: 0.35 },
        ];
    const grad = normalizeGradient({
      id: uid('grad'),
      type: preset?.type ?? 'linear',
      name: preset?.name ?? 'Custom Gradient',
      ...coords,
      cx: 0.5,
      cy: 0.5,
      r: 0.5,
      stops,
    });
    const selected = new Set(selection);
    set((s) => ({
      doc: {
        ...s.doc,
        gradients: [...s.doc.gradients, grad],
        elements: s.doc.elements.map((el) => (selected.has(el.id) ? { ...el, [target]: `url(#${grad.id})` } : el)),
      },
    }));
    return grad.id;
  },

  updateGradient: (gradientId, patch, history = false) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        gradients: s.doc.gradients.map((g) => {
          if (g.id !== gradientId) return g;
          const next = { ...g, ...patch };
          next.x1 = clamp01(next.x1);
          next.y1 = clamp01(next.y1);
          next.x2 = clamp01(next.x2);
          next.y2 = clamp01(next.y2);
          next.cx = clamp01(next.cx);
          next.cy = clamp01(next.cy);
          next.r = Math.max(0.01, Math.min(4, Number(next.r) || 0.5));
          if (patch.stops) next.stops = [...patch.stops].sort((a, b) => a.offset - b.offset);
          return next;
        }),
      },
    }));
  },

  updateGradientStop: (gradientId, stopId, patch, history = false) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        gradients: s.doc.gradients.map((g) => {
          if (g.id !== gradientId) return g;
          const stops = g.stops
            .map((st) => {
              if (st.id !== stopId) return st;
              const next = { ...st, ...patch };
              next.offset = clamp01(next.offset);
              next.opacity = clamp01(next.opacity);
              return next;
            })
            .sort((a, b) => a.offset - b.offset);
          return { ...g, stops };
        }),
      },
    }));
  },

  addGradientStop: (gradientId) => {
    const grad = get().doc.gradients.find((g) => g.id === gradientId);
    if (!grad) return;
    const sorted = [...grad.stops].sort((a, b) => a.offset - b.offset);
    let offset = 0.5;
    let before = sorted[0];
    let after = sorted[sorted.length - 1];
    let bestGap = -1;
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const gap = sorted[i + 1].offset - sorted[i].offset;
      if (gap > bestGap) {
        bestGap = gap;
        before = sorted[i];
        after = sorted[i + 1];
      }
    }
    if (bestGap < 0) offset = 0.5;
    else offset = (before.offset + after.offset) / 2;
    const t = after.offset > before.offset ? (offset - before.offset) / (after.offset - before.offset) : 0.5;
    const color = mixHex(before.color, after.color, t);
    const opacity = Math.round((before.opacity + (after.opacity - before.opacity) * t) * 100) / 100;
    const stop: GradientStop = { id: uid('gstop'), offset: Math.round(offset * 1000) / 1000, color, opacity };
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        gradients: s.doc.gradients.map((g) =>
          g.id === gradientId ? { ...g, stops: [...g.stops, stop].sort((a, b) => a.offset - b.offset) } : g,
        ),
      },
    }));
  },

  removeGradientStop: (gradientId, stopId) => {
    const grad = get().doc.gradients.find((g) => g.id === gradientId);
    if (!grad || grad.stops.length <= 2) return;
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        gradients: s.doc.gradients.map((g) =>
          g.id === gradientId ? { ...g, stops: g.stops.filter((st) => st.id !== stopId) } : g,
        ),
      },
    }));
  },

  removeGradientFromSelection: (target) => {
    const { selection, doc } = get();
    const selected = new Set(selection);
    let changed = 0;
    const elements = doc.elements.map((el) => {
      if (!selected.has(el.id)) return el;
      const gid = gradientIdFromPaint(el[target]);
      if (!gid) return el;
      const grad = doc.gradients.find((g) => g.id === gid);
      const fallback = grad?.stops[0]?.color ?? '#80ffd2';
      changed += 1;
      return { ...el, [target]: fallback };
    });
    if (!changed) return;
    get().pushHistory();
    const nextDoc = pruneUnusedGradients({ ...doc, elements });
    set({ doc: nextDoc });
  },

  addTrack: (elementId, property) => {
    const { doc } = get();
    const existing = findTrack(doc, elementId, property);
    if (existing) {
      set({ selectedTrackId: existing.id });
      return;
    }
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el) return;
    get().pushHistory();
    const base = getBaseValue(el, property);
    const playhead = Math.min(doc.duration, Math.max(0, usePlayback.getState().time));
    // SVGator workflow: the first keyframe is created right where the playhead sits.
    // Moving the playhead and editing the property then auto-creates the next keyframe.
    const k1: Keyframe = {
      id: uid('kf'),
      time: Math.round(playhead * 1000) / 1000,
      value: base,
      easing: 'linear',
    };
    const track: Track = { id: uid('tr'), elementId, property, enabled: true, keyframes: [k1] };
    set((s) => ({
      doc: { ...s.doc, tracks: [...s.doc.tracks, track] },
      selectedTrackId: track.id,
      selectedKeyframeId: k1.id,
    }));
  },

  applyAnimatorPreset: (elementId, presetId) => {
    const preset = ANIMATOR_PRESETS.find((p) => p.id === presetId);
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!preset || !el) return;
    get().pushHistory();
    const ev0 = evaluateElement(el, doc.tracks, 0, doc.duration, doc.loop);
    const base = {
      tx: ev0.transform.tx,
      ty: ev0.transform.ty,
      rotation: ev0.transform.rotation,
      scaleX: ev0.transform.scaleX,
      scaleY: ev0.transform.scaleY,
      opacity: ev0.opacity,
    };
    const built = preset.build(base, doc.duration);
    const props = new Set(built.map((b) => b.property));
    let firstTrack: Track | null = null;
    let firstKfId: string | null = null;
    const newTracks: Track[] = built.map((spec) => {
      const keyframes: Keyframe[] = spec.keyframes
        .map((k) => ({
          id: uid('kf'),
          time: Math.min(doc.duration, Math.max(0, Math.round(k.time * 1000) / 1000)),
          value: k.value,
          easing: k.easing,
        }))
        .sort((a, b) => a.time - b.time);
      const track: Track = { id: uid('tr'), elementId, property: spec.property, enabled: true, keyframes };
      if (!firstTrack) {
        firstTrack = track;
        firstKfId = keyframes[0].id;
      }
      return track;
    });
    set((s) => ({
      doc: {
        ...s.doc,
        tracks: [...s.doc.tracks.filter((t) => !(t.elementId === elementId && props.has(t.property))), ...newTracks],
      },
      selection: [elementId],
      selectedTrackId: firstTrack?.id ?? null,
      selectedKeyframeId: firstKfId,
      nodeEditId: null,
      selectedNodeIndex: null,
    }));
    get().setToast({
      kind: 'success',
      text: `Preset "${preset.label}" diterapkan (${newTracks.length} animator).`,
    });
  },

  removeTrack: (trackId) => {
    get().pushHistory();
    set((s) => ({
      doc: { ...s.doc, tracks: s.doc.tracks.filter((t) => t.id !== trackId) },
      selectedTrackId: s.selectedTrackId === trackId ? null : s.selectedTrackId,
      selectedKeyframeId: s.selectedTrackId === trackId ? null : s.selectedKeyframeId,
    }));
  },

  toggleTrackEnabled: (trackId) => {
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        tracks: s.doc.tracks.map((t) => (t.id === trackId ? { ...t, enabled: t.enabled === false } : t)),
      },
    }));
  },

  duplicateKeyframe: (trackId, keyframeId) => {
    const { doc } = get();
    const track = doc.tracks.find((t) => t.id === trackId);
    const src = track?.keyframes.find((k) => k.id === keyframeId);
    if (!track || !src) return;
    const playhead = usePlayback.getState().time;
    const collide = (t: number) =>
      Math.abs(t - src.time) <= KEY_TIME_EPS || track.keyframes.some((k) => Math.abs(k.time - t) <= KEY_TIME_EPS);
    let target = Math.min(doc.duration, Math.max(0, playhead));
    if (collide(target)) target = Math.min(doc.duration, src.time + 0.25);
    if (collide(target)) target = Math.max(0, src.time - 0.25);
    get().pushHistory();
    const copy: Keyframe = { ...src, id: uid('kf'), time: round3(target) };
    set((s) => ({
      doc: {
        ...s.doc,
        tracks: s.doc.tracks.map((t) =>
          t.id === trackId ? { ...t, keyframes: [...t.keyframes, copy].sort((a, b) => a.time - b.time) } : t,
        ),
      },
      selectedTrackId: trackId,
      selectedKeyframeId: copy.id,
    }));
  },

  addKeyframeAtPlayheadForElement: (elementId) => {
    const { doc } = get();
    const playhead = usePlayback.getState().time;
    const tracks = doc.tracks.filter((t) => t.elementId === elementId);
    let added = 0;
    for (const track of tracks) {
      if (track.keyframes.some((k) => Math.abs(k.time - playhead) <= KEY_TIME_EPS)) continue;
      get().addKeyframe(track.id, playhead);
      added += 1;
    }
    return added;
  },

  addKeyframe: (trackId, time) => {
    const { doc, selectedTrackId } = get();
    const track = doc.tracks.find((t) => t.id === trackId);
    if (!track) return null;
    const el = doc.elements.find((e) => e.id === track.elementId);
    if (!el) return null;
    const t = Math.min(doc.duration, Math.max(0, time ?? doc.duration / 2));
    // Value at time t under the current animation, or base when no frames exist.
    let value: number | string = getBaseValue(el, track.property);
    if (track.keyframes.length) {
      const evaluated = evaluateTrackValue(track, t, doc.duration, doc.loop, track.property === 'd');
      if (evaluated !== null) value = evaluated;
    }
    get().pushHistory();
    const kf: Keyframe = { id: uid('kf'), time: t, value, easing: 'linear' };
    const keyframes = [...track.keyframes.map((k) => ({ ...k })), kf].sort((a, b) => a.time - b.time);
    set((s) => ({
      doc: { ...s.doc, tracks: s.doc.tracks.map((tr) => (tr.id === trackId ? { ...tr, keyframes } : tr)) },
      selectedTrackId: selectedTrackId ?? trackId,
      selectedKeyframeId: kf.id,
    }));
    return kf.id;
  },

  updateKeyframe: (trackId, keyframeId, patch, history = true) => {
    if (history) get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        tracks: s.doc.tracks.map((tr) => {
          if (tr.id !== trackId) return tr;
          const keyframes = tr.keyframes
            .map((k) => {
              if (k.id !== keyframeId) return k;
              const next = { ...k, ...patch };
              if (patch.time !== undefined) {
                next.time = Math.min(s.doc.duration, Math.max(0, Number(patch.time) || 0));
              }
              return next;
            })
            .sort((a, b) => a.time - b.time);
          return { ...tr, keyframes };
        }),
      },
    }));
  },

  removeKeyframe: (trackId, keyframeId) => {
    const { doc } = get();
    const track = doc.tracks.find((t) => t.id === trackId);
    if (!track) return;
    get().pushHistory();
    const remaining = track.keyframes.filter((k) => k.id !== keyframeId);
    set({
      doc: {
        ...doc,
        tracks: remaining.length ? doc.tracks.map((t) => (t.id === trackId ? { ...t, keyframes: remaining } : t)) : doc.tracks.filter((t) => t.id !== trackId),
      },
      selectedKeyframeId: null,
      selectedTrackId: remaining.length ? trackId : null,
    });
  },

  selectKeyframe: (trackId, keyframeId) => set({ selectedTrackId: trackId, selectedKeyframeId: keyframeId }),

  tidyTrack: (trackId, strength = 'normal') => {
    const { doc } = get();
    const track = doc.tracks.find((t) => t.id === trackId);
    if (!track) return null;
    const res = tidyKeyframes(track.keyframes, strength);
    if (res.skipped) {
      get().setToast({ kind: 'info', text: 'Tidy hanya berlaku untuk keyframe bernilai numerik (bukan path/morph).' });
      return { before: res.before, after: res.after };
    }
    if (!res.changed) {
      get().setToast({ kind: 'info', text: 'Keyframe sudah halus — tidak ada yang perlu dirapikan.' });
      return { before: res.before, after: res.after };
    }
    get().pushHistory();
    set((s) => ({
      doc: {
        ...s.doc,
        tracks: s.doc.tracks.map((t) => (t.id === trackId ? { ...t, keyframes: res.keyframes } : t)),
      },
      selectedKeyframeId:
        s.selectedKeyframeId && res.keyframes.some((k) => k.id === s.selectedKeyframeId)
          ? s.selectedKeyframeId
          : null,
    }));
    get().setToast({
      kind: 'success',
      text: `Smooth & tidy: ${res.before} → ${res.after} keyframe.`,
    });
    return { before: res.before, after: res.after };
  },

  tidyElementTracks: (elementId, strength = 'normal') => {
    const { doc } = get();
    const targets = doc.tracks.filter((t) => t.elementId === elementId);
    if (!targets.length) return { before: 0, after: 0 };
    let before = 0;
    let after = 0;
    let changed = false;
    const updates = new Map<string, Keyframe[]>();
    for (const t of targets) {
      const res = tidyKeyframes(t.keyframes, strength);
      before += res.before;
      after += res.after;
      if (!res.skipped && res.changed) {
        updates.set(t.id, res.keyframes);
        changed = true;
      }
    }
    if (!changed) {
      get().setToast({ kind: 'info', text: 'Semua track elemen ini sudah halus — tidak ada yang perlu dirapikan.' });
      return { before, after };
    }
    get().pushHistory();
    set((s) => {
      const tracks = s.doc.tracks.map((t) => (updates.has(t.id) ? { ...t, keyframes: updates.get(t.id)! } : t));
      const selectedTrack = s.selectedKeyframeId
        ? tracks.find((t) => t.id === s.selectedTrackId)
        : undefined;
      const keepSelectedKf =
        s.selectedKeyframeId && selectedTrack?.keyframes.some((k) => k.id === s.selectedKeyframeId)
          ? s.selectedKeyframeId
          : null;
      return { doc: { ...s.doc, tracks }, selectedKeyframeId: keepSelectedKf };
    });
    get().setToast({
      kind: 'success',
      text: `Smooth & tidy ${targets.length} track: ${before} → ${after} keyframe.`,
    });
    return { before, after };
  },

  tidyAfterRecording: (elementId, properties, strength = 'normal') => {
    const { doc } = get();
    const props = new Set(properties);
    const targets = doc.tracks.filter((t) => t.elementId === elementId && props.has(t.property));
    if (!targets.length) return { before: 0, after: 0 };
    let before = 0;
    let after = 0;
    const updates = new Map<string, Keyframe[]>();
    for (const t of targets) {
      const res = tidyKeyframes(t.keyframes, strength);
      before += res.before;
      after += res.after;
      if (!res.skipped && res.changed) updates.set(t.id, res.keyframes);
    }
    if (updates.size) {
      set((s) => ({
        doc: {
          ...s.doc,
          tracks: s.doc.tracks.map((t) => (updates.has(t.id) ? { ...t, keyframes: updates.get(t.id)! } : t)),
        },
        selectedKeyframeId:
          s.selectedKeyframeId &&
          Array.from(updates.values()).some((kfs) => kfs.some((k) => k.id === s.selectedKeyframeId))
            ? s.selectedKeyframeId
            : null,
      }));
    }
    return { before, after };
  },

  setMotionPathPoint: (elementId, time, tx, ty, history = false) => {
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el) return;
    if (history) get().pushHistory();
    const t = Math.min(doc.duration, Math.max(0, round3(time)));
    const tracks = upsertMotionPathTracks(doc, el, t, Number(tx), Number(ty));
    set((s) => ({ doc: { ...s.doc, tracks } }));
  },

  addMotionPathPoint: (elementId, time) => {
    const { doc } = get();
    const el = doc.elements.find((e) => e.id === elementId);
    if (!el) return null;
    const t = Math.min(doc.duration, Math.max(0, round3(time)));
    const translateTracks = doc.tracks.filter(
      (tr) => tr.elementId === elementId && tr.enabled !== false && (tr.property === 'tx' || tr.property === 'ty'),
    );
    if (!translateTracks.length) return null;
    for (const tr of translateTracks) {
      const kf = tr.keyframes.find((k) => Math.abs(k.time - t) <= KEY_TIME_EPS);
      if (kf) {
        set({ selectedTrackId: tr.id, selectedKeyframeId: kf.id });
        return t;
      }
    }
    const ev = evaluateElement(el, doc.tracks, t, doc.duration, doc.loop);
    get().pushHistory();
    const tracks = upsertMotionPathTracks(doc, el, t, round3(ev.transform.tx), round3(ev.transform.ty));
    const txTrack = tracks.find(
      (tr) => tr.elementId === elementId && tr.property === 'tx' && tr.enabled !== false,
    );
    const txKf = txTrack?.keyframes.find((k) => Math.abs(k.time - t) <= KEY_TIME_EPS);
    set({
      doc: { ...doc, tracks },
      selectedTrackId: txTrack?.id ?? null,
      selectedKeyframeId: txKf?.id ?? null,
    });
    get().setToast({ kind: 'success', text: `Titik path ditambahkan @ ${t.toFixed(2)}s.` });
    return t;
  },

  removeMotionPathPoint: (elementId, time) => {
    const { doc } = get();
    const t = Math.min(doc.duration, Math.max(0, round3(time)));
    const hitTracks = doc.tracks.filter(
      (tr) =>
        tr.elementId === elementId &&
        (tr.property === 'tx' || tr.property === 'ty') &&
        tr.keyframes.some((k) => Math.abs(k.time - t) <= KEY_TIME_EPS),
    );
    if (!hitTracks.length) return;
    get().pushHistory();
    const hitIds = new Set(hitTracks.map((tr) => tr.id));
    const nextTracks: Track[] = [];
    for (const tr of doc.tracks) {
      if (!hitIds.has(tr.id)) {
        nextTracks.push(tr);
        continue;
      }
      const keyframes = tr.keyframes.filter((k) => Math.abs(k.time - t) > KEY_TIME_EPS);
      if (keyframes.length) nextTracks.push({ ...tr, keyframes });
    }
    set((s) => {
      const selTrack = s.selectedTrackId ? nextTracks.find((tr) => tr.id === s.selectedTrackId) : undefined;
      const keepKf =
        s.selectedKeyframeId && selTrack?.keyframes.some((k) => k.id === s.selectedKeyframeId)
          ? s.selectedKeyframeId
          : null;
      return {
        doc: { ...s.doc, tracks: nextTracks },
        selectedTrackId: selTrack ? s.selectedTrackId : null,
        selectedKeyframeId: keepKf,
      };
    });
    get().setToast({ kind: 'info', text: `Titik path dihapus @ ${t.toFixed(2)}s.` });
  },

  newProject: () => {
    resetNameCounters([]);
    set({
      projectName: 'Untitled',
      doc: createBlankDocument(),
      selection: [],
      selectedTrackId: null,
      selectedKeyframeId: null,
      tool: 'select',
      past: [],
      future: [],
      nodeEditId: null,
      selectedNodeIndex: null,
      autoKey: false,
      doodleMode: 'brush',
      toast: null,
    });
  },

  loadProject: (project) => {
    const clean = sanitizeProject(project);
    resetNameCounters(clean.document.elements);
    set({
      projectName: clean.name || 'Untitled',
      doc: clean.document,
      selection: [],
      selectedTrackId: null,
      selectedKeyframeId: null,
      tool: 'select',
      past: [],
      future: [],
      nodeEditId: null,
      selectedNodeIndex: null,
      doodleMode: 'brush',
    });
  },

  replaceDoc: (doc, warnings = []) => {
    resetNameCounters(doc.elements);
    set({
      projectName: 'Imported SVG',
      doc,
      selection: [],
      selectedTrackId: null,
      selectedKeyframeId: null,
      tool: 'select',
      past: [],
      future: [],
      nodeEditId: null,
      selectedNodeIndex: null,
      doodleMode: 'brush',
      toast: warnings.length
        ? { kind: 'info', text: 'SVG diimpor dengan catatan.', details: warnings }
        : { kind: 'success', text: 'SVG berhasil diimpor.' },
    });
  },

  toProjectFile: () => {
    const { projectName, doc } = get();
    return createProject(cloneDoc(doc), projectName);
  },
}));
