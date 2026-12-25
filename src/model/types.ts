import type { DoodleBrushData } from '../modules/doodle-brush/types';

export type BezierEasing = [number, number, number, number];

/**
 * Spring physics easing (parameters compatible with Satisium Ease's ODE solver).
 * Spring and overshoot Bézier easings are baked into sampled SMIL keyframes.
 */
export interface SpringEasing {
  type: 'spring';
  mass: number;
  stiffness: number;
  damping: number;
  velocity?: number;
}

export type Easing = 'linear' | 'hold' | BezierEasing | SpringEasing;

export type ElementType =
  | 'rect'
  | 'circle'
  | 'ellipse'
  | 'line'
  | 'polyline'
  | 'polygon'
  | 'path'
  | 'text'
  | 'image'
  | 'doodle-brush';

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten';

export const BLEND_MODES: BlendMode[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten'];

export type MatrixTuple = [number, number, number, number, number, number];

export interface ClipShape {
  tag: 'path' | 'rect' | 'circle' | 'ellipse' | 'line' | 'polyline' | 'polygon';
  attrs: Record<string, string | number>;
  /** Full affine matrix in clipPath user space, when not identity. */
  matrix?: MatrixTuple;
}

export interface ClipPathDef {
  id: string;
  shapes: ClipShape[];
}

export type TransformProp = 'tx' | 'ty' | 'rotation' | 'scaleX' | 'scaleY';

export type AnimatableProperty =
  | TransformProp
  | 'opacity'
  | 'fillOpacity'
  | 'strokeOpacity'
  | 'strokeWidth'
  | 'strokeDashoffset'
  | 'x'
  | 'y'
  | 'width'
  | 'height'
  | 'rx'
  | 'ry'
  | 'r'
  | 'cx'
  | 'cy'
  | 'x1'
  | 'y1'
  | 'x2'
  | 'y2'
  | 'd';

export const TRANSFORM_PROPS: TransformProp[] = ['tx', 'ty', 'rotation', 'scaleX', 'scaleY'];

export interface PropertyMeta {
  label: string;
  kind: 'number' | 'path';
  /** Property usable for this element type. */
  appliesTo: (el: ShapeElement) => boolean;
}

const always = () => true;

export const PROPERTY_META: Record<AnimatableProperty, PropertyMeta> = {
  tx: { label: 'Translate X', kind: 'number', appliesTo: always },
  ty: { label: 'Translate Y', kind: 'number', appliesTo: always },
  rotation: { label: 'Rotate', kind: 'number', appliesTo: always },
  scaleX: { label: 'Scale X', kind: 'number', appliesTo: always },
  scaleY: { label: 'Scale Y', kind: 'number', appliesTo: always },
  opacity: { label: 'Opacity', kind: 'number', appliesTo: always },
  fillOpacity: { label: 'Fill Opacity', kind: 'number', appliesTo: always },
  strokeOpacity: { label: 'Stroke Opacity', kind: 'number', appliesTo: always },
  strokeWidth: { label: 'Stroke Width', kind: 'number', appliesTo: always },
  strokeDashoffset: { label: 'Stroke Offset', kind: 'number', appliesTo: always },
  x: { label: 'X', kind: 'number', appliesTo: (e) => ['rect', 'text', 'image'].includes(e.type) },
  y: { label: 'Y', kind: 'number', appliesTo: (e) => ['rect', 'text', 'image'].includes(e.type) },
  width: { label: 'Width', kind: 'number', appliesTo: (e) => ['rect', 'image'].includes(e.type) },
  height: { label: 'Height', kind: 'number', appliesTo: (e) => ['rect', 'image'].includes(e.type) },
  rx: { label: 'RX', kind: 'number', appliesTo: (e) => e.type === 'ellipse' || e.type === 'rect' },
  ry: { label: 'RY', kind: 'number', appliesTo: (e) => e.type === 'ellipse' || e.type === 'rect' },
  r: { label: 'Radius', kind: 'number', appliesTo: (e) => e.type === 'circle' },
  cx: { label: 'Center X', kind: 'number', appliesTo: (e) => e.type === 'circle' || e.type === 'ellipse' },
  cy: { label: 'Center Y', kind: 'number', appliesTo: (e) => e.type === 'circle' || e.type === 'ellipse' },
  x1: { label: 'X1', kind: 'number', appliesTo: (e) => e.type === 'line' },
  y1: { label: 'Y1', kind: 'number', appliesTo: (e) => e.type === 'line' },
  x2: { label: 'X2', kind: 'number', appliesTo: (e) => e.type === 'line' },
  y2: { label: 'Y2', kind: 'number', appliesTo: (e) => e.type === 'line' },
  d: { label: 'Path Data', kind: 'path', appliesTo: (e) => e.type === 'path' },
};

export type AttrValue = string | number;

export interface ShapeElement {
  id: string;
  name: string;
  type: ElementType;
  attrs: Record<string, AttrValue>;
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  fillOpacity: number;
  strokeOpacity: number;
  strokeDashoffset: number;
  strokeLinecap: StrokeLinecap;
  strokeLinejoin: StrokeLinejoin;
  strokeDasharray: string;
  /** Transform origin as a fraction of the base bounding box (0..1, default center 0.5). */
  anchorX: number;
  anchorY: number;
  /** Arbitrary base affine matrix [a,b,c,d,e,f] from imported SVGs (applied before our transform). */
  matrix?: MatrixTuple;
  fillRule?: 'nonzero' | 'evenodd';
  /** ClipPath defs (in document.clipPaths) applied to this element, outer to inner. */
  clipPathIds?: string[];
  /** Image elements reference an entry in document.assets (embedded raster asset pool). */
  assetId?: string;
  /** Doodle Brush layer data (raw strokes + draw-on animation settings). */
  doodle?: DoodleBrushData;
  /** Optional layer blend mode (rendered as mix-blend-mode). */
  blendMode?: BlendMode;
  /** Local pivot transform: translate(tx ty) translate(cx cy) rotate(rotation) scale(scaleX scaleY) translate(-cx -cy) */
  tx: number;
  ty: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  visible: boolean;
  locked: boolean;
}

export interface Keyframe {
  id: string;
  /** Seconds, 0..document.duration */
  time: number;
  value: number | string;
  /** Easing of the segment starting at this keyframe. */
  easing: Easing;
}

export interface Track {
  id: string;
  elementId: string;
  property: AnimatableProperty;
  /** Disabled tracks stay in the project but are ignored by preview and export. */
  enabled?: boolean;
  keyframes: Keyframe[];
}

export interface GradientStop {
  id: string;
  /** 0..1 */
  offset: number;
  color: string;
  /** 0..1 */
  opacity: number;
}

export interface GradientDef {
  id: string;
  type: 'linear' | 'radial';
  name: string;
  /** SVG default is objectBoundingBox; imported SVGs often use userSpaceOnUse. */
  units?: 'objectBoundingBox' | 'userSpaceOnUse';
  /** Linear gradient vector in objectBoundingBox units (or user units when units=userSpaceOnUse). */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Radial gradient geometry in objectBoundingBox units (or user units). */
  cx: number;
  cy: number;
  r: number;
  stops: GradientStop[];
}

export interface ImageAsset {
  id: string;
  /** Deterministic content fingerprint for asset-pool deduplication. */
  hash: string;
  name: string;
  /** image/webp, image/png or image/jpeg. */
  mime: string;
  width: number;
  height: number;
  /** Base64-encoded optimized bytes (without data:…;base64, prefix). */
  data: string;
  /** Decoded size of `data` (optimized bytes). */
  bytes: number;
  /** Original uploaded/generated file metadata (for compression comparison). */
  originalBytes: number;
  originalWidth: number;
  originalHeight: number;
  originalMime: string;
}

export interface MotionDocument {
  width: number;
  height: number;
  duration: number;
  loop: boolean;
  background: string;
  elements: ShapeElement[];
  tracks: Track[];
  gradients: GradientDef[];
  clipPaths?: ClipPathDef[];
  /** Content-addressed raster asset pool (embedded base64, deduplicated by hash). */
  assets?: ImageAsset[];
}

export interface ProjectFile {
  format: 'rona-svg-motion';
  version: 1;
  name: string;
  document: MotionDocument;
}

export type Tool =
  | 'select'
  | 'edit'
  | 'rect'
  | 'circle'
  | 'ellipse'
  | 'line'
  | 'path'
  | 'text';

export type StrokeLinecap = 'butt' | 'round' | 'square';
export type StrokeLinejoin = 'miter' | 'round' | 'bevel';

export const ELEMENT_LABELS: Record<ElementType, string> = {
  rect: 'Rectangle',
  circle: 'Circle',
  ellipse: 'Ellipse',
  line: 'Line',
  polyline: 'Polyline',
  polygon: 'Polygon',
  path: 'Path',
  text: 'Text',
  image: 'Image',
  'doodle-brush': 'Doodle Brush',
};
