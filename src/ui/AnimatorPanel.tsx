import { useState } from 'react';
import { ANIMATOR_PRESETS } from '../animation/animatorPresets';
import { findTrack } from '../model/document';
import {
  PROPERTY_META,
  type AnimatableProperty,
  type ShapeElement,
} from '../model/types';
import { useEditor } from '../state/store';

const SHORT_LABELS: Partial<Record<AnimatableProperty, string>> = {
  tx: 'Position X',
  ty: 'Position Y',
  rotation: 'Rotate',
  scaleX: 'Scale X',
  scaleY: 'Scale Y',
  opacity: 'Opacity',
  fillOpacity: 'Fill Opacity',
  strokeOpacity: 'Stroke Opacity',
  strokeWidth: 'Stroke Width',
  strokeDashoffset: 'Stroke Offset',
  d: 'Morph',
  x: 'X',
  y: 'Y',
  width: 'Width',
  height: 'Height',
  rx: 'Radius X',
  ry: 'Radius Y',
  r: 'Radius',
  cx: 'Center X',
  cy: 'Center Y',
  x1: 'X1',
  y1: 'Y1',
  x2: 'X2',
  y2: 'Y2',
};

function labelFor(el: ShapeElement, prop: AnimatableProperty): string {
  if (el.type === 'rect' && prop === 'rx') return 'Corner Radius X';
  if (el.type === 'rect' && prop === 'ry') return 'Corner Radius Y';
  return SHORT_LABELS[prop] ?? PROPERTY_META[prop].label;
}

/**
 * SVGator-style "Animate" panel: pick an element, click + Animate, choose an
 * animator (or preset). The first keyframe is placed at the playhead; moving
 * the playhead and editing the property creates the next keyframe automatically.
 */
export function AnimatorPanel({ el }: { el: ShapeElement }) {
  const doc = useEditor((s) => s.doc);
  const addTrack = useEditor((s) => s.addTrack);
  const selectTrack = useEditor((s) => s.selectTrack);
  const applyPreset = useEditor((s) => s.applyAnimatorPreset);
  const [open, setOpen] = useState(false);

  const elTrackCount = doc.tracks.filter((t) => t.elementId === el.id).length;

  const groups: { title: string; props: AnimatableProperty[] }[] = [
    {
      title: 'Transform',
      props: ['tx', 'ty', 'rotation', 'scaleX', 'scaleY'] as AnimatableProperty[],
    },
    {
      title: 'Appearance',
      props: [
        'opacity',
        'fillOpacity',
        'strokeOpacity',
        'strokeWidth',
        'strokeDashoffset',
      ] as AnimatableProperty[],
    },
    {
      title: 'Shape / Path',
      props: (
        ['d', 'x', 'y', 'width', 'height', 'rx', 'ry', 'r', 'cx', 'cy', 'x1', 'y1', 'x2', 'y2'] as AnimatableProperty[]
      ).filter((p) => PROPERTY_META[p].appliesTo(el)),
    },
  ].filter((g) => g.props.length > 0);

  const onAnimatorClick = (property: AnimatableProperty) => {
    const existing = findTrack(useEditor.getState().doc, el.id, property);
    if (existing) selectTrack(existing.id);
    else addTrack(el.id, property);
    setOpen(false);
  };

  return (
    <div className="panel-section animator-section">
      <div className="panel-title animator-title">
        <span>
          Animate <span className="badge">{elTrackCount} animator</span>
        </span>
        <button
          className={`btn-animate ${open ? 'active' : ''}`}
          onClick={() => setOpen((v) => !v)}
          title="Show animators for this element"
        >
          ＋ Animate
        </button>
      </div>
      <div className="hint">
        Pilih animator → keyframe pertama dibuat di playhead. Geser playhead lalu ubah properti/transform untuk
        menambah keyframe berikutnya.
      </div>

      {open && (
        <div className="animator-panel-body">
          {groups.map((group) => (
            <div className="animator-group" key={group.title}>
              <div className="animator-group-title">{group.title}</div>
              <div className="animator-buttons">
                {group.props.map((prop) => {
                  const has = !!findTrack(doc, el.id, prop);
                  return (
                    <button
                      key={prop}
                      className={`animator-btn ${has ? 'exists' : ''}`}
                      onClick={() => onAnimatorClick(prop)}
                      title={has ? 'Animator sudah ada — pilih track' : `Tambah animator ${PROPERTY_META[prop].label} di playhead`}
                    >
                      <span className="animator-diamond">◆</span>
                      {labelFor(el, prop)}
                      {has && <span className="animator-check">✓</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="animator-group">
            <div className="animator-group-title">Presets</div>
            <div className="animator-presets">
              {ANIMATOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  className="animator-preset-btn"
                  onClick={() => {
                    applyPreset(el.id, preset.id);
                    setOpen(false);
                  }}
                  title={preset.hint}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {!open && elTrackCount > 0 && (
        <div className="animator-chips">
          {doc.tracks
            .filter((t) => t.elementId === el.id)
            .map((t) => (
              <button
                key={t.id}
                className={`animator-chip ${t.enabled === false ? 'off' : ''}`}
                onClick={() => selectTrack(t.id)}
                title="Pilih animator"
              >
                {labelFor(el, t.property)} · {t.keyframes.length}◆
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
