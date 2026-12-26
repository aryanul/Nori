import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";
import type { ServerMessage } from "./protocol";
import { CopilotQueue, type Job, type Peer } from "./queue";

function room(limitMs?: number) {
  const peers: Peer[] = [];
  const jobs: (Job & { end: (error?: string) => void })[] = [];
  const queue = new CopilotQueue(new Y.Doc(), {
    limitMs,
    peers: () => peers,
    run: (job) =>
      new Promise((resolve) => jobs.push({ ...job, end: (e) => resolve(e ?? null) })),
  });
  const join = (userId: string, canEdit = true) => {
    const inbox: ServerMessage[] = [];
    const peer: Peer = {
      id: `${userId}-tab`,
      userId,
      name: userId,
      color: "#fff",
      canEdit,
      send: (m) => inbox.push(m),
    };
    peers.push(peer);
    const say = (m: object) => queue.receive(peer, JSON.stringify(m));
    const ask = (key: string) =>
      say({
        type: "ask",
        id: `prompt-${key}`,
        prompt: key,
        selection: [],
        target: null,
        anchor: { x: 0, y: 0 },
        visible: { x: 0, y: 0, width: 1, height: 1 },
      });
    return { inbox, say, ask, leave: () => peers.splice(peers.indexOf(peer), 1) };
  };
  const status = () => queue.entries().map((e) => `${e.prompt}:${e.status}`);
  return { queue, join, status, jobs };
}
const later = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test("prompts run one at a time, in order, even if the asker leaves", async () => {
  const { join, status, jobs } = room();
  const ana = join("ana");
  const bo = join("bo");
  ana.ask("a");
  ana.ask("a"); // resent after a reconnect
  bo.ask("b");
  bo.ask("c");
  assert.deepEqual(status(), ["a:running", "b:queued", "c:queued"]);
  ana.leave();
  jobs[0].update({ reply: "hi" });
  jobs[0].end();
  await later();
  assert.deepEqual(status(), ["a:done", "b:running", "c:queued"]);

  bo.say({ type: "stop", id: "prompt-b" });
  assert.equal(jobs[1].signal.aborted, true);
  assert.deepEqual(status(), ["a:done", "b:stopped", "c:running"]);
  jobs[1].update({ reply: "too late" });
  jobs[1].end();
  await later();
  assert.deepEqual(status(), ["a:done", "b:stopped", "c:running"]);
});

test("viewers can stop only their own prompts, and can't clear the chat", () => {
  const { join, status } = room();
  join("ana").ask("a");
  const eve = join("eve", false);
  eve.ask("e");
  eve.say({ type: "stop", id: "prompt-a" });
  eve.say({ type: "clear" });
  assert.deepEqual(status(), ["a:running", "e:queued"]);
  eve.say({ type: "stop", id: "prompt-e" });
  assert.deepEqual(status(), ["a:running", "e:stopped"]);
});

test("a stuck run gives way to the next prompt", async () => {
  const { join, status } = room(20);
  const ana = join("ana");
  ana.ask("a");
  ana.ask("b");
  await later(30);
  assert.deepEqual(status(), ["a:failed", "b:running"]);
});

test("pictures come from the asker or an editor, never from a viewer", async () => {
  const { join, jobs } = room();
  const ana = join("ana");
  const eve = join("eve", false);
  const bo = join("bo");
  ana.ask("a");
  ana.leave();
  const picture = jobs[0].picture(["n1"]);
  const wanted = bo.inbox.at(-1) as { request: string };
  assert.deepEqual(eve.inbox, []);
  eve.say({ type: "picture", request: wanted.request, data: "forged" });
  bo.say({ type: "picture", request: wanted.request, data: "real" });
  assert.equal(await picture, "real");
});

test("prompts cut off by a restart don't block the queue", () => {
  const before = room();
  before.join("ana").ask("a");
  const { queue, join, status } = room();
  queue.load(before.queue.entries());
  join("bo").ask("b");
  assert.deepEqual(status(), ["a:stopped", "b:running"]);
});
