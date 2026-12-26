import { z } from "zod";

/**
 * Provider-neutral chat model contract. Everything above this file (route,
 * agent loop, tools, UI) speaks only these types. To add a provider, write one
 * file that turns a ModelRequest into ModelEvents and register it in
 * `getModelAdapter` (./adapters).
 */

const imageSchema = z.object({
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  /** Base64, without the `data:` prefix. */
  data: z.string(),
});

const toolCallSchema = z.object({
  id: z.string(),
  name: z.string(),
  args: z.record(z.string(), z.unknown()),
});

const toolResultSchema = z.object({
  id: z.string(),
  name: z.string(),
  result: z.record(z.string(), z.unknown()),
  images: z.array(imageSchema).optional(),
});

export const chatMessageSchema = z.discriminatedUnion("role", [
  z.object({
    role: z.literal("user"),
    text: z.string(),
    images: z.array(imageSchema).optional(),
  }),
  z.object({
    role: z.literal("assistant"),
    text: z.string(),
    toolCalls: z.array(toolCallSchema),
    /** Opaque per-adapter data echoed back next turn (e.g. Gemini's thought
     *  signatures). Nothing but the adapter that wrote it may read it. */
    providerState: z.unknown().optional(),
  }),
  z.object({ role: z.literal("tool"), results: z.array(toolResultSchema) }),
]);

export type ModelImage = z.infer<typeof imageSchema>;
export type ToolCall = z.infer<typeof toolCallSchema>;
export type ToolResult = z.infer<typeof toolResultSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;

export type ToolSpec = {
  name: string;
  description: string;
  /** JSON Schema for the arguments object. */
  parameters: Record<string, unknown>;
};

export type ModelEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; call: ToolCall }
  /** Rate limited, and the turn ends here. Repeat it after this long. */
  | { type: "rate_limited"; seconds: number }
  | { type: "done"; providerState?: unknown }
  | { type: "error"; message: string };

export type ModelRequest = {
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  signal: AbortSignal;
};

export interface ModelAdapter {
  stream(req: ModelRequest): AsyncIterable<ModelEvent>;
}

/** An error whose message is safe and useful to show in the chat. */
export class ModelError extends Error {}
