import { useEffect } from 'react';
import { Canvas } from './ui/Canvas';
import { PropertiesPanel } from './ui/PropertiesPanel';
import { Timeline } from './ui/Timeline';
import { Toast } from './ui/Toast';
import { ToolRail } from './ui/ToolRail';
import { TopBar } from './ui/TopBar';
import { evaluateElement } from './animation/evaluate';
import { saveProjectAction } from './io/actions';
import { useEditor } from './state/store';
import { usePlayback } from './state/playback';
import type { Tool } from './model/types';
import {
  attrFromPath,
  pathsFromElement,
  serializePathNodes,
} from './vector/pathNodes';

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  a: 'edit',
  r: 'rect',
  o: 'circle',
  e: 'ellipse',
  l: 'line',
  p: 'path',
  t: 'text',
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export default function App() {
  /* Playback loop */
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const playback = usePlayback.getState();
      if (playback.playing) {
        const doc = useEditor.getState().doc;
        let t = playback.time + dt;
        if (t >= doc.duration) {
          if (doc.loop) t = t % doc.duration;
          else {
            t = doc.duration;
            playback.pause();
          }
        }
        playback.setTime(t);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* Global shortcuts */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveProjectAction();
        return;
      }
      if (isTypingTarget(e.target)) return;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        store.copySelection();
        return;
      }
      if (mod && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        store.cutSelection();
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        store.pasteClipboard();
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        store.selectAll();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (store.selectedTrackId && store.selectedKeyframeId) {
          store.duplicateKeyframe(store.selectedTrackId, store.selectedKeyframeId);
        } else {
          store.duplicateSelected();
        }
        return;
      }
      if (mod) return;
      if (e.key === ' ') {
        e.preventDefault();
        usePlayback.getState().toggle();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (store.nodeEditId && store.selectedNodeIndex !== null) {
          store.deleteSelectedNode();
        } else if (store.selectedTrackId && store.selectedKeyframeId) {
          store.removeKeyframe(store.selectedTrackId, store.selectedKeyframeId);
        } else if (store.selection.length) {
          store.deleteSelected();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (store.nodeEditId) store.stopNodeEdit();
        else store.select([]);
        return;
      }
      if (e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        let added = 0;
        for (const id of store.selection) added += store.addKeyframeAtPlayheadForElement(id);
        store.setToast({
          kind: added ? 'success' : 'info',
          text: added
            ? `${added} keyframe ditambahkan di playhead (${usePlayback.getState().time.toFixed(2)}s).`
            : 'Tidak ada track baru yang bisa diberi keyframe (atau keyframe sudah ada di playhead).',
        });
        return;
      }
      if (e.key === 'n' || e.key === 'N') {
        if (store.nodeEditId) {
          store.stopNodeEdit();
        } else if (store.selection.length === 1) {
          store.startNodeEdit(store.selection[0]);
        }
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        // 1) Keyframe time nudge (Left/Right while a keyframe is selected)
        if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && store.selectedTrackId && store.selectedKeyframeId && !store.nodeEditId) {
          const track = store.doc.tracks.find((t) => t.id === store.selectedTrackId);
          const kf = track?.keyframes.find((k) => k.id === store.selectedKeyframeId);
          if (track && kf) {
            e.preventDefault();
            const delta = e.shiftKey ? 0.25 : 0.05;
            store.updateKeyframe(track.id, kf.id, { time: kf.time + Math.sign(dx) * delta }, true);
            return;
          }
        }
        // 2) Node nudge
        if (store.nodeEditId && store.selectedNodeIndex !== null) {
          e.preventDefault();
          const el = store.doc.elements.find((x) => x.id === store.nodeEditId);
          const path = el ? pathsFromElement(el) : null;
          if (el && path && el.type === 'path') {
            const next = {
              ...path,
              nodes: path.nodes.map((n, i) =>
                i === store.selectedNodeIndex
                  ? {
                      ...n,
                      x: n.x + dx,
                      y: n.y + dy,
                      in: n.in ? { x: n.in.x + dx, y: n.in.y + dy } : undefined,
                      out: n.out ? { x: n.out.x + dx, y: n.out.y + dy } : undefined,
                    }
                  : n,
              ),
            };
            const d = serializePathNodes(next);
            if (d !== String(el.attrs.d)) {
              store.pushHistory();
              store.setAnimatableValue(el.id, 'd', d, false);
            }
          } else if (el && path) {
            const next = {
              ...path,
              nodes: path.nodes.map((n, i) =>
                i === store.selectedNodeIndex
                  ? {
                      ...n,
                      x: n.x + dx,
                      y: n.y + dy,
                      in: n.in ? { x: n.in.x + dx, y: n.in.y + dy } : undefined,
                      out: n.out ? { x: n.out.x + dx, y: n.out.y + dy } : undefined,
                    }
                  : n,
              ),
            };
            store.pushHistory();
            store.updateElementAttrs(el.id, attrFromPath(el.type, next), false);
          }
          return;
        }
        // 3) Element nudge
        if (store.selection.length) {
          e.preventDefault();
          store.pushHistory();
          for (const id of store.selection) {
            const el = store.doc.elements.find((x) => x.id === id);
            if (!el || el.locked) continue;
            const ev = evaluateElement(el, store.doc.tracks, usePlayback.getState().time, store.doc.duration, store.doc.loop);
            if (dx !== 0) store.setAnimatableValue(id, 'tx', ev.transform.tx + dx, false);
            if (dy !== 0) store.setAnimatableValue(id, 'ty', ev.transform.ty + dy, false);
          }
          return;
        }
      }
      const tool = TOOL_KEYS[e.key.toLowerCase()];
      if (tool && !e.altKey) {
        store.setTool(tool);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="app">
      <TopBar />
      <div className="workspace">
        <ToolRail />
        <Canvas />
        <PropertiesPanel />
      </div>
      <Timeline />
      <Toast />
    </div>
  );
}
