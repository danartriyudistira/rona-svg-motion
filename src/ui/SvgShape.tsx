import type { PointerEvent as ReactPointerEvent } from 'react';
import type { EvaluatedElement } from '../animation/evaluate';

interface Props {
  ev: EvaluatedElement;
  /** Resolved data URI for raster elements (asset pool lookup). */
  imageHref?: string;
  onPointerDown?: (e: ReactPointerEvent<SVGElement>) => void;
}

export function SvgShape({ ev, imageHref, onPointerDown }: Props) {
  const hasStroke = !!ev.stroke && ev.stroke !== 'none' && ev.stroke !== 'transparent';
  const blend = ev.el.blendMode && ev.el.blendMode !== 'normal' ? ev.el.blendMode : undefined;
  const common: Record<string, unknown> = {
    'data-el-id': ev.el.id,
    transform: ev.transformAttr || undefined,
    fill: ev.fill,
    fillOpacity: ev.fillOpacity,
    fillRule: ev.fillRule,
    stroke: hasStroke ? ev.stroke : 'none',
    strokeOpacity: hasStroke ? ev.strokeOpacity : undefined,
    strokeWidth: hasStroke ? ev.strokeWidth : undefined,
    strokeLinecap: hasStroke ? ev.strokeLinecap : undefined,
    strokeLinejoin: hasStroke ? ev.strokeLinejoin : undefined,
    strokeDasharray: hasStroke && ev.strokeDasharray ? ev.strokeDasharray : undefined,
    strokeDashoffset: hasStroke && ev.strokeDashoffset ? ev.strokeDashoffset : undefined,
    opacity: ev.opacity,
    onPointerDown,
    style: { cursor: 'pointer', mixBlendMode: blend },
  };
  const a = ev.attrs;
  switch (ev.el.type) {
    case 'rect':
      return <rect x={Number(a.x ?? 0)} y={Number(a.y ?? 0)} width={Number(a.width ?? 0)} height={Number(a.height ?? 0)} rx={Number(a.rx ?? 0) || undefined} ry={Number(a.ry ?? 0) || undefined} {...common} />;
    case 'circle':
      return <circle cx={Number(a.cx ?? 0)} cy={Number(a.cy ?? 0)} r={Number(a.r ?? 0)} {...common} />;
    case 'ellipse':
      return <ellipse cx={Number(a.cx ?? 0)} cy={Number(a.cy ?? 0)} rx={Number(a.rx ?? 0)} ry={Number(a.ry ?? 0)} {...common} />;
    case 'line':
      return <line x1={Number(a.x1 ?? 0)} y1={Number(a.y1 ?? 0)} x2={Number(a.x2 ?? 0)} y2={Number(a.y2 ?? 0)} {...common} />;
    case 'polyline':
      return <polyline points={String(a.points ?? '')} {...common} />;
    case 'polygon':
      return <polygon points={String(a.points ?? '')} {...common} />;
    case 'path':
      return <path d={String(a.d ?? '')} {...common} />;
    case 'image': {
      const href = imageHref ?? String(a.href ?? '');
      return (
        <image
          x={Number(a.x ?? 0)}
          y={Number(a.y ?? 0)}
          width={Number(a.width ?? 0)}
          height={Number(a.height ?? 0)}
          preserveAspectRatio={String(a.preserveAspectRatio ?? 'none')}
          href={href}
          {...common}
          fill="none"
        />
      );
    }
    case 'text':
      return (
        <text
          x={Number(a.x ?? 0)}
          y={Number(a.y ?? 0)}
          fontSize={Number(a.fontSize ?? 24)}
          fontFamily={String(a.fontFamily ?? 'Segoe UI, sans-serif')}
          fontWeight={String(a.fontWeight ?? 400)}
          textAnchor={(String(a.textAnchor ?? 'start') as 'start' | 'middle' | 'end')}
          {...common}
        >
          {String(a.text ?? '')}
        </text>
      );
    case 'doodle-brush':
      return null;
  }
}
