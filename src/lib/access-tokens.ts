import { createHash, randomBytes } from "node:crypto";
import { connectDB } from "@/lib/mongoose";
import { AccessToken } from "@/lib/models/access-token";

const PREFIX = "nori_pat_";

// The token is 32 random bytes, so a fast hash is enough; bcrypt is for guessable
// passwords.
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export function mintToken() {
  const token = PREFIX + randomBytes(32).toString("base64url");
  return { token, tokenHash: digest(token), prefix: token.slice(0, PREFIX.length + 4) };
}

export type TokenUser = { id: string; name: string };

/** Who an `Authorization` header acts as, or null if the token is no good. */
export async function userFromBearer(header: string | null): Promise<TokenUser | null> {
  const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token?.startsWith(PREFIX)) return null;
  await connectDB();
  const row = await AccessToken.findOneAndUpdate(
    {
      tokenHash: digest(token),
      $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
    },
    { $set: { lastUsedAt: new Date() } },
  ).lean();
  return row ? { id: row.userId.toString(), name: row.userName } : null;
}
