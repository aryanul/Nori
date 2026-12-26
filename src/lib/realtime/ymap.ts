import type * as Y from "yjs";

export function syncObjectToYMap<T extends { id: string }>(
  map: Y.Map<T>,
  obj: Record<string, T>,
) {
  for (const id in obj) {
    const existing = map.get(id);
    if (!existing || JSON.stringify(existing) !== JSON.stringify(obj[id])) {
      map.set(id, obj[id]);
    }
  }
  for (const id of Array.from(map.keys())) {
    if (!(id in obj)) {
      map.delete(id);
    }
  }
}

export function ymapToObject<T>(map: Y.Map<T>): Record<string, T> {
  const out: Record<string, T> = {};
  map.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}
