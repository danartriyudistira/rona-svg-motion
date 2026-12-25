import { useState } from 'react';
import { useEditor } from '../state/store';
import type { Tool } from '../model/types';
import { PALETTE_COLORS, paintPreview, pushRecentColor } from './colors';

const TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
  { id: 'select', label: 'Select', key: 'V', icon: '➤' },
  { id: 'edit', label: 'Edit nodes / path', key: 'A', icon: '⌖' },
  { id: 'rect', label: 'Rectangle', key: 'R', icon: '▭' },
  { id: 'circle', label: 'Circle', key: 'O', icon: '●' },
  { id: 'ellipse', label: 'Ellipse', key: 'E', icon: '⬭' },
  { id: 'line', label: 'Line', key: 'L', icon: '╱' },
  { id: 'path', label: 'Pen path', key: 'P', icon: '✎' },
  { id: 'text', label: 'Text', key: 'T', icon: 'T' },
];

export function ToolRail() {
  const tool = useEditor((s) => s.tool);
  const setTool = useEditor((s) => s.setTool);
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const updateElement = useEditor((s) => s.updateElement);
  const deleteSelected = useEditor((s) => s.deleteSelected);
  const duplicateSelected = useEditor((s) => s.duplicateSelected);
  const reorderElement = useEditor((s) => s.reorderElement);
  const [paintTarget, setPaintTarget] = useState<'fill' | 'stroke'>('fill');
  const [layerQuery, setLayerQuery] = useState('');

  const layers = [...doc.elements].reverse();
  const visibleLayers = layerQuery.trim()
    ? layers.filter((el) => el.name.toLowerCase().includes(layerQuery.trim().toLowerCase()))
    : layers;
  const selectedEls = doc.elements.filter((e) => selection.includes(e.id));
  const firstSel = selectedEls[0];
  const fillPaint = firstSel ? firstSel.fill : '#80ffd2';
  const strokePaint = firstSel ? firstSel.stroke : '#e6fff8';

  const applyPaint = (color: string, target: 'fill' | 'stroke' = paintTarget) => {
    const store = useEditor.getState();
    if (!store.selection.length) {
      store.setToast({ kind: 'info', text: 'Pilih elemen di kanvas dulu untuk memberi warna.' });
      return;
    }
    // Editing fill/stroke is a design edit on all selected elements.
    store.updateSelectedElements(target === 'fill' ? { fill: color } : { stroke: color }, true);
    if (color !== 'none') pushRecentColor(color);
  };

  return (
    <div className="left-rail">
      <div className="rail-section">
        <div className="rail-title">Tools</div>
        <div className="tool-grid">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              className={`tool-btn ${tool === t.id ? 'active' : ''}`}
              onClick={() => setTool(t.id)}
              title={`${t.label} (${t.key})`}
              data-tool={t.id}
            >
              <span className="tool-icon">{t.icon}</span>
              <span className="tool-key">{t.key}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="rail-section color-rail">
        <div className="rail-title">
          Color / Paint
          <button
            className="rail-link-btn"
            title="Swap fill & stroke (Shift+X)"
            onClick={() => useEditor.getState().swapSelectedPaints()}
            disabled={!selection.length}
          >
            ⇄ Swap
          </button>
        </div>
        <div className="paint-targets">
          <button
            className={`paint-target ${paintTarget === 'fill' ? 'active' : ''}`}
            onClick={() => setPaintTarget('fill')}
            title="Klik palet di bawah untuk mengubah FILL"
          >
            <span className="paint-chip" style={{ background: paintPreview(fillPaint, doc.gradients) }} />
            <span>Fill</span>
          </button>
          <button
            className={`paint-target ${paintTarget === 'stroke' ? 'active' : ''}`}
            onClick={() => setPaintTarget('stroke')}
            title="Klik palet di bawah untuk mengubah STROKE"
          >
            <span className="paint-chip ring">
              <span style={{ background: paintPreview(strokePaint, doc.gradients) }} />
            </span>
            <span>Stroke</span>
          </button>
        </div>
        <div className="palette-grid">
          {PALETTE_COLORS.map((c) => (
            <button
              key={c}
              className="palette-swatch"
              style={{ background: c }}
              title={`${c} → ${paintTarget}`}
              onClick={() => applyPaint(c)}
              onContextMenu={(e) => {
                e.preventDefault();
                applyPaint(c, 'stroke');
              }}
            />
          ))}
          <button
            className="palette-swatch none"
            title={`None → ${paintTarget} (kosongkan warna)`}
            onClick={() => applyPaint('none')}
          >
            ∅
          </button>
        </div>
        <div className="hint palette-hint">
          Klik = {paintTarget}. Klik kanan = stroke. Gradient & hex lengkap ada di menu <b>Color</b> di toolbar atas.
        </div>
      </div>

      <div className="rail-section layers-section">
        <div className="rail-title">
          Layers <span className="count">{visibleLayers.length}/{doc.elements.length}</span>
        </div>
        <input
          className="rel-search"
          type="search"
          placeholder="Search elements..."
          aria-label="Search elements"
          value={layerQuery}
          onChange={(e) => setLayerQuery(e.target.value)}
        />
        <button
          className="mini-btn doodle-add-btn"
          onClick={() => useEditor.getState().addDoodleLayer()}
          title="Tambah layer Doodle Brush (gambar bebas + animasi draw-on stroke)"
        >
          + Doodle Brush Layer
        </button>
        <div className="layer-list">
          {!layers.length && <div className="empty-hint">Belum ada elemen. Pilih tool di atas lalu gambar di kanvas.</div>}
          {layers.length > 0 && !visibleLayers.length && <div className="empty-hint">Tidak ada elemen bernama "{layerQuery}".</div>}
          {visibleLayers.map((el) => {
            const selected = selection.includes(el.id);
            const animated = doc.tracks.some((t) => t.elementId === el.id);
            return (
              <div
                key={el.id}
                className={`layer-row ${selected ? 'selected' : ''} ${!el.visible ? 'hidden-layer' : ''}`}
                onClick={(e) => select([el.id], e.shiftKey)}
                title={el.name}
              >
                <span className="layer-type">{typeGlyph(el.type)}</span>
                <span className="layer-name">{el.name}</span>
                {animated && <span className="anim-dot" title="Has animated tracks" />}
                <button
                  className="layer-icon"
                  title={el.visible ? 'Hide' : 'Show'}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateElement(el.id, { visible: !el.visible });
                  }}
                >
                  {el.visible ? '◉' : '○'}
                </button>
                <button
                  className="layer-icon"
                  title={el.locked ? 'Unlock' : 'Lock'}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateElement(el.id, { locked: !el.locked });
                  }}
                >
                  {el.locked ? '🔒' : '🔓'}
                </button>
              </div>
            );
          })}
        </div>
        <div className="layer-actions">
          <button className="mini-btn" onClick={() => selection[0] && reorderElement(selection[0], 1)} disabled={!selection.length} title="Bring forward">
            ↑ Up
          </button>
          <button className="mini-btn" onClick={() => selection[0] && reorderElement(selection[0], -1)} disabled={!selection.length} title="Send backward">
            ↓ Down
          </button>
          <button className="mini-btn" onClick={duplicateSelected} disabled={!selection.length} title="Duplicate (Ctrl+D)">
            Duplicate
          </button>
          <button className="mini-btn danger" onClick={deleteSelected} disabled={!selection.length} title="Delete (Del)">
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

function typeGlyph(type: string): string {
  switch (type) {
    case 'doodle-brush':
      return 'D';
    case 'rect':
      return '▭';
    case 'circle':
    case 'ellipse':
      return '●';
    case 'line':
    case 'polyline':
    case 'polygon':
      return '╱';
    case 'path':
      return '✎';
    case 'text':
      return 'T';
    case 'image':
      return '▣';
    default:
      return '◇';
  }
}
