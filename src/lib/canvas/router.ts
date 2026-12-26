import { contains, overlaps, type Box } from "@/lib/ai/layout";
import type { CanvasNode, Connection } from "@/types/canvas";

/**
 * Arrow routing. Each arrow runs in straight horizontal and vertical stretches
 * from one item's edge to another's, around whatever is in between. It is an A*
 * search over the few lines worth using: past the edges of nearby items and
 * midway between the two ends.
 */

export type Point = { x: number; y: number };

/** Clearance between an arrow and the items it passes. */
const MARGIN = 14;
/** How near a line may still pass, so ones that almost meet can be made one. */
const CLOSEST = 6;
/** Where a second arrow can run beside a first. */
const TRACK = 12;
/** Sideways steps up to this size are worth moving a port to avoid. */
const KINK = 28;
const BEND = 60;
const CROSSING = 40;
/** Per unit of length. High enough to be a last resort, never impossible. */
const THROUGH_ITEM = 40;
const ON_ANOTHER = 6;
/** Leaving or arriving on a side that faces away from the other end. */
const ODD_SIDE = 130;

const SIDES = ["top", "right", "bottom", "left"] as const;
type Side = (typeof SIDES)[number];
const OUTWARD: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};
/** Travel directions, in the order SIDES point outward. */
const STEPS = SIDES.map((s) => OUTWARD[s]);

type Link = { id: string; from: CanvasNode; to: CanvasNode };
type End = { side: Side; port: Point; penalty: number };
type Segment = { a: Point; b: Point; from: string; to: string };

const upright = (s: Side) => s === "top" || s === "bottom";
const facing = (link: Link, axis: "x" | "y"): [Side, Side] => {
  if (axis === "y") {
    return link.from.y < link.to.y ? ["bottom", "top"] : ["top", "bottom"];
  }
  return link.from.x < link.to.x ? ["right", "left"] : ["left", "right"];
};

/** The point `t` of the way along a side. */
function portAt(n: Box, side: Side, t = 0.5): Point {
  switch (side) {
    case "top":
      return { x: n.x + n.width * t, y: n.y };
    case "bottom":
      return { x: n.x + n.width * t, y: n.y + n.height };
    case "left":
      return { x: n.x, y: n.y + n.height * t };
    case "right":
      return { x: n.x + n.width, y: n.y + n.height * t };
  }
}

const stub = ({ side, port }: Pick<End, "side" | "port">): Point => ({
  x: port.x + OUTWARD[side].x * MARGIN,
  y: port.y + OUTWARD[side].y * MARGIN,
});

export function routeConnections(
  nodes: Record<string, CanvasNode>,
  connections: Record<string, Connection>,
): Map<string, Point[]> {
  const links: Link[] = Object.values(connections).flatMap((c) => {
    const from = nodes[c.fromNodeId];
    const to = nodes[c.toNodeId];
    return from && to && from !== to ? [{ id: c.id, from, to }] : [];
  });
  // Frames hold things, so arrows may cross them.
  const items = Object.values(nodes).filter((n) => n.kind !== "frame");
  const reach = ({ from, to }: Link) =>
    Math.abs(from.x + from.width / 2 - to.x - to.width / 2) +
    Math.abs(from.y + from.height / 2 - to.y - to.height / 2);
  // Short arrows have the least room to give way.
  links.sort((a, b) => reach(a) - reach(b) || (a.id < b.id ? -1 : 1));

  // First choose sides, each arrow on its own.
  const axes = flowAxes(links);
  const sides = new Map<string, [Side, Side]>();
  for (const link of links) {
    const tight = neighbours(link);
    if (tight) {
      sides.set(link.id, facing(link, tight));
      continue;
    }
    const [out, into] = facing(link, axes.get(link.id)!);
    const ends = (n: CanvasNode, best: Side): End[] =>
      SIDES.map((side) => ({
        side,
        port: portAt(n, side),
        penalty: side === best ? 0 : ODD_SIDE,
      }));
    const found = search(link, ends(link.from, out), ends(link.to, into), items, []);
    sides.set(link.id, found.sides);
  }

  // Arrows leaving a side share a point, and so do arrows arriving. A side with
  // both gets two, ordered so that a pair going back and forth runs parallel.
  const use = new Map<string, number>();
  const key = (n: CanvasNode, side: Side, way: "out" | "in") => `${n.id} ${side} ${way}`;
  for (const { id, from, to } of links) {
    const [out, into] = sides.get(id)!;
    for (const k of [key(from, out, "out"), key(to, into, "in")]) {
      use.set(k, (use.get(k) ?? 0) + 1);
    }
  }
  const portFor = (n: CanvasNode, side: Side, way: "out" | "in"): Point => {
    if (!use.has(key(n, side, way === "out" ? "in" : "out"))) return portAt(n, side);
    const forward = (side === "bottom" || side === "right") === (way === "out");
    return portAt(n, side, forward ? 0.35 : 0.65);
  };

  const routed: Segment[] = [];
  const paths = new Map<string, Point[]>();
  for (const link of links) {
    const [out, into] = sides.get(link.id)!;
    const a = { side: out, port: portFor(link.from, out, "out"), penalty: 0 };
    const b = { side: into, port: portFor(link.to, into, "in"), penalty: 0 };
    const alone = [use.get(key(link.from, out, "out")) === 1, use.get(key(link.to, into, "in")) === 1];
    align(link, a, b, alone[0], alone[1]);
    const tight = neighbours(link);
    let path = tight
      ? hop(link, a, b, tight)
      : search(link, [a], [b], items, routed).path;
    if (alone[1]) path = straighten(path.reverse(), link.to, b.side).reverse();
    if (alone[0]) path = straighten(path, link.from, a.side);
    paths.set(link.id, path);
    for (let i = 1; i < path.length; i++) {
      routed.push({ a: path[i - 1], b: path[i], from: link.from.id, to: link.to.id });
    }
  }
  return paths;
}

/** The axis two items sit side by side on, too close for an arrow to turn. */
function neighbours({ from, to }: Link): "x" | "y" | null {
  for (const [along, across] of [["y", "x"], ["x", "y"]] as const) {
    const [size, breadth] = along === "y" ? (["height", "width"] as const) : (["width", "height"] as const);
    const gap = Math.max(to[along] - from[along] - from[size], from[along] - to[along] - to[size]);
    const shared =
      Math.min(from[across] + from[breadth], to[across] + to[breadth]) -
      Math.max(from[across], to[across]);
    if (gap > 0 && gap <= MARGIN * 2 && shared >= 40) return along;
  }
  return null;
}

/** Straight across the gap between neighbours. */
function hop({ from, to }: Link, a: End, b: End, along: "x" | "y"): Point[] {
  const across = along === "y" ? "x" : "y";
  const size = along === "y" ? "width" : "height";
  const low = Math.max(from[across], to[across]) + 12;
  const high = Math.min(from[across] + from[size], to[across] + to[size]) - 12;
  const at = Math.min(high, Math.max(low, a.port[across]));
  return [{ ...a.port, [across]: at }, { ...b.port, [across]: at }];
}

const fits = (n: Box, axis: "x" | "y", at: number) =>
  at >= n[axis] + 12 && at <= n[axis] + n[axis === "x" ? "width" : "height"] - 12;

/** Removes a small sideways step right at the port a path starts from. */
function straighten(path: Point[], n: Box, side: Side): Point[] {
  const [port, , bend] = path;
  const axis = upright(side) ? "x" : "y";
  if (path.length < 4 || Math.abs(bend[axis] - port[axis]) > KINK) return path;
  if (!fits(n, axis, bend[axis])) return path;
  return [{ ...port, [axis]: bend[axis] }, ...path.slice(3)];
}

/** Slides a port that no other arrow uses, to avoid a tiny kink. */
function align(link: Link, a: End, b: End, aloneA: boolean, aloneB: boolean) {
  const opposite = OUTWARD[a.side].x === -OUTWARD[b.side].x && OUTWARD[a.side].y === -OUTWARD[b.side].y;
  if (!opposite) return;
  const axis = upright(a.side) ? "x" : "y";
  const gap = Math.abs(a.port[axis] - b.port[axis]);
  if (gap === 0 || gap > KINK) return;
  if (aloneB && fits(link.to, axis, a.port[axis])) {
    b.port = { ...b.port, [axis]: a.port[axis] };
  } else if (aloneA && fits(link.from, axis, b.port[axis])) {
    a.port = { ...a.port, [axis]: b.port[axis] };
  }
}

/** Whether each arrow reads as going up/down or sideways. Diagonal ones follow
 *  the rest of their diagram, so one flowchart doesn't mix the two. */
function flowAxes(links: Link[]): Map<string, "x" | "y"> {
  const root = new Map<string, string>();
  const find = (id: string): string => {
    let r = id;
    while (root.has(r) && root.get(r) !== r) r = root.get(r)!;
    return r;
  };
  for (const { from, to } of links) root.set(find(from.id), find(to.id));

  const votes = new Map<string, number>();
  const gaps = links.map(({ from, to }) => ({
    x: Math.max(to.x - from.x - from.width, from.x - to.x - to.width),
    y: Math.max(to.y - from.y - from.height, from.y - to.y - to.height),
  }));
  links.forEach(({ from }, i) => {
    const { x, y } = gaps[i];
    const vote = x < 0 && y >= 0 ? 2 : y < 0 && x >= 0 ? -2 : y <= x ? 1 : -1;
    votes.set(find(from.id), (votes.get(find(from.id)) ?? 0) + vote);
  });
  return new Map(
    links.map(({ id, from }, i) => {
      const { x, y } = gaps[i];
      const need = MARGIN * 2;
      if (x < need && y >= need) return [id, "y"];
      if (y < need && x >= need) return [id, "x"];
      return [id, votes.get(find(from.id))! >= 0 ? "y" : "x"];
    }),
  );
}

function search(
  link: Link,
  starts: End[],
  goals: End[],
  items: CanvasNode[],
  routed: Segment[],
): { path: Point[]; sides: [Side, Side] } {
  const { from, to } = link;
  const nested = contains(from, to) || contains(to, from);
  const ends = nested ? [] : [from, to];
  const near = grow(hull(from, to), 60);
  const others = items.filter((n) => n !== from && n !== to);
  let known = others.filter((n) => overlaps(near, n));
  for (let round = 0; ; round++) {
    const found = astar(link, starts, goals, [...ends, ...known], routed);
    // Going around something may lead into items further out. Take those into
    // account and look again.
    const missed = others.filter(
      (n) =>
        !known.includes(n) &&
        found.path.some((p, i) => i > 0 && cuts(found.path[i - 1], p, grow(n, CLOSEST))),
    );
    if (missed.length === 0 || round === 5) return found;
    known = [...known, ...missed];
  }
}

function hull(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

const grow = (b: Box, by: number): Box => ({
  x: b.x - by,
  y: b.y - by,
  width: b.width + by * 2,
  height: b.height + by * 2,
});

/** How far the stretch a-b runs inside a box. Along its border doesn't count. */
function cuts(a: Point, b: Point, box: Box): number {
  const eps = 0.5;
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  if (x1 <= box.x + eps || x0 >= box.x + box.width - eps) return 0;
  if (y1 <= box.y + eps || y0 >= box.y + box.height - eps) return 0;
  return (
    Math.min(x1, box.x + box.width) -
    Math.max(x0, box.x) +
    (Math.min(y1, box.y + box.height) - Math.max(y0, box.y))
  );
}

function astar(
  { from, to }: Link,
  starts: End[],
  goals: End[],
  blocks: Box[],
  routed: Segment[],
): { path: Point[]; sides: [Side, Side] } {
  const zones = blocks.map((b) => grow(b, MARGIN));
  const walls = blocks.map((b) => grow(b, CLOSEST));
  const startAt = starts.map(stub);
  const goalAt = goals.map(stub);

  // Midway between the two items is where a turn looks best.
  const middle = {
    x: Math.round(
      from.x + from.width < to.x
        ? (from.x + from.width + to.x) / 2
        : (to.x + to.width + from.x) / 2,
    ),
    y: Math.round(
      from.y + from.height < to.y
        ? (from.y + from.height + to.y) / 2
        : (to.y + to.height + from.y) / 2,
    ),
  };
  const lines = (axis: "x" | "y", span: "width" | "height") => {
    const fixed = [...startAt, ...goalAt].map((p) => p[axis]);
    const all = [middle[axis]];
    for (const z of zones) {
      const far = z[axis] + z[span];
      all.push(z[axis], z[axis] - TRACK, far, far + TRACK);
    }
    // A line right beside a port's would only add a kink.
    const apart = all.filter((v) => fixed.every((f) => Math.abs(v - f) > MARGIN - CLOSEST));
    return [...new Set([...fixed, ...apart])].sort((a, b) => a - b);
  };
  const xs = lines("x", "width");
  const ys = lines("y", "height");
  const indexX = new Map(xs.map((v, i) => [v, i]));
  const indexY = new Map(ys.map((v, i) => [v, i]));

  // Only what can matter inside this grid.
  const area = { x: xs[0], y: ys[0], width: xs.at(-1)! - xs[0], height: ys.at(-1)! - ys[0] };
  const lanes = routed.filter((s) =>
    overlaps(area, hullOf(s.a, s.b), TRACK),
  );

  const stretch = (a: Point, b: Point, flat: boolean): number => {
    const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    let cost = length;
    const onMiddle = flat ? a.y === middle.y : a.x === middle.x;
    if (onMiddle) cost *= 0.95;
    for (const w of walls) cost += cuts(a, b, w) * THROUGH_ITEM;
    for (const s of lanes) {
      // Arrows with a common end may share a line: that reads as a branch.
      if (s.from === from.id || s.to === to.id) continue;
      const sFlat = s.a.y === s.b.y;
      if (sFlat === flat) {
        const apart = flat ? Math.abs(a.y - s.a.y) : Math.abs(a.x - s.a.x);
        if (apart >= TRACK - 2) continue;
        const k = flat ? "x" : "y";
        const shared =
          Math.min(Math.max(a[k], b[k]), Math.max(s.a[k], s.b[k])) -
          Math.max(Math.min(a[k], b[k]), Math.min(s.a[k], s.b[k]));
        if (shared > 0) cost += shared * ON_ANOTHER;
      } else {
        const [h1, h2, v1, v2] = flat ? [a, b, s.a, s.b] : [s.a, s.b, a, b];
        const inX = v1.x > Math.min(h1.x, h2.x) && v1.x <= Math.max(h1.x, h2.x);
        const inY = h1.y > Math.min(v1.y, v2.y) && h1.y <= Math.max(v1.y, v2.y);
        if (inX && inY) cost += CROSSING;
      }
    }
    return cost;
  };

  const nx = xs.length;
  const size = nx * ys.length * 4;
  const best = new Float64Array(size).fill(Infinity);
  const came = new Int32Array(size).fill(-1);
  const origin = new Int8Array(size).fill(-1);
  const heap = new Heap();
  const ahead = (x: number, y: number) => {
    let h = Infinity;
    goalAt.forEach((g, i) => {
      h = Math.min(h, (Math.abs(g.x - x) + Math.abs(g.y - y)) * 0.95 + goals[i].penalty);
    });
    return h;
  };
  startAt.forEach((p, i) => {
    const dir = SIDES.indexOf(starts[i].side);
    const state = (indexY.get(p.y)! * nx + indexX.get(p.x)!) * 4 + dir;
    best[state] = starts[i].penalty;
    origin[state] = i;
    heap.push(state, best[state] + ahead(p.x, p.y));
  });

  let end = { cost: Infinity, state: -1, goal: 0 };
  while (heap.size > 0) {
    const { state, f } = heap.pop();
    if (f >= end.cost) break;
    const dir = state & 3;
    const cell = state >> 2;
    const xi = cell % nx;
    const yi = (cell - xi) / nx;
    const here = { x: xs[xi], y: ys[yi] };
    if (f > best[state] + ahead(here.x, here.y) + 1e-6) continue;

    goalAt.forEach((g, i) => {
      if (g.x !== here.x || g.y !== here.y) return;
      const inward = (SIDES.indexOf(goals[i].side) + 2) % 4;
      if ((inward + 2) % 4 === dir) return;
      const cost = best[state] + goals[i].penalty + (inward === dir ? 0 : BEND);
      if (cost < end.cost) end = { cost, state, goal: i };
    });

    for (let d = 0; d < 4; d++) {
      if ((d + 2) % 4 === dir) continue;
      const x2 = xi + STEPS[d].x;
      const y2 = yi + STEPS[d].y;
      if (x2 < 0 || y2 < 0 || x2 >= nx || y2 >= ys.length) continue;
      const there = { x: xs[x2], y: ys[y2] };
      const cost =
        best[state] + (d === dir ? 0 : BEND) + stretch(here, there, STEPS[d].y === 0);
      const next = (y2 * nx + x2) * 4 + d;
      if (cost >= best[next] - 1e-9) continue;
      best[next] = cost;
      came[next] = state;
      origin[next] = origin[state];
      heap.push(next, cost + ahead(there.x, there.y));
    }
  }

  // The grid is connected and nothing is forbidden, so there is always an end.
  const start = starts[origin[end.state]];
  const goal = goals[end.goal];
  const path: Point[] = [goal.port];
  for (let s = end.state; s !== -1; s = came[s]) {
    const cell = s >> 2;
    path.push({ x: xs[cell % nx], y: ys[Math.floor(cell / nx)] });
  }
  path.push(start.port);
  return { path: tidy(path.reverse()), sides: [start.side, goal.side] };
}

const hullOf = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

/** Drops repeated points and ones in the middle of a straight stretch. */
function tidy(path: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of path) {
    const [q, r] = [out.at(-1), out.at(-2)];
    if (q && q.x === p.x && q.y === p.y) continue;
    if (q && r && ((r.x === q.x && q.x === p.x) || (r.y === q.y && q.y === p.y))) out.pop();
    out.push(p);
  }
  return out;
}

class Heap {
  private items: { state: number; f: number }[] = [];
  get size() {
    return this.items.length;
  }
  push(state: number, f: number) {
    const a = this.items;
    let i = a.push({ state, f }) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (a[up].f <= a[i].f) break;
      [a[up], a[i]] = [a[i], a[up]];
      i = up;
    }
  }
  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      for (let i = 0; ; ) {
        let low = i;
        for (const kid of [i * 2 + 1, i * 2 + 2]) {
          if (kid < a.length && a[kid].f < a[low].f) low = kid;
        }
        if (low === i) break;
        [a[low], a[i]] = [a[i], a[low]];
        i = low;
      }
    }
    return top;
  }
}

/** SVG path data, with rounded corners. */
export function toPath(points: Point[], radius = 12): string {
  const [first] = points;
  let d = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const before = Math.hypot(b.x - a.x, b.y - a.y);
    const after = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, before / 2, after / 2);
    const p = { x: b.x + ((a.x - b.x) * r) / before, y: b.y + ((a.y - b.y) * r) / before };
    const q = { x: b.x + ((c.x - b.x) * r) / after, y: b.y + ((c.y - b.y) * r) / after };
    d += ` L ${p.x} ${p.y} Q ${b.x} ${b.y} ${q.x} ${q.y}`;
  }
  const last = points.at(-1)!;
  return `${d} L ${last.x} ${last.y}`;
}
