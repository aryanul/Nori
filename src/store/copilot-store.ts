import type { HocuspocusProvider } from "@hocuspocus/provider";
import type * as Y from "yjs";
import { create } from "zustand";
import { useCanvasStore, type CanvasPatch, type GenerateTarget } from "@/store/canvas-store";
import { runTool, type ToolContext } from "@/lib/ai/canvas-tools";
import { boundsOf } from "@/lib/ai/layout";
import type {
  ChatMessage,
  ModelEvent,
  ModelImage,
  ToolCall,
  ToolResult,
} from "@/lib/ai/model";
import { describeCanvas } from "@/lib/ai/prompt";
import {
  isActive,
  MAX_PROMPT,
  parseUndo,
  type ChatEntry,
  type ClientMessage,
  type EntryPatch,
  type ServerMessage,
} from "@/lib/copilot/protocol";
import { expandFramesToContents, snapshotNodes } from "@/lib/export-png";

const MAX_STEPS = 12;
const MAX_WAITS = 3;
/** Earlier exchanges sent along with a prompt. */
const HISTORY_LIMIT = 12;
const IMAGES_KEPT = 2;
const FLUSH_MS = 80;
const DELIVERY_TIMEOUT = 10_000;

/** What the prompt was about, captured when it was sent: by the time a queued
 *  one runs, the person may have selected something else. */
type Ask = {
  prompt: string;
  selection: string[];
  target: GenerateTarget | null;
  anchor: { x: number; y: number };
};

type CopilotState = {
  /** The shared chat, oldest first. */
  entries: ChatEntry[];
  /** Sent, but not yet confirmed by the sync server. */
  sending: { id: string; prompt: string }[];
  /** A prompt that couldn't be delivered. */
  undelivered: { prompt: string; message: string } | null;
  send: (prompt: string, target?: GenerateTarget | null) => void;
  retry: () => void;
  stop: (id: string) => void;
  clear: () => void;
  undoRun: (id: string) => void;
};

const asks = new Map<string, Ask>();
const runs = new Map<string, AbortController>();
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
    if (message.type === "run") void run(message.id);
    else if (message.type === "stop") drop(message.id);
    else fail(message.id, message.message);
  };
  const onSynced = () => {
    read();
    const ids = [...asks.keys()].filter((id) => map.has(id));
    if (ids.length > 0) post?.({ type: "here", ids });
  };
  map.observeDeep(read);
  provider.on("stateless", onStateless);
  provider.on("synced", onSynced);
  read();

  return () => {
    map.unobserveDeep(read);
    provider.off("stateless", onStateless);
    provider.off("synced", onSynced);
    // Stop before leaving, so the agent can't touch the next workspace.
    for (const id of asks.keys()) post?.({ type: "stop", id });
    for (const id of [...asks.keys()]) drop(id);
    post = null;
    useCopilotStore.setState({ entries: [], sending: [], undelivered: null });
  };
}

function drop(id: string) {
  asks.delete(id);
  runs.get(id)?.abort();
  runs.delete(id);
}

/** The server never took this prompt; hand it back to the person. */
function fail(id: string, message: string) {
  const prompt = asks.get(id)?.prompt;
  drop(id);
  useCopilotStore.setState((s) => ({
    sending: s.sending.filter((p) => p.id !== id),
    undelivered: prompt ? { prompt, message } : s.undelivered,
  }));
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

async function snapshot(ids: string[]): Promise<ModelImage> {
  const wrapper = document.querySelector<HTMLElement>("[data-world-wrapper]");
  if (!wrapper) throw new Error("canvas is not mounted");
  // New nodes fade in over 160ms; wait so they don't photograph half-visible.
  await new Promise((r) => setTimeout(r, 260));
  const { nodes } = useCanvasStore.getState();
  const targets = expandFramesToContents(ids, nodes)
    .map((id) => nodes[id])
    .filter(Boolean);
  const url = await snapshotNodes(wrapper, targets);
  return { mimeType: "image/jpeg", data: url.slice(url.indexOf(",") + 1) };
}

/** Keep only the newest pictures; they are by far the biggest part. */
export function trimImages(messages: ChatMessage[]): ChatMessage[] {
  let budget = IMAGES_KEPT;
  return messages
    .toReversed()
    .map((m): ChatMessage => {
      if (m.role === "user" && m.images?.length) {
        return budget-- > 0 ? m : { ...m, images: undefined };
      }
      if (m.role === "tool" && m.results.some((r) => r.images?.length)) {
        return budget-- > 0
          ? m
          : { ...m, results: m.results.map((r) => ({ ...r, images: undefined })) };
      }
      return m;
    })
    .toReversed();
}

/** The shared chat so far, whoever it was with. */
export function historyFrom(entries: ChatEntry[]): ChatMessage[] {
  return entries
    .filter((e) => !isActive(e) && (e.reply.trim() || e.steps.length > 0))
    .slice(-HISTORY_LIMIT)
    .flatMap((e): ChatMessage[] => [
      { role: "user", text: `${e.authorName}: ${e.prompt}` },
      {
        role: "assistant",
        text: [
          e.reply.trim() || "(changed the canvas)",
          e.status === "stopped" && "(stopped before finishing)",
          e.undone && "(these changes were undone)",
        ]
          .filter(Boolean)
          .join("\n"),
        toolCalls: [],
      },
    ]);
}

async function* modelTurn(
  workspaceId: string,
  messages: ChatMessage[],
  signal: AbortSignal,
): AsyncGenerator<ModelEvent> {
  const res = await fetch("/api/copilot", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceId, messages }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => null);
    yield { type: "error", message: body?.error ?? "Copilot is unavailable right now." };
    return;
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line) yield JSON.parse(line);
  }
}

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

/** Where new items go: the picked spot, else beside the selection, else the
 *  middle of the visible canvas. */
function anchorFor(selection: string[], target: GenerateTarget | null) {
  const { nodes, viewport } = useCanvasStore.getState();
  if (target) {
    return { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  }
  const selected = selection.map((id) => nodes[id]).filter(Boolean);
  if (selected.length > 0) {
    const box = boundsOf(selected);
    return { x: box.x + box.width + 240, y: box.y + box.height / 2 };
  }
  const width = window.innerWidth - (window.innerWidth >= 768 ? 400 : 0);
  return {
    x: (width / 2 - viewport.x) / viewport.scale,
    y: (window.innerHeight / 2 - viewport.y) / viewport.scale,
  };
}

/** Our turn: work through one prompt, reporting progress to everyone. */
async function run(id: string) {
  const ask = asks.get(id);
  const { workspaceId, currentActor } = useCanvasStore.getState();
  if (!workspaceId || runs.has(id)) return;
  if (!ask) {
    // Asked before this page was reloaded, so its context is gone.
    post?.({ type: "stop", id });
    return;
  }
  const { prompt, selection, target, anchor } = ask;
  const controller = new AbortController();
  runs.set(id, controller);
  const { signal } = controller;

  // Everyone sees the reply through the shared chat, so send it in small batches
  // rather than per token.
  let reply = "";
  let steps: ChatEntry["steps"] = [];
  const undo: CanvasPatch[] = [];
  let queued: EntryPatch = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (Object.keys(queued).length > 0) post?.({ type: "update", id, patch: queued });
    queued = {};
  };
  const update = (patch: EntryPatch) => {
    // Stay inside the server's limits: it ignores a message that breaks them.
    if (patch.reply) patch.reply = patch.reply.slice(0, 100_000);
    if (patch.steps) patch.steps = patch.steps.slice(-200);
    if (patch.error) patch.error = patch.error.slice(0, 500);
    queued = { ...queued, ...patch };
    timer ??= setTimeout(flush, FLUSH_MS);
  };

  let error: string | null = null;
  try {
    const memory = {
      update: (note: string, text: string) =>
        callMemory({ action: "update", workspaceId, id: note, text }),
      remove: (note: string) => callMemory({ action: "delete", workspaceId, id: note }),
    };
    const ctx: ToolContext = { canvas: useCanvasStore.getState, anchor, snapshot, memory };
    // Show the model what was selected. Text alone still works if that fails,
    // e.g. when a linked image blocks cross-origin reads.
    const about = selection.filter((n) => useCanvasStore.getState().nodes[n]);
    const images =
      about.length > 0
        ? await snapshot(about).then(
            (image) => [image],
            (err) => {
              console.warn("[copilot] couldn’t picture the selection", err);
              return undefined;
            },
          )
        : undefined;
    signal.throwIfAborted();
    const { entries } = useCopilotStore.getState();
    const log = historyFrom(entries.slice(0, entries.findIndex((e) => e.id === id)));
    const text = `${currentActor?.name ?? "Member"}: ${prompt}`;
    const asked = log.push({ role: "user", text, images }) - 1;

    let waits = 0;
    for (let step = 0; ; step++) {
      if (step === MAX_STEPS) {
        error = "Stopped after a lot of steps. Say “continue” to keep going.";
        break;
      }
      const live = log.map((m, i): ChatMessage => {
        if (i !== asked || m.role !== "user") return m;
        const state = useCanvasStore.getState();
        const screen = { width: window.innerWidth, height: window.innerHeight };
        const selected = selection.filter((n) => state.nodes[n]);
        return { ...m, text: `${describeCanvas(state, screen, selected, target)}\n\n${text}` };
      });

      let said = "";
      let providerState: unknown;
      let failure: string | null = null;
      let pause: number | null = null;
      const calls: ToolCall[] = [];
      if (reply) reply += "\n\n";
      for await (const event of modelTurn(workspaceId, trimImages(live), signal)) {
        if (event.type === "text") {
          said += event.text;
          reply += event.text;
          update({ reply });
        } else if (event.type === "tool_call") calls.push(event.call);
        else if (event.type === "done") providerState = event.providerState;
        else if (event.type === "rate_limited") pause = event.seconds;
        else failure = event.message;
      }
      signal.throwIfAborted();
      if (pause !== null) {
        if (++waits > MAX_WAITS) {
          error = "The model’s rate limit is still full. Try again in a few minutes.";
          break;
        }
        update({ waiting: pause });
        await sleep(pause * 1000, signal);
        update({ waiting: null });
        step--;
        continue;
      }
      if (failure) {
        error = failure;
        break;
      }
      log.push({ role: "assistant", text: said, toolCalls: calls, providerState });
      if (calls.length === 0) break;

      const results: ToolResult[] = [];
      for (const call of calls) {
        const stepId = `${step}:${call.id}`.slice(0, 80);
        steps = [...steps, { id: stepId, name: call.name.slice(0, 80), status: "running" }];
        update({ steps });
        const { readOnly } = useCanvasStore.getState();
        const outcome = await runTool(call, ctx, !readOnly);
        results.push(outcome.toolResult);
        steps = steps.map((s) =>
          s.id === stepId ? { ...s, status: outcome.ok ? "done" : "failed" } : s,
        );
        if (outcome.undo) undo.push(outcome.undo);
        update({ steps, ...(outcome.undo && { undo: JSON.stringify(undo) }) });
        // Not batched: if someone presses Stop now, the undo must still arrive.
        flush();
        signal.throwIfAborted();
      }
      log.push({ role: "tool", results });
    }
  } catch (err) {
    if (!signal.aborted) {
      console.error("[copilot]", err);
      error = "Copilot lost its connection. Try again.";
    }
  }

  if (signal.aborted) {
    if (timer) clearTimeout(timer);
    return;
  }
  update({ done: true, waiting: null, error });
  flush();
  drop(id);
  const editedMemory = steps.some((s) => s.name.endsWith("_memory"));
  if (!error && !editedMemory && !useCanvasStore.getState().readOnly) {
    // In the background; a note that isn't saved shouldn't interrupt anyone.
    callMemory({ action: "remember", workspaceId, prompt }).catch((err) =>
      console.warn("[copilot] nothing remembered:", err),
    );
  }
}

export const useCopilotStore = create<CopilotState>((set, get) => ({
  entries: [],
  sending: [],
  undelivered: null,

  send: (input, target = null) => {
    const prompt = input.trim().slice(0, MAX_PROMPT);
    if (!prompt) return;
    const id = crypto.randomUUID();
    const selection = useCanvasStore.getState().selectedNodeIds;
    asks.set(id, { prompt, selection, target, anchor: anchorFor(selection, target) });
    set((s) => ({ sending: [...s.sending, { id, prompt }], undelivered: null }));
    post?.({ type: "ask", id, prompt, contextCount: selection.length });
    setTimeout(() => {
      if (get().sending.some((p) => p.id === id)) {
        fail(id, "That didn’t reach the sync server. Check your connection.");
      }
    }, DELIVERY_TIMEOUT);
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
