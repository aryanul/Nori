import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";
import type { TokenUser } from "@/lib/access-tokens";
import { identityFor } from "@/lib/realtime/identity";
import { signRealtimeToken } from "@/lib/realtime/token";
import { syncObjectToYMap, ymapToObject } from "@/lib/realtime/ymap";
import { createCanvasStore } from "@/store/canvas-store";
import type { ActivityEvent, CanvasNode, Connection, NodeThread } from "@/types/canvas";

// The free sync host sleeps when idle and takes around 30 seconds to wake.
const CONNECT_TIMEOUT = 45_000;
const SAVE_TIMEOUT = 8_000;

/** A failure whose message is meant for the agent. */
export class SessionError extends Error {}

type CanvasStore = ReturnType<typeof createCanvasStore>;

/**
 * Joins a workspace the way a browser does, as this user, and runs `work` on its
 * live canvas. Edits reach everyone in the room straight away, and the sync
 * server checks permissions again on its side.
 */
export async function withLiveCanvas<T>(
  workspaceId: string,
  user: TokenUser,
  canEdit: boolean,
  work: (canvas: CanvasStore) => Promise<T>,
): Promise<T> {
  const doc = new Y.Doc();
  const provider = new HocuspocusProvider({
    url: process.env.NEXT_PUBLIC_HOCUSPOCUS_URL || "ws://localhost:1234",
    name: workspaceId,
    document: doc,
    token: await signRealtimeToken({ userId: user.id, workspaceId, name: user.name }),
  });
  try {
    await settle(CONNECT_TIMEOUT, "Nori’s sync server didn’t respond. It may be waking up; try again in a minute.", (resolve, reject) => {
      provider.on("synced", resolve);
      provider.on("authenticationFailed", () =>
        reject(new SessionError("The sync server refused access to this workspace.")),
      );
    });

    const nodes = doc.getMap<CanvasNode>("nodes");
    const connections = doc.getMap<Connection>("connections");
    const threads = doc.getMap<NodeThread>("threads");
    const activities = doc.getMap<ActivityEvent>("activities");
    const canvas = createCanvasStore();
    canvas.setState({
      workspaceId,
      nodes: ymapToObject(nodes),
      connections: ymapToObject(connections),
      threads: ymapToObject(threads),
      activities: ymapToObject(activities),
      readOnly: !canEdit,
      currentActor: identityFor(user),
    });
    // Tools finish without waiting on anything, so no one else's edit can land
    // between reading the canvas above and writing it back here.
    const result = await work(canvas);
    if (!canEdit) return result;

    const state = canvas.getState();
    let changed = false;
    doc.once("update", () => (changed = true));
    doc.transact(() => {
      syncObjectToYMap(nodes, state.nodes);
      syncObjectToYMap(connections, state.connections);
      syncObjectToYMap(threads, state.threads);
      syncObjectToYMap(activities, state.activities);
    });
    if (changed) {
      await settle(SAVE_TIMEOUT, "The change was sent, but the sync server didn’t confirm it.", (resolve) => {
        const check = () => provider.hasUnsyncedChanges || resolve();
        provider.on("unsyncedChanges", check);
        check();
      });
    }
    return result;
  } finally {
    provider.destroy();
    doc.destroy();
  }
}

function settle(
  ms: number,
  message: string,
  start: (resolve: () => void, reject: (err: Error) => void) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new SessionError(message)), ms);
    const end = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
      clearTimeout(timer);
      fn(...a);
    };
    start(end(resolve as () => void), end(reject));
  });
}
