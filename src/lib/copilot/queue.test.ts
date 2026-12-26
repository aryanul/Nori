import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import type { ClientMessage, ServerMessage } from "./protocol";
import { CopilotQueue, type Peer } from "./queue";

function room(graceMs = 5) {
  const queue = new CopilotQueue(new Y.Doc(), graceMs);
  const join = (userId: string, canEdit = true, id = `${userId}-tab`) => {
    const inbox: ServerMessage[] = [];
    const peer: Peer = { id, userId, name: userId, color: "#fff", canEdit, send: (m) => inbox.push(m) };
    const say = (m: ClientMessage) => queue.receive(peer, JSON.stringify(m));
    return { inbox, say, ask: (key: string) => say({ type: "ask", id: `prompt-${key}`, prompt: key, contextCount: 0 }) };
  };
  const status = () => queue.entries().map((e) => `${e.prompt}:${e.status}`);
  return { queue, join, status };
}
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("prompts from several people run one at a time, in order", () => {
  const { join, status } = room();
  const ana = join("ana");
  const bo = join("bo");
  ana.ask("a");
  bo.ask("b");
  ana.ask("c");
  assert.deepEqual(status(), ["a:running", "b:queued", "c:queued"]);
  assert.deepEqual(bo.inbox, []);

  ana.say({ type: "update", id: "prompt-a", patch: { reply: "hi", done: true } });
  assert.deepEqual(status(), ["a:done", "b:running", "c:queued"]);
  assert.deepEqual(bo.inbox, [{ type: "run", id: "prompt-b" }]);

  // Anyone who can edit may cancel a prompt that's holding things up.
  ana.say({ type: "stop", id: "prompt-b" });
  assert.deepEqual(status(), ["a:done", "b:stopped", "c:running"]);
  assert.deepEqual(bo.inbox.at(-1), { type: "stop", id: "prompt-b" });
});

test("nobody can write as someone else, and viewers can only chat", () => {
  const { queue, join, status } = room();
  const ana = join("ana");
  const eve = join("eve", false);
  ana.ask("a");
  eve.say({ type: "update", id: "prompt-a", patch: { reply: "forged", done: true } });
  eve.say({ type: "stop", id: "prompt-a" });
  eve.say({ type: "clear" });
  assert.deepEqual(status(), ["a:running"]);
  assert.equal(queue.entries()[0].reply, "");

  ana.say({ type: "update", id: "prompt-a", patch: { done: true } });
  eve.ask("e");
  eve.say({ type: "update", id: "prompt-e", patch: { undo: "[]", reply: "ok", done: true } });
  const last = queue.entries().at(-1)!;
  assert.equal(last.status, "done");
  assert.equal(last.undo, "", "an editor would replay a viewer's patch with their own rights");
});

test("a lost tab frees the queue, but a quick reconnect keeps its place", async () => {
  const { queue, join, status } = room(30);
  const ana = join("ana");
  const bo = join("bo");
  ana.ask("a");
  bo.ask("b");

  queue.leave("ana-tab");
  const back = join("ana", true, "ana-tab-2");
  back.say({ type: "here", ids: ["prompt-a"] });
  await later(50);
  assert.deepEqual(status(), ["a:running", "b:queued"]);

  queue.leave("ana-tab-2");
  await later(50);
  assert.deepEqual(status(), ["a:stopped", "b:running"]);
  queue.dispose();
});

test("unfinished prompts from before a restart don't block the queue", async () => {
  const before = room();
  before.join("ana").ask("a");
  const { queue, join, status } = room();
  queue.load(before.queue.entries());
  join("bo").ask("b");
  await later(30);
  assert.deepEqual(status(), ["a:stopped", "b:running"]);
  queue.dispose();
});
