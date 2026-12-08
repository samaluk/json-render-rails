import { createStateStore } from "@json-render/core";
import { isRecord, maxBytes, pathParts, safeJson } from "./input.js";

function writePathAllowed(snapshot, path) {
  const parts = pathParts(path);
  if (!parts || path === "/") return false;
  let cursor = snapshot;
  for (const [index, part] of parts.entries()) {
    if (/^\d+$/.test(part) && Number(part) > 256) return false;
    if (Array.isArray(cursor)) {
      if (part === "-") return index === parts.length - 1;
      if (!/^\d+$/.test(part) || Number(part) > cursor.length) return false;
    }
    cursor = cursor && Object.hasOwn(cursor, part) ? cursor[part] : undefined;
  }
  return true;
}

function escapeSegment(key) {
  return key.replaceAll("~", "~0").replaceAll("/", "~1");
}

/**
 * Keep streamed source state separate from state edited in the browser.
 * Stream updates replace changed leaves and arrays, keeping local siblings.
 */
export function createLocalState() {
  const store = createStateStore();
  let seed = {};

  return {
    get: store.get,
    snapshot: store.getSnapshot,
    subscribe: store.subscribe,
    set(path, value) {
      if (!writePathAllowed(store.getSnapshot(), path) || (value !== undefined && !safeJson(value))) {
        return false;
      }
      // Check the predicted state before writing so repeated actions do not
      // accumulate more data than a bounded streamed spec.
      const temporary = createStateStore(store.getSnapshot());
      temporary.set(path, value);
      if (JSON.stringify(temporary.getSnapshot()).length > maxBytes) return false;
      store.set(path, value);
      return true;
    },
    seed(value) {
      const next = isRecord(value) ? structuredClone(value) : {};
      const changes = Object.create(null);
      function reconcile(old, current, prefix) {
        if (isRecord(old) && isRecord(current)) {
          for (const key of new Set([...Object.keys(old), ...Object.keys(current)])) {
            reconcile(old[key], current[key], prefix + "/" + escapeSegment(key));
          }
        } else if (JSON.stringify(old) !== JSON.stringify(current) && writePathAllowed(store.getSnapshot(), prefix)) {
          changes[prefix] = current;
        }
      }
      reconcile(seed, next, "");
      seed = next;
      store.update(changes);
    },
  };
}
