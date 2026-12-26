import mongoose from "mongoose";
import { connectDB } from "@/lib/mongoose";
import { Workspace, type WorkspaceDoc } from "@/lib/models/workspace";
import {
  userCanAccessWorkspace,
  userCanEditWorkspace,
} from "@/lib/workspace-access";

/** The workspace if this user may read it, and whether they may change it. */
export async function findWorkspaceFor(
  userId: string,
  workspaceId: string,
): Promise<{ workspace: WorkspaceDoc; canEdit: boolean } | null> {
  if (!mongoose.isValidObjectId(workspaceId)) return null;
  await connectDB();
  const workspace = await Workspace.findById(workspaceId).lean<WorkspaceDoc>();
  const user = new mongoose.Types.ObjectId(userId);
  if (!workspace || !userCanAccessWorkspace(workspace, user)) return null;
  return { workspace, canEdit: userCanEditWorkspace(workspace, user) };
}
