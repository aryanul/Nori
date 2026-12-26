import type { UserIdentity } from "@/types/realtime";

const PALETTE = [
  "#fb7185", // rose
  "#a78bfa", // violet
  "#34d399", // emerald
  "#fbbf24", // amber
  "#7dd3fc", // sky
  "#f472b6", // pink
  "#facc15", // yellow
  "#60a5fa", // blue
];

type Account = { id: string; name?: string | null; email?: string | null };

/** The name shown to everyone else. Falls back to the part before the @, never
 *  the full address. */
export function displayName({ name, email }: Omit<Account, "id">): string {
  return name?.trim() || email?.split("@")[0] || "Member";
}

/** Same account, same name and colour, on every device. */
export function identityFor(account: Account): UserIdentity {
  let hash = 0;
  for (const c of account.id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return {
    id: account.id,
    name: displayName(account),
    color: PALETTE[hash % PALETTE.length],
  };
}

/** Before accounts had identities, each browser made up a name ("Curious Otter")
 *  and signed comments and activity with this id. */
export function legacyIdentityId(): string | null {
  try {
    const raw = window.localStorage.getItem("nori:user");
    return raw ? ((JSON.parse(raw) as { id?: string }).id ?? null) : null;
  } catch {
    return null;
  }
}
