/** Pure geometry for the copilot. Models are bad at coordinates, so they pick a
 *  layout by name and this file decides where things go. */

import { graphlib, layout as runDagre } from "@dagrejs/dagre";

export type Box = { x: number; y: number; width: number; height: number };
export type Block = { id: string; width: number; height: number };
export type Edge = { from: string; to: string };
export type Positions = Record<string, { x: number; y: number }>;

export const LAYOUTS = ["mindmap", "flow_down", "flow_right", "row", "grid"] as const;
export type Layout = (typeof LAYOUTS)[number];

const GAP = 28;
const LAYER_GAP = 96;

export function boundsOf(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

export function overlaps(a: Box, b: Box, margin = 0): boolean {
  return (
    a.x < b.x + b.width + margin &&
    b.x < a.x + a.width + margin &&
    a.y < b.y + b.height + margin &&
    b.y < a.y + a.height + margin
  );
}

/** Whether `inner`'s centre sits inside `outer`: how frames own their contents. */
export function contains(outer: Box, inner: Box): boolean {
  const cx = inner.x + inner.width / 2;
  const cy = inner.y + inner.height / 2;
  return (
    cx >= outer.x &&
    cx <= outer.x + outer.width &&
    cy >= outer.y &&
    cy <= outer.y + outer.height
  );
}

/** Lines `blocks` up along one axis, centred on 0 on the other. */
function line(blocks: Block[], axis: "x" | "y", gap: number): Positions {
  const out: Positions = {};
  let cursor = 0;
  for (const b of blocks) {
    out[b.id] =
      axis === "x"
        ? { x: cursor, y: -b.height / 2 }
        : { x: -b.width / 2, y: cursor };
    cursor += (axis === "x" ? b.width : b.height) + gap;
  }
  return out;
}

function grid(blocks: Block[], gap = GAP): Positions {
  const cols = Math.ceil(Math.sqrt(blocks.length));
  const colWidth = Math.max(...blocks.map((b) => b.width)) + gap;
  const out: Positions = {};
  let y = 0;
  for (let i = 0; i < blocks.length; i += cols) {
    const row = blocks.slice(i, i + cols);
    row.forEach((b, col) => (out[b.id] = { x: col * colWidth, y }));
    y += Math.max(...row.map((b) => b.height)) + gap;
  }
  return out;
}

/** A grid where linked blocks stay together, each group as a diagram of its own. */
function groups(blocks: Block[], edges: Edge[]): Positions {
  if (edges.length === 0) return grid(blocks);
  const seen = new Set<string>();
  const parts: (Block & { positions: Positions })[] = [];
  for (const b of blocks) {
    if (seen.has(b.id)) continue;
    const ids = new Set([b.id]);
    for (const id of ids) {
      for (const e of edges) {
        if (e.from === id) ids.add(e.to);
        if (e.to === id) ids.add(e.from);
      }
    }
    ids.forEach((id) => seen.add(id));
    const inside = edges.filter((e) => ids.has(e.from));
    // One item pointing at most of the others, and no loops: a hub.
    const fanOut = Math.max(0, ...[...ids].map((id) => inside.filter((e) => e.from === id).length));
    const hub = fanOut >= 3 && fanOut * 2 >= ids.size - 1 && inside.length === ids.size - 1;
    const members = blocks.filter((m) => ids.has(m.id));
    parts.push({ id: b.id, ...arrange(members, inside, hub ? "mindmap" : "flow_down") });
  }
  const at = grid(parts, 80);
  return Object.fromEntries(
    parts.flatMap((part) =>
      Object.entries(part.positions).map(([id, p]) => [
        id,
        { x: at[part.id].x + p.x, y: at[part.id].y + p.y },
      ]),
    ),
  );
}

/** Layered layout. Dagre orders each layer to keep arrows from crossing and
 *  leaves a lane open for the ones that skip a layer. */
function flow(blocks: Block[], edges: Edge[], down: boolean): Positions {
  const g = new graphlib.Graph();
  g.setGraph({ rankdir: down ? "TB" : "LR", nodesep: 48, edgesep: 32, ranksep: LAYER_GAP });
  g.setDefaultEdgeLabel(() => ({}));
  for (const { id, width, height } of blocks) g.setNode(id, { width, height });
  for (const e of edges) g.setEdge(e.from, e.to);
  runDagre(g);
  const at = blocks.map((b) => ({ b, ...(g.node(b.id) as { x: number; y: number }) }));
  // Dagre centres a layer. Line up the near edges instead, so arrows into it
  // branch at the same height.
  const edge = new Map<number, number>();
  for (const { b, x, y } of at) {
    const [mid, near] = down ? [y, y - b.height / 2] : [x, x - b.width / 2];
    edge.set(mid, Math.min(near, edge.get(mid) ?? Infinity));
  }
  return Object.fromEntries(
    at.map(({ b, x, y }) => [
      b.id,
      down
        ? { x: x - b.width / 2, y: edge.get(y)! }
        : { x: edge.get(x)!, y: y - b.height / 2 },
    ]),
  );
}

/** The layout a connected diagram already has, so adding to it keeps its shape. */
export function layoutOf(boxes: (Block & Box)[], edges: Edge[]): Layout | null {
  const byId = new Map(boxes.map((b) => [b.id, b]));
  let [down, right, left] = [0, 0, 0];
  for (const e of edges) {
    const [a, b] = [byId.get(e.from), byId.get(e.to)];
    if (!a || !b) continue;
    if (b.y >= a.y + a.height) down++;
    else if (b.x >= a.x + a.width) right++;
    else if (b.x + b.width <= a.x) left++;
  }
  const sideways = right + left;
  if (down + sideways === 0) return null;
  if (down >= sideways) return "flow_down";
  // Branches on both sides of a hub.
  return left >= 2 && right >= 2 ? "mindmap" : "flow_right";
}

/** Root in the middle, branches fanning out left and right. */
function mindmap(blocks: Block[], edges: Edge[]): Positions {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const near = new Map<string, string[]>(blocks.map((b) => [b.id, []]));
  for (const e of edges) {
    near.get(e.from)?.push(e.to);
    near.get(e.to)?.push(e.from);
  }

  const seen = new Set<string>();
  const out: Positions = {};
  let top = 0;

  for (const candidate of blocks) {
    if (seen.has(candidate.id)) continue;

    // The component's hub is its best-connected block, first listed on a tie.
    const component = [candidate.id];
    seen.add(candidate.id);
    for (let i = 0; i < component.length; i++) {
      for (const id of near.get(component[i])!) {
        if (!seen.has(id)) {
          seen.add(id);
          component.push(id);
        }
      }
    }
    const root = component.reduce((best, id) =>
      near.get(id)!.length > near.get(best)!.length ? id : best,
    );

    const children = new Map<string, string[]>();
    const placed = new Set([root]);
    const queue = [root];
    for (const id of queue) {
      const kids = near.get(id)!.filter((n) => !placed.has(n));
      const unique = [...new Set(kids)];
      unique.forEach((k) => placed.add(k));
      children.set(id, unique);
      queue.push(...unique);
    }

    const stackHeight = (ids: string[]): number =>
      ids.reduce((sum, id) => sum + heightOf(id), 0) + GAP * Math.max(0, ids.length - 1);
    const heightOf = (id: string): number =>
      Math.max(byId.get(id)!.height, stackHeight(children.get(id)!));

    const right: string[] = [];
    const left: string[] = [];
    for (const id of children.get(root)!) {
      (stackHeight(right) <= stackHeight(left) ? right : left).push(id);
    }

    const height = Math.max(
      byId.get(root)!.height,
      stackHeight(right),
      stackHeight(left),
    );
    const mid = top + height / 2;
    const rootBlock = byId.get(root)!;
    out[root] = { x: -rootBlock.width / 2, y: mid - rootBlock.height / 2 };

    const place = (ids: string[], side: 1 | -1, inner: number, centre: number) => {
      if (ids.length === 0) return;
      let y = centre - stackHeight(ids) / 2;
      const column = Math.max(...ids.map((id) => byId.get(id)!.width));
      for (const id of ids) {
        const b = byId.get(id)!;
        const h = heightOf(id);
        out[id] = {
          x: side === 1 ? inner : inner - b.width,
          y: y + h / 2 - b.height / 2,
        };
        place(
          children.get(id)!,
          side,
          inner + side * (column + LAYER_GAP),
          y + h / 2,
        );
        y += h + GAP;
      }
    };
    place(right, 1, rootBlock.width / 2 + LAYER_GAP, mid);
    place(left, -1, -rootBlock.width / 2 - LAYER_GAP, mid);

    top += height + LAYER_GAP;
  }
  return out;
}

/** Positions for every block, shifted so the whole arrangement starts at 0,0. */
export function arrange(
  blocks: Block[],
  edges: Edge[],
  layout: Layout,
): { positions: Positions; width: number; height: number } {
  if (blocks.length === 0) return { positions: {}, width: 0, height: 0 };
  const known = new Set(blocks.map((b) => b.id));
  const inside = edges.filter(
    (e) => e.from !== e.to && known.has(e.from) && known.has(e.to),
  );

  const raw =
    layout === "mindmap"
      ? mindmap(blocks, inside)
      : layout === "row"
        ? Object.fromEntries(
            // Columns read best when their tops line up.
            Object.entries(line(blocks, "x", GAP)).map(([id, p]) => [
              id,
              { x: p.x, y: 0 },
            ]),
          )
        : layout === "grid"
          ? groups(blocks, inside)
          : flow(blocks, inside, layout === "flow_down");

  const box = boundsOf(blocks.map((b) => ({ ...b, ...raw[b.id] })));
  const positions: Positions = {};
  for (const b of blocks) {
    positions[b.id] = {
      x: Math.round(raw[b.id].x - box.x),
      y: Math.round(raw[b.id].y - box.y),
    };
  }
  return { positions, width: box.width, height: box.height };
}

export function stack(blocks: Block[]) {
  const positions = line(blocks, "y", 16);
  for (const id in positions) positions[id].x = 0;
  return {
    positions,
    width: Math.max(...blocks.map((b) => b.width)),
    height: blocks.reduce((sum, b) => sum + b.height + 16, -16),
  };
}

/** Top-left for a `size` box as close to `centre` as possible without covering
 *  any obstacle. */
export function findSpot(
  size: { width: number; height: number },
  centre: { x: number; y: number },
  obstacles: Box[],
): { x: number; y: number } {
  const x = centre.x - size.width / 2;
  const y = centre.y - size.height / 2;
  // ponytail: ring search, 16 directions out to 60 rings; a packed canvas falls
  // through to "right of everything".
  for (let ring = 0; ring <= 60; ring++) {
    for (let i = 0; i < (ring === 0 ? 1 : 16); i++) {
      const angle = (i / 16) * Math.PI * 2;
      const spot = {
        x: Math.round(x + Math.cos(angle) * ring * 80),
        y: Math.round(y + Math.sin(angle) * ring * 80),
      };
      if (!obstacles.some((o) => overlaps({ ...spot, ...size }, o, 32))) return spot;
    }
  }
  const all = boundsOf(obstacles);
  return { x: Math.round(all.x + all.width + 80), y: Math.round(y) };
}
