import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createGeminiAdapter } from "./gemini";
import type { ChatMessage, ModelEvent } from "./model";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
process.env.GEMINI_API_KEY = "test";

async function run(messages: ChatMessage[], reply: () => Response) {
  let sent: { contents: unknown[] } | undefined;
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(String(init?.body));
    return reply();
  };
  const events: ModelEvent[] = [];
  const signal = new AbortController().signal;
  for await (const e of createGeminiAdapter().stream({ system: "", messages, tools: [], signal })) {
    events.push(e);
  }
  return { events, sent: sent! };
}

/** Streams the text a few bytes at a time, splitting lines and characters. */
function sse(...chunks: unknown[]): Response {
  const bytes = new TextEncoder().encode(
    chunks.map((c) => `data: ${JSON.stringify(c)}\r\n\r\n`).join(""),
  );
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5));
        controller.close();
      },
    }),
  );
}

test("streams text and calls, then replays signed parts and results", async () => {
  const signed = {
    functionCall: { id: "f1", name: "read_items", args: { ids: ["a"] } },
    thoughtSignature: "sig",
  };
  const { events } = await run([{ role: "user", text: "hi" }], () =>
    sse(
      { candidates: [{ content: { parts: [{ text: "hmm", thought: true }, { text: "café →" }] } }] },
      { candidates: [{ content: { parts: [signed] }, finishReason: "STOP" }] },
    ),
  );
  assert.deepEqual(events.slice(0, 2), [
    { type: "text", text: "café →" },
    { type: "tool_call", call: { id: "f1", name: "read_items", args: { ids: ["a"] } } },
  ]);
  const done = events[2];
  assert(done.type === "done");

  const image = { mimeType: "image/jpeg" as const, data: "abc" };
  const { sent } = await run(
    [
      { role: "user", text: "hi" },
      { role: "assistant", text: "", toolCalls: [], providerState: done.providerState },
      { role: "tool", results: [{ id: "f1", name: "read_items", result: { ok: 1 }, images: [image] }] },
    ],
    () => sse({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] }),
  );
  assert.deepEqual((sent.contents[1] as { parts: unknown[] }).parts.at(-1), signed);
  assert.deepEqual(sent.contents[2], {
    role: "user",
    parts: [
      {
        functionResponse: {
          id: "f1", name: "read_items", response: { ok: 1 }, parts: [{ inlineData: image }],
        },
      },
    ],
  });
});

test("quota errors and empty replies surface as readable errors", async () => {
  const ask: ChatMessage[] = [{ role: "user", text: "hi" }];
  const quota = (quotaId: string, retryDelay: string) => () =>
    Response.json(
      { error: { message: "quota", details: [{ violations: [{ quotaId }] }, { retryDelay }] } },
      { status: 429 },
    );
  await assert.rejects(run(ask, quota("RequestsPerDay", "5s")), /used up for today/);
  const { events } = await run(ask, quota("RequestsPerMinute", "46.2s"));
  assert.deepEqual(events, [{ type: "rate_limited", seconds: 48 }]);
  await assert.rejects(
    run(ask, () => sse({ candidates: [{ finishReason: "MALFORMED_FUNCTION_CALL" }] })),
    /nothing usable/,
  );
});
