import { useEffect, useRef, useState } from 'react';
import { gradientIdFromPaint } from '../model/document';
import { useEditor } from '../state/store';
import {
  COLOR_GROUPS,
  GRADIENT_PRESET_LIST,
  isHexColor,
  loadRecentColors,
  paintPreview,
  presetCss,
  pushRecentColor,
} from './colors';

type PaintTarget = 'fill' | 'stroke';

/**
 * Toolbar "Color" menu: fill/stroke target, palette swatches, hex picker,
 * screen eyedropper, opacity sliders, recent colours and gradient presets.
 */
export function ColorMenu() {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<PaintTarget>('fill');
  const [recent, setRecent] = useState<string[]>(() => loadRecentColors());
  const [hexDraft, setHexDraft] = useState('');
  const [hexFocused, setHexFocused] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const disabled = !selection.length;
  const first = doc.elements.find((e) => selection.includes(e.id));
  const paint = first ? first[target] : target === 'fill' ? '#80ffd2' : '#e6fff8';
  const colorValue = isHexColor(paint) ? paint : '#80ffd2';
  const gid = gradientIdFromPaint(paint);
  const grad = gid ? (doc.gradients ?? []).find((g) => g.id === gid) : undefined;

  useEffect(() => {
    if (!hexFocused) setHexDraft(paint);
  }, [paint, hexFocused]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const toast = (text: string) => useEditor.getState().setToast({ kind: 'info', text });

  const applyColor = (color: string, history = true) => {
    const store = useEditor.getState();
    if (!store.selection.length) {
      toast('Pilih elemen di kanvas dulu untuk memberi warna.');
      return;
    }
    store.updateSelectedElements(target === 'fill' ? { fill: color } : { stroke: color }, history);
    if (color !== 'none' && isHexColor(color)) {
      pushRecentColor(color);
      setRecent(loadRecentColors());
    }
  };

  const commitHex = () => {
    const v = hexDraft.trim();
    const hex = v.startsWith('#') ? v : `#${v}`;
    if (isHexColor(hex)) applyColor(hex);
    else setHexDraft(paint);
  };

  const applyOpacity = (patch: { opacity?: number; fillOpacity?: number; strokeOpacity?: number }, history = false) => {
    useEditor.getState().updateSelectedElements(patch, history);
  };

  const pickFromScreen = async () => {
    const Ctor = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!Ctor) {
      toast('Eyedropper butuh browser Chromium (Edge/Chrome) dan konteks aman (localhost).');
      return;
    }
    try {
      const res = await new Ctor().open();
      applyColor(res.sRGBHex);
    } catch {
      /* user cancelled */
    }
  };

  const applyGradientPreset = (presetIndex: number) => {
    const store = useEditor.getState();
    if (!store.selection.length) {
      toast('Pilih elemen di kanvas dulu untuk memberi gradient.');
      return;
    }
    store.applyGradientToSelection(target, GRADIENT_PRESET_LIST[presetIndex]);
    setOpen(false);
  };

  const startCustomGradient = () => {
    const store = useEditor.getState();
    if (!store.selection.length) {
      toast('Pilih elemen di kanvas dulu untuk memberi gradient.');
      return;
    }
    store.applyGradientToSelection(target);
    setOpen(false);
  };

  return (
    <div className="color-menu" ref={rootRef}>
      <button
        className={`btn color-menu-btn ${open ? 'active' : ''}`}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        title={disabled ? 'Pilih elemen untuk mengedit warna' : 'Menu Color: fill, stroke, palette, gradient'}
      >
        <span className="cm-preview fill" style={{ background: paintPreview(first?.fill ?? '#80ffd2', doc.gradients ?? []) }} />
        <span className="cm-preview stroke" style={{ background: paintPreview(first?.stroke ?? '#e6fff8', doc.gradients ?? []) }} />
        <span>Color</span>
        <span className="cm-caret">▾</span>
      </button>

      {open && (
        <div className="color-popover" role="dialog" aria-label="Color editor">
          <div className="cp-row cp-targets">
            <button
              className={`cp-target ${target === 'fill' ? 'active' : ''}`}
              onClick={() => setTarget('fill')}
            >
              <span className="cp-chip" style={{ background: paintPreview(first?.fill ?? '#80ffd2', doc.gradients ?? []) }} />
              Fill
            </button>
            <button
              className={`cp-target ${target === 'stroke' ? 'active' : ''}`}
              onClick={() => setTarget('stroke')}
            >
              <span className="cp-chip" style={{ background: paintPreview(first?.stroke ?? '#e6fff8', doc.gradients ?? []) }} />
              Stroke
            </button>
            <button
              className="mini-btn"
              title="Swap fill & stroke"
              onClick={() => {
                useEditor.getState().swapSelectedPaints();
                setRecent(loadRecentColors());
              }}
            >
              ⇄
            </button>
          </div>

          {grad ? (
            <div className="cp-current-gradient">
              <span className="cp-chip" style={{ background: paintPreview(paint, doc.gradients ?? []) }} />
              <div className="cp-current-meta">
                <b>{grad.name}</b>
                <span>
                  {grad.type === 'radial' ? 'Radial' : 'Linear'} · {grad.stops.length} stop
                </span>
              </div>
              <button
                className="mini-btn danger"
                onClick={() => {
                  useEditor.getState().removeGradientFromSelection(target);
                  setOpen(false);
                }}
                title="Kembalikan ke warna solid (stop pertama)"
              >
                Solid
              </button>
            </div>
          ) : null}

          <div className="cp-row">
            <input
              type="color"
              aria-label={`${target} color picker`}
              value={colorValue}
              onFocus={() => {
                if (selection.length) useEditor.getState().pushHistory();
              }}
              onChange={(e) => applyColor(e.target.value, false)}
              onBlur={() => pushRecentColor(colorValue)}
            />
            <input
              className="inp mono cp-hex"
              aria-label={`${target} hex`}
              value={hexDraft}
              placeholder="#80ffd2"
              spellCheck={false}
              onFocus={() => setHexFocused(true)}
              onBlur={() => {
                setHexFocused(false);
                commitHex();
              }}
              onChange={(e) => setHexDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitHex();
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <button className="mini-btn" onClick={() => applyColor('none')} title="Tanpa warna (none)">
              None
            </button>
            <button className="mini-btn" onClick={() => void pickFromScreen()} title="Ambil warna dari layar (eyedropper)">
              ⊙ Pick
            </button>
          </div>

          <div className="cp-opacity-grid">
            <label className="cp-slider">
              <span>Opacity</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={disabled}
                value={first ? first.opacity : 1}
                onPointerDown={() => useEditor.getState().pushHistory()}
                onChange={(e) => applyOpacity({ opacity: Number(e.target.value) })}
              />
              <span className="cp-num">{first ? first.opacity.toFixed(2) : '1.00'}</span>
            </label>
            <label className="cp-slider">
              <span>Fill α</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={disabled}
                value={first ? first.fillOpacity : 1}
                onPointerDown={() => useEditor.getState().pushHistory()}
                onChange={(e) => applyOpacity({ fillOpacity: Number(e.target.value) })}
              />
              <span className="cp-num">{first ? first.fillOpacity.toFixed(2) : '1.00'}</span>
            </label>
            <label className="cp-slider">
              <span>Stroke α</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                disabled={disabled}
                value={first ? first.strokeOpacity : 1}
                onPointerDown={() => useEditor.getState().pushHistory()}
                onChange={(e) => applyOpacity({ strokeOpacity: Number(e.target.value) })}
              />
              <span className="cp-num">{first ? first.strokeOpacity.toFixed(2) : '1.00'}</span>
            </label>
          </div>

          <div className="cp-section-title">Palette</div>
          {COLOR_GROUPS.map((group) => (
            <div className="cp-palette-group" key={group.name}>
              <span className="cp-group-name">{group.name}</span>
              <div className="cp-swatches">
                {group.colors.map((c) => (
                  <button
                    key={c}
                    className={`cp-swatch ${paint.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
                    style={{ background: c }}
                    title={`${c} → ${target}`}
                    onClick={() => applyColor(c)}
                  />
                ))}
              </div>
            </div>
          ))}

          {recent.length > 0 && (
            <>
              <div className="cp-section-title">Recent</div>
              <div className="cp-swatches cp-recent">
                {recent.map((c) => (
                  <button
                    key={c}
                    className="cp-swatch"
                    style={{ background: c }}
                    title={`${c} → ${target}`}
                    onClick={() => applyColor(c)}
                  />
                ))}
              </div>
            </>
          )}

          <div className="cp-section-title">Gradient presets ({target})</div>
          <div className="cp-gradients">
            {GRADIENT_PRESET_LIST.map((preset, i) => (
              <button
                key={preset.name}
                className="cp-gradient-card"
                title={`${preset.name} → ${target}`}
                onClick={() => applyGradientPreset(i)}
              >
                <span className="cp-grad-preview" style={{ background: presetCss(preset) }} />
                <span className="cp-grad-name">{preset.name}</span>
              </button>
            ))}
          </div>
          <div className="cp-footer">
            <button className="mini-btn" onClick={startCustomGradient} title="Buat linear gradient dari warna saat ini dan edit stop-nya di panel kanan">
              ✦ Custom gradient dari warna ini
            </button>
            <span className="cp-hint">Edit stop, arah & tipe di panel kanan → Gradient.</span>
          </div>
        </div>
      )}
    </div>
  );
}
