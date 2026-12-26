import { NextResponse } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { auth } from "@/auth";
import { connectDB } from "@/lib/mongoose";
import { Workspace } from "@/lib/models/workspace";
import {
  userCanAccessWorkspace,
  userCanEditWorkspace,
} from "@/lib/workspace-access";
import { getModelAdapter } from "@/lib/ai/adapters";
import { toolSpecs } from "@/lib/ai/canvas-tools";
import { chatMessageSchema, ModelError, type ModelEvent } from "@/lib/ai/model";
import { SYSTEM_PROMPT } from "@/lib/ai/prompt";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_CHARS = 4_000_000;

const bodySchema = z.object({
  workspaceId: z.string().refine((id) => mongoose.isValidObjectId(id)),
  messages: z.array(chatMessageSchema).min(1).max(80),
});

/**
 * One model turn, streamed as newline-delimited ModelEvents. Stateless: tools
 * run in the browser against the live canvas (so edits sync and undo like any
 * other), and the client calls back with their results.
 */
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Sign in to use Copilot." }, { status: 401 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_CHARS) {
    return NextResponse.json(
      { error: "This chat got too long. Clear it and try again." },
      { status: 413 },
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    json = null;
  }
  const body = bodySchema.safeParse(json);
  if (!body.success) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  await connectDB();
  const ws = await Workspace.findById(body.data.workspaceId).lean();
  const userId = new mongoose.Types.ObjectId(session.user.id);
  if (!ws || !userCanAccessWorkspace(ws, userId)) {
    return NextResponse.json({ error: "Workspace not found." }, { status: 404 });
  }
  const tools = toolSpecs(userCanEditWorkspace(ws, userId));

  const encoder = new TextEncoder();
  const cancel = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ModelEvent) =>
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      try {
        const events = getModelAdapter().stream({
          system: SYSTEM_PROMPT,
          messages: body.data.messages,
          tools,
          signal: AbortSignal.any([req.signal, cancel.signal]),
        });
        for await (const event of events) send(event);
      } catch (err) {
        if (cancel.signal.aborted || req.signal.aborted) return;
        if (!(err instanceof ModelError)) console.error("[copilot]", err);
        send({
          type: "error",
          message:
            err instanceof ModelError
              ? err.message
              : "Copilot couldn’t reach the model. Try again.",
        });
      }
      controller.close();
    },
    cancel() {
      cancel.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
