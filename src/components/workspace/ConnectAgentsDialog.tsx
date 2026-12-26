"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  primaryButton,
  secondaryButton,
  textField,
} from "@/components/ui/Dialog";
import {
  createAccessToken,
  listAccessTokens,
  revokeAccessToken,
  type TokenInfo,
} from "@/lib/actions/access-tokens";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/relative-time";

const EXPIRY = [
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "", label: "Never" },
];

/** Access tokens, and paste-ready setup for the MCP clients people use. */
export function ConnectAgentsDialog({ onClose }: { onClose: () => void }) {
  const [tokens, setTokens] = useState<TokenInfo[] | null>(null);
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState("90");
  const [fresh, setFresh] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAccessTokens().then(setTokens, () => setError("Couldn’t load your tokens."));
  }, []);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch {
      setError("That didn’t work. Try again.");
    }
    setBusy(false);
  };

  const create = () =>
    attempt(async () => {
      const res = await createAccessToken({
        name,
        expiresInDays: expiry ? Number(expiry) : null,
      });
      if (!res.ok) return setError(res.error);
      setFresh(res.token);
      setTokens((t) => [res.info, ...(t ?? [])]);
      setName("");
    });

  const revoke = (id: string) =>
    attempt(async () => {
      await revokeAccessToken(id);
      setTokens((t) => t?.filter((x) => x.id !== id) ?? null);
      setRevoking(null);
    });

  return (
    <Dialog
      title="Connect AI agents"
      description="Let Claude Code, Cursor or any MCP client read and edit your canvases. A token acts as you, in every workspace you can open."
      onClose={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="min-w-[180px] flex-1 text-xs text-[var(--ink-2)]">
          What is the token for?
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            placeholder="Claude Code"
            className={cn(textField, "mt-1")}
          />
        </label>
        <label className="text-xs text-[var(--ink-2)]">
          Expires
          <select
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
            className={cn(textField, "mt-1 h-[34px] bg-[var(--bg-elev)]")}
          >
            {EXPIRY.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={busy || !name.trim()}
          className={cn(primaryButton, "h-[34px]")}
        >
          Create token
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {fresh && (
        <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="mb-2 text-xs font-medium text-amber-900 dark:text-amber-200">
            Copy your token now. It won’t be shown again.
          </p>
          <Snippet text={fresh} />
        </div>
      )}

      {tokens && tokens.length > 0 && (
        <ul className="mt-4 divide-y divide-[var(--border-faint)] border-y border-[var(--border-faint)]">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-[13px]">
                  {t.name}{" "}
                  <code className="font-mono text-[11px] text-[var(--ink-3)]">{t.prefix}…</code>
                </p>
                <p className="text-[11px] text-[var(--ink-3)]">
                  {t.lastUsedAt ? `Used ${relativeTime(t.lastUsedAt)}` : "Never used"}
                  {" · "}
                  {t.expiresAt
                    ? `expires ${new Date(t.expiresAt).toLocaleDateString()}`
                    : "doesn’t expire"}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => (revoking === t.id ? void revoke(t.id) : setRevoking(t.id))}
                onBlur={() => setRevoking(null)}
                className={cn(
                  secondaryButton,
                  "shrink-0",
                  revoking === t.id && "text-red-700 dark:text-red-300",
                )}
              >
                {revoking === t.id ? "Revoke for good?" : "Revoke"}
              </button>
            </li>
          ))}
        </ul>
      )}

      <Setup token={fresh ?? "YOUR_TOKEN"} />
    </Dialog>
  );
}

function setups(url: string, token: string) {
  return [
    {
      label: "Claude Code",
      hint: "Run this in a terminal.",
      code: `claude mcp add --transport http nori ${url} \\
  --header "Authorization: Bearer ${token}"`,
    },
    {
      label: "Config file",
      hint: "For Cursor, Windsurf, VS Code and other clients with an MCP config file.",
      code: JSON.stringify(
        {
          mcpServers: {
            nori: { type: "http", url, headers: { Authorization: `Bearer ${token}` } },
          },
        },
        null,
        2,
      ),
    },
    {
      label: "curl",
      hint: "Checks the connection by listing the tools.",
      code: `curl -X POST ${url} \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'`,
    },
    {
      label: "TypeScript",
      hint: "For your own agent. Needs @modelcontextprotocol/sdk.",
      code: `import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const client = new Client({ name: "my-agent", version: "1.0.0" });
await client.connect(
  new StreamableHTTPClientTransport(new URL("${url}"), {
    requestInit: { headers: { Authorization: "Bearer ${token}" } },
  }),
);
console.log(await client.callTool({ name: "nori_whoami", arguments: {} }));`,
    },
    {
      label: "Python",
      hint: "For your own agent. Needs the mcp package.",
      code: `from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

async with streamablehttp_client(
    "${url}", headers={"Authorization": "Bearer ${token}"}
) as (read, write, _):
    async with ClientSession(read, write) as session:
        await session.initialize()
        print(await session.call_tool("nori_whoami", {}))`,
    },
  ];
}

function Setup({ token }: { token: string }) {
  const [active, setActive] = useState(0);
  // Only ever rendered after a click, so window is there.
  const options = setups(`${window.location.origin}/api/mcp`, token);
  const { hint, code } = options[active];
  return (
    <section className="mt-5">
      <h3 className="text-[13px] font-semibold">Set up your client</h3>
      <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Client">
        {options.map((o, i) => (
          <button
            key={o.label}
            type="button"
            aria-pressed={i === active}
            onClick={() => setActive(i)}
            className={cn(
              "rounded-lg px-2.5 py-1.5 text-xs transition-colors pointer-coarse:min-h-[44px]",
              i === active
                ? "bg-[var(--pane-3)] text-[var(--ink-1)]"
                : "text-[var(--ink-2)] hover:bg-[var(--pane-2)]",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <p className="my-2 text-xs text-[var(--ink-2)]">{hint}</p>
      <Snippet text={code} />
    </section>
  );
}

function Snippet({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start gap-2 rounded-lg border border-[var(--border-soft)] bg-[var(--pane-1)] p-2.5">
      <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-[11px] leading-relaxed text-[var(--ink-1)]">
        {text}
      </pre>
      <button
        type="button"
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className={cn(secondaryButton, "shrink-0 bg-[var(--bg-elev)]")}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
