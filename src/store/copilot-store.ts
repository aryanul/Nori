import type { HocuspocusProvider } from "@hocuspocus/provider";
import type * as Y from "yjs";
import { create } from "zustand";
import { useCanvasStore, type GenerateTarget } from "@/store/canvas-store";
import { boundsOf } from "@/lib/ai/layout";
import {
  isActive,
  MAX_PROMPT,
  parseUndo,
  type Ask,
  type ChatEntry,
  type ClientMessage,
  type ServerMessage,
} from "@/lib/copilot/protocol";
import { expandFramesToContents, snapshotNodes } from "@/lib/export-png";

/** Longer than the sync server takes to wake up. */
const DELIVERY_TIMEOUT = 75_000;

type CopilotState = {
  /** The shared chat, oldest first. */
  entries: ChatEntry[];
  /** Sent, but not yet confirmed by the sync server. */
  sending: Ask[];
  /** A prompt that couldn't be delivered. */
  undelivered: { prompt: string; message: string } | null;
  send: (prompt: string, target?: GenerateTarget | null) => void;
  retry: () => void;
  stop: (id: string) => void;
  clear: () => void;
  undoRun: (id: string) => void;
};

let post: ((message: ClientMessage) => void) | null = null;

/** Connects the store to a workspace's shared chat. */
export function attachCopilot(
  provider: HocuspocusProvider,
  map: Y.Map<Y.Map<unknown>>,
): () => void {
  post = (message) => provider.sendStateless(JSON.stringify(message));

  const read = () => {
    const entries = [...map.values()]
      .map((e) => e.toJSON() as ChatEntry)
      .sort((a, b) => a.createdAt - b.createdAt);
    useCopilotStore.setState((s) => ({
      entries,
      sending: s.sending.filter((p) => !map.has(p.id)),
    }));
  };
  const onStateless = ({ payload }: { payload: string }) => {
    const message = JSON.parse(payload) as ServerMessage;
    if (message.type === "rejected") fail(message.id, message.message);
    else if (message.type === "picture") void takePicture(message.request, message.ids);
    else {
      const canvas = useCanvasStore.getState();
      if (message.select) canvas.selectNodes(message.ids);
      canvas.fitToNodes(message.ids);
    }
  };
  const onSynced = () => {
    read();
    // Anything unconfirmed may have been lost with the old connection. The
    // server ignores the ones it already has.
    for (const ask of useCopilotStore.getState().sending) post?.(ask);
  };
  map.observeDeep(read);
  provider.on("stateless", onStateless);
  provider.on("synced", onSynced);
  read();

  return () => {
    map.unobserveDeep(read);
    provider.off("stateless", onStateless);
    provider.off("synced", onSynced);
    post = null;
    useCopilotStore.setState({ entries: [], sending: [], undelivered: null });
  };
}

/** The server never took this prompt; hand it back to the person. */
function fail(id: string, message: string) {
  useCopilotStore.setState((s) => {
    const ask = s.sending.find((p) => p.id === id);
    if (!ask) return s;
    return {
      sending: s.sending.filter((p) => p.id !== id),
      undelivered: { prompt: ask.prompt, message },
    };
  });
}

/** The agent runs on the server and asks a browser when it needs to see. */
async function takePicture(request: string, ids: string[]) {
  const data = await snapshot(ids).catch((err) => {
    console.warn("[copilot] couldn’t picture the canvas", err);
    return null;
  });
  post?.({ type: "picture", request, data });
}

async function snapshot(ids: string[]): Promise<string> {
  const wrapper = document.querySelector<HTMLElement>("[data-world-wrapper]");
  if (!wrapper) throw new Error("canvas is not mounted");
  // New nodes fade in over 160ms; wait so they don't photograph half-visible.
  await new Promise((r) => setTimeout(r, 260));
  const { nodes } = useCanvasStore.getState();
  const targets = expandFramesToContents(ids, nodes)
    .map((id) => nodes[id])
    .filter(Boolean);
  if (targets.length === 0) throw new Error("those items are gone");
  const url = await snapshotNodes(wrapper, targets);
  return url.slice(url.indexOf(",") + 1);
}

/** Edits to the shared memory, from the Memory window. */
export async function callMemory(body: Record<string, unknown>) {
  const res = await fetch("/api/memory", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({ error: null }));
    throw new Error(error ?? "Couldn’t update the memory. Try again.");
  }
}

/** Captured on sending: by the time a queued prompt runs, the person may have
 *  selected something else. */
function whereabouts(target: GenerateTarget | null) {
  const { nodes, viewport, selectedNodeIds } = useCanvasStore.getState();
  const { innerWidth, innerHeight } = window;
  const selected = selectedNodeIds.map((id) => nodes[id]).filter(Boolean);
  const visible = {
    x: Math.round(-viewport.x / viewport.scale),
    y: Math.round(-viewport.y / viewport.scale),
    width: Math.round(innerWidth / viewport.scale),
    height: Math.round(innerHeight / viewport.scale),
  };
  // Where new items go: the picked spot, else beside the selection, else the
  // middle of the canvas that the sidebar leaves visible.
  let anchor;
  if (target) {
    anchor = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  } else if (selected.length > 0) {
    const box = boundsOf(selected);
    anchor = { x: box.x + box.width + 240, y: box.y + box.height / 2 };
  } else {
    const sidebar = innerWidth >= 768 ? 400 / viewport.scale : 0;
    anchor = {
      x: visible.x + (visible.width - sidebar) / 2,
      y: visible.y + visible.height / 2,
    };
  }
  return { selection: selected.map((n) => n.id).slice(0, 1000), target, anchor, visible };
}

export const useCopilotStore = create<CopilotState>((set, get) => ({
  entries: [],
  sending: [],
  undelivered: null,

  send: (input, target = null) => {
    const prompt = input.trim().slice(0, MAX_PROMPT);
    if (!prompt) return;
    const id = crypto.randomUUID();
    const ask: Ask = { type: "ask", id, prompt, ...whereabouts(target) };
    set((s) => ({ sending: [...s.sending, ask], undelivered: null }));
    post?.(ask);
    setTimeout(
      () => fail(id, "That didn’t reach the sync server. Check your connection."),
      DELIVERY_TIMEOUT,
    );
  },

  retry: () => {
    const { undelivered, send } = get();
    if (undelivered) send(undelivered.prompt);
  },

  stop: (id) => post?.({ type: "stop", id }),
  clear: () => post?.({ type: "clear" }),

  undoRun: (id) => {
    const entry = get().entries.find((e) => e.id === id);
    if (!entry || entry.undone || isActive(entry)) return;
    const { applyPatch } = useCanvasStore.getState();
    for (const patch of parseUndo(entry).toReversed()) applyPatch(patch);
    post?.({ type: "undone", id });
  },
}));
