"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useCanvasStore } from "@/store/canvas-store";
import { useCopilotStore } from "@/store/copilot-store";
import { secondaryButton } from "@/components/ui/Dialog";
import { useSmoothText } from "@/hooks/use-smooth-text";
import { cn } from "@/lib/cn";
import { isActive, type ChatEntry } from "@/lib/copilot/protocol";
import { Markdown } from "./Markdown";
import { MemoryDialog } from "./MemoryDialog";
import { SparkIcon } from "./SparkIcon";

const STEP_LABELS: Record<string, string> = {
  create_items: "Added items",
  update_items: "Edited items",
  arrange_items: "Rearranged items",
  connect_items: "Changed arrows",
  delete_items: "Deleted items",
  draw_sketch: "Drew a sketch",
  read_items: "Read items",
  look_at_canvas: "Looked at the canvas",
  focus_items: "Showed items",
  update_memory: "Updated memory",
  forget_memory: "Deleted a memory",
};

const SUGGESTIONS = {
  selection: [
    "Explain this",
    "What’s missing here?",
    "Expand this into a mind map",
  ],
  canvas: [
    "Summarise this canvas",
    "Turn this into an action plan",
    "Tidy up the layout",
  ],
  empty: [
    "Mind map a product launch",
    "Flowchart a user sign-up",
    "Kanban board for a hackathon",
  ],
  readOnly: ["Summarise this canvas", "What decisions are open?"],
};

export function CopilotPanel() {
  const open = useCanvasStore((s) => s.copilotOpen);
  return <AnimatePresence>{open && <Panel key="copilot" />}</AnimatePresence>;
}

function Panel() {
  const setOpen = useCanvasStore((s) => s.setCopilotOpen);
  const readOnly = useCanvasStore((s) => s.readOnly);
  const selectionCount = useCanvasStore((s) => s.selectedNodeIds.length);
  const isEmpty = useCanvasStore((s) => Object.keys(s.nodes).length === 0);
  const clearSelection = useCanvasStore((s) => s.clearSelection);
  const workspaceId = useCanvasStore((s) => s.workspaceId);
  const myId = useCanvasStore((s) => s.currentActor?.id);
  const { entries, sending, undelivered, send, retry, stop, clear, undoRun } =
    useCopilotStore();
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const busy = entries.some(isActive);
  const queue = entries.filter(isActive);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useEffect(() => inputRef.current?.focus(), []);

  // Follow the reply as it streams, unless the user scrolled up to read.
  const follow = useCallback(() => {
    const list = listRef.current;
    if (list && pinned.current) list.scrollTop = list.scrollHeight;
  }, []);
  useEffect(follow, [follow, entries, sending]);

  const submit = (text: string) => {
    if (!text.trim()) return;
    pinned.current = true;
    send(text);
    setDraft("");
  };

  const suggestions = readOnly
    ? SUGGESTIONS.readOnly
    : selectionCount > 0
      ? SUGGESTIONS.selection
      : isEmpty
        ? SUGGESTIONS.empty
        : SUGGESTIONS.canvas;

  return (
    <motion.aside
      aria-label="Copilot"
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="fixed inset-x-3 bottom-20 top-20 z-[80] flex flex-col overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[var(--surface-95)] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.55)] backdrop-blur-xl md:left-auto md:right-4 md:w-[380px]"
    >
      <header className="flex items-center justify-between border-b border-[var(--border-faint)] py-2 pl-4 pr-2">
        <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink-1)]">
          <SparkIcon />
          Copilot
        </h2>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setMemoryOpen(true)} className={quietButton}>
            Memory
          </button>
          {entries.length > 0 && !readOnly && (
            <button
              type="button"
              onClick={() => {
                if (confirmClear) clear();
                setConfirmClear(!confirmClear);
              }}
              onBlur={() => setConfirmClear(false)}
              className={cn(quietButton, confirmClear && "text-red-700 dark:text-red-300")}
            >
              {confirmClear ? "Clear for everyone?" : "New chat"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close Copilot"
            className={quietButton}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </header>

      <div
        ref={listRef}
        role="log"
        aria-busy={busy}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="flex-1 space-y-6 overflow-y-auto px-4 py-4"
      >
        {entries.length === 0 && sending.length === 0 ? (
          <div className="flex h-full flex-col justify-end">
            <p className="text-[13px] leading-relaxed text-[var(--ink-2)]">
              {readOnly
                ? "Ask about anything on this canvas. You have view-only access, so Copilot won’t change it."
                : "Ask about what’s on the canvas, or say what to make. Select items first to talk about just those. Everyone in this workspace shares this chat."}
            </p>
            <ul className="mt-3 flex flex-col items-start gap-1.5">
              {suggestions.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => submit(s)}
                    className="rounded-lg border border-[var(--border-soft)] bg-[var(--pane-1)] px-3 py-1.5 text-left text-xs text-[var(--ink-2)] transition-colors hover:border-[var(--border-default)] hover:bg-[var(--pane-2)] hover:text-[var(--ink-1)] pointer-coarse:min-h-[44px]"
                  >
                    {s}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            {entries.map((e) => (
              <Entry
                key={e.id}
                entry={e}
                mine={e.authorId === myId}
                ahead={queue.indexOf(e)}
                onStop={!readOnly || e.authorId === myId ? () => stop(e.id) : undefined}
                onUndo={readOnly ? undefined : () => undoRun(e.id)}
                onMemory={() => setMemoryOpen(true)}
                onGrow={follow}
              />
            ))}
            {sending.map((p) => (
              <div key={p.id}>
                <div className="opacity-60">
                  <Bubble mine>{p.prompt}</Bubble>
                </div>
                <p className="mt-1 text-right text-[11px] text-[var(--ink-3)]">Sending…</p>
              </div>
            ))}
          </>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
        className="border-t border-[var(--border-faint)] p-3"
      >
        {undelivered && (
          <div
            role="alert"
            className="mb-2 flex items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-800 dark:text-red-200"
          >
            {undelivered.message}
            <button type="button" onClick={retry} className={cn(secondaryButton, "shrink-0")}>
              Send again
            </button>
          </div>
        )}
        {selectionCount > 0 && (
          <div className="mb-2 flex w-fit items-center gap-1 rounded-lg border border-sky-300 bg-sky-100 pl-2 text-[11px] text-sky-900 dark:border-[#7ad7ff]/30 dark:bg-[#7ad7ff]/10 dark:text-sky-100">
            {selectionCount} {selectionCount === 1 ? "item" : "items"} selected
            <button
              type="button"
              onClick={clearSelection}
              aria-label="Stop using the selection as context"
              className="rounded-md px-1.5 py-1 hover:bg-sky-200 dark:hover:bg-[#7ad7ff]/15 pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]"
            >
              ×
            </button>
          </div>
        )}
        <div className="flex items-end gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--pane-1)] p-1.5 focus-within:border-sky-500 dark:focus-within:border-[#7ad7ff]/60">
          <textarea
            ref={inputRef}
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // The workspace binds undo globally; here it should undo typing.
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
                e.stopPropagation();
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit(draft);
              }
            }}
            aria-label="Message Copilot"
            placeholder={selectionCount > 0 ? "Ask about the selection" : "Ask or describe what to make"}
            // The wrapper shows focus; inline, since the global ring is unlayered CSS.
            style={{ outline: "none" }}
            className="max-h-40 flex-1 resize-none bg-transparent px-1.5 py-1 text-[13px] leading-relaxed text-[var(--ink-1)] [field-sizing:content] placeholder:text-[var(--ink-3)]"
          />
            <button
              type="submit"
              disabled={!draft.trim()}
              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#7ad7ff] dark:text-[#08222e] dark:hover:bg-[#a5e4ff] pointer-coarse:min-h-[44px]"
            >
              {busy ? "Queue" : "Send"}
            </button>
        </div>
      </form>
      {memoryOpen && workspaceId && (
        <MemoryDialog
          workspaceId={workspaceId}
          readOnly={readOnly}
          onClose={() => setMemoryOpen(false)}
        />
      )}
    </motion.aside>
  );
}

const quietButton =
  "rounded-md px-2 py-1.5 text-[11px] text-[var(--ink-3)] transition-colors hover:bg-[var(--pane-2)] hover:text-[var(--ink-1)] pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]";

function Bubble({ mine, children }: { mine: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "w-fit max-w-[calc(100%-2rem)] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-[13px] leading-relaxed text-[var(--ink-1)]",
        mine ? "ml-auto bg-[var(--pane-3)]" : "border border-[var(--border-soft)] bg-[var(--pane-1)]",
      )}
    >
      {children}
    </div>
  );
}

function Entry({
  entry,
  mine,
  ahead,
  onStop,
  onUndo,
  onMemory,
  onGrow,
}: {
  entry: ChatEntry;
  mine: boolean;
  /** Active entries before this one; -1 once it's finished. */
  ahead: number;
  onStop?: () => void;
  onUndo?: () => void;
  onMemory: () => void;
  /** The reply got longer on screen. */
  onGrow: () => void;
}) {
  const nodes = useCanvasStore((s) => s.nodes);
  const fitToNodes = useCanvasStore((s) => s.fitToNodes);
  const items = (entry.touched ?? []).filter((id) => nodes[id]);
  const running = entry.status === "running";
  const reply = useSmoothText(entry.reply, isActive(entry));
  const typing = reply.length < entry.reply.length;
  useEffect(onGrow, [onGrow, reply, typing]);
  const thinking = running && !entry.steps.some((s) => s.status === "running");
  return (
    <article className="space-y-2.5">
      <div>
        <p
          className={cn(
            "mb-1 flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]",
            mine && "justify-end",
          )}
        >
          <span
            aria-hidden
            className="size-2 rounded-full"
            style={{ backgroundColor: entry.authorColor }}
          />
          {entry.authorName}
          {mine && " (you)"}
        </p>
        <Bubble mine={mine}>
          {entry.prompt}
          {entry.contextCount > 0 && (
            <span className="mt-1 block text-[11px] text-[var(--ink-3)]">
              About {entry.contextCount} selected{" "}
              {entry.contextCount === 1 ? "item" : "items"}
            </span>
          )}
        </Bubble>
      </div>

      {entry.steps.length > 0 && (
        <ul className="space-y-1 text-[11px] text-[var(--ink-3)]">
          {entry.steps.map((s) => (
            <li key={s.id} className="flex items-center gap-2">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  s.status === "running" && "bg-[var(--accent-cyan)] motion-safe:animate-pulse",
                  s.status === "done" && "bg-emerald-500",
                  s.status === "failed" && "bg-amber-500",
                )}
              />
              {STEP_LABELS[s.name] ?? s.name}
              {s.status === "running" && "…"}
              {s.status === "failed" && " (didn’t work)"}
            </li>
          ))}
        </ul>
      )}

      {reply.trim() && <Markdown text={reply} streaming={running || typing} />}
      {(isActive(entry) || entry.status === "stopped") && (
        <div className="flex items-center justify-between gap-3 text-[12px] text-[var(--ink-3)]">
          <p className={cn(running && "motion-safe:animate-pulse")}>
            {entry.status === "stopped"
              ? (entry.error ?? "Stopped")
              : entry.status === "queued"
                ? `Queued, ${ahead} ahead`
                : entry.waiting
                  ? `The model’s per-minute limit is full. Continuing in about ${entry.waiting} seconds…`
                  : thinking && !entry.reply
                    ? "Thinking…"
                    : "Working…"}
          </p>
          {isActive(entry) && onStop && (
            <button type="button" onClick={onStop} className={cn(secondaryButton, "shrink-0")}>
              {running ? "Stop" : "Cancel"}
            </button>
          )}
        </div>
      )}
      {entry.error && entry.status === "failed" && (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-relaxed text-red-800 dark:text-red-200"
        >
          {entry.error}
        </p>
      )}
      {!typing && (entry.remembered?.length > 0 || entry.memoryError) && (
        <div className="text-[11px] leading-relaxed text-[var(--ink-3)]">
          {entry.memoryError ?? (
            <button
              type="button"
              onClick={onMemory}
              className="rounded-md text-left underline-offset-2 hover:text-[var(--ink-1)] hover:underline"
            >
              Remembered: {entry.remembered.join(" · ")}
            </button>
          )}
        </div>
      )}
      {!isActive(entry) && !typing && (items.length > 0 || (entry.undo && onUndo)) && (
        <div className="flex gap-2">
          {items.length > 0 && !entry.undone && (
            <button type="button" onClick={() => fitToNodes(items)} className={secondaryButton}>
              Show on canvas
            </button>
          )}
          {entry.undo && onUndo && (
            <button
              type="button"
              onClick={onUndo}
              disabled={entry.undone}
              className={secondaryButton}
            >
              {entry.undone ? "Changes undone" : "Undo changes"}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
