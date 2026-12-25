import { useEffect, useRef, useState, type ReactNode } from 'react';
import { evaluateElement } from '../animation/evaluate';
import { useEditor, KEY_TIME_EPS } from '../state/store';
import { usePlayback } from '../state/playback';
import { findTrack } from '../model/document';
import {
  BLEND_MODES,
  PROPERTY_META,
  type AnimatableProperty,
  type Easing,
  type ShapeElement,
  type SpringEasing,
} from '../model/types';
import {
  attrFromPath,
  cornerNodeAt,
  pathsFromElement,
  smoothNodeAt,
} from '../vector/pathNodes';
import { dataUriOf, formatBytes } from '../model/assets';
import type { TidyStrength } from '../animation/keyframeTidy';
import { AnimatorPanel } from './AnimatorPanel';
import { BezierCurve } from './BezierCurve';
import { GradientSection } from './GradientEditor';
import { springInfo } from '../animation/easingEngine';
import {
  DEFAULT_CUSTOM_BEZIER,
  DEFAULT_CUSTOM_SPRING,
  EASE_BEZIER_OPTIONS,
  EASE_SPRING_OPTIONS,
  EASING_PRESETS,
  easingFromId,
  easingId,
  isBezier,
  isSpring,
} from './easing';

/** Pushes one history snapshot per focus session, then edits without spamming history. */
function useFieldHistory() {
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

function NumInput({
  value,
  onChange,
  step = 1,
  min,
  max,
  ariaLabel,
}: {
  value: number;
  onChange: (n: number) => void;
  step?: number;
  min?: number;
  max?: number;
  ariaLabel?: string;
}) {
  const field = useFieldHistory();
  return (
    <input
      className="inp num"
      type="number"
      aria-label={ariaLabel}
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

function TextField({
  value,
  onChange,
  placeholder,
  mono,
  multiline,
  ariaLabel,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
  mono?: boolean;
  multiline?: boolean;
  ariaLabel?: string;
}) {
  const field = useFieldHistory();
  if (multiline) {
    return (
      <textarea
        className={`inp ${mono ? 'mono' : ''}`}
        rows={3}
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        {...field}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <input
      className={`inp ${mono ? 'mono' : ''}`}
      aria-label={ariaLabel}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      {...field}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function AnimRow({
  el,
  property,
  children,
}: {
  el: ShapeElement;
  property: AnimatableProperty;
  children: ReactNode;
}) {
  const doc = useEditor((s) => s.doc);
  const time = usePlayback((s) => s.time);
  const addTrack = useEditor((s) => s.addTrack);
  const selectTrack = useEditor((s) => s.selectTrack);
  const track = findTrack(doc, el.id, property);
  const keyed = !!track?.keyframes.some((k) => Math.abs(k.time - time) <= KEY_TIME_EPS);
  return (
    <div className={`prop-row ${track ? 'animated' : ''}`}>
      <label className="prop-label">{PROPERTY_META[property].label}</label>
      <div className="prop-control">{children}</div>
      <button
        className={`kf-toggle ${track ? 'on' : ''} ${keyed ? 'keyed' : ''}`}
        title={
          track
            ? keyed
              ? 'Ada keyframe di playhead — klik untuk memilih track'
              : 'Track ada — klik untuk memilih track'
            : 'Buat track animasi (2 keyframe di 0s & akhir)'
        }
        onClick={() => (track ? selectTrack(track.id) : addTrack(el.id, property))}
      >
        ◆
      </button>
    </div>
  );
}

export function PropertiesPanel() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const selectedTrackId = useEditor((s) => s.selectedTrackId);
  const selectedKeyframeId = useEditor((s) => s.selectedKeyframeId);
  const nodeEditId = useEditor((s) => s.nodeEditId);
  const setDocSettings = useEditor((s) => s.setDocSettings);
  const time = usePlayback((s) => s.time);
  const [tidyStrength, setTidyStrength] = useState<TidyStrength>('normal');

  const selectedEl = selection.length === 1 ? doc.elements.find((e) => e.id === selection[0]) : undefined;
  const track = selectedTrackId ? doc.tracks.find((t) => t.id === selectedTrackId) : undefined;
  const kf = track && selectedKeyframeId ? track.keyframes.find((k) => k.id === selectedKeyframeId) : undefined;

  return (
    <div className="right-panel">
      <div className="panel-scroll">
        {!selection.length && !track && <DocumentPanel doc={doc} onPatch={setDocSettings} />}
        {selection.length > 1 && <MultiPanel count={selection.length} />}
        {selection.length === 1 && selectedEl && <AnimatorPanel el={selectedEl} />}
        {selection.length === 1 && selectedEl && <MotionPathSection el={selectedEl} />}
        {selection.length === 1 && selectedEl && <ElementPanel el={selectedEl} />}
        {selection.length === 1 && selectedEl?.type === 'image' && <ImageAssetPanel el={selectedEl} />}
        {selection.length === 1 && selectedEl && selectedEl.type !== 'image' && selectedEl.type !== 'doodle-brush' && <GradientSection el={selectedEl} />}
        {selection.length === 1 && !selectedEl && <div className="hint">Elemen tidak ditemukan.</div>}
        {nodeEditId && doc.elements.find((e) => e.id === nodeEditId) && <NodeEditPanel elementId={nodeEditId} />}

        {track && (
          <div className="panel-section keyframe-section">
            <div className="panel-title">
              Keyframes <span className="badge">{trackName(doc, track.elementId, track.property)}</span>
              {track.enabled === false && <span className="badge disabled-badge">off</span>}
            </div>
            {!kf && (
              <div className="hint">
                Pilih diamond di timeline untuk mengedit keyframe. Klik dua kali lane atau tombol di bawah untuk
                menambah.
              </div>
            )}
            {kf && (
              <div className="kf-editor">
                <div className="prop-row">
                  <label className="prop-label">Time (s)</label>
                  <div className="prop-control">
                    <NumInput
                      value={kf.time}
                      step={0.05}
                      min={0}
                      max={doc.duration}
                      onChange={(n) => useEditor.getState().updateKeyframe(track.id, kf.id, { time: n }, false)}
                    />
                    <span className="unit-hint">{Math.round((kf.time / doc.duration) * 100)}%</span>
                  </div>
                </div>
                <div className="prop-row">
                  <label className="prop-label">Value</label>
                  <div className="prop-control">
                    {track.property === 'd' ? (
                      <TextField
                        mono
                        multiline
                        value={String(kf.value)}
                        onChange={(s) => useEditor.getState().updateKeyframe(track.id, kf.id, { value: s }, false)}
                      />
                    ) : (
                      <NumInput
                        value={Number(kf.value)}
                        step={0.1}
                        onChange={(n) => useEditor.getState().updateKeyframe(track.id, kf.id, { value: n }, false)}
                      />
                    )}
                  </div>
                </div>
                <EasingEditor
                  value={kf.easing}
                  onChange={(e, history = true) =>
                    useEditor.getState().updateKeyframe(track.id, kf.id, { easing: e }, history)
                  }
                />
              </div>
            )}
            <div className="tidy-row">
              <label className="prop-label" htmlFor="tidy-strength">
                Tidy
              </label>
              <div className="prop-control tidy-control">
                <select
                  id="tidy-strength"
                  className="inp"
                  value={tidyStrength}
                  onChange={(e) => setTidyStrength(e.target.value as TidyStrength)}
                  title="Kekuatan smoothing keyframe (ringan / sedang / kuat)"
                >
                  <option value="gentle">Ringan</option>
                  <option value="normal">Sedang</option>
                  <option value="strong">Kuat</option>
                </select>
                <button
                  className="mini-btn"
                  onClick={() => useEditor.getState().tidyTrack(track.id, tidyStrength)}
                  title="Smooth + kurangi keyframe track ini (weighted average + RDP)"
                >
                  Smooth track
                </button>
                <button
                  className="mini-btn"
                  onClick={() => useEditor.getState().tidyElementTracks(track.elementId, tidyStrength)}
                  title="Smooth + kurangi keyframe semua track elemen ini"
                >
                  Smooth all
                </button>
              </div>
            </div>
            <div className="hint tidy-hint">
              Rekam gerakan: aktifkan <b>Auto-key</b> + <b>Play</b>, lalu geser / scale / rotate objek dengan mouse —
              keyframe terekam dan otomatis dirapikan. Tombol di atas merapikan manual.
            </div>
            <div className="btn-row">
              <button
                className="mini-btn"
                onClick={() => useEditor.getState().addKeyframe(track.id, time)}
                title="Add keyframe at playhead"
              >
                + Keyframe @ {time.toFixed(2)}s
              </button>
              {kf && (
                <>
                  <button
                    className="mini-btn"
                    onClick={() => useEditor.getState().duplicateKeyframe(track.id, kf.id)}
                    title="Duplicate selected keyframe (at playhead when free)"
                  >
                    ⧉ Duplicate
                  </button>
                  <button className="mini-btn danger" onClick={() => useEditor.getState().removeKeyframe(track.id, kf.id)}>
                    Delete keyframe
                  </button>
                </>
              )}
              <button className="mini-btn danger" onClick={() => useEditor.getState().removeTrack(track.id)}>
                Remove track
              </button>
              <button
                className="mini-btn"
                onClick={() => useEditor.getState().toggleTrackEnabled(track.id)}
                title="Enable/disable this track in preview and export"
              >
                {track.enabled === false ? 'Enable track' : 'Disable track'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function groupByCategory<T extends { category: string }>(items: T[]): { category: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const it of items) {
    const list = map.get(it.category);
    if (list) list.push(it);
    else map.set(it.category, [it]);
  }
  return [...map.entries()].map(([category, list]) => ({ category, items: list }));
}

const EASE_BEZIER_GROUPS = groupByCategory(
  EASE_BEZIER_OPTIONS.filter(
    (o) =>
      !EASING_PRESETS.some(
        (p) => isBezier(p.value) && p.value.every((n, i) => Math.abs(n - o.value[i]) < 1e-4),
      ),
  ),
);
const EASE_SPRING_GROUPS = groupByCategory(EASE_SPRING_OPTIONS);

function EasingEditor({
  value,
  onChange,
}: {
  value: Easing;
  onChange: (e: Easing, history?: boolean) => void;
}) {
  const id = easingId(value);
  const springValue = isSpring(value) ? value : null;
  const [custom, setCustom] = useState<[number, number, number, number]>(() =>
    isBezier(value) ? value : DEFAULT_CUSTOM_BEZIER,
  );
  const [customSpring, setCustomSpring] = useState<SpringEasing>(() =>
    springValue ? { ...springValue } : { ...DEFAULT_CUSTOM_SPRING },
  );
  useEffect(() => {
    if (isBezier(value)) setCustom(value);
    if (isSpring(value)) setCustomSpring({ ...value });
  }, [value]);
  const field = useFieldHistory();

  const patchSpring = (patch: Partial<SpringEasing>) => {
    const base = springValue ?? customSpring;
    const next: SpringEasing = { ...base, ...patch, type: 'spring' };
    next.mass = Math.max(0.05, Number(next.mass) || 1);
    next.stiffness = Math.max(1, Number(next.stiffness) || 300);
    next.damping = Math.max(0, Number(next.damping) || 0);
    next.velocity = Number.isFinite(Number(next.velocity)) ? Number(next.velocity) : 0;
    setCustomSpring(next);
    onChange(next, false);
  };

  const info = springValue ? springInfo(springValue) : null;

  return (
    <>
      <div className="prop-row">
        <label className="prop-label">Easing</label>
        <div className="prop-control">
          <select
            className="inp"
            value={id}
            onChange={(e) => {
              const nextId = e.target.value;
              useEditor.getState().pushHistory();
              if (nextId === 'custom') {
                const next = isBezier(value) ? value : custom;
                setCustom(next);
                onChange(next, false);
              } else if (nextId === 'custom-spring') {
                const next = isSpring(value) ? value : customSpring;
                setCustomSpring({ ...next });
                onChange(next, false);
              } else {
                onChange(easingFromId(nextId, custom, customSpring), false);
              }
            }}
          >
            <optgroup label="Basic">
              {EASING_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
            {EASE_BEZIER_GROUPS.map((group) => (
              <optgroup key={`b-${group.category}`} label={`Bézier · ${group.category}`}>
                {group.items.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
            {EASE_SPRING_GROUPS.map((group) => (
              <optgroup key={`s-${group.category}`} label={`Spring · ${group.category}`}>
                {group.items.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            ))}
            <optgroup label="Custom">
              <option value="custom">Custom Bézier</option>
              <option value="custom-spring">Custom Spring</option>
            </optgroup>
          </select>
        </div>
      </div>

      <BezierCurve value={value} onChange={(e) => onChange(e, false)} />

      {isBezier(value) && id === 'custom' && (
        <div className="bezier-grid">
          {custom.map((n, i) => (
            <NumInput
              key={i}
              value={n}
              step={0.05}
              min={i % 2 === 0 ? 0 : -1.5}
              max={i % 2 === 0 ? 1 : 2.5}
              ariaLabel={`Bezier ${i}`}
              onChange={(v) => {
                const next = [...custom] as [number, number, number, number];
                next[i] = i % 2 === 0 ? Math.min(1, Math.max(0, v)) : Math.min(2.5, Math.max(-1.5, v));
                setCustom(next);
                onChange(next, false);
              }}
            />
          ))}
        </div>
      )}

      {springValue && (
        <div className="spring-editor">
          <div className="spring-grid">
            <label className="spring-field">
              <span>Mass</span>
              <NumInput value={springValue.mass} step={0.1} min={0.05} max={10} onChange={(v) => patchSpring({ mass: v })} />
            </label>
            <label className="spring-field">
              <span>Stiffness</span>
              <NumInput value={springValue.stiffness} step={10} min={1} max={4000} onChange={(v) => patchSpring({ stiffness: v })} />
            </label>
            <label className="spring-field">
              <span>Damping</span>
              <NumInput value={springValue.damping} step={1} min={0} max={400} onChange={(v) => patchSpring({ damping: v })} />
            </label>
            <label className="spring-field">
              <span>Velocity</span>
              <NumInput value={springValue.velocity ?? 0} step={0.1} min={-50} max={50} onChange={(v) => patchSpring({ velocity: v })} />
            </label>
          </div>
          <label className="spring-slider">
            <span>Damping</span>
            <input
              type="range"
              min={0}
              max={120}
              step={0.5}
              value={Math.min(120, springValue.damping)}
              {...field}
              onChange={(e) => patchSpring({ damping: Number(e.target.value) })}
            />
          </label>
          <label className="spring-slider">
            <span>Stiffness</span>
            <input
              type="range"
              min={20}
              max={1200}
              step={5}
              value={Math.min(1200, Math.max(20, springValue.stiffness))}
              {...field}
              onChange={(e) => patchSpring({ stiffness: Number(e.target.value) })}
            />
          </label>
          {info && (
            <div className="spring-meta">
              {info.regime} · ζ {info.zeta.toFixed(2)} · overshoot {info.overshootPercent.toFixed(1)}% · settle{' '}
              {Math.round(info.settleMs)} ms
            </div>
          )}
        </div>
      )}
    </>
  );
}

function DocumentPanel({
  doc,
  onPatch,
}: {
  doc: ReturnType<typeof useEditor.getState>['doc'];
  onPatch: ReturnType<typeof useEditor.getState>['setDocSettings'];
}) {
  return (
    <div className="panel-section">
      <div className="panel-title">Document</div>
      <div className="grid-2">
        <label className="field">
          <span>Width</span>
          <NumInput value={doc.width} min={16} step={1} onChange={(n) => onPatch({ width: Math.round(n) })} />
        </label>
        <label className="field">
          <span>Height</span>
          <NumInput value={doc.height} min={16} step={1} onChange={(n) => onPatch({ height: Math.round(n) })} />
        </label>
        <label className="field">
          <span>Duration (s)</span>
          <NumInput value={doc.duration} min={0.1} step={0.1} onChange={(n) => onPatch({ duration: n })} />
        </label>
        <label className="field checkbox-field">
          <span>Loop</span>
          <input
            type="checkbox"
            checked={doc.loop}
            onChange={(e) => {
              useEditor.getState().pushHistory();
              onPatch({ loop: e.target.checked });
            }}
          />
        </label>
      </div>
      <div className="prop-row">
        <label className="prop-label">Background</label>
        <div className="prop-control color-control">
          <input
            type="color"
            value={doc.background === 'transparent' ? '#0c0e10' : doc.background}
            onChange={(e) => onPatch({ background: e.target.value })}
            aria-label="Background color"
          />
          <TextField value={doc.background} onChange={(s) => onPatch({ background: s })} placeholder="transparent or #rrggbb" />
        </div>
      </div>
      <div className="hint">
        Klik elemen di kanvas atau layer untuk mengedit properti dan menambahkan animasi. Tekan <b>Space</b> untuk
        play, <b>K</b> untuk keyframe di playhead, <b>N</b> untuk edit node.
      </div>
    </div>
  );
}

function MultiPanel({ count }: { count: number }) {
  const store = useEditor.getState;
  return (
    <>
      <div className="panel-section">
        <div className="panel-title">{count} elemen dipilih</div>
        <div className="subhead">Align</div>
        <div className="btn-grid">
          <button className="mini-btn" onClick={() => store().alignSelection('left')} title="Align left">
            ⇤ Left
          </button>
          <button className="mini-btn" onClick={() => store().alignSelection('hcenter')} title="Align horizontal centers">
            ⇔ Center
          </button>
          <button className="mini-btn" onClick={() => store().alignSelection('right')} title="Align right">
            ⇥ Right
          </button>
          <button className="mini-btn" onClick={() => store().alignSelection('top')} title="Align top">
            ⇧ Top
          </button>
          <button className="mini-btn" onClick={() => store().alignSelection('vcenter')} title="Align vertical centers">
            ⇕ Middle
          </button>
          <button className="mini-btn" onClick={() => store().alignSelection('bottom')} title="Align bottom">
            ⇩ Bottom
          </button>
        </div>
        <div className="subhead">Distribute</div>
        <div className="btn-grid two">
          <button className="mini-btn" onClick={() => store().distributeSelection('h')} title="Distribute horizontally (needs 3+)">
            ↔ Horizontal
          </button>
          <button className="mini-btn" onClick={() => store().distributeSelection('v')} title="Distribute vertically (needs 3+)">
            ↕ Vertical
          </button>
        </div>
        <div className="subhead">Actions</div>
        <div className="btn-grid two">
          <button className="mini-btn" onClick={() => store().convertSelectedToPath()}>
            Convert to Path
          </button>
          <button className="mini-btn" onClick={() => store().duplicateSelected()}>
            Duplicate
          </button>
          <button className="mini-btn danger" onClick={() => store().deleteSelected()}>
            Delete
          </button>
        </div>
        <div className="hint">
          Drag di kanvas untuk memindahkan semua. Shift+klik layer/kanvas untuk menambah/mengurangi pilihan. Ctrl+G
          belum tersedia — gunakan marquee untuk memilih banyak sekaligus.
        </div>
      </div>
    </>
  );
}

function ElementPanel({ el }: { el: ShapeElement }) {
  const doc = useEditor((s) => s.doc);
  const time = usePlayback((s) => s.time);
  const nodeEditId = useEditor((s) => s.nodeEditId);
  const updateElement = useEditor((s) => s.updateElement);
  const updateElementAttrs = useEditor((s) => s.updateElementAttrs);
  const setAnimatable = useEditor((s) => s.setAnimatableValue);
  const colorField = useFieldHistory();

  const tracks = doc.tracks.filter((t) => t.elementId === el.id);
  const ev = evaluateElement(el, tracks, time, doc.duration, doc.loop);
  const attrNum = (key: string) => Number(ev.attrs[key] ?? 0);

  const geometryFields: { key: string; label: string }[] =
    el.type === 'rect'
      ? [
          { key: 'x', label: 'X' },
          { key: 'y', label: 'Y' },
          { key: 'width', label: 'Width' },
          { key: 'height', label: 'Height' },
          { key: 'rx', label: 'RX' },
          { key: 'ry', label: 'RY' },
        ]
      : el.type === 'circle'
        ? [
            { key: 'cx', label: 'Center X' },
            { key: 'cy', label: 'Center Y' },
            { key: 'r', label: 'Radius' },
          ]
        : el.type === 'ellipse'
          ? [
              { key: 'cx', label: 'Center X' },
              { key: 'cy', label: 'Center Y' },
              { key: 'rx', label: 'RX' },
              { key: 'ry', label: 'RY' },
            ]
          : el.type === 'line'
            ? [
                { key: 'x1', label: 'X1' },
                { key: 'y1', label: 'Y1' },
                { key: 'x2', label: 'X2' },
                { key: 'y2', label: 'Y2' },
              ]
            : el.type === 'text'
              ? [
                  { key: 'x', label: 'X' },
                  { key: 'y', label: 'Y' },
                  { key: 'fontSize', label: 'Font Size' },
                ]
              : el.type === 'image'
                ? [
                    { key: 'x', label: 'X' },
                    { key: 'y', label: 'Y' },
                    { key: 'width', label: 'Width' },
                    { key: 'height', label: 'Height' },
                  ]
                : [];

  const animatableGeometry = (['x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2'] as AnimatableProperty[]).filter((p) =>
    PROPERTY_META[p].appliesTo(el) && geometryFields.some((g) => g.key === p),
  );

  const editableNodes = ['path', 'polyline', 'polygon'].includes(el.type);

  return (
    <div className="panel-section">
      <div className="panel-title">
        <span className="badge">{el.type}</span>
        <TextField value={el.name} onChange={(name) => updateElement(el.id, { name }, false)} ariaLabel="Element name" />
      </div>

      <div className="btn-row path-actions">
        {editableNodes && (
          <button
            className={`mini-btn ${nodeEditId === el.id ? 'active' : ''}`}
            onClick={() => (nodeEditId === el.id ? useEditor.getState().stopNodeEdit() : useEditor.getState().startNodeEdit(el.id))}
            title="Edit vector nodes and bezier handles (N)"
          >
            {nodeEditId === el.id ? 'Done Nodes' : 'Edit Nodes'}
          </button>
        )}
        {el.type !== 'path' && el.type !== 'text' && el.type !== 'image' && el.type !== 'doodle-brush' && (
          <button className="mini-btn" onClick={() => useEditor.getState().convertSelectedToPath()} title="Convert shape to editable path">
            Convert to Path
          </button>
        )}
      </div>

      <div className="subhead">Geometry</div>
      {el.type === 'path' && (
        <AnimRow el={el} property="d">
          <TextField
            mono
            multiline
            value={String(ev.attrs.d ?? '')}
            onChange={(s) => setAnimatable(el.id, 'd', s, false)}
          />
        </AnimRow>
      )}
      {el.type === 'polyline' || el.type === 'polygon' ? (
        <div className="prop-row">
          <label className="prop-label">Points</label>
          <div className="prop-control">
            <TextField
              mono
              multiline
              value={String(el.attrs.points ?? '')}
              onChange={(s) => updateElementAttrs(el.id, { points: s }, false)}
            />
          </div>
        </div>
      ) : null}
      {el.type === 'text' && (
        <>
          <div className="prop-row">
            <label className="prop-label">Text</label>
            <div className="prop-control">
              <TextField value={String(el.attrs.text ?? '')} onChange={(s) => updateElementAttrs(el.id, { text: s }, false)} />
            </div>
          </div>
          <div className="prop-row">
            <label className="prop-label">Weight</label>
            <div className="prop-control">
              <select
                className="inp"
                value={String(el.attrs.fontWeight ?? 400)}
                onChange={(e) => {
                  useEditor.getState().pushHistory();
                  updateElementAttrs(el.id, { fontWeight: e.target.value }, false);
                }}
              >
                <option value="300">Light</option>
                <option value="400">Regular</option>
                <option value="600">Semibold</option>
                <option value="700">Bold</option>
                <option value="800">Extra Bold</option>
              </select>
            </div>
          </div>
          <div className="prop-row">
            <label className="prop-label">Anchor</label>
            <div className="prop-control">
              <select
                className="inp"
                value={String(el.attrs.textAnchor ?? 'start')}
                onChange={(e) => {
                  useEditor.getState().pushHistory();
                  updateElementAttrs(el.id, { textAnchor: e.target.value }, false);
                }}
              >
                <option value="start">Start</option>
                <option value="middle">Middle</option>
                <option value="end">End</option>
              </select>
            </div>
          </div>
        </>
      )}
      {geometryFields.map((g) => {
        const prop = g.key as AnimatableProperty;
        const animatable = animatableGeometry.includes(prop);
        const control = (
          <NumInput
            value={attrNum(g.key)}
            step={1}
            onChange={(n) => (animatable ? setAnimatable(el.id, prop, n, false) : updateElementAttrs(el.id, { [g.key]: n }, false))}
          />
        );
        if (!animatable) {
          return (
            <div className="prop-row" key={g.key}>
              <label className="prop-label">{g.label}</label>
              <div className="prop-control">{control}</div>
              <span className="kf-toggle placeholder" />
            </div>
          );
        }
        return (
          <AnimRow key={g.key} el={el} property={prop}>
            {control}
          </AnimRow>
        );
      })}

      <div className="subhead appearance-head">
        <span>Appearance</span>
        {el.type !== 'image' && el.type !== 'doodle-brush' && (
          <button
            className="mini-btn"
            title="Swap fill & stroke"
            onClick={() => {
              useEditor.getState().pushHistory();
              updateElement(el.id, { fill: el.stroke, stroke: el.fill, fillOpacity: el.strokeOpacity, strokeOpacity: el.fillOpacity }, false);
            }}
          >
            ⇄ Swap
          </button>
        )}
      </div>
      <div className="prop-row">
        <label className="prop-label">Blend</label>
        <div className="prop-control">
          <select
            className="inp"
            aria-label="Layer blend mode"
            value={el.blendMode ?? 'normal'}
            onChange={(e) => {
              useEditor.getState().pushHistory();
              const value = e.target.value;
              updateElement(
                el.id,
                { blendMode: value === 'normal' ? undefined : (value as ShapeElement['blendMode']) },
                false,
              );
            }}
          >
            {BLEND_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </div>
      </div>
      {el.type !== 'image' && el.type !== 'doodle-brush' && (
        <>
      <div className="prop-row">
        <label className="prop-label">Fill</label>
        <div className="prop-control color-control">
          <input
            type="color"
            aria-label="Fill color"
            value={isColor(el.fill) ? el.fill : '#000000'}
            {...colorField}
            onChange={(e) => updateElement(el.id, { fill: e.target.value }, false)}
          />
          <TextField value={el.fill} onChange={(s) => updateElement(el.id, { fill: s }, false)} placeholder="none / #rrggbb" />
        </div>
      </div>
      <div className="prop-row">
        <label className="prop-label">Stroke</label>
        <div className="prop-control color-control">
          <input
            type="color"
            aria-label="Stroke color"
            value={isColor(el.stroke) ? el.stroke : '#80ffd2'}
            {...colorField}
            onChange={(e) => updateElement(el.id, { stroke: e.target.value }, false)}
          />
          <TextField value={el.stroke} onChange={(s) => updateElement(el.id, { stroke: s }, false)} placeholder="none / #rrggbb" />
        </div>
      </div>
      <AnimRow el={el} property="strokeWidth">
        <NumInput
          value={ev.strokeWidth}
          min={0}
          step={0.5}
          onChange={(n) => setAnimatable(el.id, 'strokeWidth', Math.max(0, n), false)}
        />
      </AnimRow>
      <AnimRow el={el} property="fillOpacity">
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={ev.fillOpacity}
          {...colorField}
          onChange={(e) => setAnimatable(el.id, 'fillOpacity', Number(e.target.value), false)}
          aria-label="Fill opacity slider"
        />
        <NumInput
          value={ev.fillOpacity}
          min={0}
          max={1}
          step={0.05}
          onChange={(n) => setAnimatable(el.id, 'fillOpacity', Math.min(1, Math.max(0, n)), false)}
        />
      </AnimRow>
      <AnimRow el={el} property="strokeOpacity">
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={ev.strokeOpacity}
          {...colorField}
          onChange={(e) => setAnimatable(el.id, 'strokeOpacity', Number(e.target.value), false)}
          aria-label="Stroke opacity slider"
        />
        <NumInput
          value={ev.strokeOpacity}
          min={0}
          max={1}
          step={0.05}
          onChange={(n) => setAnimatable(el.id, 'strokeOpacity', Math.min(1, Math.max(0, n)), false)}
        />
      </AnimRow>
      <AnimRow el={el} property="strokeDashoffset">
        <NumInput
          value={ev.strokeDashoffset}
          step={1}
          onChange={(n) => setAnimatable(el.id, 'strokeDashoffset', n, false)}
        />
      </AnimRow>
      <div className="prop-row">
        <label className="prop-label">Line cap</label>
        <div className="prop-control">
          <select
            className="inp"
            value={el.strokeLinecap}
            onChange={(e) => {
              useEditor.getState().pushHistory();
              updateElement(el.id, { strokeLinecap: e.target.value as ShapeElement['strokeLinecap'] }, false);
            }}
          >
            <option value="round">Round</option>
            <option value="butt">Butt</option>
            <option value="square">Square</option>
          </select>
        </div>
        <span className="kf-toggle placeholder" />
      </div>
      <div className="prop-row">
        <label className="prop-label">Line join</label>
        <div className="prop-control">
          <select
            className="inp"
            value={el.strokeLinejoin}
            onChange={(e) => {
              useEditor.getState().pushHistory();
              updateElement(el.id, { strokeLinejoin: e.target.value as ShapeElement['strokeLinejoin'] }, false);
            }}
          >
            <option value="round">Round</option>
            <option value="miter">Miter</option>
            <option value="bevel">Bevel</option>
          </select>
        </div>
        <span className="kf-toggle placeholder" />
      </div>
      <StrokeDashRow el={el} />
        </>
      )}
      <AnimRow el={el} property="opacity">
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={ev.opacity}
          {...colorField}
          onChange={(e) => setAnimatable(el.id, 'opacity', Number(e.target.value), false)}
          aria-label="Opacity slider"
        />
        <NumInput value={ev.opacity} min={0} max={1} step={0.05} onChange={(n) => setAnimatable(el.id, 'opacity', n, false)} />
      </AnimRow>

      <div className="subhead">Transform</div>
      {(
        [
          ['tx', 'Translate X', 1],
          ['ty', 'Translate Y', 1],
          ['rotation', 'Rotate °', 1],
          ['scaleX', 'Scale X', 0.05],
          ['scaleY', 'Scale Y', 0.05],
        ] as [AnimatableProperty, string, number][]
      ).map(([prop, label, step]) => (
        <AnimRow key={prop} el={el} property={prop}>
          <NumInput
            value={Number((ev.transform as unknown as Record<string, number>)[prop] ?? 0)}
            step={step}
            onChange={(n) => setAnimatable(el.id, prop, n, false)}
          />
        </AnimRow>
      ))}

      <div className="transform-quick-row">
        <button
          className="mini-btn"
          title="Flip horizontal"
          onClick={() => {
            const store = useEditor.getState();
            store.pushHistory();
            store.setAnimatableValue(el.id, 'scaleX', -Number(ev.transform.scaleX), false);
          }}
        >
          ⇋ Flip H
        </button>
        <button
          className="mini-btn"
          title="Flip vertical"
          onClick={() => {
            const store = useEditor.getState();
            store.pushHistory();
            store.setAnimatableValue(el.id, 'scaleY', -Number(ev.transform.scaleY), false);
          }}
        >
          ⇅ Flip V
        </button>
        <button
          className="mini-btn"
          title="Rotate 90° counter-clockwise"
          onClick={() => {
            const store = useEditor.getState();
            store.pushHistory();
            store.setAnimatableValue(el.id, 'rotation', Number(ev.transform.rotation) - 90, false);
          }}
        >
          ⟲ 90°
        </button>
        <button
          className="mini-btn"
          title="Rotate 90° clockwise"
          onClick={() => {
            const store = useEditor.getState();
            store.pushHistory();
            store.setAnimatableValue(el.id, 'rotation', Number(ev.transform.rotation) + 90, false);
          }}
        >
          ⟳ 90°
        </button>
      </div>

      <div className="subhead">Transform Origin (Anchor)</div>
      <div className="anchor-editor">
        <div className="anchor-grid" role="group" aria-label="Anchor point presets">
          {[0, 0.5, 1].map((ay) =>
            [0, 0.5, 1].map((ax) => {
              const active = Math.abs((el.anchorX ?? 0.5) - ax) < 0.01 && Math.abs((el.anchorY ?? 0.5) - ay) < 0.01;
              return (
                <button
                  key={`${ax}-${ay}`}
                  className={`anchor-dot ${active ? 'active' : ''}`}
                  title={`Anchor ${Math.round(ax * 100)}% , ${Math.round(ay * 100)}%`}
                  onClick={() => {
                    useEditor.getState().pushHistory();
                    updateElement(el.id, { anchorX: ax, anchorY: ay }, false);
                  }}
                />
              );
            }),
          )}
        </div>
        <div className="anchor-nums">
          <label>
            <span>X</span>
            <NumInput
              value={el.anchorX ?? 0.5}
              step={0.1}
              min={0}
              max={1}
              onChange={(n) => updateElement(el.id, { anchorX: Math.min(1, Math.max(0, n)) }, false)}
            />
          </label>
          <label>
            <span>Y</span>
            <NumInput
              value={el.anchorY ?? 0.5}
              step={0.1}
              min={0}
              max={1}
              onChange={(n) => updateElement(el.id, { anchorY: Math.min(1, Math.max(0, n)) }, false)}
            />
          </label>
        </div>
      </div>
    </div>
  );
}

function MotionPathSection({ el }: { el: ShapeElement }) {
  const doc = useEditor((s) => s.doc);
  const selectedTrackId = useEditor((s) => s.selectedTrackId);
  const selectedKeyframeId = useEditor((s) => s.selectedKeyframeId);
  const time = usePlayback((s) => s.time);
  const translateTracks = doc.tracks.filter(
    (t) => t.elementId === el.id && t.enabled !== false && (t.property === 'tx' || t.property === 'ty'),
  );
  if (!translateTracks.length) return null;
  const times = new Set<number>();
  for (const tr of translateTracks) for (const k of tr.keyframes) times.add(Math.round(k.time * 1000) / 1000);
  const markerCount = times.size;
  const selTrack = selectedTrackId ? doc.tracks.find((t) => t.id === selectedTrackId) : undefined;
  const selKf =
    selTrack && selectedKeyframeId ? selTrack.keyframes.find((k) => k.id === selectedKeyframeId) : undefined;
  const selectedTime =
    selTrack && selKf && selTrack.elementId === el.id && (selTrack.property === 'tx' || selTrack.property === 'ty')
      ? selKf.time
      : null;
  const ev = selectedTime !== null ? evaluateElement(el, doc.tracks, selectedTime, doc.duration, doc.loop) : null;
  const tx = ev ? Math.round(ev.transform.tx * 1000) / 1000 : 0;
  const ty = ev ? Math.round(ev.transform.ty * 1000) / 1000 : 0;
  return (
    <div className="panel-section motion-path-section">
      <div className="panel-title">
        Motion Path <span className="badge">{markerCount} titik</span>
        {selectedTime !== null && <span className="badge motion-selected-badge">terpilih</span>}
      </div>
      <div className="hint">
        Klik marker / garis path di kanvas untuk memilih titik keyframe. Seret marker untuk mengatur posisi X/Y
        (Shift = kunci sumbu; Snap grid berlaku). Klik-2 garis path untuk menambah titik.
      </div>
      {selectedTime !== null ? (
        <>
          <div className="prop-row">
            <label className="prop-label">Point @</label>
            <div className="prop-control">
              <span className="motion-time-val">{selectedTime.toFixed(2)}s</span>
              <span className="unit-hint">
                {Math.round((selectedTime / Math.max(doc.duration, 1e-6)) * 100)}%
              </span>
            </div>
          </div>
          <div className="prop-row">
            <label className="prop-label">Path X</label>
            <div className="prop-control">
              <NumInput
                value={tx}
                step={1}
                ariaLabel="Motion path point X"
                onChange={(n) => useEditor.getState().setMotionPathPoint(el.id, selectedTime, n, ty, false)}
              />
            </div>
          </div>
          <div className="prop-row">
            <label className="prop-label">Path Y</label>
            <div className="prop-control">
              <NumInput
                value={ty}
                step={1}
                ariaLabel="Motion path point Y"
                onChange={(n) => useEditor.getState().setMotionPathPoint(el.id, selectedTime, tx, n, false)}
              />
            </div>
          </div>
        </>
      ) : (
        <div className="hint">Belum ada titik path yang dipilih.</div>
      )}
      <div className="btn-row">
        <button
          className="mini-btn"
          onClick={() => useEditor.getState().addMotionPathPoint(el.id, time)}
          title="Tambah titik path di playhead (tx & ty)"
        >
          + Point @ {time.toFixed(2)}s
        </button>
        {selectedTime !== null && (
          <button
            className="mini-btn danger"
            onClick={() => useEditor.getState().removeMotionPathPoint(el.id, selectedTime)}
            title="Hapus titik path (keyframe tx & ty) di waktu terpilih"
          >
            Delete point
          </button>
        )}
      </div>
    </div>
  );
}

function ImageAssetPanel({ el }: { el: ShapeElement }) {
  const doc = useEditor((s) => s.doc);
  const asset = (doc.assets ?? []).find((a) => a.id === el.assetId);
  if (!asset) {
    return (
      <div className="panel-section">
        <div className="panel-title">
          Raster Asset <span className="badge">missing</span>
        </div>
        <div className="hint">Asset gambar tidak ditemukan di asset pool.</div>
      </div>
    );
  }
  const users = doc.elements.filter((e) => e.assetId === asset.id).length;
  const saved = asset.originalBytes - asset.bytes;
  const ratio = asset.originalBytes > 0 ? Math.round((saved / asset.originalBytes) * 100) : 0;
  const fmt = (mime: string) => mime.replace('image/', '').toUpperCase();
  return (
    <div className="panel-section asset-section">
      <div className="panel-title">
        Raster Asset <span className="badge">{fmt(asset.mime)}</span>
        <span className="badge">{users} layer</span>
      </div>
      <div className="asset-row">
        <div className="asset-preview">
          <img src={dataUriOf(asset)} alt={asset.name} />
        </div>
        <div className="asset-meta">
          <div className="asset-name" title={asset.name}>
            {asset.name}
          </div>
          <div>
            {asset.width}×{asset.height}px
            {(asset.originalWidth !== asset.width || asset.originalHeight !== asset.height) && (
              <span className="dim-note"> (asli {asset.originalWidth}×{asset.originalHeight})</span>
            )}
          </div>
          <div>
            {formatBytes(asset.bytes)} · asli {formatBytes(asset.originalBytes)}
            {saved > 0 && <span className="asset-saved"> −{ratio}%</span>}
          </div>
          <div className="dim-note">{fmt(asset.originalMime)} → {fmt(asset.mime)} · embedded</div>
        </div>
      </div>
      <div className="asset-hash" title="Content hash untuk dedupe asset pool">
        hash {asset.hash.slice(0, 16)} · id {asset.id}
      </div>
      <div className="hint">
        Data gambar tertanam di proyek (tanpa URL eksternal). Layer duplikat berbagi satu asset yang sama
        (asset pool dedupe); alpha PNG dipertahankan saat kompresi/ekspor.
      </div>
    </div>
  );
}

function NodeEditPanel({ elementId }: { elementId: string }) {
  const doc = useEditor((s) => s.doc);
  const selectedNodeIndex = useEditor((s) => s.selectedNodeIndex);
  const el = doc.elements.find((e) => e.id === elementId);
  if (!el) return null;
  const path = pathsFromElement(el);
  if (!path) return null;
  const node = selectedNodeIndex !== null ? path.nodes[selectedNodeIndex] : undefined;
  const isPathEl = el.type === 'path';

  const commitPath = (next: ReturnType<typeof pathsFromElement>, history = true) => {
    if (!next) return;
    if (history) useEditor.getState().pushHistory();
    useEditor.getState().updateElementAttrs(el.id, attrFromPath(el.type, next), false);
  };

  return (
    <div className="panel-section node-section">
      <div className="panel-title">
        Node Editor <span className="badge">{path.nodes.length} nodes{path.closed ? ' · closed' : ''}</span>
      </div>
      <div className="hint">
        Klik node untuk memilih · drag node/handle untuk mengubah bentuk · klik-2 segmen untuk menambah node ·{' '}
        <b>Delete</b> menghapus node · <b>Esc</b> selesai.
      </div>
      {node ? (
        <>
          <div className="prop-row">
            <label className="prop-label">Node X</label>
            <div className="prop-control">
              <NumInput
                value={node.x}
                step={1}
                onChange={(n) => {
                  const next = { ...path, nodes: path.nodes.map((nd, i) => (i === selectedNodeIndex ? shiftNode(nd, n - nd.x, 0) : nd)) };
                  commitPath(next, false);
                }}
              />
            </div>
          </div>
          <div className="prop-row">
            <label className="prop-label">Node Y</label>
            <div className="prop-control">
              <NumInput
                value={node.y}
                step={1}
                onChange={(n) => {
                  const next = { ...path, nodes: path.nodes.map((nd, i) => (i === selectedNodeIndex ? shiftNode(nd, 0, n - nd.y) : nd)) };
                  commitPath(next, false);
                }}
              />
            </div>
          </div>
        </>
      ) : (
        <div className="hint">Belum ada node terpilih.</div>
      )}
      <div className="btn-row">
        {isPathEl && node && selectedNodeIndex !== null && (
          <>
            <button className="mini-btn" onClick={() => commitPath(smoothNodeAt(path, selectedNodeIndex))} title="Aligned handles">
              Smooth
            </button>
            <button className="mini-btn" onClick={() => commitPath(cornerNodeAt(path, selectedNodeIndex))} title="Remove handles">
              Corner
            </button>
          </>
        )}
        {node && (
          <button className="mini-btn danger" onClick={() => useEditor.getState().deleteSelectedNode()}>
            Delete node
          </button>
        )}
        <button className="mini-btn" onClick={() => useEditor.getState().stopNodeEdit()}>
          Done
        </button>
      </div>
    </div>
  );
}

function shiftNode<T extends { x: number; y: number; in?: { x: number; y: number }; out?: { x: number; y: number } }>(
  node: T,
  dx: number,
  dy: number,
): T {
  return {
    ...node,
    x: node.x + dx,
    y: node.y + dy,
    in: node.in ? { x: node.in.x + dx, y: node.in.y + dy } : undefined,
    out: node.out ? { x: node.out.x + dx, y: node.out.y + dy } : undefined,
  };
}

function StrokeDashRow({ el }: { el: ShapeElement }) {
  const presets = ['', '12 8', '2 8', '12 6 2 6'];
  const current = el.strokeDasharray ?? '';
  const isPreset = presets.includes(current);
  return (
    <>
      <div className="prop-row">
        <label className="prop-label">Dash</label>
        <div className="prop-control">
          <select
            className="inp"
            value={isPreset ? current : 'custom'}
            onChange={(e) => {
              useEditor.getState().pushHistory();
              const v = e.target.value === 'custom' ? (current || '12 6 2 6') : e.target.value;
              useEditor.getState().updateElement(el.id, { strokeDasharray: v }, false);
            }}
          >
            <option value="">Solid</option>
            <option value="12 8">Dashed</option>
            <option value="2 8">Dotted</option>
            <option value="12 6 2 6">Dash-dot</option>
            <option value="custom">Custom…</option>
          </select>
        </div>
        <span className="kf-toggle placeholder" />
      </div>
      {!isPreset && (
        <div className="prop-row">
          <label className="prop-label">Dash data</label>
          <div className="prop-control">
            <TextField
              mono
              value={current}
              placeholder="mis. 10 6 2 6"
              onChange={(s) => useEditor.getState().updateElement(el.id, { strokeDasharray: s }, false)}
            />
          </div>
          <span className="kf-toggle placeholder" />
        </div>
      )}
    </>
  );
}

function isColor(v: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(v);
}

function trackName(doc: ReturnType<typeof useEditor.getState>['doc'], elementId: string, property: AnimatableProperty): string {
  const el = doc.elements.find((e) => e.id === elementId);
  return `${el?.name ?? '?'} · ${PROPERTY_META[property].label}`;
}
