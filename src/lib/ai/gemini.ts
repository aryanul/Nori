import { setTimeout as sleep } from "node:timers/promises";
import {
  ModelError,
  type ChatMessage,
  type ModelAdapter,
  type ModelEvent,
  type ModelImage,
  type ModelRequest,
} from "./model";

// Flash-Lite over Flash: free-tier quotas are per model, and Flash-Lite's daily
// allowance is far larger. One agent run spends several requests.
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

type Part = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: ModelImage;
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
    parts?: { inlineData: ModelImage }[];
  };
};
type Content = { role: "user" | "model"; parts: Part[] };

type StreamChunk = {
  candidates?: { content?: Content; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { message?: string };
};

function toContent(m: ChatMessage): Content {
  switch (m.role) {
    case "user":
      return {
        role: "user",
        parts: [
          ...(m.images ?? []).map((inlineData) => ({ inlineData })),
          { text: m.text },
        ],
      };
    case "assistant":
      // Gemini 3+ rejects function calls whose thoughtSignature went missing,
      // so replay the exact parts it sent rather than rebuilding them.
      if (Array.isArray(m.providerState) && m.providerState.length > 0) {
        return { role: "model", parts: m.providerState as Part[] };
      }
      return {
        role: "model",
        parts: [
          ...(m.text ? [{ text: m.text }] : []),
          ...m.toolCalls.map((functionCall) => ({ functionCall })),
        ],
      };
    case "tool":
      return {
        role: "user",
        parts: m.results.map((r) => ({
          functionResponse: {
            id: r.id,
            name: r.name,
            response: r.result,
            ...(r.images?.length && {
              parts: r.images.map((inlineData) => ({ inlineData })),
            }),
          },
        })),
      };
  }
}

async function* readSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<StreamChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    buffer += done ? "\n" : decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("data:")) yield JSON.parse(line.slice(5));
    }
    if (done) return;
  }
}

type Failure = { message: string; retryAfter: number | null };

async function readFailure(res: Response): Promise<Failure> {
  const error = (await res.json().catch(() => null))?.error;
  const details: { retryDelay?: string; violations?: { quotaId?: string }[] }[] =
    Array.isArray(error?.details) ? error.details : [];
  const daily = details.some((d) =>
    d.violations?.some((v) => v.quotaId?.includes("PerDay")),
  );
  const delay = parseFloat(details.find((d) => d.retryDelay)?.retryDelay ?? "");
  return {
    message: String(error?.message ?? ""),
    retryAfter: daily || Number.isNaN(delay) ? null : Math.ceil(delay) + 1,
  };
}

function describeFailure(res: Response, failure: Failure, model: string): string {
  const detail = failure.message;
  console.error(`[gemini] ${model} ${res.status}: ${detail}`);
  if (res.status === 429) {
    return `The free quota for ${model} is used up for today. Try tomorrow, or set GEMINI_MODEL to another model.`;
  }
  if (/api key/i.test(detail) || res.status === 401 || res.status === 403) {
    return "Gemini rejected the API key. Check GEMINI_API_KEY.";
  }
  if (res.status === 404) return `Gemini has no model called ${model}.`;
  if (res.status >= 500) return "Gemini is overloaded right now. Try again.";
  return `Gemini couldn’t process that request (${res.status}).`;
}

export function createGeminiAdapter(): ModelAdapter {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  if (!key) {
    throw new ModelError(
      "Copilot needs a Gemini key. Set GEMINI_API_KEY on the sync server and restart it.",
    );
  }

  async function request(
    req: ModelRequest,
  ): Promise<Response | { retryAfter: number }> {
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.messages.map(toContent),
      // Flash-Lite defaults to minimal thinking, which gives thin diagrams.
      generationConfig: { thinkingConfig: { thinkingLevel: "MEDIUM" } },
      ...(req.tools.length && {
        tools: [
          {
            functionDeclarations: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parametersJsonSchema: t.parameters,
            })),
          },
        ],
      }),
    });
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(
        `${BASE_URL}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key! },
          body,
          signal: req.signal,
        },
      );
      if (res.ok) return res;
      // The free tier sheds load with short-lived 5xx responses.
      if (res.status >= 500 && attempt < 2) {
        await sleep(1000 * (attempt + 1), undefined, { signal: req.signal });
        continue;
      }
      const failure = await readFailure(res);
      if (res.status === 429 && failure.retryAfter) {
        return { retryAfter: failure.retryAfter };
      }
      throw new ModelError(describeFailure(res, failure, model));
    }
  }

  return {
    async *stream(req): AsyncGenerator<ModelEvent> {
      const res = await request(req);
      if ("retryAfter" in res) {
        yield { type: "rate_limited", seconds: res.retryAfter };
        return;
      }
      const parts: Part[] = [];
      let finishReason: string | undefined;
      let produced = false;

      for await (const chunk of readSse(res.body!)) {
        if (chunk.error) throw new ModelError(chunk.error.message ?? "Gemini failed.");
        if (chunk.promptFeedback?.blockReason) {
          throw new ModelError("Gemini declined this request.");
        }
        const candidate = chunk.candidates?.[0];
        finishReason = candidate?.finishReason ?? finishReason;
        for (const part of candidate?.content?.parts ?? []) {
          parts.push(part);
          if (part.functionCall) {
            produced = true;
            yield {
              type: "tool_call",
              call: {
                id: part.functionCall.id ?? `call_${parts.length}`,
                name: part.functionCall.name,
                args: part.functionCall.args ?? {},
              },
            };
          } else if (part.text && !part.thought) {
            produced = true;
            yield { type: "text", text: part.text };
          }
        }
      }

      if (finishReason === "MAX_TOKENS") {
        throw new ModelError("The reply was cut off. Ask for something smaller.");
      }
      if (!produced && finishReason !== "STOP") {
        throw new ModelError(
          `Gemini returned nothing usable (${finishReason ?? "no reason given"}). Try again.`,
        );
      }
      yield { type: "done", providerState: parts };
    },
  };
}
