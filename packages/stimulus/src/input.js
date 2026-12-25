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
  return (value, depth = 0) => {
    size += Math.max(0, depth - 1);
    return walk(value, depth);
  };
}

export function safeJson(value, options) {
  return createJsonBudget(options)(value);
}

function measureSpec(spec, budget) {
  const length = isRecord(spec) && budget(spec) ? JSON.stringify(spec).length : Infinity;
  if (length > maxBytes) {
    throw new Error("Invalid json-render specification");
  }
  return length;
}

export function validateSpecInput(spec) {
  measureSpec(spec, createJsonBudget());
  return spec;
}

function specPath(path) {
  const parts = pathParts(path);
  return parts && specFields.has(parts[0]) && (parts[0] !== "root" || parts.length === 1) ? parts : null;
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
  let budget;
  let lengthBound;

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
    const target = patch && specPath(patch.path);
    if (!target || !operations.has(patch.op)) return false;

    if (["move", "copy"].includes(patch.op)) {
      const from = specPath(patch.from);
      if (!from) return false;
      const value = getByPath(result, patch.from);
      if (value === undefined) return false;
      if (patch.op === "move" && target.length > from.length && from.every((part, index) => part === target[index])) {
        return false;
      }
      if (patch.op === "copy") {
        patch.op = "add";
        patch.value = value;
        delete patch.from;
      }
    }
    const writesValue = patch.op === "add" || patch.op === "replace";
    const fits = writesValue && budget?.(patch.value, target.length);
    if (!fits && (writesValue || patch.op === "test") && !safeJson(patch.value)) {
      budget = null;
      return false;
    }
    if (++patchCount > maxPatches) throw new Error("SpecStream patch limit exceeded");

    // Upstream accepts fragmented plain JSONL. Re-encoding a validated line
    // prevents references created by JSON Patch copy from sharing JS objects.
    const encoded = JSON.stringify(patch);
    result = compiler.push(encoded + "\n").result;
    const containerOverhead = 6 * target.length;
    if (fits) lengthBound += encoded.length + containerOverhead;
    if (!fits || lengthBound > maxBytes) {
      budget = createJsonBudget();
      lengthBound = measureSpec(result, budget);
    }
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
      budget = null;
      for (const line of lines) changed = process(line) || changed;
      return changed;
    },
    finish() {
      budget = null;
      const changed = process(pending);
      pending = "";
      return changed;
    },
  };
}
