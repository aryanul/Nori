import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import {
  forgetMemory,
  listMemories,
  listMemoryEvents,
  remember,
  reviseMemory,
} from "@/lib/ai/memory";
import { displayName } from "@/lib/realtime/identity";
import { findWorkspaceFor } from "@/lib/workspace-lookup";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("remember"),
    workspaceId: z.string(),
    prompt: z.string().min(1).max(8000),
  }),
  z.object({
    action: z.literal("update"),
    workspaceId: z.string(),
    id: z.string().max(64),
    text: z.string().trim().min(1).max(1000),
  }),
  z.object({
    action: z.literal("delete"),
    workspaceId: z.string(),
    id: z.string().max(64),
  }),
]);

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return fail("Sign in first.", 401);
  const workspaceId = new URL(req.url).searchParams.get("workspace") ?? "";
  if (!(await findWorkspaceFor(session.user.id, workspaceId))) {
    return fail("Workspace not found.", 404);
  }
  const [notes, events] = await Promise.all([
    listMemories(workspaceId),
    listMemoryEvents(workspaceId),
  ]);
  return NextResponse.json({ notes, events });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) return fail("Sign in first.", 401);
  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) return fail("Invalid request.", 400);
  const { data } = body;
  const found = await findWorkspaceFor(session.user.id, data.workspaceId);
  if (!found) return fail("Workspace not found.", 404);
  // Memory steers everyone's copilot, so viewers can read it but not shape it.
  if (!found.canEdit) return fail("You have view-only access.", 403);

  const by = displayName(session.user);
  try {
    if (data.action === "remember") {
      const added = await remember(data.workspaceId, by, data.prompt);
      return NextResponse.json({ added });
    }
    const ok =
      data.action === "update"
        ? await reviseMemory(data.workspaceId, by, data.id, data.text)
        : await forgetMemory(data.workspaceId, by, data.id);
    return ok ? NextResponse.json({ ok }) : fail("That memory no longer exists.", 404);
  } catch (err) {
    console.error("[memory]", err);
    return fail("Couldn’t update the memory. Try again.", 502);
  }
}
