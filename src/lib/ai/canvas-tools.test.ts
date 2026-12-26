import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { useCanvasStore } from "@/store/canvas-store";
import { CANVAS_TOOLS, runTool, toolSpecs, type ToolContext } from "./canvas-tools";
import { arrange, contains, LAYOUTS, overlaps, type Box } from "./layout";

const store = useCanvasStore;
const ctx: ToolContext = {
  canvas: store.getState,
  anchor: { x: 0, y: 0 },
  snapshot: async () => ({ mimeType: "image/jpeg", data: "" }),
};
const call = (name: string, args: Record<string, unknown>, canEdit = true) =>
  runTool({ id: "1", name, args }, ctx, canEdit);

const node = (id: string, x: number, y: number, extra = {}) => ({
  id, kind: "card" as const, x, y, width: 240, height: 100, title: id, body: "", ...extra,
});

function assertNoOverlap(boxes: (Box & { id: string })[]) {
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => assert(!overlaps(a, b), `${a.id} covers ${b.id}`)),
  );
}

beforeEach(() =>
  store.getState().hydrate({ workspaceId: "w", nodes: [], connections: [] }),
);

test("every layout keeps blocks apart, including on cycles and islands", () => {
  const blocks = Array.from({ length: 14 }, (_, i) => ({
    id: `b${i}`, width: 120 + (i % 4) * 60, height: 60 + (i % 3) * 50,
  }));
  const edges = [
    [0, 1], [0, 2], [0, 3], [1, 4], [1, 5], [2, 6], [6, 0], [3, 7], [7, 8], [8, 3], [10, 11],
  ].map(([a, b]) => ({ from: `b${a}`, to: `b${b}` }));
  for (const layout of LAYOUTS) {
    const { positions } = arrange(blocks, edges, layout);
    assertNoOverlap(blocks.map((b) => ({ ...b, ...positions[b.id] })));
  }
});

test("flow layouts put an arrow's target after its source", () => {
  const blocks = ["a", "b", "c"].map((id) => ({ id, width: 100, height: 50 }));
  const edges = [{ from: "c", to: "b" }, { from: "b", to: "a" }];
  const { positions: p } = arrange(blocks, edges, "flow_down");
  assert(p.c.y < p.b.y && p.b.y < p.a.y);
});

test("create_items avoids existing work, fills frames, and undoes cleanly", async () => {
  store.getState().applyPatch({ nodes: { old: node("old", -120, -50) } });
  const before = store.getState();
  const { ok, undo } = await call("create_items", {
    layout: "row",
    items: [
      { ref: "todo", kind: "frame", title: "To do" },
      { ref: "a", kind: "card", title: "A", body: "text ".repeat(60), frame: "todo" },
      { ref: "b", kind: "sticky", body: "B", frame: "todo" },
      { ref: "c", kind: "card", title: "C" },
    ],
    connections: [{ from: "a", to: "old" }],
  });
  assert(ok);
  const { nodes, connections } = store.getState();
  const all = Object.values(nodes);
  const frame = all.find((n) => n.kind === "frame")!;
  assertNoOverlap(all.filter((n) => n !== frame));
  assert(!overlaps(frame, nodes.old));
  assert.equal(all.filter((n) => n !== frame && contains(frame, n)).length, 2);
  assert.equal(Object.keys(connections).length, 1);

  store.getState().applyPatch(undo!);
  assert.deepEqual(store.getState().nodes, before.nodes);
  assert.deepEqual(store.getState().connections, {});
});

test("a frame that grows pushes what's below it down, contents included", async () => {
  const frame = (id: string, y: number) =>
    node(id, 0, y, { kind: "frame" as const, width: 300, height: 200 });
  store.getState().applyPatch({
    nodes: { top: frame("top", 0), a: node("a", 24, 56), low: frame("low", 240), b: node("b", 24, 296) },
  });
  const { ok, undo } = await call("create_items", {
    layout: "grid",
    items: [{ ref: "n", kind: "card", title: "N", body: "text ".repeat(30), frame: "top" }],
  });
  assert(ok);
  const { top, low, b } = store.getState().nodes;
  assert(top.height > 200 && !overlaps(top, low) && contains(low, b));
  assert.equal(b.y - low.y, 56);
  store.getState().applyPatch(undo!);
  assert.equal(store.getState().nodes.low.y, 240);
});

test("undo restores deletions and keeps other people's later edits", async () => {
  store.getState().applyPatch({
    nodes: { a: node("a", 0, 0), b: node("b", 400, 0) },
    connections: { c: { id: "c", fromNodeId: "a", toNodeId: "b" } },
  });
  const moved = await call("update_items", { updates: [{ id: "a", title: "new" }] });
  store.getState().patchNode("a", { x: 999 });
  store.getState().applyPatch(moved.undo!);
  assert.equal(store.getState().nodes.a.title, "a");
  assert.equal(store.getState().nodes.a.x, 999);

  const deleted = await call("delete_items", { ids: ["b"] });
  assert.deepEqual(store.getState().connections, {});
  store.getState().applyPatch(deleted.undo!);
  assert(store.getState().nodes.b && store.getState().connections.c);
});

test("sketches accept arcs and any coordinate scale", async () => {
  const { ok } = await call("draw_sketch", {
    strokes: [
      { ellipse: { cx: 5000, cy: 5000, rx: 400, ry: 400 } },
      { ellipse: { cx: 5000, cy: 5100, rx: 200, ry: 100, start: 0, end: 180 } },
    ],
    size: 200,
  });
  assert(ok);
  const [face, smile] = Object.values(store.getState().nodes);
  assert(face.width > 195 && face.width < 215);
  assert(smile.height < smile.width / 2 && contains(face, smile));
});

test("bad calls come back as errors and change nothing", async () => {
  const before = store.getState().nodes;
  const card = { ref: "x", kind: "card", title: "X" };
  const bad = [
    call("nope", {}),
    call("toString", {}),
    call("delete_items", { ids: ["ghost"] }),
    call("create_items", { layout: "spiral", items: [card] }),
    call("create_items", { layout: "grid", items: [card], connections: [{ from: "x", to: "ghost" }] }),
    call("create_items", { layout: "grid", items: [{ ref: "l", kind: "link", url: "javascript:alert(1)" }] }),
    call("create_items", { layout: "row", items: [card, { ref: "f", kind: "frame", title: "F" }] }),
    call("create_items", { layout: "grid", items: [card] }, false),
  ];
  for (const r of await Promise.all(bad)) {
    assert.equal(r.ok, false);
    assert.equal(typeof r.toolResult.result.error, "string");
  }
  assert.equal(store.getState().nodes, before);
});

test("viewers are only offered tools that can't write", () => {
  const names = toolSpecs(false).map((t) => t.name);
  assert(names.length > 0 && names.every((n) => !CANVAS_TOOLS[n].writes));
  assert.equal(toolSpecs(true).length, Object.keys(CANVAS_TOOLS).length);
});

test("expanding a diagram lays all of it out again, and undo puts it back", async () => {
  await call("create_items", {
    layout: "flow_down",
    items: ["a", "b", "c", "d"].map((ref) => ({ ref, kind: "card", title: ref })),
    connections: [["a", "b"], ["b", "c"], ["c", "d"]].map(([from, to]) => ({ from, to })),
  });
  const before = store.getState().nodes;
  const byTitle = () =>
    Object.fromEntries(Object.values(store.getState().nodes).map((n) => [n.title, n]));
  const ids = byTitle();
  const { undo } = await call("create_items", {
    layout: "grid",
    items: ["b1", "b2", "c1"].map((ref) => ({ ref, kind: "card", title: ref })),
    connections: [
      { from: ids.b.id, to: "b1" }, { from: ids.b.id, to: "b2" }, { from: ids.c.id, to: "c1" },
    ],
  });
  const now = byTitle();
  assertNoOverlap(Object.values(now));
  assert.equal(now.a.y, ids.a.y);
  assert.equal(now.b1.y, now.c.y);
  assert.equal(now.c1.y, now.d.y);
  store.getState().applyPatch(undo!);
  assert.deepEqual(store.getState().nodes, before);
});

test("a card that grows with its text pushes the ones below down", async () => {
  store.getState().applyPatch({
    nodes: { a: node("a", 0, 0), a2: node("a2", 300, 0), b: node("b", 0, 128), c: node("c", 0, 256) },
  });
  const body = "text ".repeat(60);
  await call("update_items", { updates: [{ id: "a", body }, { id: "a2", body }] });
  const { nodes } = store.getState();
  assertNoOverlap(Object.values(nodes));
  assert.equal(nodes.c.y - nodes.b.y, 128);
  assert.equal(nodes.b.y - nodes.a.height, 28);
});

test("a new diagram keeps clear of a frame in the middle of the screen", async () => {
  store.getState().applyPatch({
    nodes: { f: node("f", -200, -300, { kind: "frame", width: 400, height: 600 }) },
  });
  await call("create_items", { layout: "row", items: [{ ref: "a", kind: "card", title: "A" }] });
  assertNoOverlap(Object.values(store.getState().nodes));
});

test("a grid keeps each linked group together", () => {
  const blocks = ["hub", "x", "a", "b", "c", "s1", "s2"].map((id) => ({ id, width: 200, height: 80 }));
  const edges = [["hub", "a"], ["hub", "b"], ["hub", "c"], ["s1", "s2"]].map(([from, to]) => ({ from, to }));
  const { positions: p } = arrange(blocks, edges, "grid");
  assertNoOverlap(blocks.map((b) => ({ ...b, ...p[b.id] })));
  for (const id of ["a", "b", "c"]) assert.equal(Math.abs(p[id].x - p.hub.x), 296);
  assert.equal(p.s2.x, p.s1.x);
});
