import {
  createElement as h,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { evaluateDocument, evaluateElement, type EvaluatedElement } from '../animation/evaluate';
import {
  applyMatrix,
  baseBBox,
  invertMatrix,
  matrixAttr,
  transformedBBox,
  type BBox,
  type Matrix,
  tupleToMatrix,
} from '../geometry/geometry';
import type { AnimatableProperty, ClipShape, ShapeElement } from '../model/types';
import { assetById, dataUriOf } from '../model/assets';
import { KEY_TIME_EPS, useEditor } from '../state/store';
import { usePlayback } from '../state/playback';
import {
  closestPointOnPath,
  insertNodeAt,
  pathsFromElement,
  serializePathNodes,
  serializePointsNodes,
  type EditablePath,
  type PathNode,
} from '../vector/pathNodes';
import { SvgShape } from './SvgShape';
import {
  DoodleBrushLayerView,
  DoodleToolbar,
  createDoodleBrushData,
} from '../modules/doodle-brush';

interface Pt {
  x: number;
  y: number;
}

type Corner = 'nw' | 'ne' | 'se' | 'sw';
type DrawTool = 'rect' | 'circle' | 'ellipse' | 'line';

interface GestureRecord {
  properties: AnimatableProperty[];
  elementIds: string[];
  moved: boolean;
}

type Interaction =
  | { kind: 'draw'; tool: DrawTool; start: Pt }
  | { kind: 'marquee'; start: Pt; additive: boolean; baseSelection: string[] }
  | { kind: 'move'; start: Pt; origins: Record<string, { tx: number; ty: number }>; record?: GestureRecord }
  | { kind: 'scale'; handle: Corner; center: Pt; startVec: Pt; orig: { sx: number; sy: number }; id: string; record?: GestureRecord }
  | { kind: 'rotate'; center: Pt; startAngle: number; orig: number; id: string; record?: GestureRecord }
  | {
      kind: 'motion-point';
      elementId: string;
      time: number;
      start: Pt;
      origTx: number;
      origTy: number;
      pushed: boolean;
      moved: boolean;
    }
  | {
      kind: 'node';
      elId: string;
      nodeIndex: number;
      startLocal: Pt;
      origPath: EditablePath;
      inv: Matrix;
      elType: ShapeElement['type'];
    }
  | {
      kind: 'handle';
      elId: string;
      nodeIndex: number;
      which: 'in' | 'out';
      origPath: EditablePath;
      inv: Matrix;
      elType: ShapeElement['type'];
    }
  | { kind: 'pen'; nodeIndex: number; start: Pt; moved: boolean }
  | { kind: 'doodle'; elementId: string; strokeId: string; lastLocal: Pt }
  | null;

const CORNER_SIGNS: Record<Corner, [number, number]> = {
  nw: [-1, -1],
  ne: [1, -1],
  se: [1, 1],
  sw: [-1, 1],
};

export function Canvas() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const tool = useEditor((s) => s.tool);
  const zoom = useEditor((s) => s.zoom);
  const showGrid = useEditor((s) => s.showGrid);
  const snapToGrid = useEditor((s) => s.snapToGrid);
  const autoKey = useEditor((s) => s.autoKey);
  const doodleMode = useEditor((s) => s.doodleMode);
  const showMotionPath = useEditor((s) => s.showMotionPath);
  const showOnionSkin = useEditor((s) => s.showOnionSkin);
  const nodeEditId = useEditor((s) => s.nodeEditId);
  const selectedNodeIndex = useEditor((s) => s.selectedNodeIndex);
  const selectedTrackId = useEditor((s) => s.selectedTrackId);
  const selectedKeyframeId = useEditor((s) => s.selectedKeyframeId);
  const time = usePlayback((s) => s.time);
  const playing = usePlayback((s) => s.playing);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const interaction = useRef<Interaction>(null);
  const [draft, setDraft] = useState<{ tool: DrawTool; start: Pt; cur: Pt } | null>(null);
  const [marquee, setMarquee] = useState<{ start: Pt; cur: Pt } | null>(null);
  const [penNodes, setPenNodes] = useState<PathNode[]>([]);
  const [penCursor, setPenCursor] = useState<Pt | null>(null);
  const [recording, setRecording] = useState(false);
  const recordRafRef = useRef<number>(0);
  const lastPointerRef = useRef<{ p: Pt; shift: boolean } | null>(null);
  const doodleLayerRefs = useRef<Map<string, SVGGElement>>(new Map());

  useEffect(
    () => () => {
      if (recordRafRef.current) cancelAnimationFrame(recordRafRef.current);
    },
    [],
  );

  /**
   * Applies a move/scale/rotate gesture from the latest pointer position.
   * Used both by pointermove (instant feedback) and by the ~30fps recording
   * sampler so motion keeps being keyed at the moving playhead even if the
   * mouse pauses between events.
   */
  const applyGestureTransform = (
    cur: Extract<Interaction, { kind: 'move' | 'scale' | 'rotate' }>,
    p: Pt,
    shiftKey: boolean,
  ) => {
    const store = useEditor.getState();
    if (cur.kind === 'move') {
      let dx = p.x - cur.start.x;
      let dy = p.y - cur.start.y;
      if (store.snapToGrid) {
        dx = Math.round(dx / 10) * 10;
        dy = Math.round(dy / 10) * 10;
      }
      if (cur.record && !cur.record.moved && (dx !== 0 || dy !== 0)) cur.record.moved = true;
      for (const [id, o] of Object.entries(cur.origins)) {
        if (dx !== 0) store.setAnimatableValue(id, 'tx', round3(o.tx + dx), false);
        if (dy !== 0) store.setAnimatableValue(id, 'ty', round3(o.ty + dy), false);
      }
    } else if (cur.kind === 'scale') {
      const vx = p.x - cur.center.x;
      const vy = p.y - cur.center.y;
      const ratio = (v: number, startV: number) => {
        const sign = Math.sign(startV) || 1;
        const ratioRaw = (v * sign) / Math.abs(startV || 1e-6);
        return Math.max(0.02, Math.min(50, ratioRaw));
      };
      const rx = ratio(vx, cur.startVec.x);
      const ry = ratio(vy, cur.startVec.y);
      if (cur.record && !cur.record.moved && (Math.abs(rx - 1) > 0.01 || Math.abs(ry - 1) > 0.01)) {
        cur.record.moved = true;
      }
      store.setAnimatableValue(cur.id, 'scaleX', round2(cur.orig.sx * rx), false);
      store.setAnimatableValue(cur.id, 'scaleY', round2(cur.orig.sy * ry), false);
    } else if (cur.kind === 'rotate') {
      const angle = Math.atan2(p.y - cur.center.y, p.x - cur.center.x);
      const delta = ((angle - cur.startAngle) * 180) / Math.PI;
      if (cur.record && !cur.record.moved && Math.abs(delta) > 0.5) cur.record.moved = true;
      let next = cur.orig + delta;
      if (shiftKey) next = Math.round(next / 15) * 15;
      store.setAnimatableValue(cur.id, 'rotation', round1(next), false);
    }
  };

  const startRecordingSampler = () => {
    if (recordRafRef.current) cancelAnimationFrame(recordRafRef.current);
    let last = 0;
    const tick = (now: number) => {
      const cur = interaction.current;
      if (!cur || (cur.kind !== 'move' && cur.kind !== 'scale' && cur.kind !== 'rotate') || !cur.record) {
        recordRafRef.current = 0;
        return;
      }
      if (now - last >= 33) {
        last = now;
        const lp = lastPointerRef.current;
        if (lp) applyGestureTransform(cur, lp.p, lp.shift);
      }
      recordRafRef.current = requestAnimationFrame(tick);
    };
    recordRafRef.current = requestAnimationFrame(tick);
  };

  const stopRecordingSampler = () => {
    if (recordRafRef.current) {
      cancelAnimationFrame(recordRafRef.current);
      recordRafRef.current = 0;
    }
    setRecording(false);
  };

  const evaluated = useMemo(() => evaluateDocument(doc, time), [doc, time]);
  const primaryId = selection.length === 1 ? selection[0] : null;
  const primaryEl = primaryId ? doc.elements.find((e) => e.id === primaryId) : undefined;
  const primaryEv = primaryId ? evaluated.get(primaryId) : undefined;
  const selectionBox: BBox | null =
    primaryEl && primaryEv ? transformedBBox(baseBBox(primaryEl), primaryEv.matrix) : null;

  const nodeEl = nodeEditId ? doc.elements.find((e) => e.id === nodeEditId) : undefined;
  const nodeEv = nodeEditId ? evaluated.get(nodeEditId) : undefined;
  const nodePath = useMemo(() => (nodeEl ? pathsFromElement(nodeEl) : null), [nodeEl]);
  const nodeInv = useMemo(() => (nodeEv ? invertMatrix(nodeEv.matrix) : null), [nodeEv]);

  const toSvg = useCallback((clientX: number, clientY: number): Pt => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }, []);

  const snapPoint = useCallback(
    (p: Pt): Pt => (snapToGrid ? { x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 } : p),
    [snapToGrid],
  );

  const activeDoodleEl = primaryEl?.type === 'doodle-brush' ? primaryEl : undefined;
  const activeDoodleData = activeDoodleEl ? (activeDoodleEl.doodle ?? createDoodleBrushData()) : null;

  /**
   * Screen → layer-local conversion for Doodle Brush input. Uses the layer
   * group's own screen CTM (includes canvas zoom/pan and layer transform) via
   * layerEl.getScreenCTM().inverse().
   */
  const toDoodleLocal = (elementId: string, clientX: number, clientY: number): Pt => {
    const layerEl = doodleLayerRefs.current.get(elementId);
    const ctm = layerEl?.getScreenCTM();
    if (ctm) {
      const inv = ctm.inverse();
      const pt = new DOMPoint(clientX, clientY).matrixTransform(inv);
      return { x: pt.x, y: pt.y };
    }
    return toSvg(clientX, clientY);
  };

  const startDoodleStroke = (e: ReactPointerEvent<SVGElement>, el: ShapeElement): boolean => {
    if (el.type !== 'doodle-brush' || el.locked || !el.visible) return false;
    const store = useEditor.getState();
    const local = toDoodleLocal(el.id, e.clientX, e.clientY);
    if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return false;
    const strokeId = store.beginDoodleStroke(el.id, local);
    if (!strokeId) return false;
    interaction.current = { kind: 'doodle', elementId: el.id, strokeId, lastLocal: local };
    svgRef.current?.setPointerCapture(e.pointerId);
    return true;
  };

  /* ---- Path pen tool ---- */
  const finishPen = useCallback(
    (closed = false) => {
      if (penNodes.length >= 2) {
        const d = serializePathNodes({ nodes: penNodes, closed });
        const store = useEditor.getState();
        const el = store.addElement('path', 0, 0, { d });
        // After a path is drawn, jump straight into node editing (like SVG-Edit's pen flow).
        store.startNodeEdit(el.id);
      }
      setPenNodes([]);
      setPenCursor(null);
    },
    [penNodes],
  );

  useEffect(() => {
    if (!penNodes.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPenNodes([]);
        setPenCursor(null);
        interaction.current = null;
      } else if (e.key === 'Enter') {
        e.preventDefault();
        finishPen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [penNodes.length, finishPen]);

  const applyPath = useCallback((el: ShapeElement, path: EditablePath) => {
    const store = useEditor.getState();
    if (el.type === 'path') {
      store.setAnimatableValue(el.id, 'd', serializePathNodes(path), false);
    } else {
      store.updateElementAttrs(el.id, { points: serializePointsNodes(path) }, false);
    }
  }, []);

  /* ---- Pointer handlers ---- */
  const onBackgroundPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const store = useEditor.getState();
    const svg = e.currentTarget;
    const rawP = toSvg(e.clientX, e.clientY);

    // Doodle Brush layer selected in Brush mode: draw anywhere on empty canvas.
    if (
      tool === 'select' &&
      !nodeEditId &&
      activeDoodleEl &&
      doodleMode === 'brush' &&
      !activeDoodleEl.locked &&
      activeDoodleEl.visible
    ) {
      if (startDoodleStroke(e, activeDoodleEl)) return;
    }

    // Clicking the motion path line on empty canvas selects its nearest keyframe marker.
    if (tool === 'select' && motionPathInteractive && motionPath && primaryEl) {
      let nearPath = false;
      for (const pt of motionPath.points) {
        if (Math.hypot(pt.x - rawP.x, pt.y - rawP.y) <= 9 / zoom) {
          nearPath = true;
          break;
        }
      }
      if (nearPath) {
        let bestTime: number | null = null;
        let bestDist = Infinity;
        for (const m of motionPath.markers) {
          const d = Math.hypot(m.x - rawP.x, m.y - rawP.y);
          if (d < bestDist) {
            bestDist = d;
            bestTime = m.time;
          }
        }
        if (bestTime !== null) {
          selectMotionPathKey(primaryEl.id, bestTime);
          return;
        }
      }
    }

    const p = snapPoint(rawP);

    if (tool === 'edit') {
      store.selectNode(null);
      return;
    }

    if (tool === 'select') {
      if (nodeEditId) {
        store.selectNode(null);
      }
      interaction.current = {
        kind: 'marquee',
        start: p,
        additive: e.shiftKey || e.ctrlKey || e.metaKey,
        baseSelection: [...selection],
      };
      setMarquee({ start: p, cur: p });
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === 'path') {
      if (e.detail >= 2) {
        finishPen(false);
        return;
      }
      // Clicking near the first node closes the path.
      if (penNodes.length >= 2) {
        const first = penNodes[0];
        if (Math.hypot(p.x - first.x, p.y - first.y) <= 10 / zoom) {
          finishPen(true);
          return;
        }
      }
      const node: PathNode = { x: round1(p.x), y: round1(p.y) };
      const nodeIndex = penNodes.length;
      interaction.current = { kind: 'pen', nodeIndex, start: p, moved: false };
      setPenNodes((pts) => [...pts, node]);
      setPenCursor(p);
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (tool === 'text') {
      store.addElement('text', 0, 0, { x: round1(p.x), y: round1(p.y), text: 'Text' });
      return;
    }
    if (tool === 'rect' || tool === 'circle' || tool === 'ellipse' || tool === 'line') {
      interaction.current = { kind: 'draw', tool, start: p };
      setDraft({ tool, start: p, cur: p });
      svg.setPointerCapture(e.pointerId);
    }
  };

  const onElementPointerDown = (e: ReactPointerEvent<SVGElement>, id: string) => {
    if ((tool !== 'select' && tool !== 'edit') || e.button !== 0) return;
    e.stopPropagation();
    const store = useEditor.getState();
    const el = store.doc.elements.find((x) => x.id === id);
    if (!el) return;
    if (
      el.type === 'doodle-brush' &&
      tool === 'select' &&
      !nodeEditId &&
      store.selection.length === 1 &&
      store.selection[0] === el.id &&
      doodleMode === 'brush' &&
      !el.locked &&
      el.visible
    ) {
      if (startDoodleStroke(e, el)) return;
    }
    const svgPoint = toSvg(e.clientX, e.clientY);
    const editable = ['path', 'polyline', 'polygon'].includes(el.type);

    // Edit tool: pick a shape and jump straight to its nodes.
    if (tool === 'edit') {
      if (!editable) {
        store.select([id]);
        store.setToast({
          kind: 'info',
          text: 'Elemen ini belum berupa path. Klik "Convert to Path" di panel kanan untuk mengedit nodenya.',
        });
        return;
      }
      if (store.nodeEditId !== id) {
        store.startNodeEdit(id);
        return;
      }
      // Double-click on a segment inserts a node while editing.
      if (e.detail >= 2 && nodePath && nodeEv) {
        const inv = invertMatrix(nodeEv.matrix);
        if (inv) {
          const local = applyMatrix(inv, svgPoint.x, svgPoint.y);
          const hit = closestPointOnPath(nodePath, local);
          const scale = Math.hypot(nodeEv.matrix.a, nodeEv.matrix.b) || 1;
          if (hit && hit.dist <= 14 / (zoom * scale)) {
            store.pushHistory();
            const next = insertNodeAt(nodePath, hit.segIndex, hit.t);
            applyPath(el, next);
            store.selectNode(hit.segIndex + 1);
          }
        }
      }
      return;
    }

    // Double click: enter node editing or insert a node on the closest segment.
    if (e.detail >= 2) {
      if (editable) {
        if (store.nodeEditId !== id) {
          store.startNodeEdit(id);
          return;
        }
        const path = pathsFromElement(el);
        const ev = evaluated.get(id);
        const inv = ev ? invertMatrix(ev.matrix) : null;
        if (path && inv && ev && nodePath) {
          const local = applyMatrix(inv, svgPoint.x, svgPoint.y);
          const hit = closestPointOnPath(nodePath, local);
          const scale = Math.hypot(ev.matrix.a, ev.matrix.b) || 1;
          if (hit && hit.dist <= 14 / (zoom * scale)) {
            store.pushHistory();
            const next = insertNodeAt(nodePath, hit.segIndex, hit.t);
            applyPath(el, next);
            store.selectNode(hit.segIndex + 1);
            return;
          }
        }
      }
    }

    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (store.nodeEditId && store.nodeEditId !== id) store.stopNodeEdit();
    let nextSelection: string[];
    if (additive) {
      nextSelection = selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
      store.select(nextSelection);
      return;
    }
    if (selection.includes(id)) {
      nextSelection = selection;
    } else {
      nextSelection = [id];
      store.select(nextSelection);
    }
    const origins: Record<string, { tx: number; ty: number }> = {};
    for (const sel of store.doc.elements) {
      if (nextSelection.includes(sel.id) && !sel.locked) {
        const ev = evaluated.get(sel.id);
        origins[sel.id] = { tx: ev ? ev.transform.tx : sel.tx, ty: ev ? ev.transform.ty : sel.ty };
      }
    }
    if (!Object.keys(origins).length) return;
    store.pushHistory();
    const recordActive = store.autoKey && usePlayback.getState().playing;
    lastPointerRef.current = { p: svgPoint, shift: e.shiftKey };
    interaction.current = {
      kind: 'move',
      start: svgPoint,
      origins,
      record: recordActive
        ? { properties: ['tx', 'ty'], elementIds: Object.keys(origins), moved: false }
        : undefined,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
    if (recordActive) {
      setRecording(true);
      startRecordingSampler();
    }
  };

  const onHandlePointerDown = (e: ReactPointerEvent<SVGElement>, kind: 'scale' | 'rotate', handle?: Corner) => {
    e.stopPropagation();
    if (!primaryEl || !selectionBox || !primaryEv) return;
    const store = useEditor.getState();
    const p = toSvg(e.clientX, e.clientY);
    const center: Pt = { x: selectionBox.x + selectionBox.width / 2, y: selectionBox.y + selectionBox.height / 2 };
    store.pushHistory();
    const recordActive = store.autoKey && usePlayback.getState().playing;
    lastPointerRef.current = { p, shift: e.shiftKey };
    if (kind === 'scale' && handle) {
      interaction.current = {
        kind: 'scale',
        handle,
        center,
        startVec: { x: p.x - center.x, y: p.y - center.y },
        orig: { sx: primaryEv.transform.scaleX, sy: primaryEv.transform.scaleY },
        id: primaryEl.id,
        record: recordActive
          ? { properties: ['scaleX', 'scaleY'], elementIds: [primaryEl.id], moved: false }
          : undefined,
      };
    } else {
      interaction.current = {
        kind: 'rotate',
        center,
        startAngle: Math.atan2(p.y - center.y, p.x - center.x),
        orig: primaryEv.transform.rotation,
        id: primaryEl.id,
        record: recordActive
          ? { properties: ['rotation'], elementIds: [primaryEl.id], moved: false }
          : undefined,
      };
    }
    svgRef.current?.setPointerCapture(e.pointerId);
    if (recordActive) {
      setRecording(true);
      startRecordingSampler();
    }
  };

  const onNodePointerDown = (e: ReactPointerEvent<SVGElement>, nodeIndex: number) => {
    e.stopPropagation();
    if (e.button !== 0 || !nodeEl || !nodePath || !nodeInv) return;
    if (e.detail >= 2) return;
    const store = useEditor.getState();
    store.selectNode(nodeIndex);
    store.pushHistory();
    const p = toSvg(e.clientX, e.clientY);
    interaction.current = {
      kind: 'node',
      elId: nodeEl.id,
      nodeIndex,
      startLocal: applyMatrix(nodeInv, p.x, p.y),
      origPath: cloneEditable(nodePath),
      inv: nodeInv,
      elType: nodeEl.type,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onHandleDragPointerDown = (e: ReactPointerEvent<SVGElement>, nodeIndex: number, which: 'in' | 'out') => {
    e.stopPropagation();
    if (e.button !== 0 || !nodeEl || !nodePath || !nodeInv) return;
    e.preventDefault();
    const store = useEditor.getState();
    store.pushHistory();
    interaction.current = {
      kind: 'handle',
      elId: nodeEl.id,
      nodeIndex,
      which,
      origPath: cloneEditable(nodePath),
      inv: nodeInv,
      elType: nodeEl.type,
    };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = toSvg(e.clientX, e.clientY);
    lastPointerRef.current = { p, shift: e.shiftKey };
    if (tool === 'path' && penNodes.length) {
      setPenCursor(snapPoint(p));
    }
    const cur = interaction.current;
    if (!cur) return;
    const store = useEditor.getState();

    if (cur.kind === 'draw') {
      setDraft({ tool: cur.tool, start: cur.start, cur: snapPoint(p) });
    } else if (cur.kind === 'marquee') {
      setMarquee({ start: cur.start, cur: p });
    } else if (cur.kind === 'move' || cur.kind === 'scale' || cur.kind === 'rotate') {
      applyGestureTransform(cur, p, e.shiftKey);
    } else if (cur.kind === 'doodle') {
      const local = toDoodleLocal(cur.elementId, e.clientX, e.clientY);
      if (!Number.isFinite(local.x) || !Number.isFinite(local.y)) return;
      if (Math.hypot(local.x - cur.lastLocal.x, local.y - cur.lastLocal.y) < 0.75) return;
      cur.lastLocal = local;
      store.appendDoodlePoint(cur.elementId, cur.strokeId, local);
    } else if (cur.kind === 'motion-point') {
      let dx = p.x - cur.start.x;
      let dy = p.y - cur.start.y;
      if (store.snapToGrid) {
        dx = Math.round(dx / 10) * 10;
        dy = Math.round(dy / 10) * 10;
      }
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      if (dx !== 0 || dy !== 0) {
        if (!cur.pushed) {
          store.pushHistory();
          cur.pushed = true;
        }
        cur.moved = true;
        store.setMotionPathPoint(cur.elementId, cur.time, round3(cur.origTx + dx), round3(cur.origTy + dy), false);
      }
    } else if (cur.kind === 'node') {
      const el = store.doc.elements.find((x) => x.id === cur.elId);
      if (!el) return;
      const local = applyMatrix(cur.inv, p.x, p.y);
      const dx = local.x - cur.startLocal.x;
      const dy = local.y - cur.startLocal.y;
      const next: EditablePath = {
        ...cur.origPath,
        nodes: cur.origPath.nodes.map((nd, i) => (i === cur.nodeIndex ? shiftNode(nd, dx, dy) : nd)),
      };
      applyPath(el, next);
    } else if (cur.kind === 'handle') {
      const el = store.doc.elements.find((x) => x.id === cur.elId);
      if (!el) return;
      const local = applyMatrix(cur.inv, p.x, p.y);
      const next: EditablePath = {
        ...cur.origPath,
        nodes: cur.origPath.nodes.map((nd, i) => {
          if (i !== cur.nodeIndex) return nd;
          return { ...nd, [cur.which]: { x: round2(local.x), y: round2(local.y) } };
        }),
      };
      applyPath(el, next);
    } else if (cur.kind === 'pen') {
      const dx = p.x - cur.start.x;
      const dy = p.y - cur.start.y;
      if (!cur.moved && Math.hypot(dx, dy) > 4 / zoom) cur.moved = true;
      if (cur.moved) {
        const out = { x: round1(p.x), y: round1(p.y) };
        const inPt = { x: round1(2 * cur.start.x - p.x), y: round1(2 * cur.start.y - p.y) };
        setPenNodes((pts) => pts.map((nd, i) => (i === cur.nodeIndex ? { ...nd, in: inPt, out } : nd)));
      }
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    const cur = interaction.current;
    interaction.current = null;
    stopRecordingSampler();
    const p = toSvg(e.clientX, e.clientY);

    if (cur && (cur.kind === 'move' || cur.kind === 'scale' || cur.kind === 'rotate')) {
      const rec = cur.record;
      if (rec && rec.moved) {
        const store = useEditor.getState();
        let before = 0;
        let after = 0;
        for (const elId of rec.elementIds) {
          const res = store.tidyAfterRecording(elId, rec.properties, 'normal');
          before += res.before;
          after += res.after;
        }
        store.setToast({
          kind: 'success',
          text: `Gerakan terekam & dirapikan: ${before} → ${after} keyframe.`,
        });
      }
    }

    if (cur?.kind === 'draw') {
      const end = snapPoint(p);
      const dx = end.x - cur.start.x;
      const dy = end.y - cur.start.y;
      const small = Math.abs(dx) < 6 && Math.abs(dy) < 6;
      const store = useEditor.getState();
      if (cur.tool === 'rect') {
        const attrs = small
          ? { x: round1(cur.start.x - 60), y: round1(cur.start.y - 40), width: 120, height: 80, rx: 12, ry: 12 }
          : {
              x: round1(Math.min(cur.start.x, end.x)),
              y: round1(Math.min(cur.start.y, end.y)),
              width: round1(Math.abs(dx)),
              height: round1(Math.abs(dy)),
              rx: 0,
              ry: 0,
            };
        store.addElement('rect', cur.start.x, cur.start.y, attrs);
      } else if (cur.tool === 'circle') {
        const r = small ? 48 : Math.max(2, Math.hypot(dx, dy));
        store.addElement('circle', cur.start.x, cur.start.y, { cx: round1(cur.start.x), cy: round1(cur.start.y), r: round1(r) });
      } else if (cur.tool === 'ellipse') {
        const rx = small ? 68 : Math.max(2, Math.abs(dx));
        const ry = small ? 44 : Math.max(2, Math.abs(dy));
        store.addElement('ellipse', cur.start.x, cur.start.y, { cx: round1(cur.start.x), cy: round1(cur.start.y), rx: round1(rx), ry: round1(ry) });
      } else if (cur.tool === 'line') {
        if (small) store.addElement('line', cur.start.x, cur.start.y);
        else
          store.addElement('line', cur.start.x, cur.start.y, {
            x1: round1(cur.start.x),
            y1: round1(cur.start.y),
            x2: round1(end.x),
            y2: round1(end.y),
          });
      }
    } else if (cur?.kind === 'marquee') {
      const dx = p.x - cur.start.x;
      const dy = p.y - cur.start.y;
      const store = useEditor.getState();
      if (Math.abs(dx) > 3 / zoom && Math.abs(dy) > 3 / zoom) {
        const rect: BBox = { x: Math.min(cur.start.x, p.x), y: Math.min(cur.start.y, p.y), width: Math.abs(dx), height: Math.abs(dy) };
        const hit = evaluateDocument(store.doc, usePlayback.getState().time);
        const ids: string[] = [];
        for (const el of store.doc.elements) {
          if (!el.visible || el.locked) continue;
          const ev = hit.get(el.id);
          if (!ev) continue;
          const box = transformedBBox(baseBBox(el), ev.matrix);
          const intersects = !(box.x > rect.x + rect.width || box.x + box.width < rect.x || box.y > rect.y + rect.height || box.y + box.height < rect.y);
          if (intersects) ids.push(el.id);
        }
        store.select(cur.additive ? Array.from(new Set([...cur.baseSelection, ...ids])) : ids);
      } else if (!cur.additive) {
        store.select([]);
      }
    }
    setDraft(null);
    setMarquee(null);
    try {
      if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer capture may already be released */
    }
  };

  /* ---- Motion path overlay ---- */
  const motionPath = useMemo(() => {
    if (!showMotionPath || !primaryEl) return null;
    const translateTracks = doc.tracks.filter(
      (t) => t.elementId === primaryEl.id && t.enabled !== false && (t.property === 'tx' || t.property === 'ty'),
    );
    if (!translateTracks.length) return null;
    const bb = baseBBox(primaryEl);
    const cx = bb.x + bb.width / 2;
    const cy = bb.y + bb.height / 2;
    const points: (Pt & { time: number })[] = [];
    const samples = 72;
    for (let i = 0; i <= samples; i += 1) {
      const t = (doc.duration * i) / samples;
      const ev = evaluateElement(primaryEl, doc.tracks, t, doc.duration, doc.loop);
      const pt = applyMatrix(ev.matrix, cx, cy);
      points.push({ x: pt.x, y: pt.y, time: t });
    }
    const times = new Set<number>();
    for (const t of translateTracks) for (const k of t.keyframes) times.add(Math.round(k.time * 1000) / 1000);
    const markers = [...times].sort((a, b) => a - b).map((t) => {
      const ev = evaluateElement(primaryEl, doc.tracks, t, doc.duration, doc.loop);
      const pt = applyMatrix(ev.matrix, cx, cy);
      return { time: t, x: pt.x, y: pt.y, tx: ev.transform.tx, ty: ev.transform.ty };
    });
    return { points, markers };
  }, [showMotionPath, primaryEl, doc]);

  const selectedTrack = selectedTrackId ? doc.tracks.find((t) => t.id === selectedTrackId) : undefined;
  const selectedKf =
    selectedTrack && selectedKeyframeId
      ? selectedTrack.keyframes.find((k) => k.id === selectedKeyframeId)
      : undefined;
  const selectedPathTime =
    primaryEl &&
    selectedTrack &&
    selectedKf &&
    selectedTrack.elementId === primaryEl.id &&
    (selectedTrack.property === 'tx' || selectedTrack.property === 'ty')
      ? selectedKf.time
      : null;
  const motionPathInteractive = showMotionPath && tool === 'select' && !nodeEditId && !!motionPath;

  /** Selects the keyframe (tx preferred, else ty) at a motion-path marker time. */
  const selectMotionPathKey = (elementId: string, timeAtPoint: number) => {
    const store = useEditor.getState();
    for (const prop of ['tx', 'ty'] as const) {
      const tr = store.doc.tracks.find(
        (t) => t.elementId === elementId && t.property === prop && t.enabled !== false,
      );
      const kf = tr?.keyframes.find((k) => Math.abs(k.time - timeAtPoint) <= KEY_TIME_EPS);
      if (tr && kf) {
        store.selectKeyframe(tr.id, kf.id);
        return;
      }
    }
  };

  const onMotionMarkerPointerDown = (
    e: ReactPointerEvent<SVGElement>,
    marker: { time: number; tx: number; ty: number },
  ) => {
    if (e.button !== 0 || !motionPathInteractive || !primaryEl) return;
    e.stopPropagation();
    const p = toSvg(e.clientX, e.clientY);
    selectMotionPathKey(primaryEl.id, marker.time);
    interaction.current = {
      kind: 'motion-point',
      elementId: primaryEl.id,
      time: marker.time,
      start: p,
      origTx: marker.tx,
      origTy: marker.ty,
      pushed: false,
      moved: false,
    };
    lastPointerRef.current = { p, shift: e.shiftKey };
    svgRef.current?.setPointerCapture(e.pointerId);
  };

  /** Adds a motion-path point where the user double-clicks on the path line (empty canvas). */
  const onCanvasDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool === 'path') {
      e.preventDefault();
      finishPen(false);
      return;
    }
    if (!motionPathInteractive || !primaryEl || !motionPath) return;
    const target = e.target as Element | null;
    if (target && target.closest('[data-el-id]')) return;
    const p = toSvg(e.clientX, e.clientY);
    let bestTime: number | null = null;
    let bestDist = Infinity;
    for (const pt of motionPath.points) {
      const d = Math.hypot(pt.x - p.x, pt.y - p.y);
      if (d < bestDist) {
        bestDist = d;
        bestTime = pt.time;
      }
    }
    if (bestTime !== null && bestDist <= 10 / zoom) {
      e.preventDefault();
      useEditor.getState().addMotionPathPoint(primaryEl.id, bestTime);
    }
  };

  /* ---- Onion skin ghosts ---- */
  const ghosts = useMemo(() => {
    if (!showOnionSkin || playing || !primaryEl || !primaryEv) return [];
    const dur = Math.max(doc.duration, 1e-6);
    const offsets = [-0.3, -0.15, 0.15, 0.3];
    const out: { key: string; offset: number; ev: EvaluatedElement }[] = [];
    for (const off of offsets) {
      let t = time + off;
      if (doc.loop) t = ((t % dur) + dur) % dur;
      else if (t < 0 || t > dur) continue;
      const ev = evaluateElement(primaryEl, doc.tracks, t, dur, doc.loop);
      out.push({ key: `${off}`, offset: off, ev });
    }
    return out;
  }, [showOnionSkin, playing, primaryEl, primaryEv, time, doc]);

  /* ---- Overlay geometry ---- */
  const handleSize = 8 / zoom;
  const rotateOffset = 28 / zoom;
  const scaleHandlePoints: { handle: Corner; x: number; y: number }[] = selectionBox
    ? (Object.keys(CORNER_SIGNS) as Corner[]).map((handle) => {
        const [sx, sy] = CORNER_SIGNS[handle];
        return {
          handle,
          x: selectionBox.x + (sx < 0 ? 0 : selectionBox.width),
          y: selectionBox.y + (sy < 0 ? 0 : selectionBox.height),
        };
      })
    : [];
  const penPathD = penNodes.length >= 2 ? serializePathNodes({ nodes: penNodes, closed: false }) : '';
  const penDraftD =
    penNodes.length === 1
      ? `M ${penNodes[0].x} ${penNodes[0].y}${penCursor ? ` L ${penCursor.x} ${penCursor.y}` : ''}`
      : penPathD;

  return (
    <div className={`canvas-wrap tool-${tool}`}>
      <div className="canvas-scroll">
        <div className="canvas-stage" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
          <svg
            ref={svgRef}
            className="canvas-svg"
            viewBox={`0 0 ${doc.width} ${doc.height}`}
            preserveAspectRatio="xMidYMid meet"
            onPointerDown={onBackgroundPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={onCanvasDoubleClick}
          >
            <defs>
              <pattern id="grid20" width="20" height="20" patternUnits="userSpaceOnUse">
                <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
              </pattern>
              {(doc.gradients ?? []).map((g) =>
                g.type === 'radial' ? (
                  <radialGradient
                    key={g.id}
                    id={g.id}
                    gradientUnits={g.units === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox'}
                    cx={g.cx}
                    cy={g.cy}
                    r={g.r}
                  >
                    {[...g.stops]
                      .sort((a, b) => a.offset - b.offset)
                      .map((s) => (
                        <stop key={s.id} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
                      ))}
                  </radialGradient>
                ) : (
                  <linearGradient
                    key={g.id}
                    id={g.id}
                    gradientUnits={g.units === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox'}
                    x1={g.x1}
                    y1={g.y1}
                    x2={g.x2}
                    y2={g.y2}
                  >
                    {[...g.stops]
                      .sort((a, b) => a.offset - b.offset)
                      .map((s) => (
                        <stop key={s.id} offset={s.offset} stopColor={s.color} stopOpacity={s.opacity} />
                      ))}
                  </linearGradient>
                ),
              )}
              {(doc.clipPaths ?? []).map((cp) => (
                <clipPath key={cp.id} id={cp.id} clipPathUnits="userSpaceOnUse">
                  {cp.shapes.map((sh, i) => renderClipShape(sh, i))}
                </clipPath>
              ))}
            </defs>
            <rect x="0" y="0" width={doc.width} height={doc.height} fill={doc.background === 'transparent' ? 'transparent' : doc.background} />
            {showGrid && <rect x="0" y="0" width={doc.width} height={doc.height} fill="url(#grid20)" pointerEvents="none" />}

            {/* Onion skin ghosts (past = blue, future = orange) */}
            {ghosts.length > 0 && (
              <g pointerEvents="none" opacity={0.55}>
                {ghosts.map((g) => (
                  <SvgShape
                    key={g.key}
                    ev={{
                      ...g.ev,
                      fill: 'none',
                      stroke: g.offset < 0 ? '#5aa9ff' : '#ff9d5a',
                      strokeWidth: Math.max(1, 1.5 / zoom),
                      opacity: 1,
                      matrix: g.ev.matrix,
                    }}
                  />
                ))}
              </g>
            )}

            {doc.elements.map((el) => {
              if (!el.visible) return null;
              const ev = evaluated.get(el.id);
              if (!ev) return null;
              const imageHref =
                el.type === 'image'
                  ? (() => {
                      const asset = assetById(doc, el.assetId);
                      return asset ? dataUriOf(asset) : String(el.attrs.href ?? '');
                    })()
                  : undefined;
              const shape =
                el.type === 'doodle-brush' ? (
                  (() => {
                    const data = el.doodle ?? createDoodleBrushData();
                    return (
                      <DoodleBrushLayerView
                        key={el.id}
                        elId={el.id}
                        data={data}
                        transformAttr={ev.transformAttr}
                        opacity={ev.opacity}
                        blendMode={el.blendMode}
                        reveal={data.animation.enabled && (playing || doodleMode === 'animate')}
                        time={time}
                        duration={doc.duration}
                        loop={doc.loop}
                        selected={selection.includes(el.id)}
                        interactive={tool === 'select' || tool === 'edit'}
                        layerRef={(node) => {
                          if (node) doodleLayerRefs.current.set(el.id, node);
                          else doodleLayerRefs.current.delete(el.id);
                        }}
                        onPointerDown={
                          tool === 'select' || tool === 'edit'
                            ? (e) => onElementPointerDown(e, el.id)
                            : undefined
                        }
                      />
                    );
                  })()
                ) : (
                  <SvgShape
                    key={el.id}
                    ev={ev}
                    imageHref={imageHref}
                    onPointerDown={
                      tool === 'select' || tool === 'edit'
                        ? (e) => onElementPointerDown(e, el.id)
                        : undefined
                    }
                  />
                );
              const clips = el.clipPathIds ?? [];
              if (!clips.length) return shape;
              let node: React.ReactNode = shape;
              for (let i = clips.length - 1; i >= 0; i -= 1) {
                node = (
                  <g key={`clip-${i}`} clipPath={`url(#${clips[i]})`}>
                    {node}
                  </g>
                );
              }
              return <g key={el.id}>{node}</g>;
            })}

            {draft && <DraftPreview draft={draft} />}

            {/* Pen tool preview */}
            {tool === 'path' && penNodes.length > 0 && (
              <g pointerEvents="none">
                {penPathD && (
                  <path
                    d={penPathD}
                    fill="none"
                    stroke="#80ffd2"
                    strokeWidth={2 / zoom}
                    strokeDasharray={`${6 / zoom} ${5 / zoom}`}
                  />
                )}
                {penNodes.length === 1 && penDraftD && (
                  <path d={penDraftD} fill="none" stroke="#80ffd2" strokeWidth={2 / zoom} strokeDasharray={`${6 / zoom} ${5 / zoom}`} />
                )}
                {penNodes.length >= 2 && penCursor && penPathD && (
                  <line
                    x1={penNodes[penNodes.length - 1].x}
                    y1={penNodes[penNodes.length - 1].y}
                    x2={penCursor.x}
                    y2={penCursor.y}
                    stroke="rgba(128,255,210,0.55)"
                    strokeWidth={1.5 / zoom}
                    strokeDasharray={`${4 / zoom} ${4 / zoom}`}
                  />
                )}
                {penNodes.map((n, i) =>
                  n.in || n.out ? (
                    <g key={`h-${i}`}>
                      {n.in && (
                        <>
                          <line x1={n.x} y1={n.y} x2={n.in.x} y2={n.in.y} stroke="rgba(128,255,210,0.5)" strokeWidth={1 / zoom} />
                          <circle cx={n.in.x} cy={n.in.y} r={3.5 / zoom} fill="#0c0e10" stroke="#80ffd2" strokeWidth={1.2 / zoom} />
                        </>
                      )}
                      {n.out && (
                        <>
                          <line x1={n.x} y1={n.y} x2={n.out.x} y2={n.out.y} stroke="rgba(128,255,210,0.5)" strokeWidth={1 / zoom} />
                          <circle cx={n.out.x} cy={n.out.y} r={3.5 / zoom} fill="#0c0e10" stroke="#80ffd2" strokeWidth={1.2 / zoom} />
                        </>
                      )}
                    </g>
                  ) : null,
                )}
                {penNodes.map((n, i) => (
                  <circle
                    key={i}
                    cx={n.x}
                    cy={n.y}
                    r={(i === 0 ? 5 : 3.8) / zoom}
                    fill={i === 0 ? '#80ffd2' : '#0c0e10'}
                    stroke="#80ffd2"
                    strokeWidth={1.5 / zoom}
                  />
                ))}
              </g>
            )}

            {/* Motion path for selected element (interactive markers & path) */}
            {motionPath && (
              <g>
                <polyline
                  className="motion-path-line"
                  points={motionPath.points.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                  fill="none"
                  stroke="rgba(255, 176, 64, 0.55)"
                  strokeWidth={1.3 / zoom}
                  strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                  pointerEvents="none"
                />
                {motionPath.markers.map((m, i) => {
                  const selected =
                    selectedPathTime !== null && Math.abs(m.time - selectedPathTime) <= KEY_TIME_EPS;
                  const isFirst = i === 0;
                  return (
                    <g key={`${m.time}-${i}`}>
                      {selected && (
                        <circle
                          cx={m.x}
                          cy={m.y}
                          r={8.5 / zoom}
                          fill="none"
                          stroke="#ffb040"
                          strokeWidth={1.2 / zoom}
                          opacity={0.7}
                          pointerEvents="none"
                        />
                      )}
                      {motionPathInteractive && (
                        <circle
                          className="motion-marker-hit"
                          data-motion-time={m.time}
                          cx={m.x}
                          cy={m.y}
                          r={10 / zoom}
                          fill="transparent"
                          pointerEvents="all"
                          style={{ cursor: 'grab' }}
                          onPointerDown={(e) => onMotionMarkerPointerDown(e, m)}
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          <title>{`Titik path @ ${m.time.toFixed(2)}s — drag untuk menggeser (Shift = kunci sumbu)`}</title>
                        </circle>
                      )}
                      <circle
                        className={`motion-marker ${selected ? 'selected' : ''}`}
                        data-motion-time={m.time}
                        cx={m.x}
                        cy={m.y}
                        r={(selected ? 5.2 : isFirst ? 4.4 : 3.3) / zoom}
                        fill={selected || isFirst ? '#ffb040' : '#0c0e10'}
                        stroke={selected ? '#0c0e10' : '#ffb040'}
                        strokeWidth={(selected ? 1.8 : 1.4) / zoom}
                        pointerEvents="none"
                      />
                      {selected && (
                        <text
                          x={m.x + 9 / zoom}
                          y={m.y - 9 / zoom}
                          fontSize={10 / zoom}
                          fontWeight={600}
                          fill="#ffb040"
                          stroke="#0c0e10"
                          strokeWidth={2.5 / zoom}
                          paintOrder="stroke"
                          pointerEvents="none"
                        >
                          {m.time.toFixed(2)}s
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Selection outlines */}
            <g pointerEvents="none">
              {selection.map((id) => {
                const el = doc.elements.find((e) => e.id === id);
                const ev = evaluated.get(id);
                if (!el || !ev) return null;
                const box = transformedBBox(baseBBox(el), ev.matrix);
                const isPrimary = id === primaryId;
                return (
                  <rect
                    key={id}
                    x={box.x}
                    y={box.y}
                    width={box.width}
                    height={box.height}
                    fill="none"
                    stroke={isPrimary ? '#80ffd2' : 'rgba(128,255,210,0.55)'}
                    strokeWidth={(isPrimary ? 1.5 : 1) / zoom}
                    strokeDasharray={isPrimary ? undefined : `${4 / zoom} ${4 / zoom}`}
                  />
                );
              })}
            </g>

            {/* Node editing overlay (Edit tool or double-click in Select tool) */}
            {nodeEditId && nodeEl && nodePath && nodeEv && (tool === 'select' || tool === 'edit') && (
              <g>
                {nodePath.nodes.map((n, i) => {
                  const p = applyMatrix(nodeEv.matrix, n.x, n.y);
                  const isSelected = i === selectedNodeIndex;
                  const isPathEl = nodeEl.type === 'path';
                  return (
                    <g key={i}>
                      {isPathEl && isSelected && n.in && (
                        <g>
                          <ControlLine node={applyMatrix(nodeEv.matrix, n.x, n.y)} handle={applyMatrix(nodeEv.matrix, n.in.x, n.in.y)} zoom={zoom} />
                          <circle
                            data-node-handle="in"
                            data-node-index={i}
                            cx={applyMatrix(nodeEv.matrix, n.in.x, n.in.y).x}
                            cy={applyMatrix(nodeEv.matrix, n.in.x, n.in.y).y}
                            r={5 / zoom}
                            fill="#0c0e10"
                            stroke="#4fe6da"
                            strokeWidth={1.5 / zoom}
                            style={{ cursor: 'grab' }}
                            onPointerDown={(e) => onHandleDragPointerDown(e, i, 'in')}
                          />
                        </g>
                      )}
                      {isPathEl && isSelected && n.out && (
                        <g>
                          <ControlLine node={applyMatrix(nodeEv.matrix, n.x, n.y)} handle={applyMatrix(nodeEv.matrix, n.out.x, n.out.y)} zoom={zoom} />
                          <circle
                            data-node-handle="out"
                            data-node-index={i}
                            cx={applyMatrix(nodeEv.matrix, n.out.x, n.out.y).x}
                            cy={applyMatrix(nodeEv.matrix, n.out.x, n.out.y).y}
                            r={5 / zoom}
                            fill="#0c0e10"
                            stroke="#4fe6da"
                            strokeWidth={1.5 / zoom}
                            style={{ cursor: 'grab' }}
                            onPointerDown={(e) => onHandleDragPointerDown(e, i, 'out')}
                          />
                        </g>
                      )}
                      <circle
                        data-node-index={i}
                        data-node-selected={isSelected ? 'true' : undefined}
                        cx={p.x}
                        cy={p.y}
                        r={(isSelected ? 6 : 4.8) / zoom}
                        fill={isSelected ? '#80ffd2' : '#0c0e10'}
                        stroke={isSelected ? '#ffffff' : '#80ffd2'}
                        strokeWidth={1.5 / zoom}
                        style={{ cursor: 'move' }}
                        onPointerDown={(e) => onNodePointerDown(e, i)}
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* Transform handles for single selection */}
            {primaryEl && selectionBox && !primaryEl.locked && !nodeEditId && tool !== 'edit' && (
              <g>
                {scaleHandlePoints.map((pt) => (
                  <rect
                    key={pt.handle}
                    x={pt.x - handleSize}
                    y={pt.y - handleSize}
                    width={handleSize * 2}
                    height={handleSize * 2}
                    fill="#0c0e10"
                    stroke="#80ffd2"
                    strokeWidth={1.5 / zoom}
                    style={{ cursor: pt.handle === 'nw' || pt.handle === 'se' ? 'nwse-resize' : 'nesw-resize' }}
                    onPointerDown={(e) => onHandlePointerDown(e, 'scale', pt.handle)}
                  />
                ))}
                <line
                  x1={selectionBox.x + selectionBox.width / 2}
                  y1={selectionBox.y}
                  x2={selectionBox.x + selectionBox.width / 2}
                  y2={selectionBox.y - rotateOffset}
                  stroke="#80ffd2"
                  strokeWidth={1.5 / zoom}
                />
                <circle
                  cx={selectionBox.x + selectionBox.width / 2}
                  cy={selectionBox.y - rotateOffset}
                  r={handleSize}
                  fill="#0c0e10"
                  stroke="#80ffd2"
                  strokeWidth={1.5 / zoom}
                  style={{ cursor: 'grab' }}
                  onPointerDown={(e) => onHandlePointerDown(e, 'rotate')}
                />
              </g>
            )}

            {/* Marquee selection rectangle */}
            {marquee && (
              <rect
                pointerEvents="none"
                x={Math.min(marquee.start.x, marquee.cur.x)}
                y={Math.min(marquee.start.y, marquee.cur.y)}
                width={Math.abs(marquee.cur.x - marquee.start.x)}
                height={Math.abs(marquee.cur.y - marquee.start.y)}
                fill="rgba(128,255,210,0.08)"
                stroke="#80ffd2"
                strokeWidth={1 / zoom}
                strokeDasharray={`${4 / zoom} ${3 / zoom}`}
              />
            )}
          </svg>
        </div>
      </div>
      {activeDoodleEl && activeDoodleData && (
        <DoodleToolbar
          mode={doodleMode}
          onModeChange={(mode) => useEditor.getState().setDoodleMode(mode)}
          data={activeDoodleData}
          strokeCount={activeDoodleData.strokes.length}
          locked={activeDoodleEl.locked}
          onBeginChange={() => useEditor.getState().pushHistory()}
          onDefaultsChange={(patch) =>
            useEditor.getState().setDoodleDefaults(activeDoodleEl.id, patch, false)
          }
          onAnimationChange={(patch) =>
            useEditor.getState().setDoodleAnimation(activeDoodleEl.id, patch, false)
          }
          onUndoStroke={() => useEditor.getState().removeLastDoodleStroke(activeDoodleEl.id)}
          onClear={() => useEditor.getState().clearDoodleLayer(activeDoodleEl.id)}
          onApplyTemplate={(template, includeAnimation) =>
            useEditor.getState().applyBrushTemplate(activeDoodleEl.id, template, includeAnimation)
          }
        />
      )}
      <div className="canvas-status">
        <span>
          {doc.width} × {doc.height}
        </span>
        <span>{doc.elements.length} elemen</span>
        {autoKey && <span className="auto-key-badge">● Auto-key</span>}
        {recording && <span className="rec-badge">● REC gesture</span>}
        <span className="spacer" />
        <button className="mini-btn" onClick={() => useEditor.getState().setZoom(zoom - 0.1)} title="Zoom out">
          −
        </button>
        <span className="zoom-label">{Math.round(zoom * 100)}%</span>
        <button className="mini-btn" onClick={() => useEditor.getState().setZoom(zoom + 0.1)} title="Zoom in">
          +
        </button>
        <button className="mini-btn" onClick={() => useEditor.getState().setZoom(1)} title="Reset zoom">
          Fit
        </button>
        <button className={`mini-btn ${showGrid ? 'active' : ''}`} onClick={() => useEditor.getState().toggleGrid()} title="Toggle grid">
          Grid
        </button>
        <button className={`mini-btn ${snapToGrid ? 'active' : ''}`} onClick={() => useEditor.getState().toggleSnap()} title="Snap to 10px grid">
          Snap
        </button>
        <button
          className={`mini-btn ${showMotionPath ? 'active' : ''}`}
          onClick={() => useEditor.getState().toggleMotionPath()}
          title="Show motion path of selected element"
        >
          Path
        </button>
        <button
          className={`mini-btn ${showOnionSkin ? 'active' : ''}`}
          onClick={() => useEditor.getState().toggleOnionSkin()}
          title="Show onion skin ghosts around playhead"
        >
          Onion
        </button>
      </div>
    </div>
  );
}

function renderClipShape(sh: ClipShape, index: number): React.ReactNode {
  const props: Record<string, unknown> = {
    key: index,
    ...sh.attrs,
    transform: sh.matrix ? matrixAttr(tupleToMatrix(sh.matrix)) : undefined,
  };
  if (props['fill-rule'] !== undefined) {
    props.fillRule = props['fill-rule'];
    delete props['fill-rule'];
  }
  if (props['clip-rule'] !== undefined) {
    props.clipRule = props['clip-rule'];
    delete props['clip-rule'];
  }
  return h(sh.tag, props);
}

function ControlLine({ node, handle, zoom }: { node: Pt; handle: Pt; zoom: number }) {
  return <line x1={node.x} y1={node.y} x2={handle.x} y2={handle.y} stroke="rgba(79,230,218,0.7)" strokeWidth={1.2 / zoom} pointerEvents="none" />;
}

function DraftPreview({ draft }: { draft: { tool: DrawTool; start: Pt; cur: Pt } }) {
  const { start, cur, tool } = draft;
  const common = { fill: 'rgba(128,255,210,0.12)', stroke: '#80ffd2', strokeWidth: 1.5, strokeDasharray: '6 4', pointerEvents: 'none' as const };
  if (tool === 'rect') {
    return <rect x={Math.min(start.x, cur.x)} y={Math.min(start.y, cur.y)} width={Math.abs(cur.x - start.x)} height={Math.abs(cur.y - start.y)} {...common} />;
  }
  if (tool === 'circle') {
    return <circle cx={start.x} cy={start.y} r={Math.hypot(cur.x - start.x, cur.y - start.y)} {...common} />;
  }
  if (tool === 'ellipse') {
    return <ellipse cx={start.x} cy={start.y} rx={Math.abs(cur.x - start.x)} ry={Math.abs(cur.y - start.y)} {...common} />;
  }
  return <line x1={start.x} y1={start.y} x2={cur.x} y2={cur.y} {...common} />;
}

function cloneEditable(path: EditablePath): EditablePath {
  return {
    closed: path.closed,
    nodes: path.nodes.map((n) => ({
      x: n.x,
      y: n.y,
      in: n.in ? { ...n.in } : undefined,
      out: n.out ? { ...n.out } : undefined,
    })),
  };
}

function shiftNode(node: PathNode, dx: number, dy: number): PathNode {
  return {
    ...node,
    x: node.x + dx,
    y: node.y + dy,
    in: node.in ? { x: node.in.x + dx, y: node.in.y + dy } : undefined,
    out: node.out ? { x: node.out.x + dx, y: node.out.y + dy } : undefined,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
