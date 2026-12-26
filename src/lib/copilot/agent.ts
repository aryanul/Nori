import type * as Y from "yjs";
import { getModelAdapter } from "@/lib/ai/adapters";
import { runTool, ToolInputError, toolSpecs, type ToolContext } from "@/lib/ai/canvas-tools";
import { forgetMemory, recall, reviseMemory } from "@/lib/ai/memory";
import {
  ModelError,
  type ChatMessage,
  type ModelImage,
  type ToolCall,
  type ToolResult,
} from "@/lib/ai/model";
import { describeCanvas, describeTeam, systemPrompt } from "@/lib/ai/prompt";
import { loadCanvas, saveCanvas } from "@/lib/realtime/canvas-doc";
import { createCanvasStore, type CanvasPatch } from "@/store/canvas-store";
import { isActive, type ChatEntry, type EntryPatch, type Step } from "./protocol";
import type { Job } from "./queue";

const MAX_STEPS = 12;
const MAX_WAITS = 3;
/** The asker's own earlier exchanges sent along with a prompt. */
const HISTORY_LIMIT = 10;
const IMAGES_KEPT = 2;
const FLUSH_MS = 100;

/** Works through one prompt on the live canvas of a workspace. */
export async function runPrompt(
  workspaceId: string,
  doc: Y.Doc,
  { ask, asker, earlier, signal, update, picture, show }: Job,
): Promise<string | null> {
  const { prompt, selection, target, anchor, visible } = ask;
  const store = createCanvasStore();
  let toShow: { ids: string[]; select: boolean } | null = null;
  store.setState({
    workspaceId,
    readOnly: !asker.canEdit,
    currentActor: { id: asker.userId, name: asker.name, color: asker.color },
    // There is no screen here. Moving the asker's view waits until the change is
    // saved, since a refused one is thrown away.
    selectNodes: () => {},
    fitToNodes: (ids) => (toShow = { ids, select: false }),
  });
  const read = () => {
    loadCanvas(doc, store);
    return store.getState();
  };
  const snapshot = async (ids: string[]): Promise<ModelImage> => {
    const data = await picture(ids).catch(() => {
      throw new ToolInputError("Nobody has the canvas open, so no picture can be taken.");
    });
    return { mimeType: "image/jpeg", data };
  };
  const ctx: ToolContext = {
    canvas: store.getState,
    anchor,
    placed: target !== null,
    asker: { id: asker.userId, selected: selection },
    snapshot,
    memory: {
      update: async (id, text) => {
        if (!(await reviseMemory(workspaceId, asker.name, id, text))) {
          throw new ToolInputError(`There is no memory with id "${id}".`);
        }
      },
      remove: async (id) => {
        if (!(await forgetMemory(workspaceId, asker.name, id))) {
          throw new ToolInputError(`There is no memory with id "${id}".`);
        }
      },
    },
  };

  // Everyone sees the reply through the shared chat, so send it in small batches
  // rather than per token.
  let pending: EntryPatch = {};
  let timer: NodeJS.Timeout | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    update(pending);
    pending = {};
  };
  const report = (patch: EntryPatch) => {
    pending = { ...pending, ...patch };
    timer ??= setTimeout(flush, FLUSH_MS);
  };

  try {
    const model = getModelAdapter();
    const tools = toolSpecs(asker.canEdit);
    // Copilot is still useful without its memory, so never fail over it.
    const memory = await recall(workspaceId, prompt).catch((err) => {
      console.error("[copilot] recall failed", err);
      return { notes: [], canvas: null };
    });
    const system = systemPrompt(memory);
    const about = selection.filter((id) => read().nodes[id]);
    const images =
      about.length > 0
        ? await snapshot(about).then(
            (image) => [image],
            () => undefined,
          )
        : undefined;
    signal.throwIfAborted();

    const log = historyFrom(earlier, asker.userId);
    const asked = log.push({ role: "user", text: prompt, images }) - 1;
    const undo: CanvasPatch[] = [];
    const touched = new Set<string>();
    let steps: Step[] = [];
    let reply = "";
    let waits = 0;

    for (let step = 0; ; step++) {
      if (step === MAX_STEPS) {
        return "Stopped after a lot of steps. Say “continue” to keep going.";
      }
      const live = log.map((m, i): ChatMessage => {
        if (i !== asked || m.role !== "user") return m;
        const state = read();
        const canvas = describeCanvas(state, {
          visible,
          selection: selection.filter((id) => state.nodes[id]),
          target,
          asker: { id: asker.userId, name: asker.name },
          recent: recentItems(earlier, asker.userId).filter((id) => state.nodes[id]),
        });
        const team = describeTeam(earlier, asker.userId);
        return { ...m, text: `${canvas}\n${team}\n\n${asker.name} (the asker): ${prompt}` };
      });

      let said = "";
      let providerState: unknown;
      let pause: number | null = null;
      const calls: ToolCall[] = [];
      if (reply && !reply.endsWith("\n\n")) reply += "\n\n";
      for await (const event of model.stream({
        system,
        messages: trimImages(live),
        tools,
        signal,
      })) {
        if (event.type === "text") {
          said += event.text;
          reply += event.text;
          report({ reply });
        } else if (event.type === "tool_call") calls.push(event.call);
        else if (event.type === "done") providerState = event.providerState;
        else if (event.type === "rate_limited") pause = event.seconds;
        else return event.message;
      }
      signal.throwIfAborted();
      if (pause !== null) {
        if (++waits > MAX_WAITS) {
          return "The model’s rate limit is still full. Try again in a few minutes.";
        }
        report({ waiting: pause });
        await sleep(pause * 1000, signal);
        report({ waiting: null });
        step--;
        continue;
      }
      log.push({ role: "assistant", text: said, toolCalls: calls, providerState });
      if (calls.length === 0) return null;

      const results: ToolResult[] = [];
      for (const call of calls) {
        const id = `${step}:${call.id}`;
        steps = [...steps, { id, name: call.name, status: "running" }];
        report({ steps });
        read();
        toShow = null;
        // A write finishes before this returns control, so saving straight after
        // can't overwrite an edit someone else made meanwhile.
        const outcome = await runTool(call, ctx, asker.canEdit);
        signal.throwIfAborted();
        if (outcome.undo) {
          saveCanvas(doc, store);
          undo.push(outcome.undo);
          for (const [node, change] of Object.entries(outcome.undo.nodes ?? {})) {
            // Undoing a creation deletes it; undoing a deletion restores it whole.
            if (change && "id" in change) touched.delete(node);
            else touched.add(node);
          }
          report({ undo: JSON.stringify(undo), touched: [...touched] });
        }
        if (outcome.ok && toShow) {
          const { ids } = toShow as { ids: string[] };
          show(ids, call.name === "focus_items");
        }
        results.push(outcome.toolResult);
        steps = steps.map((s) =>
          s.id === id ? { ...s, status: outcome.ok ? "done" : "failed" } : s,
        );
        report({ steps });
        // Not batched: if someone presses Stop now, the undo must be there.
        flush();
      }
      log.push({ role: "tool", results });
    }
  } catch (err) {
    if (signal.aborted) return null;
    if (err instanceof ModelError) return err.message;
    console.error("[copilot]", err);
    return "Copilot couldn’t reach the model. Try again.";
  } finally {
    flush();
  }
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

/** The conversation as this person had it. Mixing in what teammates said makes
 *  the model take their requests as part of this one. */
export function historyFrom(entries: ChatEntry[], askerId: string): ChatMessage[] {
  return entries
    .filter(
      (e) =>
        e.authorId === askerId && !isActive(e) && (e.reply.trim() || e.steps.length > 0),
    )
    .slice(-HISTORY_LIMIT)
    .flatMap((e): ChatMessage[] => [
      { role: "user", text: e.prompt },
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

/** What the asker last worked on through Copilot: what “it” usually means. */
function recentItems(entries: ChatEntry[], askerId: string): string[] {
  const last = entries.findLast(
    (e) => e.authorId === askerId && !e.undone && e.touched?.length > 0,
  );
  return last?.touched ?? [];
}
