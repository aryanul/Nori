import type { Collection, Db, Document } from "mongodb";
import type { Memory } from "mem0ai/oss";
import clientPromise from "@/lib/mongodb-client";
import { DEFAULT_MODEL } from "./gemini";

/**
 * What Copilot remembers about a canvas, shared by everyone in it. mem0 pulls
 * durable facts out of each exchange (one Gemini call) and stores them with
 * embeddings in our own MongoDB. mem0's history needs SQLite on disk, which
 * serverless hosts don't keep, so the change log is a collection of ours.
 */

const DB = "nori";
const NOTES = "copilot_memories";
const EVENTS = "copilot_memory_events";
const EMBEDDING_DIMS = 768;
/** Up to this many notes all go in the prompt; past it, the closest matches. */
const PROMPT_LIMIT = 40;

const INSTRUCTIONS = `These are chats between teammates and the copilot of a shared visual canvas. You see one message a teammate sent to the copilot. Remember only durable facts about the project: goals, decisions and their reasons, constraints, deadlines, audience, who does what, naming, and how people want the canvas or replies to look. Name the person when it matters who said it. Skip small talk, one-off commands ("make a mind map"), and questions. Never add anything the message doesn't say. Return nothing when there is nothing worth keeping.`;

export type MemoryNote = { id: string; text: string; updatedAt: string };
export type MemoryEvent = {
  id: string;
  event: "ADD" | "UPDATE" | "DELETE";
  text: string;
  previous: string | null;
  by: string;
  at: string;
};

type NoteDoc = {
  _id: string;
  embedding: number[];
  payload: { data: string; user_id: string; updatedAt?: string; createdAt?: string };
};
type EventDoc = Omit<MemoryEvent, "id" | "at"> & { workspaceId: string; at: Date };

const db = async () => (await clientPromise).db(DB);
const notes = async () => (await db()).collection<NoteDoc>(NOTES);
const events = async () => (await db()).collection<EventDoc>(EVENTS);

let instance: Promise<Memory> | null = null;

function mem0(): Promise<Memory> {
  instance ??= create().catch((err) => {
    instance = null;
    throw err;
  });
  return instance;
}

/** mem0 creates two Atlas search indexes on startup. We search without them (see
 *  below), and Atlas's free tier only allows three. */
async function clientWithoutSearchIndexes() {
  const client = await clientPromise;
  const over = <T extends object>(target: T, own: Partial<T>): T =>
    Object.assign(Object.create(target), own);
  return {
    db: (name: string) => {
      const base = client.db(name);
      return over<Db>(base, {
        collection: ((c: string) =>
          over<Collection<Document>>(base.collection(c), {
            createSearchIndex: async () => "",
          })) as Db["collection"],
      });
    },
  };
}

async function create(): Promise<Memory> {
  // Read once at import: no usage pings to mem0 about people's canvases.
  process.env.MEM0_TELEMETRY = "false";
  const { Memory } = await import("mem0ai/oss");
  const apiKey = process.env.GEMINI_API_KEY;
  const memory = new Memory({
    disableHistory: true,
    customInstructions: INSTRUCTIONS,
    llm: {
      provider: "gemini",
      config: { apiKey, model: process.env.GEMINI_MODEL || DEFAULT_MODEL },
    },
    embedder: {
      provider: "gemini",
      config: { apiKey, model: "gemini-embedding-001", embeddingDims: EMBEDDING_DIMS },
    },
    vectorStore: {
      provider: "mongodb",
      config: {
        client: await clientWithoutSearchIndexes(),
        dbName: DB,
        collectionName: NOTES,
        dimension: EMBEDDING_DIMS,
        embeddingModelDims: EMBEDDING_DIMS,
      },
    },
  });
  // Any public call waits for the store to exist.
  await memory.getAll({ filters: { user_id: "none" }, topK: 1 });
  // mem0's MongoDB search needs an Atlas vector index, and it filters by
  // workspace only after taking the top matches across all of them, so busy
  // workspaces would hide everyone else's. Compare within the workspace instead.
  const internals = memory as unknown as {
    vectorStore: { search: typeof searchNotes };
    getEntityStore: () => Promise<object>;
  };
  internals.vectorStore.search = searchNotes;
  // Entity links only boost ranking and would take two more Atlas indexes.
  const nothing = async () => {};
  internals.getEntityStore = async () => ({
    list: async () => [[], 0],
    search: async () => [],
    insert: nothing,
    update: nothing,
    delete: nothing,
  });
  return memory;
}

// ponytail: scans one workspace's notes, fine into the thousands. Past that, an
// Atlas vector index with user_id as a filter field.
async function searchNotes(
  query: number[],
  topK = 5,
  filters?: Record<string, unknown>,
) {
  const found = await (await notes())
    .find({ "payload.user_id": String(filters?.user_id) })
    .toArray();
  return found
    .map((n) => ({ id: n._id, payload: n.payload, score: cosine(query, n.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return dot / (Math.sqrt(aa * bb) || 1);
}

async function log(entries: Omit<EventDoc, "at">[]) {
  if (entries.length === 0) return;
  await (await events()).insertMany(entries.map((e) => ({ ...e, at: new Date() })));
}

export async function listMemories(workspaceId: string): Promise<MemoryNote[]> {
  const found = await (await notes())
    .find({ "payload.user_id": workspaceId }, { projection: { embedding: 0 } })
    .toArray();
  return found
    .map(({ _id, payload }) => ({
      id: _id,
      text: payload.data,
      updatedAt: payload.updatedAt ?? payload.createdAt ?? "",
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listMemoryEvents(workspaceId: string): Promise<MemoryEvent[]> {
  const found = await (await events())
    .find({ workspaceId })
    .sort({ at: -1 })
    .limit(100)
    .toArray();
  return found.map(({ _id, event, text, previous, by, at }) => ({
    id: _id.toString(),
    event,
    text,
    previous,
    by,
    at: at.toISOString(),
  }));
}

/** The notes worth showing the model for this message. */
export async function recall(workspaceId: string, message: string): Promise<MemoryNote[]> {
  const all = await listMemories(workspaceId);
  if (all.length <= PROMPT_LIMIT) return all;
  const { results } = await (
    await mem0()
  ).search(message.slice(-2000), { filters: { user_id: workspaceId }, topK: PROMPT_LIMIT });
  const byId = new Map(all.map((n) => [n.id, n]));
  return results.flatMap((r) => byId.get(r.id) ?? []);
}

export async function remember(
  workspaceId: string,
  by: string,
  prompt: string,
): Promise<number> {
  const memory = await mem0();
  const { results } = await memory.add(
    // Not the reply: mem0 would file Copilot's own suggestions as decisions.
    [{ role: "user", content: `${by}: ${prompt}` }],
    { userId: workspaceId },
  );
  await log(
    results.map((r) => ({
      workspaceId,
      event: "ADD",
      text: r.memory,
      previous: null,
      by,
    })),
  );
  return results.length;
}

/** The note's text, but only if it belongs to this workspace. */
async function ownText(workspaceId: string, id: string): Promise<string | null> {
  const note = await (await notes()).findOne({ _id: id, "payload.user_id": workspaceId });
  return note?.payload.data ?? null;
}

export async function reviseMemory(workspaceId: string, by: string, id: string, text: string) {
  const previous = await ownText(workspaceId, id);
  if (previous === null) return false;
  if (previous === text) return true;
  await (await mem0()).update(id, { text });
  await log([{ workspaceId, event: "UPDATE", text, previous, by }]);
  return true;
}

export async function forgetMemory(workspaceId: string, by: string, id: string) {
  const previous = await ownText(workspaceId, id);
  if (previous === null) return false;
  await (await notes()).deleteOne({ _id: id, "payload.user_id": workspaceId });
  await log([{ workspaceId, event: "DELETE", text: previous, previous: null, by }]);
  return true;
}

export async function deleteWorkspaceMemory(workspaceId: string) {
  await (await notes()).deleteMany({ "payload.user_id": workspaceId });
  await (await events()).deleteMany({ workspaceId });
}
