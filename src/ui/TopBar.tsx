import { useState } from 'react';
import {
  copySvgAction,
  exportSvgAction,
  importImageAction,
  importSvgAction,
  newProjectAction,
  openProjectAction,
  saveProjectAction,
  validateAction,
} from '../io/actions';
import { useEditor } from '../state/store';
import { usePlayback } from '../state/playback';
import { ColorMenu } from './ColorMenu';

export function TopBar() {
  const projectName = useEditor((s) => s.projectName);
  const setProjectName = useEditor((s) => s.setProjectName);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const [busy, setBusy] = useState(false);

  const wrap = (fn: () => void | Promise<void>) => () => {
    if (busy) return;
    setBusy(true);
    Promise.resolve()
      .then(fn)
      .finally(() => setBusy(false));
  };

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden>
          ◈
        </span>
        <span className="brand-name">Rona SVG Motion</span>
      </div>
      <input
        className="project-name"
        value={projectName}
        aria-label="Project name"
        onChange={(e) => setProjectName(e.target.value)}
        spellCheck={false}
      />
      <ColorMenu />
      <div className="topbar-actions">
        <button className="btn" onClick={newProjectAction} title="New project">
          New
        </button>
        <button className="btn" onClick={wrap(openProjectAction)} title="Open .svgm.json">
          Open
        </button>
        <button className="btn" onClick={saveProjectAction} title="Save project (Ctrl+S)">
          Save
        </button>
        <span className="sep" />
        <button className="btn" onClick={wrap(importSvgAction)} title="Import an existing SVG">
          Import SVG
        </button>
        <button
          className="btn"
          onClick={wrap(importImageAction)}
          title="Import JPG / PNG as an embedded raster layer (auto-downscale ≤2048px, WebP/PNG-optimized with alpha)"
        >
          Import Image
        </button>
        <button className="btn" onClick={() => void copySvgAction()} title="Copy exported SVG">
          Copy SVG
        </button>
        <button className="btn" onClick={validateAction} title="Check RONA runtime compatibility">
          Validate
        </button>
        <button className="btn primary" onClick={exportSvgAction} title="Export SVG with RONA-compatible SMIL">
          Export SVG
        </button>
        <span className="sep" />
        <button className="btn icon" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)">
          ↶
        </button>
        <button className="btn icon" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)">
          ↷
        </button>
      </div>
      <PlaybackBadge />
    </header>
  );
}

function PlaybackBadge() {
  const playing = usePlayback((s) => s.playing);
  if (!playing) return null;
  return <span className="playing-dot" title="Playing" />;
}
