import { formatNumber, parseNumberList } from '../geometry/geometry';
import type { ShapeElement } from '../model/types';

export interface Pt {
  x: number;
  y: number;
}

export interface PathNode {
  x: number;
  y: number;
  /** Incoming cubic control handle (absolute coordinates). */
  in?: Pt;
  /** Outgoing cubic control handle (absolute coordinates). */
  out?: Pt;
}

export interface EditablePath {
  nodes: PathNode[];
  closed: boolean;
}

export const KAPPA = 0.5522847498307936;

const ARG_COUNTS: Record<string, number> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};

type Token = { cmd: string } | { num: number };

function tokenize(d: string): Token[] | null {
  const out: Token[] = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    if (m[1]) out.push({ cmd: m[1] });
    else {
      const n = Number(m[2]);
      if (!Number.isFinite(n)) return null;
      out.push({ num: n });
    }
  }
  return out.length ? out : null;
}

/**
 * Parses SVG path data into an editable node list. Supports a single subpath made
 * of M/L/H/V/C/S/Q/T/Z (absolute and relative). Arcs or multiple subpaths return null.
 */
export function parseEditablePath(d: string): EditablePath | null {
  const tokens = tokenize(d.trim());
  if (!tokens) return null;
  const nodes: PathNode[] = [];
  let closed = false;
  let started = false;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCubicCtrl2: Pt | null = null;
  let lastQuadCtrl: Pt | null = null;
  let i = 0;
  const pushNode = (x: number, y: number, inHandle?: Pt): void => {
    if (nodes.length && Math.hypot(x - nodes[0].x, y - nodes[0].y) < 1e-6) {
      // Explicit closing segment back to the first node (e.g. circle conversion).
      closed = true;
      if (inHandle) nodes[0].in = inHandle;
      return;
    }
    const node: PathNode = { x, y };
    if (inHandle) node.in = inHandle;
    nodes.push(node);
  };

  while (i < tokens.length) {
    const tok = tokens[i];
    if (!('cmd' in tok)) return null;
    const cmd = tok.cmd;
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    const argc = ARG_COUNTS[upper];
    i += 1;
    if (upper === 'Z') {
      if (started) closed = true;
      cx = sx;
      cy = sy;
      lastCubicCtrl2 = null;
      lastQuadCtrl = null;
      continue;
    }
    // Repeating implicit commands share the argument groups of the previous command.
    let firstGroup = true;
    while (firstGroup || (i < tokens.length && !('cmd' in tokens[i]))) {
      firstGroup = false;
      const nums: number[] = [];
      for (let k = 0; k < argc; k += 1) {
        const t = tokens[i];
        if (!t || !('num' in t)) return null;
        nums.push(t.num);
        i += 1;
      }
      if (upper === 'M') {
        if (started) return null; // multiple subpaths are not editable here
        const x = rel ? cx + nums[0] : nums[0];
        const y = rel ? cy + nums[1] : nums[1];
        nodes.push({ x, y });
        cx = sx = x;
        cy = sy = y;
        started = true;
        // Subsequent coordinate pairs are implicit L commands.
        while (i < tokens.length && !('cmd' in tokens[i])) {
          const lx = tokens[i] as { num: number };
          const ly = tokens[i + 1] as { num: number } | undefined;
          if (!ly || !('num' in ly)) return null;
          i += 2;
          cx = rel ? cx + lx.num : lx.num;
          cy = rel ? cy + ly.num : ly.num;
          pushNode(cx, cy);
        }
        lastCubicCtrl2 = null;
        lastQuadCtrl = null;
      } else if (upper === 'L') {
        if (!started) return null;
        cx = rel ? cx + nums[0] : nums[0];
        cy = rel ? cy + nums[1] : nums[1];
        pushNode(cx, cy);
        lastCubicCtrl2 = null;
        lastQuadCtrl = null;
      } else if (upper === 'H') {
        if (!started) return null;
        cx = rel ? cx + nums[0] : nums[0];
        pushNode(cx, cy);
        lastCubicCtrl2 = null;
        lastQuadCtrl = null;
      } else if (upper === 'V') {
        if (!started) return null;
        cy = rel ? cy + nums[0] : nums[0];
        pushNode(cx, cy);
        lastCubicCtrl2 = null;
        lastQuadCtrl = null;
      } else if (upper === 'C') {
        if (!started) return null;
        const c1 = { x: rel ? cx + nums[0] : nums[0], y: rel ? cy + nums[1] : nums[1] };
        const c2 = { x: rel ? cx + nums[2] : nums[2], y: rel ? cy + nums[3] : nums[3] };
        const end = { x: rel ? cx + nums[4] : nums[4], y: rel ? cy + nums[5] : nums[5] };
        const prev = nodes[nodes.length - 1];
        if (!prev) return null;
        prev.out = c1;
        pushNode(end.x, end.y, c2);
        cx = end.x;
        cy = end.y;
        lastCubicCtrl2 = c2;
        lastQuadCtrl = null;
      } else if (upper === 'S') {
        if (!started) return null;
        const c1 = lastCubicCtrl2
          ? { x: 2 * cx - lastCubicCtrl2.x, y: 2 * cy - lastCubicCtrl2.y }
          : { x: cx, y: cy };
        const c2 = { x: rel ? cx + nums[0] : nums[0], y: rel ? cy + nums[1] : nums[1] };
        const end = { x: rel ? cx + nums[2] : nums[2], y: rel ? cy + nums[3] : nums[3] };
        const prev = nodes[nodes.length - 1];
        if (!prev) return null;
        prev.out = c1;
        pushNode(end.x, end.y, c2);
        cx = end.x;
        cy = end.y;
        lastCubicCtrl2 = c2;
        lastQuadCtrl = null;
      } else if (upper === 'Q' || upper === 'T') {
        if (!started) return null;
        let qctrl: Pt;
        let end: Pt;
        if (upper === 'Q') {
          qctrl = { x: rel ? cx + nums[0] : nums[0], y: rel ? cy + nums[1] : nums[1] };
          end = { x: rel ? cx + nums[2] : nums[2], y: rel ? cy + nums[3] : nums[3] };
        } else {
          qctrl = lastQuadCtrl ? { x: 2 * cx - lastQuadCtrl.x, y: 2 * cy - lastQuadCtrl.y } : { x: cx, y: cy };
          end = { x: rel ? cx + nums[0] : nums[0], y: rel ? cy + nums[1] : nums[1] };
        }
        const c1 = { x: cx + (2 / 3) * (qctrl.x - cx), y: cy + (2 / 3) * (qctrl.y - cy) };
        const c2 = { x: end.x + (2 / 3) * (qctrl.x - end.x), y: end.y + (2 / 3) * (qctrl.y - end.y) };
        const prev = nodes[nodes.length - 1];
        if (!prev) return null;
        prev.out = c1;
        pushNode(end.x, end.y, c2);
        cx = end.x;
        cy = end.y;
        lastQuadCtrl = qctrl;
        lastCubicCtrl2 = null;
      } else if (upper === 'A') {
        return null; // elliptical arcs are not editable with this node model
      }
      if (upper !== 'M') {
        // For implicit repeats in C/S/Q/T the next group's args follow immediately.
      }
    }
  }

  if (!nodes.length) return null;
  if (!closed) {
    // Handles on the open ends are not meaningful.
    delete nodes[nodes.length - 1].out;
    delete nodes[0].in;
  }
  return { nodes, closed };
}

export function serializePathNodes(path: EditablePath): string {
  const { nodes, closed } = path;
  if (!nodes.length) return '';
  const parts: string[] = [`M ${formatNumber(nodes[0].x)} ${formatNumber(nodes[0].y)}`];
  const count = closed ? nodes.length : nodes.length - 1;
  for (let i = 0; i < count; i += 1) {
    const a = nodes[i];
    const b = nodes[(i + 1) % nodes.length];
    if (a.out && b.in) {
      parts.push(
        `C ${formatNumber(a.out.x)} ${formatNumber(a.out.y)} ${formatNumber(b.in.x)} ${formatNumber(b.in.y)} ${formatNumber(b.x)} ${formatNumber(b.y)}`,
      );
    } else {
      parts.push(`L ${formatNumber(b.x)} ${formatNumber(b.y)}`);
    }
  }
  if (closed) parts.push('Z');
  return parts.join(' ');
}

export function parsePointsNodes(points: string, closed: boolean): EditablePath {
  const nums = parseNumberList(points);
  const nodes: PathNode[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) nodes.push({ x: nums[i], y: nums[i + 1] });
  return { nodes, closed };
}

export function serializePointsNodes(path: EditablePath): string {
  return path.nodes.map((n) => `${formatNumber(n.x)},${formatNumber(n.y)}`).join(' ');
}

/** Loads editable nodes for path/polyline/polygon elements; null when unsupported. */
export function pathsFromElement(el: ShapeElement): EditablePath | null {
  if (el.type === 'path') return parseEditablePath(String(el.attrs.d ?? ''));
  if (el.type === 'polyline') return parsePointsNodes(String(el.attrs.points ?? ''), false);
  if (el.type === 'polygon') return parsePointsNodes(String(el.attrs.points ?? ''), true);
  return null;
}

export function attrFromPath(type: ShapeElement['type'], path: EditablePath): Record<string, string> {
  if (type === 'path') return { d: serializePathNodes(path) };
  return { points: serializePointsNodes(path) };
}

export function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function cubicPoint(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

export function segmentControlPoints(path: EditablePath, segIndex: number): { p0: Pt; p3: Pt; p1?: Pt; p2?: Pt } {
  const a = path.nodes[segIndex];
  const b = path.nodes[(segIndex + 1) % path.nodes.length];
  if (a.out && b.in) return { p0: a, p3: b, p1: a.out, p2: b.in };
  return { p0: a, p3: b };
}

/** Splits segment segIndex at parameter t (0..1), inserting a new node that keeps the shape. */
export function insertNodeAt(path: EditablePath, segIndex: number, t: number): EditablePath {
  const nodes: PathNode[] = path.nodes.map((n) => ({ ...n, in: n.in ? { ...n.in } : undefined, out: n.out ? { ...n.out } : undefined }));
  const count = path.closed ? nodes.length : nodes.length - 1;
  if (segIndex < 0 || segIndex >= count) return path;
  const a = nodes[segIndex];
  const b = nodes[(segIndex + 1) % nodes.length];
  const tt = Math.min(0.9999, Math.max(0.0001, t));
  if (a.out && b.in) {
    const q0 = lerp(a, a.out, tt);
    const q1 = lerp(a.out, b.in, tt);
    const q2 = lerp(b.in, b, tt);
    const r0 = lerp(q0, q1, tt);
    const r1 = lerp(q1, q2, tt);
    const s = lerp(r0, r1, tt);
    a.out = q0;
    b.in = q2;
    const node: PathNode = { x: s.x, y: s.y, in: r0, out: r1 };
    nodes.splice(segIndex + 1, 0, node);
  } else {
    const m = lerp(a, b, tt);
    a.out = undefined;
    b.in = undefined;
    nodes.splice(segIndex + 1, 0, { x: m.x, y: m.y });
  }
  return { nodes, closed: path.closed };
}

export function deleteNodeAt(path: EditablePath, index: number): EditablePath {
  const minNodes = path.closed ? 3 : 2;
  if (index < 0 || index >= path.nodes.length || path.nodes.length <= minNodes) return path;
  const nodes = path.nodes.map((n) => ({ ...n, in: n.in ? { ...n.in } : undefined, out: n.out ? { ...n.out } : undefined }));
  const prev = nodes[(index - 1 + nodes.length) % nodes.length];
  const nextIndex = (index + 1) % nodes.length;
  nodes.splice(index, 1);
  // Reconnect with a straight segment to keep the edit predictable.
  if (path.closed || index > 0) prev.out = undefined;
  if (path.closed || nextIndex < nodes.length) nodes[Math.min(nextIndex, nodes.length - 1)].in = undefined;
  return { nodes, closed: path.closed };
}

/** Converts a node to a smooth point with collinear handles. */
export function smoothNodeAt(path: EditablePath, index: number): EditablePath {
  const n = path.nodes.length;
  if (index < 0 || index >= n) return path;
  const isClosed = path.closed;
  const hasPrev = isClosed || index > 0;
  const hasNext = isClosed || index < n - 1;
  if (!hasPrev || !hasNext) return path;
  const nodes = path.nodes.map((nd) => ({ ...nd, in: nd.in ? { ...nd.in } : undefined, out: nd.out ? { ...nd.out } : undefined }));
  const cur = nodes[index];
  const prev = nodes[(index - 1 + n) % n];
  const next = nodes[(index + 1) % n];
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const lenIn = Math.max(8, Math.hypot(cur.x - prev.x, cur.y - prev.y) / 3);
  const lenOut = Math.max(8, Math.hypot(next.x - cur.x, next.y - cur.y) / 3);
  cur.in = { x: cur.x - ux * lenIn, y: cur.y - uy * lenIn };
  cur.out = { x: cur.x + ux * lenOut, y: cur.y + uy * lenOut };
  return { ...path, nodes };
}

export function cornerNodeAt(path: EditablePath, index: number): EditablePath {
  const nodes = path.nodes.map((nd) => ({ ...nd }));
  if (index < 0 || index >= nodes.length) return path;
  delete nodes[index].in;
  delete nodes[index].out;
  return { ...path, nodes };
}

export interface ClosestSegmentHit {
  segIndex: number;
  t: number;
  point: Pt;
  dist: number;
}

export function closestPointOnPath(path: EditablePath, target: Pt): ClosestSegmentHit | null {
  const n = path.nodes.length;
  if (n < 2) return null;
  const segCount = path.closed ? n : n - 1;
  let best: ClosestSegmentHit | null = null;
  const d2 = (p: Pt) => (p.x - target.x) ** 2 + (p.y - target.y) ** 2;
  for (let s = 0; s < segCount; s += 1) {
    const cp = segmentControlPoints(path, s);
    if (cp.p1 && cp.p2) {
      let localBest = { t: 0, dist: Infinity };
      const samples = 32;
      for (let i = 0; i <= samples; i += 1) {
        const t = i / samples;
        const p = cubicPoint(cp.p0, cp.p1, cp.p2, cp.p3, t);
        const dist = d2(p);
        if (dist < localBest.dist) localBest = { t, dist };
      }
      // refine around the best sample
      let lo = Math.max(0, localBest.t - 1 / samples);
      let hi = Math.min(1, localBest.t + 1 / samples);
      for (let i = 0; i < 14; i += 1) {
        const m1 = lo + (hi - lo) / 3;
        const m2 = hi - (hi - lo) / 3;
        const p1 = cubicPoint(cp.p0, cp.p1, cp.p2, cp.p3, m1);
        const p2 = cubicPoint(cp.p0, cp.p1, cp.p2, cp.p3, m2);
        if (d2(p1) < d2(p2)) hi = m2;
        else lo = m1;
      }
      const t = (lo + hi) / 2;
      const p = cubicPoint(cp.p0, cp.p1, cp.p2, cp.p3, t);
      const dist = d2(p);
      if (!best || dist < best.dist) best = { segIndex: s, t, point: p, dist };
    } else {
      const dx = cp.p3.x - cp.p0.x;
      const dy = cp.p3.y - cp.p0.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((target.x - cp.p0.x) * dx + (target.y - cp.p0.y) * dy) / len2 : 0;
      t = Math.min(1, Math.max(0, t));
      const p = lerp(cp.p0, cp.p3, t);
      const dist = d2(p);
      if (!best || dist < best.dist) best = { segIndex: s, t, point: p, dist };
    }
  }
  return best ? { ...best, dist: Math.sqrt(best.dist) } : null;
}

/** Converts basic shapes into an equivalent path `d` string. */
export function shapeToPathData(el: ShapeElement): string | null {
  const a = el.attrs;
  const num = (k: string, fallback = 0) => {
    const v = Number(a[k]);
    return Number.isFinite(v) ? v : fallback;
  };
  const f = (n: number) => formatNumber(n);
  switch (el.type) {
    case 'path':
      return String(a.d ?? '');
    case 'line':
      return `M ${f(num('x1'))} ${f(num('y1'))} L ${f(num('x2'))} ${f(num('y2'))}`;
    case 'polyline':
    case 'polygon': {
      const nums = parseNumberList(String(a.points ?? ''));
      if (nums.length < 4) return null;
      const pts: string[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push(`${f(nums[i])} ${f(nums[i + 1])}`);
      return `M ${pts[0]} ${pts.slice(1).map((p) => `L ${p}`).join(' ')}${el.type === 'polygon' ? ' Z' : ''}`;
    }
    case 'circle': {
      const cx = num('cx');
      const cy = num('cy');
      const r = Math.abs(num('r'));
      const k = r * KAPPA;
      return [
        `M ${f(cx + r)} ${f(cy)}`,
        `C ${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)}`,
        `C ${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)}`,
        `C ${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)}`,
        `C ${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)}`,
        'Z',
      ].join(' ');
    }
    case 'ellipse': {
      const cx = num('cx');
      const cy = num('cy');
      const rx = Math.abs(num('rx'));
      const ry = Math.abs(num('ry'));
      const kx = rx * KAPPA;
      const ky = ry * KAPPA;
      return [
        `M ${f(cx + rx)} ${f(cy)}`,
        `C ${f(cx + rx)} ${f(cy + ky)} ${f(cx + kx)} ${f(cy + ry)} ${f(cx)} ${f(cy + ry)}`,
        `C ${f(cx - kx)} ${f(cy + ry)} ${f(cx - rx)} ${f(cy + ky)} ${f(cx - rx)} ${f(cy)}`,
        `C ${f(cx - rx)} ${f(cy - ky)} ${f(cx - kx)} ${f(cy - ry)} ${f(cx)} ${f(cy - ry)}`,
        `C ${f(cx + kx)} ${f(cy - ry)} ${f(cx + rx)} ${f(cy - ky)} ${f(cx + rx)} ${f(cy)}`,
        'Z',
      ].join(' ');
    }
    case 'rect': {
      const x = num('x');
      const y = num('y');
      const w = Math.max(0, num('width'));
      const h = Math.max(0, num('height'));
      const rxRaw = a.rx !== undefined ? num('rx') : 0;
      const ryRaw = a.ry !== undefined ? num('ry') : rxRaw;
      const rx = Math.min(Math.abs(rxRaw), w / 2);
      const ry = Math.min(Math.abs(ryRaw), h / 2);
      if (rx < 0.001 || ry < 0.001) {
        return `M ${f(x)} ${f(y)} L ${f(x + w)} ${f(y)} L ${f(x + w)} ${f(y + h)} L ${f(x)} ${f(y + h)} Z`;
      }
      const kx = rx * (1 - KAPPA);
      const ky = ry * (1 - KAPPA);
      return [
        `M ${f(x + rx)} ${f(y)}`,
        `L ${f(x + w - rx)} ${f(y)}`,
        `C ${f(x + w - kx)} ${f(y)} ${f(x + w)} ${f(y + ky)} ${f(x + w)} ${f(y + ry)}`,
        `L ${f(x + w)} ${f(y + h - ry)}`,
        `C ${f(x + w)} ${f(y + h - ky)} ${f(x + w - kx)} ${f(y + h)} ${f(x + w - rx)} ${f(y + h)}`,
        `L ${f(x + rx)} ${f(y + h)}`,
        `C ${f(x + kx)} ${f(y + h)} ${f(x)} ${f(y + h - ky)} ${f(x)} ${f(y + h - ry)}`,
        `L ${f(x)} ${f(y + ry)}`,
        `C ${f(x)} ${f(y + ky)} ${f(x + kx)} ${f(y)} ${f(x + rx)} ${f(y)}`,
        'Z',
      ].join(' ');
    }
    default:
      return null;
  }
}
