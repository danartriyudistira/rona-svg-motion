import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { DoodleBrushLayerView } from './DoodleBrushLayer';
import {
  BUILT_IN_BRUSH_TEMPLATES,
  TEMPLATE_CATEGORIES,
  duplicateTemplate,
  loadCustomTemplates,
  makeTemplateFromData,
  parseTemplatePack,
  saveCustomTemplates,
  serializeTemplatePack,
  templateToPreviewData,
  type BrushTemplate,
} from './templates';
import type { DoodleBrushData, DoodleTemplateCategory } from './types';

export interface BrushTemplatePickerProps {
  currentData: DoodleBrushData;
  onApply: (template: BrushTemplate, includeAnimation: boolean) => void;
  onClose?: () => void;
}

function downloadJson(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function TemplateCard({
  template,
  time,
  includeAnimation,
  onApply,
  editing,
  editName,
  onEditName,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onDuplicate,
  onDelete,
}: {
  template: BrushTemplate;
  time: number;
  includeAnimation: boolean;
  onApply: () => void;
  editing: boolean;
  editName: string;
  onEditName: (v: string) => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const previewData = useMemo(() => templateToPreviewData(template), [template]);
  return (
    <div
      className={`tpl-card ${template.isBuiltIn ? 'built-in' : 'custom'}`}
      data-template-id={template.id}
      onClick={() => {
        if (!editing) onApply();
      }}
      role="button"
      tabIndex={0}
      title={`Apply ${template.name}${includeAnimation ? ' + motion' : ' (brush only)'}`}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !editing) {
          e.preventDefault();
          onApply();
        }
      }}
    >
      <div className={`tpl-preview cat-${template.category}`}>
        <svg
          className="tpl-preview-svg"
          viewBox="0 0 120 60"
          preserveAspectRatio="xMidYMid meet"
          aria-hidden="true"
        >
          <DoodleBrushLayerView
            elId={`tpl-${template.id}`}
            data={previewData}
            time={time}
            duration={2.5}
            loop
            reveal
          />
        </svg>
      </div>
      <div className="tpl-meta">
        {editing ? (
          <input
            className="inp tpl-rename-input"
            aria-label="Rename template"
            value={editName}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onEditName(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') onCommitRename();
              else if (e.key === 'Escape') {
                onEditName('');
                onCancelRename();
              }
            }}
          />
        ) : (
          <div className="tpl-name-row">
            <span className="tpl-name">{template.name}</span>
            <span className={`tpl-cat-badge cat-${template.category}`}>{template.category}</span>
          </div>
        )}
        <div className="tpl-tags">
          {template.tags.slice(0, 3).map((tag) => (
            <span key={tag} className="tpl-tag">
              #{tag}
            </span>
          ))}
          <span className="tpl-motion-tag">{template.motion.type}</span>
        </div>
      </div>
      <div className="tpl-card-actions">
        <button
          type="button"
          className="tpl-icon-btn"
          title="Duplicate template"
          aria-label={`Duplicate ${template.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onDuplicate();
          }}
        >
          ⧉
        </button>
        {!template.isBuiltIn && (
          <>
            <button
              type="button"
              className="tpl-icon-btn"
              title="Rename template"
              aria-label={`Rename ${template.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onStartRename();
              }}
            >
              ✎
            </button>
            <button
              type="button"
              className="tpl-icon-btn danger"
              title="Delete template"
              aria-label={`Delete ${template.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
            >
              ✕
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function BrushTemplatePicker({ currentData, onApply, onClose }: BrushTemplatePickerProps) {
  const [custom, setCustom] = useState<BrushTemplate[]>(() => loadCustomTemplates());
  const [filter, setFilter] = useState<DoodleTemplateCategory | 'all' | 'my'>('all');
  const [includeAnimation, setIncludeAnimation] = useState(true);
  const [time, setTime] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [status, setStatus] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  // Shared animation clock for all card previews (~25 fps).
  useEffect(() => {
    let raf = 0;
    let last = -1000;
    const tick = (now: number) => {
      if (now - last >= 40) {
        last = now;
        setTime(now / 1000);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const persist = (next: BrushTemplate[]) => {
    setCustom(next);
    saveCustomTemplates(next);
  };

  const allTemplates = useMemo(() => [...BUILT_IN_BRUSH_TEMPLATES, ...custom], [custom]);
  const visibleTemplates = useMemo(() => {
    if (filter === 'all') return allTemplates;
    if (filter === 'my') return custom;
    return allTemplates.filter((t) => t.category === filter);
  }, [allTemplates, custom, filter]);

  const handleSaveCurrent = () => {
    const defaultName = `My Brush ${custom.length + 1}`;
    const input = typeof window !== 'undefined' ? window.prompt('Nama template baru:', defaultName) : defaultName;
    if (input === null) return;
    const name = input.trim() || defaultName;
    const tpl = makeTemplateFromData(name, currentData);
    persist([...custom, tpl]);
    setFilter('my');
    setStatus(`Template "${tpl.name}" disimpan ke My Templates.`);
  };

  const handleDuplicate = (tpl: BrushTemplate) => {
    const copy = duplicateTemplate(tpl);
    persist([...custom, copy]);
    setStatus(`"${tpl.name}" diduplikasi ke My Templates.`);
  };

  const commitRename = (tpl: BrushTemplate) => {
    const next = editName.trim();
    setEditingId(null);
    if (!next || next === tpl.name) return;
    persist(custom.map((t) => (t.id === tpl.id ? { ...t, name: next.slice(0, 48) } : t)));
    setStatus(`Template di-rename menjadi "${next}".`);
  };

  const handleDelete = (tpl: BrushTemplate) => {
    persist(custom.filter((t) => t.id !== tpl.id));
    setStatus(`Template "${tpl.name}" dihapus.`);
  };

  const handleExport = () => {
    downloadJson('rona-doodle-brush-templates.json', serializeTemplatePack(custom));
    setStatus(`Export ${custom.length} template ke JSON pack.`);
  };

  const handleImportFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseTemplatePack(text);
      const map = new Map(custom.map((t) => [t.id, t] as const));
      for (const tpl of imported) map.set(tpl.id, tpl);
      persist(Array.from(map.values()));
      setFilter('my');
      setStatus(`Import ${imported.length} template dari ${file.name}.`);
    } catch (err) {
      setStatus(err instanceof Error ? `Import gagal: ${err.message}` : 'Import gagal.');
    }
  };

  const styleVars = { '--tpl-count': visibleTemplates.length } as CSSProperties;

  return (
    <div
      className="doodle-template-panel"
      data-doodle-template-picker
      style={styleVars}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="tpl-head">
        <div className="tpl-title">
          Brush Templates <span className="tpl-count-badge">{allTemplates.length}</span>
        </div>
        <div className="tpl-head-actions">
          <label className="tpl-include-toggle" title="ON = terapkan brush + motion template; OFF = brush saja">
            <input
              type="checkbox"
              aria-label="Include Animation"
              checked={includeAnimation}
              onChange={(e) => setIncludeAnimation(e.target.checked)}
            />
            <span className="tpl-switch" />
            <span>Include Animation</span>
          </label>
          {onClose && (
            <button type="button" className="mini-btn" onClick={onClose} title="Tutup template picker">
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="tpl-cats" role="tablist" aria-label="Template categories">
        {TEMPLATE_CATEGORIES.map((cat) => {
          const count =
            cat.id === 'all'
              ? allTemplates.length
              : cat.id === 'my'
                ? custom.length
                : allTemplates.filter((t) => t.category === cat.id).length;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={filter === cat.id}
              className={`tpl-filter-chip ${filter === cat.id ? 'active' : ''}`}
              data-filter={cat.id}
              onClick={() => setFilter(cat.id)}
            >
              {cat.label} <span className="tpl-chip-count">{count}</span>
            </button>
          );
        })}
      </div>

      {visibleTemplates.length === 0 ? (
        <div className="tpl-empty">
          Belum ada template di kategori ini. Klik <b>+ Save Current as Template</b> untuk menyimpan gaya brush Anda.
        </div>
      ) : (
        <div className="tpl-grid">
          {visibleTemplates.map((tpl) => (
            <TemplateCard
              key={tpl.id}
              template={tpl}
              time={time}
              includeAnimation={includeAnimation}
              onApply={() => onApply(tpl, includeAnimation)}
              editing={editingId === tpl.id}
              editName={editName}
              onEditName={setEditName}
              onStartRename={() => {
                setEditingId(tpl.id);
                setEditName(tpl.name);
              }}
              onCommitRename={() => commitRename(tpl)}
              onCancelRename={() => setEditingId(null)}
              onDuplicate={() => handleDuplicate(tpl)}
              onDelete={() => handleDelete(tpl)}
            />
          ))}
        </div>
      )}

      <div className="tpl-footer">
        <button type="button" className="mini-btn tpl-save-btn" onClick={handleSaveCurrent}>
          + Save Current as Template
        </button>
        <span className="spacer" />
        <button type="button" className="mini-btn" onClick={handleExport} title="Export template pack JSON">
          Export JSON
        </button>
        <button
          type="button"
          className="mini-btn"
          onClick={() => fileRef.current?.click()}
          title="Import template pack JSON"
        >
          Import JSON
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          aria-label="Import template pack file"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            void handleImportFile(file);
            e.target.value = '';
          }}
        />
      </div>
      {status && (
        <div className="tpl-status" role="status">
          {status}
        </div>
      )}
    </div>
  );
}
