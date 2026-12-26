import * as Y from "yjs";
import {
  clientMessageSchema,
  isActive,
  type ChatEntry,
  type ServerMessage,
} from "./protocol";

const MAX_QUEUED = 20;
const MAX_QUEUED_EACH = 5;
const HISTORY_CAP = 60;

/** One browser tab's connection, as the sync server authenticated it. */
export type Peer = {
  id: string;
  userId: string;
  name: string;
  color: string;
  canEdit: boolean;
  send: (message: ServerMessage) => void;
};

/** The shared chat of one workspace. Lives in the sync server. */
export class CopilotQueue {
  private map: Y.Map<Y.Map<unknown>>;
  /** Which tab runs each active entry. */
  private owners = new Map<string, Peer>();
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private doc: Y.Doc,
    private graceMs = 20_000,
  ) {
    this.map = doc.getMap("copilot");
  }

  entries(): ChatEntry[] {
    return [...this.map.values()]
      .map((e) => e.toJSON() as ChatEntry)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Put saved entries back. Unfinished ones wait briefly for their tab. */
  load(saved: ChatEntry[]) {
    this.doc.transact(() => {
      for (const e of saved) {
        if (!this.map.has(e.id)) this.map.set(e.id, new Y.Map(Object.entries(e)));
      }
    });
    for (const e of saved) if (isActive(e)) this.orphan(e.id);
  }

  receive(peer: Peer, raw: string) {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const msg = parsed.data;

    switch (msg.type) {
      case "ask": {
        if (this.map.has(msg.id)) return;
        const waiting = this.entries().filter(isActive);
        if (
          waiting.length >= MAX_QUEUED ||
          waiting.filter((e) => e.authorId === peer.userId).length >= MAX_QUEUED_EACH
        ) {
          peer.send({
            type: "rejected",
            id: msg.id,
            message: "The queue is full. Let a few requests finish first.",
          });
          return;
        }
        this.add({
          id: msg.id,
          authorId: peer.userId,
          authorName: peer.name,
          authorColor: peer.color,
          prompt: msg.prompt,
          contextCount: msg.contextCount,
          status: "queued",
          reply: "",
          steps: [],
          error: null,
          waiting: null,
          undo: "",
          undone: false,
          createdAt: 0,
        });
        this.owners.set(msg.id, peer);
        this.advance();
        return;
      }

      case "update": {
        const entry = this.get(msg.id);
        if (!entry || entry.authorId !== peer.userId) return;
        const { done, undo, ...patch } = msg.patch;
        // Anyone who can edit may press Undo, which replays this patch with
        // their permissions. Never take one from a viewer.
        if (undo !== undefined && peer.canEdit) this.set(msg.id, { undo });
        if (entry.status !== "running") {
          if (!done) peer.send({ type: "stop", id: msg.id });
          return;
        }
        this.claim(msg.id, peer);
        this.set(msg.id, patch);
        if (done) this.finish(msg.id, patch.error ? "failed" : "done");
        return;
      }

      case "here":
        for (const id of msg.ids) {
          const entry = this.get(id);
          if (entry && entry.authorId !== peer.userId) continue;
          if (!entry || !isActive(entry)) {
            peer.send({ type: "stop", id });
            continue;
          }
          this.claim(id, peer);
          if (entry.status === "running") peer.send({ type: "run", id });
        }
        return;

      case "stop": {
        const entry = this.get(msg.id);
        if (!entry || !isActive(entry)) return;
        if (!peer.canEdit && entry.authorId !== peer.userId) return;
        this.owners.get(msg.id)?.send({ type: "stop", id: msg.id });
        this.finish(msg.id, "stopped");
        return;
      }

      case "undone":
        if (peer.canEdit && this.get(msg.id)) this.set(msg.id, { undone: true });
        return;

      case "clear":
        if (!peer.canEdit) return;
        for (const [id, owner] of this.owners) owner.send({ type: "stop", id });
        this.dispose();
        this.doc.transact(() => this.map.clear());
        return;
    }
  }

  /** A tab disconnected. It may just be a network blip, so give it a moment. */
  leave(peerId: string) {
    for (const [id, owner] of this.owners) {
      if (owner.id === peerId) this.orphan(id);
    }
  }

  dispose() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.owners.clear();
  }

  private get(id: string): ChatEntry | undefined {
    return this.map.get(id)?.toJSON() as ChatEntry | undefined;
  }

  private set(id: string, patch: Partial<ChatEntry>) {
    const entry = this.map.get(id);
    if (!entry) return;
    this.doc.transact(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) entry.set(k, v);
      }
    });
  }

  private add(entry: ChatEntry) {
    const all = this.entries();
    entry.createdAt = Math.max(Date.now(), (all.at(-1)?.createdAt ?? 0) + 1);
    const old = all.filter((e) => !isActive(e)).slice(0, Math.max(0, all.length + 1 - HISTORY_CAP));
    this.doc.transact(() => {
      for (const e of old) this.map.delete(e.id);
      this.map.set(entry.id, new Y.Map(Object.entries(entry)));
    });
  }

  private claim(id: string, peer: Peer) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.owners.set(id, peer);
  }

  private orphan(id: string) {
    this.owners.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => {
        const entry = this.get(id);
        if (!entry || !isActive(entry)) return;
        this.set(id, { error: `${entry.authorName} disconnected before this finished.` });
        this.finish(id, "stopped");
      }, this.graceMs),
    );
  }

  private finish(id: string, status: ChatEntry["status"]) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.owners.delete(id);
    this.set(id, { status, waiting: null });
    this.advance();
  }

  /** Start the oldest queued entry if nothing is running. */
  private advance() {
    const all = this.entries();
    if (all.some((e) => e.status === "running")) return;
    const next = all.find((e) => e.status === "queued");
    if (!next) return;
    this.set(next.id, { status: "running" });
    this.owners.get(next.id)?.send({ type: "run", id: next.id });
  }
}
