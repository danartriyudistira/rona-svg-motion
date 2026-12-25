import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { brushGradientStops } from './brushes';
import { strokeToPathD } from './geometry';
import {
  buildStaticStrokePreviewLayers,
  buildStrokeMotionPreview,
  starPathD,
  type PreviewSparkle,
  type PreviewStrokeLayer,
} from './motion';
import {
  doodleRevealSpans,
  sanitizeDoodleIdPart,
  strokeRevealProgress,
} from './render';
import type { DoodleBrushData } from './types';

export interface DoodleBrushLayerViewProps {
  elId: string;
  data: DoodleBrushData;
  transformAttr?: string;
  opacity?: number;
  blendMode?: string;
  /** Preview the active motion using `time` (editor timeline). */
  reveal?: boolean;
  time?: number;
  duration?: number;
  loop?: boolean;
  selected?: boolean;
  interactive?: boolean;
  layerRef?: (node: SVGGElement | null) => void;
  onPointerDown?: (e: ReactPointerEvent<SVGElement>) => void;
}

function previewGradientId(elId: string, strokeId: string): string {
  return `doodle-preview-${sanitizeDoodleIdPart(elId)}-grad-${sanitizeDoodleIdPart(strokeId)}`;
}

export function DoodleBrushLayerView({
  elId,
  data,
  transformAttr,
  opacity = 1,
  blendMode,
  reveal = false,
  time = 0,
  duration = 3,
  loop = false,
  selected = false,
  interactive = false,
  layerRef,
  onPointerDown,
}: DoodleBrushLayerViewProps) {
  const motion = data.animation.motion ?? 'none';
  const activeMotion = reveal && data.animation.enabled && motion !== 'none';
  const isTrace = activeMotion && motion === 'trace';
  const effLoop = loop && data.animation.loopMode !== 'once';
  const spans = isTrace ? doodleRevealSpans(data.strokes.length, data.animation, duration) : [];
  const style: CSSProperties = {};
  if (blendMode && blendMode !== 'normal') {
    style.mixBlendMode = blendMode as CSSProperties['mixBlendMode'];
  }
  const pathPointer = interactive ? onPointerDown : undefined;

  /** Renders one styled brush layer path. */
  const renderStyledPath = (
    key: string,
    strokeId: string,
    layer: PreviewStrokeLayer,
    gradientUrl: string | null,
    extra: Record<string, unknown> = {},
  ) => {
    const useGradient = layer.gradient && gradientUrl;
    return (
      <path
        key={key}
        data-doodle-stroke={strokeId}
        d={layer.d}
        fill="none"
        stroke={useGradient ? gradientUrl : layer.color}
        strokeWidth={layer.width}
        strokeOpacity={layer.opacity}
        strokeLinecap={layer.cap ?? 'round'}
        strokeLinejoin="round"
        strokeDasharray={layer.dasharray}
        strokeDashoffset={layer.dashoffset}
        pathLength={layer.pathLength}
        pointerEvents={interactive ? 'visibleStroke' : undefined}
        onPointerDown={pathPointer}
        {...extra}
      />
    );
  };

  return (
    <g
      ref={layerRef}
      data-layer-type="doodle-brush"
      data-el-id={elId}
      className={`doodle-brush-layer ${selected ? 'selected' : ''}`}
      transform={transformAttr || undefined}
      opacity={opacity}
      style={style}
    >
      {data.strokes.some((s) => brushGradientStops(s)) && (
        <defs>
          {data.strokes.map((stroke) => {
            const stops = brushGradientStops(stroke);
            if (!stops) return null;
            return (
              <linearGradient
                key={stroke.id}
                id={previewGradientId(elId, stroke.id)}
                gradientUnits="objectBoundingBox"
                x1="0"
                y1="0"
                x2="1"
                y2="0"
              >
                {stops.map((color, i) => (
                  <stop
                    key={i}
                    offset={stops.length > 1 ? i / (stops.length - 1) : 0}
                    stopColor={color}
                  />
                ))}
              </linearGradient>
            );
          })}
        </defs>
      )}
      {data.strokes.map((stroke, index) => {
        const gradientUrl = brushGradientStops(stroke)
          ? `url(#${previewGradientId(elId, stroke.id)})`
          : null;

        if (activeMotion && !isTrace) {
          const preview = buildStrokeMotionPreview(stroke, data.animation, time, effLoop);
          return (
            <g key={stroke.id} data-doodle-motion={motion}>
              {preview.layers.map((layer: PreviewStrokeLayer) =>
                renderStyledPath(
                  `${stroke.id}-${layer.key}`,
                  stroke.id,
                  layer,
                  gradientUrl,
                ),
              )}
              {preview.sparkles.map((sp: PreviewSparkle) => (
                <g
                  key={sp.key}
                  pointerEvents="none"
                  opacity={sp.opacity}
                  transform={`translate(${sp.x} ${sp.y}) rotate(${sp.rotation}) scale(${sp.scale})`}
                >
                  <path d={starPathD(sp.radius)} fill={sp.color} stroke="none" />
                </g>
              ))}
            </g>
          );
        }

        // Static (None / Brush mode) or Trace reveal using brush-styled layers.
        const staticLayers = buildStaticStrokePreviewLayers(stroke);
        if (!staticLayers.length) return null;
        const progress = isTrace
          ? strokeRevealProgress(
              spans[index] ?? { start: 0, end: duration },
              time,
              duration,
              effLoop,
            )
          : 1;
        return (
          <g key={stroke.id} data-doodle-motion={isTrace ? 'trace' : 'none'}>
            {staticLayers.map((layer) => {
              const extra: Record<string, unknown> = {};
              if (isTrace) {
                if (progress <= 0) {
                  extra.display = 'none';
                } else if (progress < 1) {
                  extra.pathLength = 1;
                  extra.strokeDasharray = '1 2';
                  extra.strokeDashoffset = 1 - progress;
                }
              }
              return renderStyledPath(
                `${stroke.id}-${layer.key}`,
                stroke.id,
                layer,
                gradientUrl,
                extra,
              );
            })}
          </g>
        );
      })}
    </g>
  );
}
