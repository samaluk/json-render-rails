import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { createRailsCatalog } from "../../packages/stimulus/src/catalog.js";
import { createRailsSpecStream } from "../../packages/stimulus/src/input.js";
import { buildRenderPlan } from "../../packages/stimulus/src/plan.js";
import { createLocalState } from "../../packages/stimulus/src/state.js";
import { dispatchActions } from "../../packages/stimulus/src/actions.js";

function line(op, path, value) {
  return JSON.stringify({ op, path, value }) + "\n";
}

test("Core SpecStream resolves fragmented patches, array appends, and the final unterminated line", () => {
  const stream = createRailsSpecStream();
  const root = line("add", "/root", "dashboard");
  assert.equal(stream.push(root.slice(0, 10)), false);
  assert.equal(stream.push(root.slice(10)), true);
  assert.equal(stream.getResult().root, "dashboard");
  assert.equal(stream.push(line("add", "/elements/dashboard", { type: "Panel", props: {}, children: [] })), true);
  assert.equal(stream.push(line("add", "/elements/dashboard/children/-", "metric")), true);
  assert.equal(stream.push(line("add", "/elements/metric", { type: "Metric", props: { count: 3 } }).trimEnd()), false);
  assert.equal(stream.finish(), true);
  const plan = buildRenderPlan(stream.getResult(), {}, {}, { strict: true });
  assert.deepEqual(plan.spec.elements.dashboard.children, ["metric"]);
  assert.deepEqual(plan.spec.elements.metric.props, { count: 3 });
});

test("SpecStream discards unsafe paths and input keys, bounds patch counts and fails on a generation error", () => {
  const stream = createRailsSpecStream();
  assert.equal(stream.push('{"op":"add","path":25,"value":true}\n'), false);
  assert.equal(stream.push(line("add", "/state/constructor/prototype/bad", true)), false);
  assert.equal(stream.push('{"op":"add","path":"/state","value":{"__proto__":{"bad":true}}}\n'), false);
  assert.equal(stream.push("{not-json}\n"), false);
  assert.equal(stream.push(line("add", "/state/visible", false)), true);
  assert.equal(stream.getResult().state.visible, false);
  assert.equal({}.bad, undefined);
  assert.throws(() => stream.push('{"error":"internal provider error"}\n'), /^Error: SpecStream generation failed$/);
  assert.throws(() => createRailsSpecStream().push("x".repeat(128 * 1024 + 1)), /line exceeds limit/);
  assert.throws(() => createRailsSpecStream().push(line("add", "/state/x", 1).repeat(1_001)), /patch limit/);
});

test("SpecStream applies independent copies and refuses recursive moves", () => {
  const stream = createRailsSpecStream();
  stream.push(line("add", "/state/a", { value: 1 }));
  assert.equal(stream.push('{"op":"copy","from":"/state/a","path":"/state/b"}\n'), true);
  stream.push(line("replace", "/state/a/value", 2));
  assert.equal(stream.getResult().state.b.value, 1);
  assert.equal(stream.push('{"op":"move","from":"/state/a","path":"/state/a/c"}\n'), false);
  assert.doesNotThrow(() => JSON.stringify(stream.getResult()));
});

test("SpecStream continues across patches that traverse null parents", () => {
  const stream = createRailsSpecStream();
  stream.push(line("add", "/state", { form: null, rows: [null], unused: null }));
  stream.push(line("add", "/state/form/name", "Ada"));
  stream.push(line("replace", "/state/rows/0/count", 2));
  stream.push(line("remove", "/state/unused/name"));
  assert.deepEqual(stream.getResult().state, { form: { name: "Ada" }, rows: [{ count: 2 }], unused: null });
});

test("strict snapshots reject dangling references and cycles, while partial snapshots render available nodes", () => {
  const spec = {
    root: "panel",
    elements: { panel: { type: "Panel", props: {}, children: ["late"] } },
  };
  assert.deepEqual(buildRenderPlan(spec).spec.elements.panel.children, []);
  assert.throws(() => buildRenderPlan(spec, {}, {}, { strict: true }), /missing element/);
  spec.elements.late = { type: "Panel", props: {}, children: ["panel"] };
  assert.throws(() => buildRenderPlan(spec, {}, {}, { strict: true }), /cycle/);
});

test("untrusted expressions and projected props stay within size limits", () => {
  const spec = {
    root: "text",
    state: { large: "a".repeat(32 * 1024) },
    elements: { text: { type: "Text", props: { text: { $template: "${/large}".repeat(40) } } } },
  };
  assert.throws(() => buildRenderPlan(spec), /expression budget/);
  spec.elements.text.props.text.$template = "${/large}".repeat(8);
  assert.throws(() => buildRenderPlan(spec), /Resolved props exceed the size limit/);
  spec.elements.text.props.text = "Notice";
  spec.elements.text.visible = { $value: { $template: "${/large}".repeat(33) }, eq: "Notice" };
  assert.throws(() => buildRenderPlan(spec), /Visibility condition exceeds the expression budget/);
});

test("a registered hyphenated type and its virtual typed slot reach Rails", () => {
  const spec = {
    root: "order",
    elements: {
      order: { type: "Order-Card", props: {}, slots: { summary: ["summary"] } },
      summary: { type: "Order-Card.summary", props: { size: "small" } },
    },
  };
  const plan = buildRenderPlan(spec, {}, {}, { strict: true });
  assert.equal(plan.spec.elements.order.type, "Order-Card");
  assert.deepEqual(plan.spec.elements.order.slots.summary, ["summary"]);
  assert.deepEqual(plan.spec.elements.summary, { type: "Order-Card.summary", props: { size: "small" }, children: [] });
});

test("the Ruby contract produces a Core catalog with typed props and typed slot prompt rules", () => {
  const empty = { type: "object", properties: {}, required: [], additionalProperties: false };
  const typed = {
    type: "object",
    properties: { count: { type: "integer", description: "Number of completed orders." } },
    required: ["count"],
    additionalProperties: false,
  };
  const catalog = createRailsCatalog({
    components: {
      Dashboard: { props: empty, slots: { summary: { props: typed, collection: false, entryType: "Dashboard.summary" } } },
      "Dashboard.summary": { props: typed, slot_entry: { component: "Dashboard", slot: "summary" } },
    },
  });
  assert.deepEqual(catalog.componentNames, ["Dashboard", "Dashboard.summary"]);
  assert.equal(catalog.data.components["Dashboard.summary"].props.safeParse({ count: 5 }).success, true);
  assert.equal(catalog.data.components["Dashboard.summary"].props.safeParse({ count: "5" }).success, false);
  assert.equal(catalog.data.components["Dashboard.summary"].props.safeParse({}).success, false);
  const metricCatalog = createRailsCatalog({ components: { Metric: { props: typed } } });
  assert.match(metricCatalog.prompt(), /count: Number of completed orders\./);
  assert.match(catalog.prompt(), /Use Dashboard\.summary for each slot entry/);
  assert.match(catalog.prompt(), /only inside Dashboard's summary slot/);
  const spec = {
    root: "main", state: { count: 5 },
    elements: {
      main: {
        type: "Dashboard", props: {}, children: [], slots: { summary: ["summary"] },
        on: { customEvent: { action: "pop", onSuccess: [{ set: { "/count": null } }] } },
      },
      summary: { type: "Dashboard.summary", props: { count: { $state: "/count" } }, children: [] },
    },
  };
  const validated = catalog.validate(spec);
  assert.equal(validated.success, true);
  assert.deepEqual(validated.data, spec);
  assert.equal(catalog.jsonSchema().properties.elements.additionalProperties.properties.on.type, "object");
  spec.elements.summary.props.count = "5";
  assert.deepEqual(catalog.validate(spec).error.issues.map(({ path }) => path), [["elements", "summary", "props", "count"]]);
  spec.elements.summary.props.count = 5;
  spec.elements.main.on.customEvent.action = "unknown";
  assert.equal(catalog.validate(spec).success, false);
});

test("changed streamed leaves seed state without overwriting unrelated local changes", () => {
  const state = createLocalState();
  state.seed({ controls: { showDetails: false, count: 0 }, rows: [1, 2] });
  assert.equal(state.set("/controls/showDetails", true), true);
  state.seed({ controls: { showDetails: false, count: 7 }, rows: [1, 2] });
  assert.deepEqual(state.snapshot(), { controls: { showDetails: true, count: 7 }, rows: [1, 2] });
  assert.equal(state.set("/rows/1000000", "value"), false);
  assert.equal(state.set("/constructor/prototype/value", "blocked"), false);
  assert.equal(state.set("/rows/3", "sparse"), false);
  assert.equal(state.set("/rows/-", 3), true);
  assert.deepEqual(state.get("/rows"), [1, 2, 3]);
});

test("actions can invoke only own registered functions and only the host can navigate", async () => {
  const inherited = Object.create({ inherited: () => assert.fail("inherited handler ran") });
  inherited.accept = ({ value }) => assert.equal(value, 7);
  const runtime = { actions: inherited };
  const state = createLocalState();
  const abort = new AbortController();
  const node = { context: { stateModel: {} } };
  const actions = [
    { action: "inherited" },
    { action: "setState", params: { statePath: "/number", value: 7 } },
    { action: "accept", params: { value: { $state: "/number" } }, onSuccess: { navigate: "https://elsewhere.invalid/" } },
    { action: "setState", params: { statePath: "/__proto__/injected", value: true } },
  ];
  await dispatchActions(actions, node, { state, abort }, runtime, null, () => null);
  assert.deepEqual(state.snapshot(), { number: 7 });
  assert.equal({}.injected, undefined);
});

test("follow-up arrays share a bounded step count across the event", async (t) => {
  t.mock.method(console, "warn", () => {});
  const state = createLocalState();
  const abort = new AbortController();
  const append = (count, value) => ({
    action: "accept",
    onSuccess: Array.from({ length: count }, () => ({
      action: "pushState", params: { statePath: "/items", value },
    })),
  });
  await dispatchActions([append(15, "first"), append(20, "second")], { context: {} }, { state, abort },
    { actions: { accept: () => {} } }, null, () => null);
  assert.deepEqual(state.get("/items"), [...Array(15).fill("first"), ...Array(15).fill("second")]);

  const write = (index, value) => ({ set: { [`/step${index}`]: value } });
  const actions = [
    { action: "accept", onSuccess: Array.from({ length: 16 }, (_, i) => write(i, "first")) },
    { action: "accept", onSuccess: Array.from({ length: 20 }, (_, i) => write(i + 16, "second")) },
  ];
  await dispatchActions(actions, { context: {} }, { state, abort }, { actions: { accept: () => {} } }, null, () => null);
  assert.equal(state.get("/step31"), "second");
  assert.equal(state.get("/step32"), undefined);
});

test("morphing Rails HTML retains focused and dirty controls", async () => {
  const dom = new JSDOM('<!doctype html><div id="output"><input data-json-render-key="field" value="old"><input id="toggle" type="checkbox"></div>');
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  const { morphRailsOutput } = await import("../../packages/stimulus/src/dom.js");
  const output = document.getElementById("output");
  const field = output.querySelector("input");
  field.focus();
  field.value = "edited";
  field.setSelectionRange(2, 4);
  output.querySelector("#toggle").checked = true;

  morphRailsOutput(output, '<input data-json-render-key="field" value="new"><input id="toggle" type="checkbox"><span>More results</span>');
  assert.equal(output.querySelector("input"), field);
  assert.equal(document.activeElement, field);
  assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ["edited", 2, 4]);
  assert.equal(output.querySelector("#toggle").checked, true);
  assert.equal(output.querySelector("span").textContent, "More results");
});

test("an edit is dropped when its key returns as a different kind of control", async () => {
  const { morphRailsOutput } = await import("../../packages/stimulus/src/dom.js");
  const output = document.createElement("div");
  output.innerHTML = '<input data-json-render-key="field" value="old">';
  output.firstElementChild.value = "edited";
  let kept;
  morphRailsOutput(output, '<input data-json-render-key="field" type="checkbox" value="yes">', (edited) => { kept = [...edited]; });
  assert.equal(output.firstElementChild.value, "yes");
  assert.deepEqual(kept, []);
});

test("SpecStream checks intermediate node and depth limits even when later lines undo the write", () => {
  const initial = line("add", "/state", { rows: Array(19_996).fill(0) });
  const remove = line("remove", "/state/a");
  const stream = createRailsSpecStream();
  stream.push(initial + line("add", "/state/a", 1).repeat(3));
  assert.equal(stream.getResult().state.a, 1);
  assert.throws(() => createRailsSpecStream().push(initial + line("add", "/state/a/b", 1) + remove),
    /Invalid json-render specification/);

  const nested = Array.from({ length: 39 }).reduce((value) => [value], 1);
  assert.throws(() => createRailsSpecStream().push(line("add", "/state", {}) + line("add", "/state/a", nested) + remove),
    /Invalid json-render specification/);
});

test("SpecStream bounds expanded copies including JSON escaping", () => {
  const initial = line("add", "/state", { text: "\n".repeat(60_000) });
  const copies = '{"op":"copy","from":"/state/text","path":"/state/copies/-"}\n';
  const stream = createRailsSpecStream();
  stream.push(initial + copies.repeat(3));
  assert.equal(stream.getResult().state.copies.length, 3);
  assert.throws(() => createRailsSpecStream().push(initial + copies.repeat(4)), /Invalid json-render specification/);
});
