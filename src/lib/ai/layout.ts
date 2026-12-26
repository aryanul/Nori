/** Pure geometry for the copilot. Models are bad at coordinates, so they pick a
 *  layout by name and this file decides where things go. */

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

function grid(blocks: Block[]): Positions {
  const cols = Math.ceil(Math.sqrt(blocks.length));
  const colWidth = Math.max(...blocks.map((b) => b.width)) + GAP;
  const out: Positions = {};
  let y = 0;
  for (let i = 0; i < blocks.length; i += cols) {
    const row = blocks.slice(i, i + cols);
    row.forEach((b, col) => (out[b.id] = { x: col * colWidth, y }));
    y += Math.max(...row.map((b) => b.height)) + GAP;
  }
  return out;
}

/** Layered layout: each block sits one layer past its deepest predecessor. */
function flow(blocks: Block[], edges: Edge[], down: boolean): Positions {
  const next = new Map<string, string[]>(blocks.map((b) => [b.id, []]));
  for (const e of edges) next.get(e.from)?.push(e.to);

  // Drop edges that close a cycle; what remains is a DAG.
  const state = new Map<string, "open" | "done">();
  const order: string[] = [];
  const forward: Edge[] = [];
  const visit = (id: string) => {
    state.set(id, "open");
    for (const to of next.get(id) ?? []) {
      if (state.get(to) === "open") continue;
      forward.push({ from: id, to });
      if (!state.has(to)) visit(to);
    }
    state.set(id, "done");
    order.unshift(id);
  };
  for (const b of blocks) if (!state.has(b.id)) visit(b.id);

  const depth = new Map<string, number>(blocks.map((b) => [b.id, 0]));
  for (const id of order) {
    for (const e of forward) {
      if (e.from !== id) continue;
      depth.set(e.to, Math.max(depth.get(e.to)!, depth.get(id)! + 1));
    }
  }

  const layers: Block[][] = [];
  for (const b of blocks) (layers[depth.get(b.id)!] ??= []).push(b);

  const out: Positions = {};
  const rank = new Map<string, number>();
  let offset = 0;
  for (const layer of layers) {
    // Order by the average position of predecessors, to keep lines uncrossed.
    const score = (b: Block) => {
      const ranks = forward.filter((e) => e.to === b.id && rank.has(e.from));
      if (ranks.length === 0) return 0.5;
      return ranks.reduce((sum, e) => sum + rank.get(e.from)!, 0) / ranks.length;
    };
    const scored = layer.map((b) => ({ b, s: score(b) }));
    const sorted = scored.sort((p, q) => p.s - q.s).map((p) => p.b);
    sorted.forEach((b, i) => rank.set(b.id, (i + 0.5) / sorted.length));

    const span =
      sorted.reduce((sum, b) => sum + (down ? b.width : b.height), 0) +
      GAP * (sorted.length - 1);
    const thickness = Math.max(...sorted.map((b) => (down ? b.height : b.width)));
    let cursor = -span / 2;
    for (const b of sorted) {
      const centred = offset + (thickness - (down ? b.height : b.width)) / 2;
      out[b.id] = down ? { x: cursor, y: centred } : { x: centred, y: cursor };
      cursor += (down ? b.width : b.height) + GAP;
    }
    offset += thickness + LAYER_GAP;
  }
  return out;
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
          ? grid(blocks)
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
