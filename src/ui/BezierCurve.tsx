import { useRef } from 'react';
import { bakeFrameCount, bezierOvershootInfo, needsBake, sampleSpringNormalized, springInfo } from '../animation/easingEngine';
import type { Easing } from '../model/types';
import { useEditor } from '../state/store';
import { isBezier, isSpring } from './easing';

const W = 204;
const H = 128;
const PAD = 14;
const PLOT_W = W - PAD * 2;
const PLOT_H = H - PAD * 2;

/**
 * Visual easing editor:
 * - cubic-bezier (including overshoot values outside 0..1) with draggable handles
 * - spring physics curve (rendered from the vendored Satisium Ease ODE solver)
 * - linear / hold read-only previews
 */
export function BezierCurve({ value, onChange }: { value: Easing; onChange: (e: Easing) => void }) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const bezier = isBezier(value) ? value : null;
  const spring = isSpring(value) ? value : null;
  const springSamples = spring ? sampleSpringNormalized(spring, 84) : null;

  let minY = 0;
  let maxY = 1;
  if (bezier) {
    minY = Math.min(0, 1, bezier[1], bezier[3]);
    maxY = Math.max(0, 1, bezier[1], bezier[3]);
    const ext = bezierOvershootInfo(bezier);
    minY = Math.min(minY, ext.minY);
    maxY = Math.max(maxY, ext.maxY);
  } else if (springSamples) {
    for (const s of springSamples) {
      if (s.value < minY) minY = s.value;
      if (s.value > maxY) maxY = s.value;
    }
  }
  const range = Math.max(0.2, maxY - minY);
  const yMin = minY - range * 0.08;
  const yMax = maxY + range * 0.08;
  const span = yMax - yMin;

  const toX = (nx: number) => PAD + nx * PLOT_W;
  const toY = (ny: number) => PAD + (1 - (ny - yMin) / span) * PLOT_H;

  const startDrag = (which: 0 | 1, e: React.PointerEvent<SVGCircleElement>) => {
    if (!bezier) return;
    e.preventDefault();
    e.stopPropagation();
    useEditor.getState().pushHistory();
    let current: [number, number, number, number] = [...bezier] as [number, number, number, number];
    const onMove = (ev: PointerEvent) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const scale = Math.min(rect.width / W, rect.height / H);
      const offsetX = rect.left + (rect.width - W * scale) / 2;
      const offsetY = rect.top + (rect.height - H * scale) / 2;
      const nx = (ev.clientX - offsetX) / scale;
      const ny = (ev.clientY - offsetY) / scale;
      const ux = Math.round(Math.min(1, Math.max(0, (nx - PAD) / PLOT_W)) * 100) / 100;
      const rawY = yMax - ((ny - PAD) / PLOT_H) * span;
      const uy = Math.round(Math.min(2.5, Math.max(-1.5, rawY)) * 100) / 100;
      if (which === 0) current = [ux, uy, current[2], current[3]];
      else current = [current[0], current[1], ux, uy];
      onChangeRef.current([...current] as [number, number, number, number]);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  let curveD: string;
  if (bezier) {
    const [x1, y1, x2, y2] = bezier;
    curveD = `M ${toX(0)} ${toY(0)} C ${toX(x1)} ${toY(y1)} ${toX(x2)} ${toY(y2)} ${toX(1)} ${toY(1)}`;
  } else if (springSamples) {
    curveD = springSamples
      .map((s, i) => `${i === 0 ? 'M' : 'L'} ${toX(s.t)} ${toY(s.value)}`)
      .join(' ');
  } else if (value === 'hold') {
    curveD = `M ${toX(0)} ${toY(0)} L ${toX(0.98)} ${toY(0)} L ${toX(0.98)} ${toY(1)} L ${toX(1)} ${toY(1)}`;
  } else {
    curveD = `M ${toX(0)} ${toY(0)} L ${toX(1)} ${toY(1)}`;
  }

  let readout = 'linear';
  let badge = '';
  if (bezier) {
    readout = `cubic-bezier(${bezier.map((n) => Number(n.toFixed(2))).join(', ')})`;
    const info = bezierOvershootInfo(bezier);
    if (info.maxY > 1.001 || info.minY < -0.001) {
      badge = `overshoot ${Math.round(info.overshootPercent)}% · baked ${bakeFrameCount(value)} kf`;
    }
  } else if (spring) {
    const p = spring;
    readout = `spring(m ${Number(p.mass.toFixed(2))}, k ${Number(p.stiffness.toFixed(0))}, c ${Number(p.damping.toFixed(1))})`;
    const info = springInfo(spring);
    badge = `ζ ${info.zeta.toFixed(2)} · overshoot ${info.overshootPercent.toFixed(1)}% · settle ${Math.round(info.settleMs)}ms · baked ${bakeFrameCount(value)} kf`;
  } else if (value === 'hold') {
    readout = 'hold (step)';
  } else {
    readout = 'linear';
  }

  const showBounds = yMax > 1.001 || yMin < -0.001;

  return (
    <div className="bezier-editor">
      <svg
        ref={svgRef}
        className="bezier-svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`Easing curve ${readout}`}
      >
        <rect x={PAD} y={PAD} width={PLOT_W} height={PLOT_H} fill="rgba(0,0,0,0.25)" stroke="var(--border)" strokeWidth="1" />
        {/* value 0 and 1 reference lines */}
        <line x1={toX(0)} y1={toY(0)} x2={toX(1)} y2={toY(0)} stroke="var(--border-soft)" strokeWidth="1" />
        <line x1={toX(0)} y1={toY(1)} x2={toX(1)} y2={toY(1)} stroke="var(--border-soft)" strokeWidth="1" strokeDasharray="2 3" />
        <line x1={toX(0)} y1={toY(0)} x2={toX(1)} y2={toY(1)} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="1" />
        {bezier && (
          <>
            <line x1={toX(0)} y1={toY(0)} x2={toX(bezier[0])} y2={toY(bezier[1])} stroke="var(--accent-border)" strokeWidth="1.2" />
            <line x1={toX(1)} y1={toY(1)} x2={toX(bezier[2])} y2={toY(bezier[3])} stroke="var(--accent-border)" strokeWidth="1.2" />
          </>
        )}
        <path d={curveD} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        {bezier && (
          <>
            <circle
              cx={toX(bezier[0])}
              cy={toY(bezier[1])}
              r="5"
              fill="var(--bg-deep)"
              stroke="var(--accent)"
              strokeWidth="1.6"
              style={{ cursor: 'grab' }}
              onPointerDown={(e) => startDrag(0, e)}
            >
              <title>P1 ({bezier[0]}, {bezier[1]})</title>
            </circle>
            <circle
              cx={toX(bezier[2])}
              cy={toY(bezier[3])}
              r="5"
              fill="var(--bg-deep)"
              stroke="var(--accent)"
              strokeWidth="1.6"
              style={{ cursor: 'grab' }}
              onPointerDown={(e) => startDrag(1, e)}
            >
              <title>P2 ({bezier[2]}, {bezier[3]})</title>
            </circle>
          </>
        )}
        {showBounds && (
          <>
            <text x={PAD + 2} y={toY(1) - 3} fontSize="7" fill="var(--dim)" pointerEvents="none">
              1.0
            </text>
            <text x={PAD + 2} y={toY(0) - 3} fontSize="7" fill="var(--dim)" pointerEvents="none">
              0.0
            </text>
          </>
        )}
      </svg>
      <div className="bezier-readout">{readout}</div>
      {badge && <div className="bezier-badge">{badge}</div>}
    </div>
  );
}
