import { z } from "zod";
import type { CanvasPatch } from "@/store/canvas-store";

/**
 * One copilot chat per workspace, shared by everyone in it. The sync server owns
 * it: browsers send these messages, and the server alone queues the prompts,
 * runs them and writes the shared entries. So there is a single order, one run
 * at a time, nobody can post as someone else, and a reply doesn't depend on the
 * asker's tab staying open.
 */

export const MAX_PROMPT = 8000;

const id = z.string().min(8).max(64);
const point = { x: z.number(), y: z.number() };
const box = z.object({ ...point, width: z.number(), height: z.number() });

export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ask"),
    id,
    prompt: z.string().trim().min(1).max(MAX_PROMPT),
    /** What the asker was looking at and pointing at when they sent it. */
    selection: z.array(z.string().max(64)).max(1000),
    target: box.nullable(),
    anchor: z.object(point),
    visible: box,
  }),
  z.object({ type: z.literal("stop"), id }),
  z.object({ type: z.literal("undone"), id }),
  z.object({ type: z.literal("clear") }),
  /** Answers a `picture` request. Null if it couldn't be taken. */
  z.object({
    type: z.literal("picture"),
    request: z.string().max(64),
    data: z.string().max(4_000_000).nullable(),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type Ask = Extract<ClientMessage, { type: "ask" }>;

export type ServerMessage =
  | { type: "rejected"; id: string; message: string }
  /** Only a browser can see the canvas, so the agent borrows one's eyes. */
  | { type: "picture"; request: string; ids: string[] }
  /** Scroll to these. */
  | { type: "show"; ids: string[]; select: boolean };

export type Step = { id: string; name: string; status: "running" | "done" | "failed" };

export type ChatEntry = {
  id: string;
  authorId: string;
  authorName: string;
  authorColor: string;
  prompt: string;
  /** How many canvas items the prompt was about. */
  contextCount: number;
  /** Where on the canvas the asker was working. */
  at: { x: number; y: number };
  status: "queued" | "running" | "done" | "stopped" | "failed";
  reply: string;
  steps: Step[];
  /** Items this run made or changed. */
  touched: string[];
  /** What was saved to memory because of this prompt. */
  remembered: string[];
  /** Set when saving to memory failed. */
  memoryError: string | null;
  error: string | null;
  /** Seconds until a rate limit clears, while paused for one. */
  waiting: number | null;
  /** JSON of the patches that revert this run, oldest first. Empty if none. */
  undo: string;
  undone: boolean;
  createdAt: number;
};
export type EntryPatch = Partial<ChatEntry>;

export const isActive = (e: ChatEntry) =>
  e.status === "queued" || e.status === "running";

export const parseUndo = (e: ChatEntry): CanvasPatch[] =>
  e.undo ? JSON.parse(e.undo) : [];
