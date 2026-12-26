"use server";

import mongoose from "mongoose";
import { z } from "zod";
import { auth } from "@/auth";
import { mintToken } from "@/lib/access-tokens";
import { AccessToken, type AccessTokenDoc } from "@/lib/models/access-token";
import { connectDB } from "@/lib/mongoose";
import { displayName } from "@/lib/realtime/identity";

const MAX_TOKENS = 20;

export type TokenInfo = {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
};

const describe = (t: AccessTokenDoc): TokenInfo => ({
  id: t._id.toString(),
  name: t.name,
  prefix: t.prefix,
  createdAt: t.createdAt.toISOString(),
  lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
  expiresAt: t.expiresAt?.toISOString() ?? null,
});

// Tokens are personal: every action here touches only the caller's own.
async function requireUser() {
  const session = await auth();
  if (!session?.user?.id) throw new Error("Not authenticated");
  await connectDB();
  return {
    id: new mongoose.Types.ObjectId(session.user.id),
    name: displayName(session.user),
  };
}

export async function listAccessTokens(): Promise<TokenInfo[]> {
  const user = await requireUser();
  const rows = await AccessToken.find({ userId: user.id }).sort({ createdAt: -1 }).lean();
  return rows.map(describe);
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  expiresInDays: z.number().int().min(1).max(365).nullable(),
});

/** `token` is in this response and nowhere else, ever. */
export async function createAccessToken(
  input: z.infer<typeof createSchema>,
): Promise<{ ok: true; token: string; info: TokenInfo } | { ok: false; error: string }> {
  const user = await requireUser();
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Give the token a name." };
  if ((await AccessToken.countDocuments({ userId: user.id })) >= MAX_TOKENS) {
    return { ok: false, error: "You have a lot of tokens. Revoke one first." };
  }
  const { name, expiresInDays } = parsed.data;
  const { token, tokenHash, prefix } = mintToken();
  const now = new Date();
  const row = await AccessToken.create({
    userId: user.id,
    userName: user.name,
    name,
    tokenHash,
    prefix,
    createdAt: now,
    expiresAt: expiresInDays ? new Date(now.getTime() + expiresInDays * 86_400_000) : null,
  });
  return { ok: true, token, info: describe(row.toObject()) };
}

export async function revokeAccessToken(id: string): Promise<void> {
  const user = await requireUser();
  if (!mongoose.isValidObjectId(id)) return;
  await AccessToken.deleteOne({ _id: String(id), userId: user.id });
}
