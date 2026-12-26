import assert from "node:assert/strict";
import { test } from "node:test";
import { runTool, type ToolContext } from "@/lib/ai/canvas-tools";
import { createCanvasStore } from "@/store/canvas-store";
import { historyFrom } from "./agent";
import type { ChatEntry } from "./protocol";

/** Two people, each with a two-step flowchart, side by side. */
function sharedCanvas(asker: string, selected: string[] = []) {
  const store = createCanvasStore();
  const node = (id: string, by: string, x: number, y: number) => ({
    id, kind: "card" as const, x, y, width: 200, height: 80, title: id, author: { id: by, name: by },
  });
  store.setState({
    currentActor: { id: asker, name: asker, color: "#fff" },
    nodes: {
      a1: node("a1", "ana", 0, 0),
      a2: node("a2", "ana", 0, 400),
      b1: node("b1", "bo", 400, 0),
      b2: node("b2", "bo", 400, 400),
    },
    connections: {
      ca: { id: "ca", fromNodeId: "a1", toNodeId: "a2" },
      cb: { id: "cb", fromNodeId: "b1", toNodeId: "b2" },
    },
  });
  const ctx: ToolContext = {
    canvas: store.getState,
    anchor: { x: 500, y: 240 },
    asker: { id: asker, selected },
  };
  const call = (name: string, args: Record<string, unknown>) =>
    runTool({ id: "1", name, args }, ctx, true);
  return { store, call };
}

test("a teammate's items are off limits unless the asker meant them", async () => {
  const refused: [string, Record<string, unknown>][] = [
    ["arrange_items", { ids: ["a1", "a2", "b1", "b2"], layout: "flow_right" }],
    ["connect_items", { add: [{ from: "a2", to: "b1" }] }],
    ["delete_items", { ids: ["b1"] }],
    ["update_items", { updates: [{ id: "b1", color: "green" }] }],
    [
      "create_items",
      {
        layout: "flow_down",
        items: [{ ref: "x", kind: "card", title: "x" }],
        connections: [{ from: "b2", to: "x" }],
      },
    ],
  ];
  for (const [name, args] of refused) {
    const { ok, undo, toolResult } = await sharedCanvas("ana").call(name, args);
    assert.equal(ok, false, name);
    assert.equal(undo, undefined);
    assert.match(String(toolResult.result.error), /bo’s items/);
    const meant = await sharedCanvas("ana").call(name, { ...args, teammate_items_ok: true });
    assert.equal(meant.ok, true, name);
  }
  const pointed = sharedCanvas("ana", ["b1"]);
  assert.equal((await pointed.call("delete_items", { ids: ["b1"] })).ok, true);
  const own = sharedCanvas("ana");
  assert.equal(
    (await own.call("arrange_items", { ids: ["a1", "a2"], layout: "flow_down" })).ok,
    true,
  );
});

test("new work stays out of the gaps in a teammate's diagram", async () => {
  const { store, call } = sharedCanvas("ana");
  // The anchor sits between b1 and b2, where there's room for a card.
  const { toolResult } = await call("create_items", {
    layout: "grid",
    items: [{ ref: "x", kind: "card", title: "x" }],
  });
  const { x, y, width, height, author } =
    store.getState().nodes[(toolResult.result.created as Record<string, string>).x];
  assert(x + width <= 400 || x >= 600 || y + height <= 0 || y >= 480);
  assert.deepEqual(author, { id: "ana", name: "ana" });
});

test("the model hears only the asker's side of the chat", () => {
  const entry = (authorId: string, prompt: string) =>
    ({ authorId, prompt, reply: "ok", status: "done", steps: [] }) as unknown as ChatEntry;
  const log = historyFrom([entry("ana", "login chart"), entry("bo", "refund chart")], "ana");
  assert.deepEqual(log.map((m) => (m.role === "tool" ? "" : m.text)), ["login chart", "ok"]);
});
