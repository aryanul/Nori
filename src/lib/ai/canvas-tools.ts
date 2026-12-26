import { z } from "zod";
import { nextId } from "@/store/canvas-store";
import type { CanvasPatch } from "@/store/canvas-store";
import type {
  CanvasNode,
  Connection,
  NodeKind,
  NodeThread,
} from "@/types/canvas";
import type { ModelImage, ToolResult, ToolSpec } from "./model";
import {
  arrange,
  boundsOf,
  contains,
  findSpot,
  layoutOf,
  LAYOUTS,
  overlaps,
  stack,
  type Block,
  type Box,
  type Edge,
} from "./layout";

/**
 * The slice of a canvas the tools need. In the browser this is the Zustand
 * store plus a DOM snapshot; anything else that can satisfy it (an MCP server
 * over a Yjs doc, a test) gets every tool below for free.
 */
export type CanvasPort = {
  nodes: Record<string, CanvasNode>;
  connections: Record<string, Connection>;
  threads: Record<string, NodeThread>;
  applyPatch: (patch: CanvasPatch) => void;
  createDrawingNode: (
    worldPoints: number[],
    strokeColor: string,
    strokeWidth: number,
  ) => string | null;
  selectNodes: (ids: string[]) => void;
  fitToNodes: (ids: string[]) => void;
};

export type ToolContext = {
  /** Current canvas. Call again after a write to see its effect. */
  canvas: () => CanvasPort;
  /** Where new content goes when the model doesn't say. */
  anchor: { x: number; y: number };
  /** Who asked, and what they pointed at. With this set, other people's items are
   *  off limits unless the call says the asker meant them. */
  asker?: { id: string; selected: string[] };
  /** The anchor is a spot the asker picked, so use it even amid others' work. */
  placed?: boolean;
  /** Missing where nothing is rendered (MCP). */
  snapshot?: (ids: string[]) => Promise<ModelImage>;
  /** Missing where there is no shared memory to edit (MCP). */
  memory?: {
    update: (id: string, text: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
  };
};

type ToolOutput = { result: Record<string, unknown>; images?: ModelImage[] };

type CanvasTool = {
  description: string;
  /** What the tool can't work without. */
  needs?: "snapshot" | "memory";
  /** Writes are withheld from viewers and recorded for undo. */
  writes: boolean;
  schema: z.ZodType;
  run: (args: unknown, ctx: ToolContext) => ToolOutput | Promise<ToolOutput>;
};

function tool<S extends z.ZodType>(def: {
  description: string;
  needs?: "snapshot" | "memory";
  writes: boolean;
  schema: S;
  run: (args: z.infer<S>, ctx: ToolContext) => ToolOutput | Promise<ToolOutput>;
}): CanvasTool {
  return def as CanvasTool;
}

/** A mistake the model can read and correct. */
export class ToolInputError extends Error {}

// ─── vocabulary ─────────────────────────────────────────────────────────────

const COLORS = {
  yellow: "#f5cd7a",
  pink: "#e98dd8",
  blue: "#7ad7ff",
  green: "#34d399",
  violet: "#a78bfa",
  red: "#fb7185",
} as const;
const colorName = z.enum(Object.keys(COLORS) as (keyof typeof COLORS)[]);

export function colorLabel(hex: string | undefined): string | undefined {
  if (!hex) return undefined;
  return Object.entries(COLORS).find(([, v]) => v === hex)?.[0] ?? hex;
}

const FRAME_PAD = 24;
const FRAME_HEADER = 56;

/** Node text doesn't grow its box, so size the box for the text up front. */
export function sizeFor(
  kind: NodeKind,
  title = "",
  body = "",
  fixedWidth?: number,
): { width: number; height: number } {
  const lines = (width: number, charWidth: number) =>
    body
      .split("\n")
      .reduce(
        (sum, l) => sum + Math.max(1, Math.ceil((l.length * charWidth * 1.08) / width)),
        0,
      );
  if (kind === "sticky") {
    const width = fixedWidth ?? (body.length > 120 ? 220 : 180);
    return {
      width,
      height: Math.max(fixedWidth ? 80 : 140, 32 + lines(width - 26, 7) * 18),
    };
  }
  if (kind === "card") {
    const width =
      fixedWidth ?? Math.round(Math.min(360, Math.max(240, title.length * 8.2 + 40)));
    return {
      width,
      height: body ? Math.ceil(66 + lines(width - 34, 6.3) * 19.5) : 64,
    };
  }
  if (kind === "link") return { width: 320, height: 140 };
  return { width: 480, height: 320 };
}

function getNode(canvas: CanvasPort, id: string): CanvasNode {
  const node = canvas.nodes[id];
  if (!node) throw new ToolInputError(`No item with id "${id}" on the canvas.`);
  return node;
}

/** Items a frame carries with it. */
export function childrenOf(frame: CanvasNode, nodes: Record<string, CanvasNode>) {
  if (frame.kind !== "frame") return [];
  return Object.values(nodes).filter(
    (n) => n.id !== frame.id && n.kind !== "frame" && contains(frame, n),
  );
}

function obstaclesAt(
  { canvas, asker, placed, anchor: middle }: ToolContext,
  anchor: { x: number; y: number },
  ignore: Set<string> = new Set(),
): Box[] {
  const point = { ...anchor, width: 0, height: 0 };
  // Someone who picked a spot in a frame means inside it. The middle of their
  // screen just happening to be in one doesn't count.
  const picked = placed || anchor !== middle;
  const boxes: Box[] = Object.values(canvas().nodes).filter(
    (n) => !ignore.has(n.id) && !(picked && n.kind === "frame" && contains(n, point)),
  );
  if (asker && !placed) boxes.push(...teammateAreas(canvas(), asker.id));
  return boxes;
}

const isTeammates = (node: CanvasNode | undefined, askerId: string) =>
  !!node?.author && node.author.id !== askerId;

/** The ground each of the others' diagrams covers, gaps included, with room
 *  around it. New work placed inside would read as part of theirs. */
function teammateAreas({ nodes, connections }: CanvasPort, askerId: string): Box[] {
  const group = new Map<string, string>();
  const root = (id: string): string => {
    const up = group.get(id)!;
    return up === id ? id : root(up);
  };
  for (const n of Object.values(nodes)) if (isTeammates(n, askerId)) group.set(n.id, n.id);
  for (const { fromNodeId: a, toNodeId: b } of Object.values(connections)) {
    if (group.has(a) && group.has(b)) group.set(root(a), root(b));
  }
  const members = new Map<string, CanvasNode[]>();
  for (const id of group.keys()) {
    members.set(root(id), [...(members.get(root(id)) ?? []), nodes[id]]);
  }
  const room = 80;
  return [...members.values()].map((m) => {
    const box = boundsOf(m);
    return {
      x: box.x - room,
      y: box.y - room,
      width: box.width + room * 2,
      height: box.height + room * 2,
    };
  });
}

/** Names the teammates' items a change would touch, if any. */
function trespass(
  before: CanvasPort,
  after: CanvasPort,
  { id: askerId, selected }: NonNullable<ToolContext["asker"]>,
  movesAllowed: boolean,
): string | null {
  const hit = new Set<CanvasNode>();
  const theirs = (id: string) => {
    const node = before.nodes[id];
    return isTeammates(node, askerId) && !selected.includes(id) ? node : null;
  };
  for (const [id, node] of Object.entries(before.nodes)) {
    const now = after.nodes[id];
    if (now === node || !theirs(id)) continue;
    // Growing a frame pushes whatever is below it down, arrangement intact.
    if (movesAllowed && now) {
      const same = (Object.keys({ ...node, ...now }) as (keyof CanvasNode)[]).every(
        (k) => k === "y" || node[k] === now[k],
      );
      if (same) continue;
    }
    hit.add(node);
  }
  for (const c of Object.values({ ...before.connections, ...after.connections })) {
    if (before.connections[c.id] && after.connections[c.id]) continue;
    const ends = [theirs(c.fromNodeId), theirs(c.toNodeId)];
    // An arrow with one end on the asker's own item is theirs to remove.
    if (!after.connections[c.id] && ends.includes(null)) continue;
    for (const node of ends) if (node) hit.add(node);
  }
  if (hit.size === 0) return null;
  const list = [...hit];
  const names = [...new Set(list.map((n) => n.author!.name))].join(" and ");
  const some = list
    .slice(0, 4)
    .map((n) => `“${(n.title || n.body || n.kind).slice(0, 40)}”`)
    .join(", ");
  return `Nothing changed. This would alter ${list.length} of ${names}’s items (${some}), and the asker didn’t make those. Do it with the asker’s own items only. Repeat with ${OVERRIDE}: true only if the asker’s message names ${names} or clearly asks for those items.`;
}

const OVERRIDE = "teammate_items_ok";

export function describeNode(
  node: CanvasNode,
  nodes: Record<string, CanvasNode>,
  maxBody = Infinity,
) {
  const body = node.body ?? "";
  const frame =
    node.kind === "frame"
      ? undefined
      : Object.values(nodes).find((f) => f.kind === "frame" && contains(f, node));
  return {
    id: node.id,
    kind: node.kind,
    title: node.title || node.ogTitle || undefined,
    body:
      body.length > maxBody
        ? `${body.slice(0, maxBody)}… (truncated)`
        : body || node.ogDescription || undefined,
    url: node.url,
    color: colorLabel(node.color),
    made_by: node.author?.name,
    frame: frame?.id,
    x: Math.round(node.x),
    y: Math.round(node.y),
    width: Math.round(node.width),
    height: Math.round(node.height),
  };
}

// ─── tools ──────────────────────────────────────────────────────────────────

const id = z.string().describe("Id of an existing item");

/** Moves blocks to where a layout put them. Frames take their contents along. */
function moveBlocks(
  { blocks, owner }: { blocks: CanvasNode[]; owner: Map<string, string> },
  origin: { x: number; y: number },
  positions: Record<string, { x: number; y: number }>,
  nodes: Record<string, CanvasNode>,
): Record<string, Partial<CanvasNode>> {
  const patch: Record<string, Partial<CanvasNode>> = {};
  for (const b of blocks) {
    const x = origin.x + positions[b.id].x;
    const y = origin.y + positions[b.id].y;
    patch[b.id] = { x, y };
    for (const [kid, frame] of owner) {
      if (frame !== b.id) continue;
      patch[kid] = { x: nodes[kid].x + x - b.x, y: nodes[kid].y + y - b.y };
    }
  }
  return patch;
}

/** The existing diagram that new arrows attach to, as movable blocks. Null when
 *  there is none, or when part of it is a teammate's and so has to stay put. */
function diagramAround({ canvas, asker }: ToolContext, added: Edge[]) {
  const { nodes, connections } = canvas();
  const owner = new Map<string, string>();
  for (const f of Object.values(nodes)) {
    for (const kid of childrenOf(f, nodes)) owner.set(kid.id, f.id);
  }
  const top = (i: string) => owner.get(i) ?? i;
  const edges = Object.values(connections)
    .filter((c) => nodes[c.fromNodeId] && nodes[c.toNodeId])
    .map((c) => ({ from: top(c.fromNodeId), to: top(c.toNodeId) }));

  const found = new Set(added.flatMap((e) => [e.from, e.to]).filter((i) => nodes[i]).map(top));
  if (found.size === 0) return null;
  for (const i of found) {
    for (const e of edges) {
      if (e.from === i) found.add(e.to);
      if (e.to === i) found.add(e.from);
    }
  }
  const inside = new Map([...owner].filter(([, frame]) => found.has(frame)));
  const moving = new Set([...found, ...inside.keys()]);
  if (asker && [...moving].some((i) => isTeammates(nodes[i], asker.id))) return null;
  return {
    blocks: [...found].map((i) => nodes[i]),
    edges: edges.filter((e) => found.has(e.from) && found.has(e.to)),
    owner: inside,
    moving,
    top,
  };
}

const createItems = tool({
  writes: true,
  description:
    "Add new items to the canvas, optionally connected with arrows. Positions and sizes are computed for you from `layout`. Connecting new items to an existing diagram lays the whole diagram out again in its current direction. Build one diagram with one call so its layout is computed as a whole.",
  schema: z.object({
    layout: z
      .enum(LAYOUTS)
      .describe(
        "mindmap: hub with branches on both sides (connect parent to child). flow_down / flow_right: flowcharts, processes, timelines, trees. row: columns side by side, e.g. kanban frames. grid: unconnected items.",
      ),
    items: z
      .array(
        z.object({
          ref: z.string().describe("Your own short name for this item, unique in this call"),
          kind: z
            .enum(["card", "sticky", "frame", "link"])
            .describe(
              "card: title plus body. sticky: one short note, uses body only. frame: titled region that groups items. link: a web page the user gave you.",
            ),
          title: z.string().max(200).optional(),
          body: z.string().max(4000).optional().describe("Plain text, no markdown"),
          color: colorName.optional(),
          url: z
            .url({ protocol: /^https?$/ })
            .optional()
            .describe("Required for link"),
          frame: z
            .string()
            .optional()
            .describe("Put the item inside this frame: a ref from this call or an existing frame id"),
        }),
      )
      .min(1)
      .max(60),
    connections: z
      .array(
        z.object({
          from: z.string().describe("ref or existing id"),
          to: z.string().describe("ref or existing id"),
        }),
      )
      .max(120)
      .optional(),
    near: z.string().optional().describe("Place the result beside this existing item"),
  }),
  run(args, ctx) {
    const { canvas, anchor, placed } = ctx;
    const { nodes, applyPatch } = canvas();
    const items = new Map(args.items.map((i) => [i.ref, i]));
    if (items.size !== args.items.length) {
      throw new ToolInputError("Every item needs a unique ref.");
    }
    for (const i of args.items) {
      if (i.kind === "link" && !i.url) {
        throw new ToolInputError(`Link "${i.ref}" needs a url.`);
      }
      if (i.frame && !items.has(i.frame) && nodes[i.frame]?.kind !== "frame") {
        throw new ToolInputError(`"${i.frame}" is not a frame.`);
      }
      if (i.frame && items.has(i.frame) && items.get(i.frame)!.kind !== "frame") {
        throw new ToolInputError(`"${i.frame}" is not a frame.`);
      }
    }
    const loose = args.items.some((i) => i.kind !== "frame" && !i.frame);
    const newFrames = args.items.filter((i) => i.kind === "frame").map((i) => i.ref);
    const allEmpty = newFrames.every((ref) => !args.items.some((i) => i.frame === ref));
    if (loose && newFrames.length > 0 && allEmpty) {
      throw new ToolInputError(
        `The frames (${newFrames.join(", ")}) would be empty with the items beside them. Set \`frame\` on each item that belongs in one.`,
      );
    }
    const ids = new Map(args.items.map((i) => [i.ref, nextId("n")]));
    const resolve = (ref: string) => {
      const found = ids.get(ref) ?? (nodes[ref] ? ref : undefined);
      if (!found) throw new ToolInputError(`"${ref}" is neither a ref nor an existing id.`);
      return found;
    };
    const edges: Edge[] = (args.connections ?? []).map((c) => ({
      from: resolve(c.from),
      to: resolve(c.to),
    }));

    const created: Record<string, CanvasNode> = {};
    const patch: Record<string, CanvasNode | Partial<CanvasNode>> = {};
    for (const i of args.items) {
      const nodeId = ids.get(i.ref)!;
      // Stickies only render their body.
      const sticky = i.kind === "sticky";
      const title = sticky ? "" : (i.title ?? "");
      const body = sticky ? [i.title, i.body].filter(Boolean).join("\n") : (i.body ?? "");
      created[nodeId] = {
        id: nodeId,
        kind: i.kind,
        x: 0,
        y: 0,
        ...sizeFor(i.kind, title, body),
        title,
        body: i.kind === "frame" ? "" : body,
        color: i.color ? COLORS[i.color] : sticky ? COLORS.yellow : undefined,
        ...(i.kind === "link" && {
          url: i.url,
          ogTitle: title || undefined,
          ogDescription: body || undefined,
        }),
      };
    }

    // Lay out each new frame's contents first, so frames have their final size.
    const topLevel = new Map<string, string>();
    const inner = new Map<string, ReturnType<typeof stack>["positions"]>();
    const intoExisting = new Map<string, string[]>();
    for (const i of args.items) {
      const nodeId = ids.get(i.ref)!;
      if (!i.frame || i.kind === "frame") topLevel.set(nodeId, nodeId);
      else if (ids.has(i.frame)) topLevel.set(nodeId, ids.get(i.frame)!);
      else intoExisting.set(i.frame, [...(intoExisting.get(i.frame) ?? []), nodeId]);
    }
    for (const frame of Object.values(created).filter((n) => n.kind === "frame")) {
      const kids = Object.values(created).filter(
        (n) => n.id !== frame.id && topLevel.get(n.id) === frame.id,
      );
      if (kids.length === 0) continue;
      const kidIds = new Set(kids.map((k) => k.id));
      const linked = edges.some((e) => kidIds.has(e.from) && kidIds.has(e.to));
      const box = linked
        ? arrange(kids, edges, "flow_down")
        : kids.length > 5
          ? arrange(kids, [], "grid")
          : stack(kids);
      inner.set(frame.id, box.positions);
      frame.width = Math.max(box.width, frame.title!.length * 10) + FRAME_PAD * 2;
      frame.height = box.height + FRAME_HEADER + FRAME_PAD;
    }

    const blocks: Block[] = Object.values(created).filter(
      (n) => topLevel.get(n.id) === n.id,
    );
    if (blocks.length > 0) {
      const lifted = edges.map((e) => ({
        from: topLevel.get(e.from) ?? e.from,
        to: topLevel.get(e.to) ?? e.to,
      }));
      // Adding to a diagram lays all of it out again, so the arrows stay clear.
      const old = placed ? null : diagramAround(ctx, edges);
      const all = old ? [...old.blocks, ...blocks] : blocks;
      const links = old
        ? [...old.edges, ...lifted.map((e) => ({ from: old.top(e.from), to: old.top(e.to) }))]
        : lifted;
      const layout = (old && layoutOf(old.blocks, old.edges)) ?? args.layout;
      const linked = links.length > 0 && (layout === "grid" || layout === "row") && old;
      const block = arrange(all, links, linked ? "flow_down" : layout);
      let centre = anchor;
      // A step added to a diagram belongs next to what it connects to.
      const joint = placed
        ? undefined
        : edges.flatMap((e) => [e.from, e.to]).find((i) => nodes[i]);
      const beside = args.near ?? joint;
      if (old) {
        // Hold the diagram's first item still and let the rest settle around it.
        const pin = old.blocks.reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a));
        centre = {
          x: pin.x - block.positions[pin.id].x + block.width / 2,
          y: pin.y - block.positions[pin.id].y + block.height / 2,
        };
      } else if (beside) {
        const n = getNode(canvas(), beside);
        centre =
          args.layout === "flow_down"
            ? { x: n.x + n.width / 2, y: n.y + n.height + 80 + block.height / 2 }
            : { x: n.x + n.width + 80 + block.width / 2, y: n.y + n.height / 2 };
      }
      const origin = findSpot(block, centre, obstaclesAt(ctx, centre, old?.moving));
      if (old) Object.assign(patch, moveBlocks(old, origin, block.positions, nodes));
      for (const b of blocks) {
        const node = created[b.id];
        node.x = origin.x + block.positions[b.id].x;
        node.y = origin.y + block.positions[b.id].y;
        for (const [kid, p] of Object.entries(inner.get(b.id) ?? {})) {
          created[kid].x = node.x + FRAME_PAD + p.x;
          created[kid].y = node.y + FRAME_HEADER + p.y;
        }
      }
    }

    // Existing frames: append below what's there, growing the frame if needed.
    for (const [frameId, kids] of intoExisting) {
      const frame = nodes[frameId];
      const width = Math.max(120, Math.min(360, frame.width - FRAME_PAD * 2));
      let y = Math.max(
        frame.y + FRAME_HEADER,
        ...childrenOf(frame, nodes).map((n) => n.y + n.height + 16),
      );
      for (const kid of kids) {
        const node = created[kid];
        if (node.width > width) {
          Object.assign(node, sizeFor(node.kind, node.title, node.body, width));
          node.width = width;
        }
        node.x = frame.x + FRAME_PAD;
        node.y = y;
        y += node.height + 16;
      }
      const height = y - 16 + FRAME_PAD - frame.y;
      if (height <= frame.height) continue;
      patch[frameId] = { ...patch[frameId], height };
      // If the taller frame would run into something, move everything below it
      // down together so those items keep their arrangement.
      const below = Object.values(nodes).filter((n) => n.y >= frame.y + frame.height);
      if (below.some((n) => overlaps({ ...frame, height }, n, 32))) {
        for (const n of below) {
          const y = (patch[n.id]?.y ?? n.y) + height - frame.height;
          patch[n.id] = { ...patch[n.id], y };
        }
      }
    }

    applyPatch({
      nodes: { ...patch, ...created },
      connections: newConnections(edges, {}),
    });
    canvas().selectNodes([]);
    canvas().fitToNodes(Object.keys(created));
    return { result: { created: Object.fromEntries(ids) } };
  },
});

function newConnections(
  edges: Edge[],
  existing: Record<string, Connection>,
): Record<string, Connection> {
  const key = (from: string, to: string) => `${from}>${to}`;
  const have = new Set(
    Object.values(existing).map((c) => key(c.fromNodeId, c.toNodeId)),
  );
  const out: Record<string, Connection> = {};
  for (const { from, to } of edges) {
    if (from === to || have.has(key(from, to))) continue;
    have.add(key(from, to));
    const cid = nextId("c");
    out[cid] = { id: cid, fromNodeId: from, toNodeId: to };
  }
  return out;
}

const updateItems = tool({
  writes: true,
  description:
    "Edit existing items: rewrite text, recolour, move or resize. Send only the fields that change. Boxes grow to fit new text on their own.",
  schema: z.object({
    updates: z
      .array(
        z.object({
          id,
          title: z.string().max(200).optional(),
          body: z.string().max(4000).optional().describe("Plain text, no markdown"),
          color: colorName.optional(),
          x: z.number().optional(),
          y: z.number().optional(),
          width: z.number().min(60).max(4000).optional(),
          height: z.number().min(40).max(4000).optional(),
        }),
      )
      .min(1)
      .max(100),
  }),
  run({ updates }, { canvas, asker }) {
    const { nodes, applyPatch } = canvas();
    const patch: Record<string, Partial<CanvasNode>> = {};
    for (const { id: nodeId, color, ...fields } of updates) {
      const node = getNode(canvas(), nodeId);
      const change: Partial<CanvasNode> = { ...fields };
      if (color) change.color = COLORS[color];
      if (node.kind === "sticky" && fields.title) {
        change.body = [fields.title, fields.body].filter(Boolean).join("\n");
        delete change.title;
      }
      if (node.kind === "link") {
        if (fields.title) change.ogTitle = fields.title;
        if (fields.body) change.ogDescription = fields.body;
      }
      const textual = node.kind === "card" || node.kind === "sticky";
      if (textual && change.body !== undefined && fields.height === undefined) {
        const needed = sizeFor(
          node.kind,
          change.title ?? node.title,
          change.body,
          fields.width ?? node.width,
        ).height;
        if (needed > node.height) change.height = needed;
      }
      // Moving a frame carries its contents, like dragging it does.
      const dx = (fields.x ?? node.x) - node.x;
      const dy = (fields.y ?? node.y) - node.y;
      if (dx || dy) {
        for (const kid of childrenOf(node, nodes)) {
          patch[kid.id] = { x: kid.x + dx, y: kid.y + dy, ...patch[kid.id] };
        }
      }
      patch[nodeId] = { ...patch[nodeId], ...change };
    }
    // A card that outgrew its spot pushes down whatever is below it.
    const now = (n: CanvasNode): CanvasNode => ({ ...n, ...patch[n.id] });
    for (const { id: nodeId, x, y, height } of updates) {
      const old = nodes[nodeId];
      const grown = now(old);
      const by = grown.height - old.height;
      if (by <= 0 || height !== undefined || x !== undefined || y !== undefined) continue;
      const below = Object.values(nodes)
        .map(now)
        .filter(
          (n) =>
            n.y >= grown.y + old.height && !(asker && isTeammates(nodes[n.id], asker.id)),
        );
      if (!below.some((n) => overlaps(grown, n, 24))) continue;
      for (const n of below) patch[n.id] = { ...patch[n.id], y: n.y + by };
    }
    applyPatch({ nodes: patch });
    return { result: { updated: updates.map((u) => u.id) } };
  },
});

const arrangeItems = tool({
  writes: true,
  description:
    "Tidy existing items into a layout, following the arrows between them. Frames bring their contents along. Use this instead of moving items one by one.",
  schema: z.object({ ids: z.array(id).min(2).max(200), layout: z.enum(LAYOUTS) }),
  run({ ids, layout }, ctx) {
    const { canvas } = ctx;
    const { nodes, connections, applyPatch } = canvas();
    const picked = [...new Set(ids)].map((i) => getNode(canvas(), i));
    // Items inside a picked frame travel with it rather than being placed alone.
    const owner = new Map<string, string>();
    for (const n of picked.filter((p) => p.kind === "frame")) {
      for (const kid of childrenOf(n, nodes)) owner.set(kid.id, n.id);
    }
    const blocks = picked.filter((n) => !owner.has(n.id));
    const edges = Object.values(connections).map((c) => ({
      from: owner.get(c.fromNodeId) ?? c.fromNodeId,
      to: owner.get(c.toNodeId) ?? c.toNodeId,
    }));
    const block = arrange(blocks, edges, layout);
    const before = boundsOf(blocks);
    const centre = {
      x: before.x + before.width / 2,
      y: before.y + before.height / 2,
    };
    const moving = new Set([...blocks.map((b) => b.id), ...owner.keys()]);
    const origin = findSpot(block, centre, obstaclesAt(ctx, centre, moving));

    applyPatch({ nodes: moveBlocks({ blocks, owner }, origin, block.positions, nodes) });
    canvas().fitToNodes(blocks.map((b) => b.id));
    return { result: { arranged: blocks.length } };
  },
});

const connectItems = tool({
  writes: true,
  description: "Add or remove arrows between existing items.",
  schema: z.object({
    add: z.array(z.object({ from: id, to: id })).max(120).optional(),
    remove: z.array(z.object({ from: id, to: id })).max(120).optional(),
  }),
  run({ add = [], remove = [] }, { canvas }) {
    const { connections, applyPatch } = canvas();
    for (const e of [...add, ...remove]) {
      getNode(canvas(), e.from);
      getNode(canvas(), e.to);
    }
    const dropped = Object.values(connections).filter((c) =>
      remove.some((r) => r.from === c.fromNodeId && r.to === c.toNodeId),
    );
    const added = newConnections(add, connections);
    applyPatch({
      connections: {
        ...Object.fromEntries(dropped.map((c) => [c.id, null])),
        ...added,
      },
    });
    return {
      result: { added: Object.keys(added).length, removed: dropped.length },
    };
  },
});

const deleteItems = tool({
  writes: true,
  description:
    "Delete items along with their arrows and comments. Only when the user asked for something to be removed or replaced.",
  schema: z.object({ ids: z.array(id).min(1).max(200) }),
  run({ ids }, { canvas }) {
    ids.forEach((i) => getNode(canvas(), i));
    canvas().applyPatch({ nodes: Object.fromEntries(ids.map((i) => [i, null])) });
    return { result: { deleted: ids } };
  },
});

const STROKE_COLOR = "#7ad7ff";

function ellipsePoints(e: {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  start?: number;
  end?: number;
}) {
  const start = e.start ?? 0;
  const sweep = (e.end ?? start + 360) - start;
  return Array.from({ length: 49 }, (_, i) => {
    const angle = ((start + (sweep * i) / 48) * Math.PI) / 180;
    return { x: e.cx + e.rx * Math.cos(angle), y: e.cy + e.ry * Math.sin(angle) };
  });
}

const drawSketch = tool({
  writes: true,
  description:
    "Draw freehand line art such as an icon, a simple figure or an axis. Not for diagrams made of text: use create_items for those.",
  schema: z.object({
    strokes: z
      .array(
        z.object({
          points: z
            .array(z.object({ x: z.number(), y: z.number() }))
            .min(2)
            .max(200)
            .optional()
            .describe("Straight-sided line through these points, on a 1000x1000 board with y pointing down"),
          ellipse: z
            .object({
              cx: z.number(),
              cy: z.number(),
              rx: z.number().positive(),
              ry: z.number().positive(),
              start: z.number().min(-360).max(360).optional(),
              end: z.number().min(-360).max(360).optional(),
            })
            .optional()
            .describe(
              "Circle, ellipse or arc, instead of points. start and end are degrees clockwise from the right: 0 to 180 is the bottom half (a smile), 180 to 360 the top half.",
            ),
          color: colorName.optional(),
        }),
      )
      .min(1)
      .max(40),
    size: z.number().min(80).max(1200).optional().describe("Longest side on the canvas, default 360"),
  }),
  run({ strokes, size = 360 }, ctx) {
    const { canvas, anchor } = ctx;
    const lines = strokes.map(({ points, ellipse, color }) => {
      if (ellipse) return { color, points: ellipsePoints(ellipse) };
      if (points) return { color, points };
      throw new ToolInputError("Every stroke needs points or an ellipse.");
    });
    const all = lines.flatMap((s) => s.points.map((p) => ({ ...p, width: 0, height: 0 })));
    const box = boundsOf(all);
    const scale = size / Math.max(box.width, box.height, 1);
    const origin = findSpot(
      { width: box.width * scale, height: box.height * scale },
      anchor,
      obstaclesAt(ctx, anchor),
    );
    const created: string[] = [];
    for (const stroke of lines) {
      const world: number[] = [];
      stroke.points.forEach((p, i) => {
        const x = origin.x + (p.x - box.x) * scale;
        const y = origin.y + (p.y - box.y) * scale;
        if (i > 0) {
          // Strokes render smoothed; close-set points keep corners sharp.
          const [px, py] = world.slice(-2);
          const steps = Math.ceil(Math.hypot(x - px, y - py) / 8);
          for (let s = 1; s < steps; s++) {
            world.push(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps);
          }
        }
        world.push(x, y);
      });
      const made = canvas().createDrawingNode(
        world.map((v) => Math.round(v * 10) / 10),
        stroke.color ? COLORS[stroke.color] : STROKE_COLOR,
        3,
      );
      if (made) created.push(made);
    }
    canvas().selectNodes([]);
    canvas().fitToNodes(created);
    return { result: { created } };
  },
});

const readItems = tool({
  writes: false,
  description:
    "Read items in full, including text the canvas summary truncated and their comment threads.",
  schema: z.object({ ids: z.array(id).min(1).max(100) }),
  run({ ids }, { canvas }) {
    const { nodes, threads } = canvas();
    return {
      result: {
        items: ids.map((i) => ({
          ...describeNode(getNode(canvas(), i), nodes),
          comments: Object.values(threads)
            .filter((t) => t.nodeId === i)
            .flatMap((t) =>
              t.messages.map((m) => ({
                author: m.authorName,
                text: m.body,
                resolved: t.resolved,
              })),
            ),
        })),
      },
    };
  },
});

const lookAtCanvas = tool({
  writes: false,
  needs: "snapshot",
  description:
    "Get a picture of the canvas, or of specific items. Use it to see drawings, images, colours and spatial arrangement, or to check how your changes turned out.",
  schema: z.object({
    ids: z.array(id).max(200).optional().describe("Leave out for the whole canvas"),
  }),
  async run({ ids }, { canvas, snapshot }) {
    const targets = ids?.length ? ids : Object.keys(canvas().nodes);
    targets.forEach((i) => getNode(canvas(), i));
    if (targets.length === 0) return { result: { note: "The canvas is empty." } };
    return {
      result: { note: "The picture is attached." },
      images: [await snapshot!(targets)],
    };
  },
});

const focusItems = tool({
  writes: false,
  description: "Select existing items and scroll to them, when the user asks where something is. Not needed after creating or arranging: that already happens.",
  schema: z.object({ ids: z.array(id).min(1).max(200) }),
  run({ ids }, { canvas }) {
    ids.forEach((i) => getNode(canvas(), i));
    canvas().selectNodes(ids);
    canvas().fitToNodes(ids);
    return { result: { focused: ids.length } };
  },
});

const memoryId = z.string().describe("Id from <memory>");

const updateMemory = tool({
  writes: true,
  needs: "memory",
  description:
    "Correct one of the notes in <memory>, only when the asker explicitly tells you to. New and changed facts are saved on their own after you reply.",
  schema: z.object({ id: memoryId, text: z.string().trim().min(1).max(1000) }),
  async run({ id, text }, { memory }) {
    await memory!.update(id, text);
    return { result: { updated: id } };
  },
});

const forgetMemory = tool({
  writes: true,
  needs: "memory",
  description: "Delete a note from <memory> when the user asks you to forget it.",
  schema: z.object({ id: memoryId }),
  async run({ id }, { memory }) {
    await memory!.remove(id);
    return { result: { forgotten: id } };
  },
});

// ─── registry ───────────────────────────────────────────────────────────────

export const CANVAS_TOOLS: Record<string, CanvasTool> = {
  create_items: createItems,
  update_items: updateItems,
  arrange_items: arrangeItems,
  connect_items: connectItems,
  delete_items: deleteItems,
  draw_sketch: drawSketch,
  read_items: readItems,
  look_at_canvas: lookAtCanvas,
  focus_items: focusItems,
  update_memory: updateMemory,
  forget_memory: forgetMemory,
};

/** `has` lists the optional parts of ToolContext the caller provides. */
export function toolSpecs(
  canEdit: boolean,
  has: ("snapshot" | "memory" | "asker")[] = ["snapshot", "memory", "asker"],
): ToolSpec[] {
  return Object.entries(CANVAS_TOOLS)
    .filter(([, t]) => (canEdit || !t.writes) && (!t.needs || has.includes(t.needs)))
    .map(([name, t]) => {
      const parameters = z.toJSONSchema(t.schema);
      delete parameters.$schema;
      if (t.writes && !t.needs && has.includes("asker")) {
        parameters.properties = {
          ...parameters.properties,
          [OVERRIDE]: {
            type: "boolean",
            description:
              "Leave out. Only for changing or connecting to items made by someone other than the asker, when the asker’s message names that person or clearly asks for their items.",
          },
        };
      }
      return { name, description: t.description, parameters };
    });
}

/** Restores every record that differs between two canvas states. */
export function invert(before: CanvasPort, after: CanvasPort): CanvasPatch {
  const table = <T extends { id: string }>(a: Record<string, T>, b: Record<string, T>) => {
    const out: Record<string, T | { [K in keyof T]?: T[K] | null } | null> = {};
    for (const key of Object.keys({ ...a, ...b })) {
      if (a[key] === b[key]) continue;
      if (!a[key]) out[key] = null;
      else if (!b[key]) out[key] = a[key];
      else {
        // Only the fields that changed, so later edits by others survive undo.
        const fields: { [K in keyof T]?: T[K] | null } = {};
        for (const f of Object.keys({ ...a[key], ...b[key] }) as (keyof T)[]) {
          if (a[key][f] !== b[key][f]) fields[f] = a[key][f] ?? null;
        }
        out[key] = fields;
      }
    }
    return out;
  };
  return {
    nodes: table(before.nodes, after.nodes),
    connections: table(before.connections, after.connections),
    threads: table(before.threads, after.threads),
  };
}

/** Validates and runs one call. Failures come back as results, so the model can
 *  correct itself. The caller must throw the canvas away after a failure: a
 *  refused change has already been made to it. */
export async function runTool(
  call: { id: string; name: string; args: Record<string, unknown> },
  ctx: ToolContext,
  canEdit: boolean,
): Promise<{ toolResult: ToolResult; ok: boolean; undo?: CanvasPatch }> {
  const fail = (error: string) => ({
    ok: false,
    toolResult: { id: call.id, name: call.name, result: { error } },
  });
  const def = Object.hasOwn(CANVAS_TOOLS, call.name) ? CANVAS_TOOLS[call.name] : null;
  if (!def) return fail(`There is no tool called ${call.name}.`);
  if (def.writes && !canEdit) return fail("The user can only view this canvas.");
  if (def.needs && !ctx[def.needs]) return fail(`${call.name} isn’t available here.`);
  const args = def.schema.safeParse(call.args);
  if (!args.success) return fail(z.prettifyError(args.error));

  try {
    const before = ctx.canvas();
    const pending = def.run(args.data, ctx);
    // Writes are synchronous, so this diff holds the tool's changes and nobody else's.
    const undo = def.writes && def.needs !== "memory" ? invert(before, ctx.canvas()) : undefined;
    if (undo && ctx.asker && call.args[OVERRIDE] !== true) {
      const problem = trespass(before, ctx.canvas(), ctx.asker, call.name === "create_items");
      if (problem) return fail(problem);
    }
    const { result, images } = await pending;
    return {
      ok: true,
      undo,
      toolResult: { id: call.id, name: call.name, result, images },
    };
  } catch (err) {
    if (err instanceof ToolInputError) return fail(err.message);
    console.error(`[copilot] ${call.name} failed`, err);
    return fail("The tool failed unexpectedly.");
  }
}
