import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userFromBearer } from "@/lib/access-tokens";
import { buildMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const rpcError = (status: number, code: number, message: string, headers?: HeadersInit) =>
  Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers });

/**
 * Remote MCP endpoint, so Claude Code, Cursor and others can work on a canvas.
 * Stateless: a fresh server per request, which suits serverless hosting and
 * leaves no session to leak between users.
 */
export async function POST(req: Request) {
  const user = await userFromBearer(req.headers.get("authorization"));
  if (!user) {
    return rpcError(
      401,
      -32001,
      "Send a Nori access token as “Authorization: Bearer nori_pat_…”. Create one in a workspace under Settings → Connect AI agents.",
      { "WWW-Authenticate": 'Bearer realm="Nori", error="invalid_token"' },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await buildMcpServer(user).connect(transport);
  return transport.handleRequest(req);
}

export function GET() {
  return rpcError(405, -32000, "This endpoint is stateless; use POST.", { Allow: "POST" });
}
