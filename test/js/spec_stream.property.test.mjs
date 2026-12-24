import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { createRailsSpecStream } from "../../packages/stimulus/src/input.js";
import { encodeStream, splitStream, text, transport } from "./support/spec_stream_gen.mjs";

const key = gen.constantFrom("name", "a/b", "~tilde", "日本", "0");
const leaf = gen.oneOf(gen.constant(null), gen.bool(), gen.int({ min: -9, max: 9 }), text, gen.constant("line\nbreak"));
const state = gen.dictionary(key, gen.oneOf(leaf, gen.array(leaf, { maxLength: 3 }), gen.dictionary(key, leaf, { maxLength: 3 })), { maxLength: 4 });
// The adapter skips these lines wherever they appear.
const ignored = gen.constantFrom("Here is your page:", "{\"op\":\"add\"", "  ", "[]",
  "{\"op\":\"add\",\"path\":\"/other\",\"value\":1}", "{\"op\":\"add\",\"path\":\"/state/__proto__\",\"value\":1}");

const escape = (part) => part.replaceAll("~", "~0").replaceAll("/", "~1");
const add = (path, value) => ({ op: "add", path, value });

/** Describe a known state as patches, so the expected result never comes from the parser. */
function patchesFor(target) {
  return [add("/state", {}), ...Object.entries(target).flatMap(([name, value]) => {
    const path = "/state/" + escape(name);
    if (Array.isArray(value)) return [add(path, []), ...value.map((item) => add(path + "/-", item))];
    if (value === null || typeof value !== "object") return [add(path, value)];
    return [add(path, {}), ...Object.entries(value).map(([child, item]) => add(path + "/" + escape(child), item))];
  })];
}

function parse(chunks) {
  const stream = createRailsSpecStream();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const chunk of chunks) stream.push(decoder.decode(chunk, { stream: true }));
  stream.push(decoder.decode());
  stream.finish();
  return stream.getResult();
}

propTest("SpecStream rebuilds the described state from any byte split", { seed: 1, maxRuns: 500 },
  property(state, transport, gen.array(gen.record({ line: ignored, at: gen.int({ min: 0, max: 20 }) }), { maxLength: 3 }),
    (target, sent, noise, cx) => {
      const lines = patchesFor(target).map((patch) => JSON.stringify(patch));
      for (const { line, at } of noise) lines.splice(at % (lines.length + 1), 0, line);
      const chunks = splitStream(encodeStream(lines, sent), sent, (label) => cx.collect(label));
      assert.deepEqual(parse(chunks).state, target);
    })
    .cover("split inside a character", 5)
    .cover("split before a newline", 10));

const path = gen.constantFrom("/state", "/state/a", "/state/a/b", "/state/list", "/state/list/0", "/state/list/-", "/state/gone/deep");
const operation = gen.oneOf(
  gen.record({ op: gen.constantFrom("add", "replace"), path, value: gen.oneOf(leaf, gen.constant({ b: 1 }), gen.constant(["é"])) }),
  gen.record({ op: gen.constantFrom("move", "copy"), from: path, path }),
  gen.record({ op: gen.constant("remove"), path }),
  gen.constant({ error: "provider failed" }),
);

function outcome(chunks) {
  try {
    return parse(chunks);
  } catch (error) {
    return error.message;
  }
}

propTest("every SpecStream operation has the same outcome whole or split", { seed: 1, maxRuns: 500 },
  property(gen.array(operation, { maxLength: 8 }), transport, (operations, sent, cx) => {
    const lines = operations.map((patch) => JSON.stringify(patch));
    const chunks = splitStream(encodeStream(lines, sent), sent, (label) => cx.collect(label));
    const whole = new TextEncoder().encode(lines.join("\n") + "\n");
    assert.deepEqual(outcome(chunks), outcome([whole]));
  }));
