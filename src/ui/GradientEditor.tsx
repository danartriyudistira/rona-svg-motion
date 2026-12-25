import { useRef, type ReactNode } from 'react';
import { gradientIdFromPaint } from '../model/document';
import type { GradientDef, ShapeElement } from '../model/types';
import { useEditor } from '../state/store';
import { paintPreview } from './colors';

function usePushOnFocus() {
  const pushed = useRef(false);
  return {
    onFocus: () => {
      if (!pushed.current) {
        useEditor.getState().pushHistory();
        pushed.current = true;
      }
    },
    onBlur: () => {
      pushed.current = false;
    },
  };
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="prop-row grad-row">
      <label className="prop-label">{label}</label>
      <div className="prop-control">{children}</div>
    </div>
  );
}

function NumField({
  value,
  onChange,
  step = 0.05,
  min,
  max,
  label,
}: {
  value: number;
  onChange: (n: number) => void;
  step?: number;
  min?: number;
  max?: number;
  label?: string;
}) {
  const field = usePushOnFocus();
  return (
    <input
      className="inp num"
      type="number"
      aria-label={label}
      value={Number.isFinite(value) ? Number(value.toFixed(3)) : 0}
      step={step}
      min={min}
      max={max}
      {...field}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

export function linearCoordsFromAngle(angleDeg: number): { x1: number; y1: number; x2: number; y2: number } {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad) * 0.5;
  const dy = Math.sin(rad) * 0.5;
  const r = (n: number) => Math.round((0.5 + n) * 1000) / 1000;
  return { x1: r(-dx), y1: r(-dy), x2: r(dx), y2: r(dy) };
}

export function angleFromLinear(g: GradientDef): number {
  const deg = (Math.atan2(g.y2 - g.y1, g.x2 - g.x1) * 180) / Math.PI;
  return Math.round(((deg % 360) + 360) % 360);
}

function GradientCard({ g, target }: { g: GradientDef; target: 'fill' | 'stroke' }) {
  const fieldAngle = usePushOnFocus();
  const stops = [...g.stops].sort((a, b) => a.offset - b.offset);
  const isLinear = g.type === 'linear';
  const angle = angleFromLinear(g);

  const update = (patch: Partial<GradientDef>, history = false) =>
    useEditor.getState().updateGradient(g.id, patch, history);
  const updateStop = (stopId: string, patch: Partial<GradientDef['stops'][number]>, history = false) =>
    useEditor.getState().updateGradientStop(g.id, stopId, patch, history);

  return (
    <div className="grad-card">
      <div className="grad-card-head">
        <span className="grad-preview" style={{ background: paintPreview(`url(#${g.id})`, [g]) }} />
        <div className="grad-card-title">
          <b>{g.name}</b>
          <span className="badge">{target}</span>
        </div>
        <button
          className="mini-btn danger"
          title="Hapus gradient (kembali ke warna solid)"
          onClick={() => useEditor.getState().removeGradientFromSelection(target)}
        >
          ×
        </button>
      </div>

      <Field label="Type">
        <select
          className="inp"
          value={g.type}
          onChange={(e) => {
            useEditor.getState().pushHistory();
            if (e.target.value === 'radial') update({ type: 'radial', cx: 0.5, cy: 0.5, r: 0.5 }, false);
            else update({ type: 'linear', ...linearCoordsFromAngle(90) }, false);
          }}
        >
          <option value="linear">Linear</option>
          <option value="radial">Radial</option>
        </select>
      </Field>

      {isLinear ? (
        <>
          <Field label="Angle °">
            <div className="grad-inline">
              <input
                className="inp num"
                type="number"
                step={15}
                value={angle}
                {...fieldAngle}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) update(linearCoordsFromAngle(n), false);
                }}
              />
              {(
                [
                  ['→', 0],
                  ['↘', 45],
                  ['↓', 90],
                  ['←', 180],
                  ['↑', 270],
                ] as [string, number][]
              ).map(([label, deg]) => (
                <button
                  key={label}
                  className={`mini-btn grad-dir ${angle === deg ? 'active' : ''}`}
                  title={`${deg}°`}
                  onClick={() => {
                    useEditor.getState().pushHistory();
                    update(linearCoordsFromAngle(deg), false);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
        </>
      ) : (
        <>
          <div className="grid-3">
            <Field label="Center X">
              <NumField value={g.cx} min={-1} max={2} onChange={(n) => update({ cx: n })} />
            </Field>
            <Field label="Center Y">
              <NumField value={g.cy} min={-1} max={2} onChange={(n) => update({ cy: n })} />
            </Field>
            <Field label="Radius">
              <NumField value={g.r} min={0.05} max={3} onChange={(n) => update({ r: n })} />
            </Field>
          </div>
        </>
      )}

      <div className="subhead">
        Stops <span className="count">{stops.length}</span>
      </div>
      <div className="grad-stop-head">
        <span>Wrn</span>
        <span>Hex</span>
        <span>Pos</span>
        <span>α</span>
        <span />
      </div>
      {stops.map((stop) => (
        <GradientStopRow
          key={stop.id}
          stop={stop}
          canRemove={stops.length > 2}
          onChange={(patch) => updateStop(stop.id, patch)}
          onRemove={() => useEditor.getState().removeGradientStop(g.id, stop.id)}
        />
      ))}
      <div className="btn-row">
        <button className="mini-btn" onClick={() => useEditor.getState().addGradientStop(g.id)}>
          + Add stop
        </button>
        <button
          className="mini-btn"
          title="Balik urutan warna stop"
          onClick={() => {
            useEditor.getState().pushHistory();
            const reversed = stops.map((st) => ({ ...st, offset: Math.round((1 - st.offset) * 1000) / 1000 }));
            update({ stops: reversed }, false);
          }}
        >
          ⇅ Reverse
        </button>
      </div>
    </div>
  );
}

function GradientStopRow({
  stop,
  canRemove,
  onChange,
  onRemove,
}: {
  stop: GradientDef['stops'][number];
  canRemove: boolean;
  onChange: (patch: Partial<GradientDef['stops'][number]>) => void;
  onRemove: () => void;
}) {
  const field = usePushOnFocus();
  const hex = /^#[0-9a-fA-F]{6}$/.test(stop.color) ? stop.color : '#80ffd2';
  return (
    <div className="grad-stop-row">
      <input
        type="color"
        aria-label="Stop color"
        value={hex}
        onFocus={field.onFocus}
        onChange={(e) => onChange({ color: e.target.value })}
      />
      <input
        className="inp mono"
        aria-label="Stop hex"
        value={stop.color}
        spellCheck={false}
        {...field}
        onChange={(e) => {
          const v = e.target.value.trim();
          onChange({ color: v.startsWith('#') ? v : `#${v}` });
        }}
      />
      <input
        className="inp num"
        type="number"
        aria-label="Stop position percent"
        min={0}
        max={100}
        step={1}
        value={Math.round(stop.offset * 100)}
        {...field}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange({ offset: Math.min(1, Math.max(0, n / 100)) });
        }}
      />
      <input
        className="inp num"
        type="number"
        aria-label="Stop opacity percent"
        min={0}
        max={100}
        step={1}
        value={Math.round(stop.opacity * 100)}
        {...field}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange({ opacity: Math.min(1, Math.max(0, n / 100)) });
        }}
      />
      <button
        className="mini-btn danger grad-stop-del"
        disabled={!canRemove}
        title={canRemove ? 'Hapus stop' : 'Gradient butuh minimal 2 stop'}
        onClick={onRemove}
      >
        ×
      </button>
    </div>
  );
}

/** Gradient editing section shown in the Properties panel for the selected element. */
export function GradientSection({ el }: { el: ShapeElement }) {
  const doc = useEditor((s) => s.doc);
  const gradientIds: string[] = [];
  const fillGid = gradientIdFromPaint(el.fill);
  const strokeGid = gradientIdFromPaint(el.stroke);
  if (fillGid) gradientIds.push(fillGid);
  if (strokeGid && strokeGid !== fillGid) gradientIds.push(strokeGid);
  const cards = gradientIds
    .map((id) => ({ g: doc.gradients?.find((x) => x.id === id), target: fillGid === id ? ('fill' as const) : ('stroke' as const) }))
    .filter((x): x is { g: GradientDef; target: 'fill' | 'stroke' } => !!x.g);

  return (
    <div className="panel-section gradient-section">
      <div className="panel-title">
        Gradient <span className="badge">{cards.length ? `${cards.length} aktif` : 'off'}</span>
      </div>
      {!cards.length && (
        <div className="hint">
          Fill/stroke elemen ini masih warna solid. Buat linear gradient (dari warna saat ini) atau pilih preset di menu
          Color toolbar.
        </div>
      )}
      {cards.map(({ g, target }) => (
        <GradientCard key={g.id} g={g} target={target} />
      ))}
      <div className="btn-row">
        {!fillGid && (
          <button className="mini-btn" onClick={() => useEditor.getState().applyGradientToSelection('fill')}>
            + Fill Gradient
          </button>
        )}
        {!strokeGid && (
          <button className="mini-btn" onClick={() => useEditor.getState().applyGradientToSelection('stroke')}>
            + Stroke Gradient
          </button>
        )}
      </div>
    </div>
  );
}

export { Field as GradientField };
