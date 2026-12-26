"use server";

import { randomUUID } from "crypto";
import mongoose from "mongoose";
import { ObjectId } from "mongodb";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { auth } from "@/auth";
import { connectDB } from "@/lib/mongoose";
import clientPromise from "@/lib/mongodb-client";
import { Workspace } from "@/lib/models/workspace";
import { authorOf, NodeModel } from "@/lib/models/node";
import { ConnectionModel } from "@/lib/models/connection";
import { ThreadModel } from "@/lib/models/thread";
import { ActivityModel } from "@/lib/models/activity";
import { CopilotEntryModel } from "@/lib/models/copilot-entry";
import { deleteWorkspaceMemory } from "@/lib/ai/memory";
import {
  userCanAccessWorkspace,
  userCanEditWorkspace,
  userOwnsWorkspace,
} from "@/lib/workspace-access";
import type {
  ActivityEvent,
  CanvasNode,
  Connection,
  NodeThread,
} from "@/types/canvas";

export type WorkspaceMember = {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  isOwner: boolean;
};

export type WorkspaceSnapshot = {
  id: string;
  title: string;
  templateId: string | null;
  nodes: CanvasNode[];
  connections: Connection[];
  threads: NodeThread[];
  activities: ActivityEvent[];
  isOwner: boolean;
  canEdit: boolean;
  inviteToken: string | null;
  viewToken: string | null;
  memberCount: number;
};

async function requireUserId(): Promise<mongoose.Types.ObjectId> {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("Not authenticated");
  }
  return new mongoose.Types.ObjectId(session.user.id);
}

export async function createWorkspaceAndRedirect(): Promise<never> {
  const userId = await requireUserId();
  await connectDB();
  const ws = await Workspace.create({
    title: "Untitled workspace",
    ownerId: userId,
    inviteToken: randomUUID(),
    viewToken: randomUUID(),
  });
  redirect(`/w/${ws._id.toString()}`);
}

export async function createWorkspaceFromTemplate(
  templateId: string,
): Promise<never> {
  const { getTemplate } = await import("@/lib/templates");
  const userId = await requireUserId();
  await connectDB();
  const tpl = getTemplate(templateId as never);
  const built = tpl.build();

  const ws = await Workspace.create({
    title: built.title,
    ownerId: userId,
    inviteToken: randomUUID(),
    viewToken: randomUUID(),
    templateId,
  });
  const workspaceId = ws._id;

  if (built.nodes.length > 0) {
    await NodeModel.insertMany(
      built.nodes.map((nd) => ({
        _id: nd.id,
        workspaceId,
        kind: nd.kind,
        x: nd.x,
        y: nd.y,
        width: nd.width,
        height: nd.height,
        title: nd.title ?? "",
        body: nd.body ?? "",
        color: nd.color ?? null,
      })),
    );
  }
  if (built.connections.length > 0) {
    await ConnectionModel.insertMany(
      built.connections.map((cn) => ({
        _id: cn.id,
        workspaceId,
        fromNodeId: cn.fromNodeId,
        toNodeId: cn.toNodeId,
      })),
    );
  }

  redirect(`/w/${workspaceId.toString()}`);
}

export async function getWorkspace(
  id: string,
): Promise<WorkspaceSnapshot | null> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(id)) return null;

  const ws = await Workspace.findById(id).lean();
  if (!ws) return null;
  if (!userCanAccessWorkspace(ws, userId)) return null;

  const isOwner = userOwnsWorkspace(ws, userId);
  const canEdit = userCanEditWorkspace(ws, userId);

  // Lazy-backfill: workspaces created before the members/viewers slices
  // don't have these tokens. When the owner opens such a workspace, mint
  // them so the Share modal starts working. Owners only — viewers/members
  // shouldn't be writing back to the document.
  let inviteToken: string | null = ws.inviteToken ?? null;
  let viewToken: string | null = ws.viewToken ?? null;
  if (isOwner) {
    const patch: Record<string, string> = {};
    if (!inviteToken) {
      inviteToken = randomUUID();
      patch.inviteToken = inviteToken;
    }
    if (!viewToken) {
      viewToken = randomUUID();
      patch.viewToken = viewToken;
    }
    if (Object.keys(patch).length > 0) {
      await Workspace.updateOne({ _id: ws._id }, { $set: patch });
    }
  }

  const [nodes, connections, threads, activities] = await Promise.all([
    NodeModel.find({ workspaceId: ws._id }).lean(),
    ConnectionModel.find({ workspaceId: ws._id }).lean(),
    ThreadModel.find({ workspaceId: ws._id }).lean(),
    ActivityModel.find({ workspaceId: ws._id })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean(),
  ]);

  return {
    id: ws._id.toString(),
    title: ws.title,
    templateId: (ws as { templateId?: string | null }).templateId ?? null,
    nodes: nodes.map((n) => ({
      id: n._id,
      kind: n.kind as CanvasNode["kind"],
      x: n.x,
      y: n.y,
      width: n.width,
      height: n.height,
      title: n.title ?? "",
      body: n.body ?? "",
      color: n.color ?? undefined,
      src: n.src ?? undefined,
      url: n.url ?? undefined,
      ogTitle: n.ogTitle ?? undefined,
      ogDescription: n.ogDescription ?? undefined,
      ogImage: n.ogImage ?? undefined,
      ogSite: n.ogSite ?? undefined,
      points: Array.isArray(n.points) ? (n.points as number[]) : undefined,
      strokeColor: n.strokeColor ?? undefined,
      strokeWidth:
        typeof n.strokeWidth === "number" ? n.strokeWidth : undefined,
      author: authorOf(n),
    })),
    connections: connections.map((c) => ({
      id: c._id,
      fromNodeId: c.fromNodeId,
      toNodeId: c.toNodeId,
    })),
    threads: threads.map((t) => ({
      id: t._id,
      nodeId: t.nodeId,
      messages: (t.messages ?? []).map((m) => ({
        id: m.id,
        authorId: m.authorId,
        authorName: m.authorName ?? "",
        authorColor: m.authorColor ?? "#7ad7ff",
        body: m.body,
        createdAt: m.createdAt,
      })),
      resolved: t.resolved ?? false,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    })),
    activities: activities.map((a) => ({
      id: a._id,
      kind: a.kind as ActivityEvent["kind"],
      actorId: a.actorId,
      actorName: a.actorName ?? "",
      actorColor: a.actorColor ?? "#7ad7ff",
      targetNodeId: a.targetNodeId ?? undefined,
      targetLabel: a.targetLabel ?? undefined,
      targetNodeKind:
        (a.targetNodeKind as ActivityEvent["targetNodeKind"]) ?? undefined,
      createdAt: a.createdAt,
    })),
    isOwner,
    canEdit,
    // Only the owner needs the tokens (to display in the Share modal).
    inviteToken: isOwner ? inviteToken : null,
    viewToken: isOwner ? viewToken : null,
    memberCount: Array.isArray(ws.members) ? ws.members.length : 0,
  };
}

export type UpdateTitleResult =
  | { ok: true; title: string }
  | { ok: false; error: string };

export async function updateWorkspaceTitle(
  id: string,
  title: string,
): Promise<UpdateTitleResult> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return { ok: false, error: "Invalid workspace id" };
  }

  const trimmed = title.trim();
  if (!trimmed) {
    return { ok: false, error: "Title cannot be empty" };
  }
  if (trimmed.length > 80) {
    return { ok: false, error: "Title is too long (80 characters max)" };
  }

  const ws = await Workspace.findById(id).lean();
  if (!ws) return { ok: false, error: "Workspace not found" };
  if (!userOwnsWorkspace(ws, userId)) {
    return { ok: false, error: "Only the workspace owner can rename it" };
  }

  await Workspace.updateOne({ _id: ws._id }, { $set: { title: trimmed } });
  revalidatePath(`/w/${id}`);
  revalidatePath("/");
  return { ok: true, title: trimmed };
}

export async function saveWorkspace(
  id: string,
  nodes: CanvasNode[],
  connections: Connection[],
): Promise<{ ok: true; savedAt: string }> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new Error("Invalid workspace id");
  }
  const workspaceId = new mongoose.Types.ObjectId(id);
  const ws = await Workspace.findById(workspaceId).lean();
  if (!ws || !userCanEditWorkspace(ws, userId)) {
    // Viewers (who can read but not write) hit this branch — treated the
    // same as no-access for the write path.
    throw new Error("Workspace not editable");
  }

  await Promise.all([
    NodeModel.deleteMany({ workspaceId }),
    ConnectionModel.deleteMany({ workspaceId }),
    ThreadModel.deleteMany({ workspaceId }),
  ]);

  if (nodes.length > 0) {
    await NodeModel.insertMany(
      nodes.map((n) => ({
        _id: n.id,
        workspaceId,
        kind: n.kind,
        x: n.x,
        y: n.y,
        width: n.width,
        height: n.height,
        title: n.title ?? "",
        body: n.body ?? "",
        color: n.color ?? null,
        src: n.src ?? null,
        url: n.url ?? null,
        ogTitle: n.ogTitle ?? null,
        ogDescription: n.ogDescription ?? null,
        ogImage: n.ogImage ?? null,
        ogSite: n.ogSite ?? null,
        points: Array.isArray(n.points) ? n.points : undefined,
        strokeColor: n.strokeColor ?? null,
        strokeWidth:
          typeof n.strokeWidth === "number" ? n.strokeWidth : null,
        author: n.author,
      })),
    );
  }

  if (connections.length > 0) {
    await ConnectionModel.insertMany(
      connections.map((c) => ({
        _id: c.id,
        workspaceId,
        fromNodeId: c.fromNodeId,
        toNodeId: c.toNodeId,
      })),
    );
  }

  await Workspace.updateOne(
    { _id: workspaceId },
    { $set: { updatedAt: new Date() } },
  );
  revalidatePath(`/w/${id}`);
  return { ok: true, savedAt: new Date().toISOString() };
}

/**
 * Add the current user to a workspace's members[] iff the invite token
 * matches. Idempotent — if the user is already owner or already a member,
 * just returns success. Returns the workspace id on success or null on
 * failure (so callers can render a 404 / sensible fallback).
 */
export type JoinResult =
  | { ok: true; reason: "added" | "owner" | "already_member" }
  | { ok: false; reason: "invalid_id" | "no_token" | "not_found" | "token_mismatch" };

export async function joinWorkspaceByToken(
  id: string,
  token: string,
): Promise<JoinResult> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return { ok: false, reason: "invalid_id" };
  }
  if (!token) return { ok: false, reason: "no_token" };

  const ws = await Workspace.findById(id).lean();
  if (!ws) return { ok: false, reason: "not_found" };

  if (userOwnsWorkspace(ws, userId)) {
    return { ok: true, reason: "owner" };
  }

  if (!ws.inviteToken || ws.inviteToken !== token) {
    console.warn(
      `[joinWorkspaceByToken] token mismatch for workspace ${id} ` +
        `(db: ${ws.inviteToken ? `${ws.inviteToken.slice(0, 8)}…` : "null"}, ` +
        `url: ${token.slice(0, 8)}…)`,
    );
    return { ok: false, reason: "token_mismatch" };
  }

  if (userCanAccessWorkspace(ws, userId)) {
    return { ok: true, reason: "already_member" };
  }

  await Workspace.updateOne(
    { _id: ws._id },
    { $addToSet: { members: userId } },
  );

  return { ok: true, reason: "added" };
}

/**
 * Add the current user to a workspace's viewers[] iff the view token matches.
 * Idempotent. Owner/member status takes precedence — we never demote.
 */
export async function joinWorkspaceAsViewer(
  id: string,
  token: string,
): Promise<JoinResult> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return { ok: false, reason: "invalid_id" };
  }
  if (!token) return { ok: false, reason: "no_token" };

  const ws = await Workspace.findById(id).lean();
  if (!ws) return { ok: false, reason: "not_found" };

  if (userOwnsWorkspace(ws, userId)) {
    return { ok: true, reason: "owner" };
  }

  if (!ws.viewToken || ws.viewToken !== token) {
    console.warn(
      `[joinWorkspaceAsViewer] token mismatch for workspace ${id} ` +
        `(db: ${ws.viewToken ? `${ws.viewToken.slice(0, 8)}…` : "null"}, ` +
        `url: ${token.slice(0, 8)}…)`,
    );
    return { ok: false, reason: "token_mismatch" };
  }

  // If they're already an editor (member), don't downgrade.
  if (userCanEditWorkspace(ws, userId)) {
    return { ok: true, reason: "already_member" };
  }

  // If already a viewer, no-op.
  if (Array.isArray(ws.viewers)) {
    for (const v of ws.viewers) {
      if (
        mongoose.isValidObjectId(v) &&
        new mongoose.Types.ObjectId(
          v as string | mongoose.Types.ObjectId,
        ).equals(userId)
      ) {
        return { ok: true, reason: "already_member" };
      }
    }
  }

  await Workspace.updateOne(
    { _id: ws._id },
    { $addToSet: { viewers: userId } },
  );

  return { ok: true, reason: "added" };
}

export async function regenerateViewToken(
  workspaceId: string,
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    return { ok: false, error: "Invalid workspace id" };
  }
  const ws = await Workspace.findById(workspaceId).lean();
  if (!ws) return { ok: false, error: "Workspace not found" };
  if (!userOwnsWorkspace(ws, userId)) {
    return {
      ok: false,
      error: "Only the owner can regenerate the view link",
    };
  }
  const token = randomUUID();
  await Workspace.updateOne(
    { _id: ws._id },
    { $set: { viewToken: token } },
  );
  return { ok: true, token };
}

export async function listWorkspaceMembers(
  workspaceId: string,
): Promise<WorkspaceMember[]> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) return [];

  const ws = await Workspace.findById(workspaceId).lean();
  if (!ws) return [];
  if (!userCanAccessWorkspace(ws, userId)) return [];

  const memberIds = Array.isArray(ws.members)
    ? ws.members
        .map((m) => (mongoose.isValidObjectId(m) ? String(m) : null))
        .filter((m): m is string => m !== null)
    : [];

  const ownerIdStr =
    ws.ownerId && mongoose.isValidObjectId(ws.ownerId)
      ? String(ws.ownerId)
      : null;

  const idsToFetch = Array.from(
    new Set([...(ownerIdStr ? [ownerIdStr] : []), ...memberIds]),
  );
  if (idsToFetch.length === 0) return [];

  const client = await clientPromise;
  const users = client.db("nori").collection("users");
  const docs = await users
    .find({ _id: { $in: idsToFetch.map((id) => new ObjectId(id)) } })
    .toArray();

  return docs.map((d) => ({
    id: d._id.toString(),
    name: (d.name as string | undefined) ?? null,
    email: (d.email as string | undefined) ?? null,
    image: (d.image as string | undefined) ?? null,
    isOwner: d._id.toString() === ownerIdStr,
  }));
}

export async function removeWorkspaceMember(
  workspaceId: string,
  memberId: string,
): Promise<{ ok: boolean; error?: string }> {
  const userId = await requireUserId();
  await connectDB();
  if (
    !mongoose.Types.ObjectId.isValid(workspaceId) ||
    !mongoose.Types.ObjectId.isValid(memberId)
  ) {
    return { ok: false, error: "Invalid id" };
  }

  const ws = await Workspace.findById(workspaceId).lean();
  if (!ws) return { ok: false, error: "Workspace not found" };
  if (!userOwnsWorkspace(ws, userId)) {
    return { ok: false, error: "Only the owner can remove members" };
  }

  await Workspace.updateOne(
    { _id: ws._id },
    { $pull: { members: new mongoose.Types.ObjectId(memberId) } },
  );

  return { ok: true };
}

export async function deleteWorkspace(
  workspaceId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    return { ok: false, error: "Invalid workspace id" };
  }
  const ws = await Workspace.findById(workspaceId).lean();
  if (!ws) return { ok: false, error: "Workspace not found" };
  if (!userOwnsWorkspace(ws, userId)) {
    return { ok: false, error: "Only the owner can delete this workspace" };
  }

  await Promise.all([
    NodeModel.deleteMany({ workspaceId: ws._id }),
    ConnectionModel.deleteMany({ workspaceId: ws._id }),
    ThreadModel.deleteMany({ workspaceId: ws._id }),
    ActivityModel.deleteMany({ workspaceId: ws._id }),
    CopilotEntryModel.deleteMany({ workspaceId: ws._id }),
    deleteWorkspaceMemory(workspaceId),
    Workspace.deleteOne({ _id: ws._id }),
  ]);

  revalidatePath("/");
  return { ok: true };
}

export async function regenerateInviteToken(
  workspaceId: string,
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  const userId = await requireUserId();
  await connectDB();
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    return { ok: false, error: "Invalid workspace id" };
  }
  const ws = await Workspace.findById(workspaceId).lean();
  if (!ws) return { ok: false, error: "Workspace not found" };
  if (!userOwnsWorkspace(ws, userId)) {
    return { ok: false, error: "Only the owner can regenerate the link" };
  }

  const token = randomUUID();
  await Workspace.updateOne(
    { _id: ws._id },
    { $set: { inviteToken: token } },
  );
  return { ok: true, token };
}

export async function listRecentWorkspaces(limit = 10) {
  const userId = await requireUserId();
  await connectDB();
  const items = await Workspace.find({
    $or: [{ ownerId: userId }, { members: userId }, { ownerId: null }],
  })
    .sort({ updatedAt: -1 })
    .limit(limit)
    .lean();
  return items.map((w) => {
    const isOwner = userOwnsWorkspace(w, userId);
    return {
      id: w._id.toString(),
      title: w.title,
      updatedAt: w.updatedAt.toISOString(),
      isOwner,
      isLegacyOrphan: w.ownerId == null,
      isShared: !isOwner && w.ownerId != null,
    };
  });
}
