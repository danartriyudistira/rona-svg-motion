import { useState } from 'react';
import { BrushTemplatePicker } from './BrushTemplatePicker';
import { DOODLE_MOTIONS, doodleMotionHint } from './motion';
import type { BrushTemplate } from './templates';
import type { DoodleAnimation, DoodleBrushData, DoodleDefaults, DoodleMode, DoodleMotion } from './types';

export interface DoodleToolbarProps {
  mode: DoodleMode;
  onModeChange: (mode: DoodleMode) => void;
  data: DoodleBrushData;
  strokeCount: number;
  locked?: boolean;
  /** Called once before a continuous edit session so undo history isn't spammed. */
  onBeginChange?: () => void;
  onDefaultsChange: (patch: Partial<DoodleDefaults>) => void;
  onAnimationChange: (patch: Partial<DoodleAnimation>) => void;
  onUndoStroke: () => void;
  onClear: () => void;
  onApplyTemplate?: (template: BrushTemplate, includeAnimation: boolean) => void;
}

/** Contextual 2-mode toolbar shown only while a Doodle Brush layer is selected. */
export function DoodleToolbar({
  mode,
  onModeChange,
  data,
  strokeCount,
  locked = false,
  onBeginChange,
  onDefaultsChange,
  onAnimationChange,
  onUndoStroke,
  onClear,
  onApplyTemplate,
}: DoodleToolbarProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const begin = () => onBeginChange?.();
  return (
    <>
    <div className="doodle-toolbar" data-doodle-toolbar data-mode={mode}>
      <div className="doodle-mode-tabs" role="tablist" aria-label="Doodle brush mode">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'brush'}
          className={`doodle-mode-btn ${mode === 'brush' ? 'active' : ''}`}
          data-mode="brush"
          onClick={() => onModeChange('brush')}
          title="Brush: lukis stroke bebas di kanvas"
        >
          Brush
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'animate'}
          className={`doodle-mode-btn ${mode === 'animate' ? 'active' : ''}`}
          data-mode="animate"
          onClick={() => onModeChange('animate')}
          title="Animate: atur animasi draw-on stroke (mask SMIL)"
        >
          Animate
        </button>
      </div>

      <button
        type="button"
        className={`mini-btn doodle-template-btn ${pickerOpen ? 'active' : ''}`}
        aria-expanded={pickerOpen}
        onClick={() => setPickerOpen((v) => !v)}
        title="Brush Templates (presets): pilih gaya goresan siap pakai"
      >
        ✦ Templates
      </button>

      {mode === 'brush' ? (
        <div className="doodle-tools">
          <label className="doodle-field" title="Warna kuas untuk stroke baru">
            <span>Color</span>
            <input
              type="color"
              aria-label="Doodle brush color"
              value={data.defaults.color.startsWith('#') ? data.defaults.color : '#80ffd2'}
              onFocus={begin}
              onPointerDown={begin}
              onChange={(e) => onDefaultsChange({ color: e.target.value })}
            />
          </label>
          <label className="doodle-field" title="Ketebalan kuas untuk stroke baru">
            <span>Size</span>
            <input
              type="range"
              aria-label="Doodle brush size"
              min={1}
              max={48}
              step={1}
              value={Math.min(48, Math.max(1, data.defaults.width))}
              onFocus={begin}
              onPointerDown={begin}
              onChange={(e) => onDefaultsChange({ width: Number(e.target.value) })}
            />
            <span className="doodle-val">{Math.round(data.defaults.width)}px</span>
          </label>
          <span className="doodle-hint">
            {locked ? 'Layer terkunci — buka lock untuk melukis.' : 'Drag di kanvas untuk melukis stroke.'}
          </span>
          <button
            type="button"
            className="mini-btn"
            onClick={onUndoStroke}
            disabled={strokeCount === 0 || locked}
            title="Hapus stroke terakhir"
          >
            Undo stroke
          </button>
          <button
            type="button"
            className="mini-btn danger"
            onClick={onClear}
            disabled={strokeCount === 0 || locked}
            title="Kosongkan semua stroke di layer ini"
          >
            Clear
          </button>
        </div>
      ) : (
        <div className="doodle-tools">
          <label className="doodle-field" title="Pilih motion untuk layer Doodle (None + 9 motion)">
            <span>Motion</span>
            <select
              className="inp doodle-motion-select"
              aria-label="Doodle motion"
              value={data.animation.motion}
              onChange={(e) => {
                begin();
                onAnimationChange({ motion: e.target.value as DoodleMotion });
              }}
            >
              {DOODLE_MOTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="doodle-field" title="Durasi reveal / siklus motion (detik)">
            <span>Durasi</span>
            <input
              type="range"
              aria-label="Doodle animation duration"
              min={0.2}
              max={10}
              step={0.1}
              disabled={
                data.animation.motion === 'none' ||
                data.animation.motion === 'wobble' ||
                data.animation.motion === 'scribble'
              }
              value={Math.min(10, Math.max(0.2, data.animation.duration))}
              onFocus={begin}
              onPointerDown={begin}
              onChange={(e) => onAnimationChange({ duration: Number(e.target.value) })}
            />
            <span className="doodle-val">{data.animation.duration.toFixed(1)}s</span>
          </label>
          <span className="doodle-hint">
            {strokeCount} stroke · {doodleMotionHint(data.animation.motion)}
          </span>
        </div>
      )}
    </div>
    {pickerOpen && (
      <BrushTemplatePicker
        currentData={data}
        onClose={() => setPickerOpen(false)}
        onApply={(template, includeAnimation) => {
          onApplyTemplate?.(template, includeAnimation);
          setPickerOpen(false);
        }}
      />
    )}
    </>
  );
}
