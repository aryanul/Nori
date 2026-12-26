import type * as Y from "yjs";
import type { createCanvasStore } from "@/store/canvas-store";
import type { ActivityEvent, CanvasNode, Connection, NodeThread } from "@/types/canvas";
import { syncObjectToYMap, ymapToObject } from "./ymap";

type CanvasStore = ReturnType<typeof createCanvasStore>;

const maps = (doc: Y.Doc) => ({
  nodes: doc.getMap<CanvasNode>("nodes"),
  connections: doc.getMap<Connection>("connections"),
  threads: doc.getMap<NodeThread>("threads"),
  activities: doc.getMap<ActivityEvent>("activities"),
});

/** Copy the shared canvas into a store, for code that runs outside a browser. */
export function loadCanvas(doc: Y.Doc, store: CanvasStore) {
  const m = maps(doc);
  store.setState({
    nodes: ymapToObject(m.nodes),
    connections: ymapToObject(m.connections),
    threads: ymapToObject(m.threads),
    activities: ymapToObject(m.activities),
  });
}

/** Write it back. Nothing may be awaited since `loadCanvas`, or edits other
 *  people made in between would be reverted. */
export function saveCanvas(doc: Y.Doc, store: CanvasStore) {
  const m = maps(doc);
  const state = store.getState();
  doc.transact(() => {
    syncObjectToYMap(m.nodes, state.nodes);
    syncObjectToYMap(m.connections, state.connections);
    syncObjectToYMap(m.threads, state.threads);
    syncObjectToYMap(m.activities, state.activities);
  });
}
