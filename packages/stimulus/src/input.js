import { createSpecStreamCompiler, getByPath, parseSpecStreamLine } from "@json-render/core";

export const maxBytes = 512 * 1024;
const maxLine = 128 * 1024;
const maxPatches = 1_000;
const maxNodes = 20_000;
const unsafeKeys = new Set(["__proto__", "prototype", "constructor"]);
const operations = new Set(["add", "replace", "remove", "move", "copy", "test"]);
const specFields = new Set(["root", "elements", "state"]);

export function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function safeKey(key) {
  return typeof key === "string" && !unsafeKeys.has(key);
}

export function pathParts(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 512) return null;
  const parts = path.slice(1).split("/").map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"));
  if (parts.length > 30 || parts.some((part) => !safeKey(part))) return null;
  return parts;
}

export function createJsonBudget({ allowUndefined = false, maxInterpolations = Infinity } = {}) {
  let size = 0;
  let characters = 0;
  let interpolations = 0;
  const ancestors = new Set();

  function walk(part, depth) {
    if (++size > maxNodes || depth > 40) return false;
    if (part === undefined) return allowUndefined;
    if (part === null || typeof part === "boolean") return true;
    if (typeof part === "string") {
      characters += part.length;
      return part.length <= maxLine && characters <= maxBytes;
    }
    if (typeof part === "number") return Number.isFinite(part);
    if (typeof part !== "object" || ancestors.has(part)) return false;

    ancestors.add(part);
    const valid = Object.entries(part).every(([key, child]) => {
      if (!safeKey(key) || (characters += key.length) > maxBytes) return false;
      if (key === "$template" && typeof child === "string" && maxInterpolations !== Infinity) {
        for (const _ of child.matchAll(/\$\{[^}]+\}/g)) {
          if (++interpolations > maxInterpolations) return false;
        }
      }
      return walk(child, depth + 1);
    });
    ancestors.delete(part);
    return valid;
  }
  return (value) => walk(value, 0);
}

export function safeJson(value, options) {
  return createJsonBudget(options)(value);
}

export function validateSpecInput(spec) {
  if (!isRecord(spec) || !safeJson(spec) || JSON.stringify(spec).length > maxBytes) {
    throw new Error("Invalid json-render specification");
  }
  return spec;
}

function isSpecPath(path) {
  const parts = pathParts(path);
  return parts && specFields.has(parts[0]) && (parts[0] !== "root" || parts.length === 1);
}

/**
 * Bound and sanitize the transport before upstream's SpecStream compiler
 * receives each complete line. The compiler still applies the patch.
 */
export function createRailsSpecStream() {
  const compiler = createSpecStreamCompiler();
  let pending = "";
  let byteCount = 0;
  let patchCount = 0;
  let result = compiler.getResult();

  function process(line) {
    if (line.length > maxLine) throw new Error("SpecStream line exceeds limit");
    if (line.trim() === "") return false;
    let envelope;
    try {
      envelope = JSON.parse(line);
    } catch {
      return false;
    }
    if (typeof envelope?.error === "string") throw new Error("SpecStream generation failed");
    const patch = isRecord(envelope) ? parseSpecStreamLine(line) : null;
    if (!patch || !operations.has(patch.op) || !isSpecPath(patch.path)) return false;

    if (["move", "copy"].includes(patch.op)) {
      if (!isSpecPath(patch.from)) return false;
      const value = getByPath(result, patch.from);
      if (value === undefined) return false;
      const from = pathParts(patch.from);
      const target = pathParts(patch.path);
      if (patch.op === "move" && target.length > from.length && from.every((part, index) => part === target[index])) {
        return false;
      }
      if (patch.op === "copy") {
        patch.op = "add";
        patch.value = value;
        delete patch.from;
      }
    }
    if (["add", "replace", "test"].includes(patch.op) && !safeJson(patch.value)) return false;
    if (++patchCount > maxPatches) throw new Error("SpecStream patch limit exceeded");

    // Upstream accepts fragmented plain JSONL. Re-encoding a validated line
    // prevents references created by JSON Patch copy from sharing JS objects.
    result = compiler.push(JSON.stringify(patch) + "\n").result;
    validateSpecInput(result);
    return patch.op !== "test";
  }

  return {
    getResult: () => result,
    push(chunk) {
      byteCount += new TextEncoder().encode(chunk).length;
      if (byteCount > maxBytes) throw new Error("SpecStream exceeds size limit");
      const lines = (pending + chunk).split("\n");
      pending = lines.pop();
      if (pending.length > maxLine) throw new Error("SpecStream line exceeds limit");
      let changed = false;
      for (const line of lines) changed = process(line) || changed;
      return changed;
    },
    finish() {
      const changed = process(pending);
      pending = "";
      return changed;
    },
  };
}
