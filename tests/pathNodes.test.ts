import { describe, expect, it } from 'vitest';
import {
  closestPointOnPath,
  cornerNodeAt,
  deleteNodeAt,
  insertNodeAt,
  parseEditablePath,
  parsePointsNodes,
  pathsFromElement,
  serializePathNodes,
  serializePointsNodes,
  shapeToPathData,
  smoothNodeAt,
  cubicPoint,
  type EditablePath,
} from '../src/vector/pathNodes';
import { createElement } from '../src/model/document';

describe('parseEditablePath / serializePathNodes', () => {
  it('round-trips a polyline with absolute and relative commands', () => {
    const path = parseEditablePath('M 10 10 L 50 10 l 0 30 H 10 v -10 Z')!;
    expect(path.closed).toBe(true);
    expect(path.nodes.map((n) => [n.x, n.y])).toEqual([
      [10, 10],
      [50, 10],
      [50, 40],
      [10, 40],
      [10, 30],
    ]);
    const out = serializePathNodes(path);
    const again = parseEditablePath(out)!;
    expect(again.nodes.map((n) => [n.x, n.y])).toEqual(path.nodes.map((n) => [n.x, n.y]));
    expect(again.closed).toBe(true);
  });

  it('parses cubic curves and smooth S commands', () => {
    const path = parseEditablePath('M 0 0 C 10 0 20 10 20 20 S 30 40 40 20')!;
    expect(path.nodes).toHaveLength(3);
    expect(path.nodes[0].out).toEqual({ x: 10, y: 0 });
    expect(path.nodes[1].in).toEqual({ x: 20, y: 10 });
    expect(path.nodes[1].out).toEqual({ x: 20, y: 30 }); // reflection of previous control
    expect(path.nodes[2].in).toEqual({ x: 30, y: 40 });
    expect(path.nodes[2].x).toBe(40);
    const text = serializePathNodes(path);
    expect(text).toContain('C 10 0 20 10 20 20');
    expect(text).toContain('C 20 30 30 40 40 20');
  });

  it('converts quadratic Q/T segments to cubic handles', () => {
    const path = parseEditablePath('M 0 0 Q 10 20 20 0 T 40 0')!;
    expect(path.nodes).toHaveLength(3);
    // c1 = p0 + 2/3*(ctrl-p0)
    expect(path.nodes[0].out!.x).toBeCloseTo(20 / 3);
    expect(path.nodes[0].out!.y).toBeCloseTo(40 / 3);
    expect(path.nodes[1].out!.y).toBeCloseTo(-40 / 3);
  });

  it('rejects arcs and multiple subpaths', () => {
    expect(parseEditablePath('M 0 0 A 10 10 0 0 1 20 20')).toBeNull();
    expect(parseEditablePath('M 0 0 L 10 0 M 20 0 L 30 0')).toBeNull();
    expect(parseEditablePath('L 10 10')).toBeNull();
  });

  it('strips dangling handles on open path ends', () => {
    const path = parseEditablePath('M 0 0 C 10 0 20 10 20 20')!;
    expect(path.nodes[path.nodes.length - 1].out).toBeUndefined();
    expect(path.nodes[0].in).toBeUndefined();
  });
});

describe('node editing operations', () => {
  const base: EditablePath = {
    closed: false,
    nodes: [
      { x: 0, y: 0, out: { x: 0, y: 100 } },
      { x: 100, y: 100, in: { x: 100, y: 0 } },
    ],
  };

  it('inserts a node on a cubic segment without changing the curve shape', () => {
    const next = insertNodeAt(base, 0, 0.5);
    expect(next.nodes).toHaveLength(3);
    const mid = next.nodes[1];
    const origMid = cubicPoint({ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 0 }, { x: 100, y: 100 }, 0.5);
    expect(mid.x).toBeCloseTo(origMid.x, 6);
    expect(mid.y).toBeCloseTo(origMid.y, 6);
    // Left half still ends at the new node, right half starts there.
    expect(next.nodes[0].out).toBeDefined();
    expect(mid.in).toBeDefined();
    expect(mid.out).toBeDefined();
    expect(next.nodes[2].in).toBeDefined();
    // Serialized shape starts and ends at the same anchors.
    const reparsed = parseEditablePath(serializePathNodes(next))!;
    expect(reparsed.nodes).toHaveLength(3);
    expect(reparsed.nodes[2].x).toBe(100);
  });

  it('inserts a midpoint on a straight segment', () => {
    const line: EditablePath = { closed: false, nodes: [{ x: 0, y: 0 }, { x: 20, y: 10 }] };
    const next = insertNodeAt(line, 0, 0.25);
    expect(next.nodes[1]).toEqual({ x: 5, y: 2.5 });
  });

  it('deletes a node but keeps the minimum node count', () => {
    const tri: EditablePath = { closed: true, nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 10 }] };
    expect(deleteNodeAt(tri, 1)).toBe(tri); // closed path needs 3 nodes
    const open: EditablePath = { closed: false, nodes: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }] };
    const next = deleteNodeAt(open, 1);
    expect(next.nodes).toHaveLength(2);
    expect(next.nodes.map((n) => n.x)).toEqual([0, 20]);
    // adjacent handle is cleared to avoid kinked curves
    expect(next.nodes[0].out).toBeUndefined();
  });

  it('smooth creates collinear handles and corner removes them', () => {
    const smooth = smoothNodeAt(openZig(), 1);
    const n = smooth.nodes[1];
    expect(n.in).toBeDefined();
    expect(n.out).toBeDefined();
    const lenIn = Math.hypot(n.in!.x - n.x, n.in!.y - n.y);
    const lenOut = Math.hypot(n.out!.x - n.x, n.out!.y - n.y);
    expect(lenIn).toBeGreaterThan(0);
    expect(lenOut).toBeGreaterThan(0);
    // Collinear with the neighbor chord: handles are on opposite sides.
    expect((n.in!.x - n.x) * (n.out!.x - n.x) + (n.in!.y - n.y) * (n.out!.y - n.y)).toBeLessThan(0);
    const corner = cornerNodeAt(smooth, 1);
    expect(corner.nodes[1].in).toBeUndefined();
    expect(corner.nodes[1].out).toBeUndefined();
  });

  it('finds the closest point on line and cubic segments', () => {
    const line: EditablePath = { closed: false, nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }] };
    const hit = closestPointOnPath(line, { x: 40, y: 12 })!;
    expect(hit.segIndex).toBe(0);
    expect(hit.t).toBeCloseTo(0.4, 5);
    expect(hit.dist).toBeCloseTo(12, 5);

    const curve: EditablePath = { closed: false, nodes: base.nodes };
    const mid = cubicPoint({ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 100, y: 0 }, { x: 100, y: 100 }, 0.5);
    const curveHit = closestPointOnPath(curve, mid)!;
    expect(curveHit.t).toBeCloseTo(0.5, 2);
    expect(curveHit.dist).toBeLessThan(0.5);
  });
});

function openZig(): EditablePath {
  return {
    closed: false,
    nodes: [
      { x: 0, y: 0 },
      { x: 50, y: 50 },
      { x: 100, y: 0 },
    ],
  };
}

describe('shapeToPathData and element helpers', () => {
  it('converts circles/ellipses to closed cubic paths', () => {
    const circle = createElement('circle', 100, 100, { attrs: { cx: 100, cy: 100, r: 50 } });
    const d = shapeToPathData(circle)!;
    expect(d.startsWith('M 150 100')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect((d.match(/C /g) ?? []).length).toBe(4);
    const parsed = parseEditablePath(d)!;
    expect(parsed.closed).toBe(true);
    expect(parsed.nodes).toHaveLength(4);
  });

  it('converts rounded rects and polygons', () => {
    const rect = createElement('rect', 100, 100, { attrs: { x: 0, y: 0, width: 100, height: 50, rx: 10, ry: 10 } });
    const rd = shapeToPathData(rect)!;
    expect(rd).toContain('C ');
    expect(parseEditablePath(rd)!.closed).toBe(true);
    const poly = createElement('polygon', 50, 50, { attrs: { points: '0,0 60,0 30,40' } });
    const pd = shapeToPathData(poly)!;
    expect(pd).toBe('M 0 0 L 60 0 L 30 40 Z');
    expect(shapeToPathData(createElement('text', 10, 10))).toBeNull();
  });

  it('reads and writes polyline/polygon points', () => {
    const poly = createElement('polyline', 0, 0, { attrs: { points: '0,0 10,10 20,0' } });
    const path = pathsFromElement(poly)!;
    expect(path.closed).toBe(false);
    expect(path.nodes).toHaveLength(3);
    expect(serializePointsNodes(path)).toBe('0,0 10,10 20,0');
    expect(parsePointsNodes('1,2 3,4', true).closed).toBe(true);
  });
});
