"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Dialog,
  primaryButton,
  secondaryButton,
  textField,
} from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/relative-time";
import type { CanvasSummary, MemoryEvent, MemoryNote } from "@/lib/ai/memory";
import { callMemory } from "@/store/copilot-store";

type Data = { notes: MemoryNote[]; events: MemoryEvent[]; canvas: CanvasSummary | null };

const EVENT_LABELS = { ADD: "Added", UPDATE: "Updated", DELETE: "Deleted" } as const;

export function MemoryDialog({
  workspaceId,
  readOnly,
  onClose,
}: {
  workspaceId: string;
  readOnly: boolean;
  onClose: () => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"notes" | "events">("notes");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/memory?workspace=${workspaceId}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setData(await res.json());
    } catch {
      setError("Couldn’t load the memory. Close this and try again.");
    }
  }, [workspaceId]);

  // New memories are saved a few seconds after a reply, so keep looking.
  useEffect(() => {
    const first = setTimeout(load, 0);
    const timer = setInterval(load, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  const change = async (body: Record<string, unknown>) => {
    setError(null);
    try {
      await callMemory({ workspaceId, ...body });
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      return false;
    }
  };

  return (
    <Dialog
      title="Copilot memory"
      description="What Copilot has learned from chats and from the canvas itself. Everyone here shares it."
      onClose={onClose}
    >
      <div className="mb-4 flex gap-1" role="group" aria-label="Show">
        {(["notes", "events"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-xs transition-colors pointer-coarse:min-h-[44px]",
              tab === t
                ? "bg-[var(--pane-3)] text-[var(--ink-1)]"
                : "text-[var(--ink-2)] hover:bg-[var(--pane-2)]",
            )}
          >
            {t === "notes" ? "Remembered" : "History"}
            {t === "notes" && data ? ` (${data.notes.length})` : ""}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="mb-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      {!data ? (
        !error && <p className="py-6 text-xs text-[var(--ink-3)]">Loading…</p>
      ) : tab === "notes" ? (
        <>
          {data.canvas && (
            <section className="mb-4 rounded-xl border border-[var(--border-soft)] bg-[var(--pane-1)] p-3">
              <h3 className="text-xs font-medium">On the canvas</h3>
              <p className="mt-1.5 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--ink-2)]">
                {data.canvas.text}
              </p>
              <p className="mt-1.5 text-[11px] text-[var(--ink-3)]">
                Summary from {relativeTime(data.canvas.at)}
              </p>
            </section>
          )}
          {data.notes.length === 0 ? (
          <p className="py-6 text-[13px] leading-relaxed text-[var(--ink-2)]">
            Nothing yet. Tell Copilot about goals, decisions or preferences and it will keep
            them for next time.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-faint)]">
            {data.notes.map((n) => (
              <Note key={n.id} note={n} readOnly={readOnly} change={change} />
            ))}
          </ul>
        )}
        </>
      ) : data.events.length === 0 ? (
        <p className="py-6 text-[13px] text-[var(--ink-2)]">No changes yet.</p>
      ) : (
        <ol className="divide-y divide-[var(--border-faint)]">
          {data.events.map((e) => (
            <li key={e.id} className="py-3 text-[13px] leading-relaxed">
              <p className="flex items-center gap-2 text-[11px] text-[var(--ink-3)]">
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full",
                    e.event === "ADD" && "bg-emerald-500",
                    e.event === "UPDATE" && "bg-amber-500",
                    e.event === "DELETE" && "bg-red-500",
                  )}
                />
                {EVENT_LABELS[e.event]} · {e.by} · {relativeTime(e.at)}
              </p>
              {e.previous && (
                <p className="mt-1 break-words text-[var(--ink-3)] line-through">{e.previous}</p>
              )}
              <p
                className={cn(
                  "mt-1 break-words text-[var(--ink-1)]",
                  e.event === "DELETE" && "text-[var(--ink-3)] line-through",
                )}
              >
                {e.text}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}

function Note({
  note,
  readOnly,
  change,
}: {
  note: MemoryNote;
  readOnly: boolean;
  change: (body: Record<string, unknown>) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    const ok = await change({ id: note.id, ...body });
    setBusy(false);
    if (ok) setDraft(null);
  };

  if (draft !== null) {
    return (
      <li className="py-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void act({ action: "update", text: draft });
          }}
        >
          <textarea
            autoFocus
            rows={2}
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="Edit memory"
            className={cn(textField, "resize-none [field-sizing:content]")}
          />
          <div className="mt-2 flex gap-2">
            <button type="submit" disabled={busy || !draft.trim()} className={primaryButton}>
              {busy ? "Saving…" : "Save"}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={secondaryButton}>
              Cancel
            </button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className="flex items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px] leading-relaxed">{note.text}</p>
        {note.updatedAt && (
          <p className="mt-0.5 text-[11px] text-[var(--ink-3)]">{relativeTime(note.updatedAt)}</p>
        )}
      </div>
      {!readOnly && (
        <div className="flex shrink-0 gap-1.5">
          <button type="button" onClick={() => setDraft(note.text)} className={secondaryButton}>
            Edit
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void act({ action: "delete" })}
            className={secondaryButton}
          >
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      )}
    </li>
  );
}
