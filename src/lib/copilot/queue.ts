import * as Y from "yjs";
import {
  clientMessageSchema,
  isActive,
  type Ask,
  type ChatEntry,
  type EntryPatch,
  type ServerMessage,
} from "./protocol";

const MAX_QUEUED = 20;
const MAX_QUEUED_EACH = 5;
const HISTORY_CAP = 60;
/** One stuck run must not hold up the whole team. */
const RUN_LIMIT_MS = 5 * 60_000;
const PICTURE_TIMEOUT_MS = 10_000;

/** One browser tab's connection, as the sync server authenticated it. */
export type Peer = {
  id: string;
  userId: string;
  name: string;
  color: string;
  canEdit: boolean;
  send: (message: ServerMessage) => void;
};

export type Job = {
  ask: Ask;
  asker: Peer;
  /** The chat before this prompt, oldest first. */
  earlier: ChatEntry[];
  signal: AbortSignal;
  update: (patch: EntryPatch) => void;
  /** Base64 JPEG of these items. */
  picture: (ids: string[]) => Promise<string>;
  show: (ids: string[], select: boolean) => void;
};

type Host = {
  /** Works through one prompt. Resolves to an error to show, or null. */
  run: (job: Job) => Promise<string | null>;
  /** Everyone connected right now. */
  peers: () => Peer[];
  limitMs?: number;
};

/** The shared chat of one workspace. Lives in the sync server. */
export class CopilotQueue {
  private map: Y.Map<Y.Map<unknown>>;
  private asks = new Map<string, { ask: Ask; asker: Peer }>();
  private current: { id: string; abort: AbortController } | null = null;
  private pictures = new Map<string, { from: string; done: (data: string | null) => void }>();

  constructor(
    private doc: Y.Doc,
    private host: Host,
  ) {
    this.map = doc.getMap("copilot");
  }

  entries(): ChatEntry[] {
    return [...this.map.values()]
      .map((e) => e.toJSON() as ChatEntry)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** Put saved entries back. Nothing is running yet, so none can be unfinished. */
  load(saved: ChatEntry[]) {
    this.doc.transact(() => {
      for (const e of saved) {
        if (this.map.has(e.id)) continue;
        const entry = isActive(e)
          ? {
              ...e,
              status: "stopped" as const,
              waiting: null,
              error: "The server restarted before this finished. Ask again.",
            }
          : e;
        this.map.set(e.id, new Y.Map(Object.entries(entry)));
      }
    });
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
        // Browsers resend after a reconnect, in case the first try was lost.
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
        this.asks.set(msg.id, { ask: msg, asker: peer });
        this.add({
          id: msg.id,
          authorId: peer.userId,
          authorName: peer.name,
          authorColor: peer.color,
          prompt: msg.prompt,
          contextCount: msg.selection.length,
          at: msg.anchor,
          status: "queued",
          reply: "",
          steps: [],
          touched: [],
          remembered: [],
          memoryError: null,
          error: null,
          waiting: null,
          undo: "",
          undone: false,
          createdAt: 0,
        });
        this.advance();
        return;
      }

      case "stop": {
        const entry = this.get(msg.id);
        if (!entry || !isActive(entry)) return;
        if (!peer.canEdit && entry.authorId !== peer.userId) return;
        this.finish(msg.id, {
          status: "stopped",
          error: entry.authorId === peer.userId ? null : `Stopped by ${peer.name}`,
        });
        return;
      }

      case "undone":
        if (peer.canEdit) this.set(msg.id, { undone: true });
        return;

      case "clear":
        if (!peer.canEdit) return;
        this.dispose();
        this.doc.transact(() => this.map.clear());
        return;

      case "picture": {
        const wanted = this.pictures.get(msg.request);
        if (wanted?.from === peer.id) wanted.done(msg.data);
        return;
      }
    }
  }

  dispose() {
    this.current?.abort.abort();
    this.current = null;
    this.asks.clear();
  }

  /** Change an entry, if it's still there. */
  set(id: string, patch: EntryPatch) {
    const entry = this.map.get(id);
    if (!entry) return;
    this.doc.transact(() => {
      for (const [k, v] of Object.entries(patch)) entry.set(k, v);
    });
  }

  private get(id: string): ChatEntry | undefined {
    return this.map.get(id)?.toJSON() as ChatEntry | undefined;
  }

  private add(entry: ChatEntry) {
    const all = this.entries();
    entry.createdAt = Math.max(Date.now(), (all.at(-1)?.createdAt ?? 0) + 1);
    const old = all
      .filter((e) => !isActive(e))
      .slice(0, Math.max(0, all.length + 1 - HISTORY_CAP));
    this.doc.transact(() => {
      for (const e of old) this.map.delete(e.id);
      this.map.set(entry.id, new Y.Map(Object.entries(entry)));
    });
  }

  private finish(id: string, patch: EntryPatch) {
    this.asks.delete(id);
    this.set(id, { waiting: null, ...patch });
    if (this.current?.id === id) {
      const { abort } = this.current;
      this.current = null;
      abort.abort();
    }
    this.advance();
  }

  /** Start the oldest queued prompt if nothing is running. */
  private advance() {
    if (this.current) return;
    const all = this.entries();
    const at = all.findIndex((e) => e.status === "queued" && this.asks.has(e.id));
    if (at === -1) return;
    const { id } = all[at];
    const { ask, asker } = this.asks.get(id)!;
    const abort = new AbortController();
    this.current = { id, abort };
    this.set(id, { status: "running" });

    const isCurrent = () => this.current?.id === id;
    const timer = setTimeout(
      () => this.finish(id, { status: "failed", error: "This took too long, so it was stopped." }),
      this.host.limitMs ?? RUN_LIMIT_MS,
    );
    abort.signal.addEventListener("abort", () => clearTimeout(timer));
    (timer as { unref?: () => void }).unref?.();
    this.host
      .run({
        ask,
        asker,
        earlier: all.slice(0, at),
        signal: abort.signal,
        update: (patch) => {
          if (isCurrent()) this.set(id, patch);
        },
        picture: (ids) => this.picture(asker, ids),
        show: (ids, select) => {
          // Only in the tab that asked. Nobody else's view should jump.
          this.host
            .peers()
            .find((p) => p.id === asker.id)
            ?.send({ type: "show", ids, select });
        },
      })
      .catch((err) => {
        if (!abort.signal.aborted) console.error("[copilot]", err);
        return "Something went wrong. Try again.";
      })
      .then((error) => {
        clearTimeout(timer);
        if (isCurrent()) this.finish(id, { status: error ? "failed" : "done", error });
      });
  }

  private async picture(asker: Peer, ids: string[]): Promise<string> {
    const all = this.host.peers();
    // The asker's own tabs first, then teammates who can edit. Never a viewer's:
    // what they send back would steer a run that has more rights than they do.
    const tabs = [
      ...all.filter((p) => p.id === asker.id),
      ...all.filter((p) => p.id !== asker.id && p.userId === asker.userId),
      ...all.filter((p) => p.userId !== asker.userId && p.canEdit),
    ].slice(0, 3);
    for (const tab of tabs) {
      const request = crypto.randomUUID();
      const data = await new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), PICTURE_TIMEOUT_MS);
        this.pictures.set(request, {
          from: tab.id,
          done: (d) => {
            clearTimeout(timer);
            resolve(d);
          },
        });
        tab.send({ type: "picture", request, ids });
      });
      this.pictures.delete(request);
      if (data) return data;
    }
    throw new Error("no browser could picture the canvas");
  }
}
