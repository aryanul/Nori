import { z } from "zod";
import type { CanvasPatch } from "@/store/canvas-store";

/**
 * One copilot chat per workspace, shared by everyone in it. The sync server owns
 * the chat: browsers send these messages and it alone writes the shared entries,
 * so there is a single order, one run at a time, and nobody can post as someone
 * else. The run itself happens in the asker's browser, where the tools and the
 * canvas picture live.
 */

export const MAX_PROMPT = 8000;

const id = z.string().min(8).max(64);
const stepSchema = z.object({
  id: z.string().max(80),
  name: z.string().max(80),
  status: z.enum(["running", "done", "failed"]),
});

export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ask"),
    id,
    prompt: z.string().trim().min(1).max(MAX_PROMPT),
    contextCount: z.number().int().min(0).max(100_000),
  }),
  z.object({
    type: z.literal("update"),
    id,
    patch: z.object({
      reply: z.string().max(100_000).optional(),
      steps: z.array(stepSchema).max(200).optional(),
      waiting: z.number().nullable().optional(),
      error: z.string().max(500).nullable().optional(),
      /** JSON of CanvasPatch[], oldest first. */
      undo: z.string().max(2_000_000).optional(),
      done: z.boolean().optional(),
    }),
  }),
  /** Reconnected, and still working on (or waiting for) these. */
  z.object({ type: z.literal("here"), ids: z.array(id).max(50) }),
  z.object({ type: z.literal("stop"), id }),
  z.object({ type: z.literal("undone"), id }),
  z.object({ type: z.literal("clear") }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type EntryPatch = Extract<ClientMessage, { type: "update" }>["patch"];

export type ServerMessage =
  | { type: "run"; id: string }
  | { type: "stop"; id: string }
  | { type: "rejected"; id: string; message: string };

export type ChatEntry = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  prompt: string;
  /** How many canvas items the prompt was about. */
  contextCount: number;
  status: "queued" | "running" | "done" | "stopped" | "failed";
  reply: string;
  steps: z.infer<typeof stepSchema>[];
  error: string | null;
  /** Seconds until a rate limit clears, while paused for one. */
  waiting: number | null;
  /** JSON of the patches that revert this run, oldest first. Empty if none. */
  undo: string;
  undone: boolean;
  createdAt: number;
};

export const isActive = (e: ChatEntry) =>
  e.status === "queued" || e.status === "running";

export const parseUndo = (e: ChatEntry): CanvasPatch[] =>
  e.undo ? JSON.parse(e.undo) : [];
