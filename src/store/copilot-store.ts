import { create } from "zustand";
import {
  useCanvasStore,
  type CanvasPatch,
  type GenerateTarget,
} from "@/store/canvas-store";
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
import { expandFramesToContents, snapshotNodes } from "@/lib/export-png";

const MAX_STEPS = 12;
const MAX_WAITS = 3;
const HISTORY_LIMIT = 40;
const IMAGES_KEPT = 2;

export type ChatEntry = {
  id: number;
  prompt: string;
  /** How many canvas items the prompt was about. */
  contextCount: number;
  reply: string;
  steps: { id: string; name: string; status: "running" | "done" | "failed" }[];
  error: string | null;
  /** Seconds until a rate limit clears, while paused for one. */
  waiting: number | null;
  running: boolean;
  /** Reverts each canvas change this run made, oldest first. */
  undo: CanvasPatch[];
  undone: boolean;
};

type CopilotState = {
  // ponytail: chat lives in memory and is gone on reload; persist per user and
  // workspace if people want to come back to it.
  entries: ChatEntry[];
  running: boolean;
  send: (prompt: string, target?: GenerateTarget | null) => Promise<void>;
  stop: () => void;
  clear: () => void;
  undoRun: (entryId: number) => void;
};

let history: ChatMessage[] = [];
let abort: AbortController | null = null;
let entryCounter = 0;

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

/** Recent history, starting on a user turn, with only the newest images. */
export function trimHistory(messages: ChatMessage[]): ChatMessage[] {
  let recent = messages.slice(-HISTORY_LIMIT);
  if (recent.length < messages.length) {
    const start = recent.findIndex((m) => m.role === "user");
    // A single run can outgrow the limit; then keep all of it.
    recent =
      start >= 0
        ? recent.slice(start)
        : messages.slice(messages.findLastIndex((m) => m.role === "user"));
  }
  let budget = IMAGES_KEPT;
  return recent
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

export const useCopilotStore = create<CopilotState>((set, get) => ({
  entries: [],
  running: false,

  send: async (prompt, target = null) => {
    const text = prompt.trim();
    const { workspaceId, selectedNodeIds: selection } = useCanvasStore.getState();
    if (!text || !workspaceId || get().running) return;

    const controller = new AbortController();
    abort = controller;
    const { signal } = controller;
    // `clear` swaps the array out, so a stopped run can't write into a new chat.
    const log = history;
    const entryId = ++entryCounter;
    const update = (change: (e: ChatEntry) => Partial<ChatEntry>) =>
      set((s) => ({
        entries: s.entries.map((e) => (e.id === entryId ? { ...e, ...change(e) } : e)),
      }));
    set((s) => ({
      running: true,
      entries: [
        ...s.entries,
        {
          id: entryId,
          prompt: text,
          contextCount: selection.length,
          reply: "",
          steps: [],
          error: null,
          waiting: null,
          running: true,
          undo: [],
          undone: false,
        },
      ],
    }));

    try {
      const ctx: ToolContext = {
        canvas: useCanvasStore.getState,
        anchor: anchorFor(selection, target),
        snapshot,
      };
      // Show the model what's selected. Text alone still works if that fails,
      // e.g. when a linked image blocks cross-origin reads.
      const images =
        selection.length > 0
          ? await snapshot(selection).then(
              (image) => [image],
              (err) => {
                console.warn("[copilot] couldn’t picture the selection", err);
                return undefined;
              },
            )
          : undefined;
      signal.throwIfAborted();
      log.push({ role: "user", text, images });
      const asked = log.length - 1;

      let waits = 0;
      for (let step = 0; ; step++) {
        if (step === MAX_STEPS) {
          update(() => ({ error: "Stopped after a lot of steps. Say “continue” to keep going." }));
          break;
        }
        const live = log.map((m, i): ChatMessage => {
          if (i !== asked || m.role !== "user") return m;
          const state = useCanvasStore.getState();
          const screen = { width: window.innerWidth, height: window.innerHeight };
          const selected = selection.filter((id) => state.nodes[id]);
          return {
            ...m,
            text: `${describeCanvas(state, screen, selected, target)}\n\n${text}`,
          };
        });

        let said = "";
        let providerState: unknown;
        let failure: string | null = null;
        let pause: number | null = null;
        const calls: ToolCall[] = [];
        update((e) => ({ reply: e.reply && `${e.reply}\n\n` }));
        for await (const event of modelTurn(workspaceId, trimHistory(live), signal)) {
          if (event.type === "text") {
            said += event.text;
            update((e) => ({ reply: e.reply + event.text }));
          } else if (event.type === "tool_call") calls.push(event.call);
          else if (event.type === "done") providerState = event.providerState;
          else if (event.type === "rate_limited") pause = event.seconds;
          else failure = event.message;
        }
        signal.throwIfAborted();
        if (pause !== null) {
          if (++waits > MAX_WAITS) {
            update(() => ({ error: "The model’s rate limit is still full. Try again in a few minutes." }));
            break;
          }
          update(() => ({ waiting: pause }));
          await sleep(pause * 1000, signal);
          update(() => ({ waiting: null }));
          step--;
          continue;
        }
        if (failure) {
          update(() => ({ error: failure }));
          break;
        }
        log.push({ role: "assistant", text: said, toolCalls: calls, providerState });
        if (calls.length === 0) break;

        const results: ToolResult[] = [];
        for (const call of calls) {
          const stepId = `${step}:${call.id}`;
          update((e) => ({
            steps: [...e.steps, { id: stepId, name: call.name, status: "running" }],
          }));
          const { readOnly } = useCanvasStore.getState();
          const { toolResult, ok, undo } = await runTool(call, ctx, !readOnly);
          results.push(toolResult);
          update((e) => ({
            undo: undo ? [...e.undo, undo] : e.undo,
            steps: e.steps.map((s) =>
              s.id === stepId ? { ...s, status: ok ? "done" : "failed" } : s,
            ),
          }));
          if (signal.aborted) break;
        }
        // Record results even for a stopped run: a call without its result
        // would make the provider reject every later message.
        log.push({
          role: "tool",
          results: calls.map(
            (c, i) =>
              results[i] ?? { id: c.id, name: c.name, result: { error: "Stopped by the user." } },
          ),
        });
        signal.throwIfAborted();
      }
    } catch (err) {
      if (!signal.aborted) {
        console.error("[copilot]", err);
        update(() => ({ error: "Copilot lost its connection. Try again." }));
      }
    } finally {
      update(() => ({ running: false, waiting: null }));
      if (abort === controller) {
        abort = null;
        set({ running: false });
      }
    }
  },

  stop: () => abort?.abort(),

  clear: () => {
    abort?.abort();
    abort = null;
    history = [];
    set({ entries: [], running: false });
  },

  undoRun: (entryId) => {
    const entry = get().entries.find((e) => e.id === entryId);
    if (!entry || entry.undone || entry.running) return;
    const { applyPatch } = useCanvasStore.getState();
    for (const patch of entry.undo.toReversed()) applyPatch(patch);
    set((s) => ({
      entries: s.entries.map((e) => (e.id === entryId ? { ...e, undone: true } : e)),
    }));
  },
}));
