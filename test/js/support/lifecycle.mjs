import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { gen } from "@anomaly/tear/pbt";
import { encodeStream, splitStream, text, transport } from "./spec_stream_gen.mjs";

const { window } = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/" });
for (const name of ["document", "MutationObserver", "CustomEvent", "Node", "Element", "HTMLElement", "Event", "KeyboardEvent", "MouseEvent"]) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true });
}
const { document } = window;
const { Application } = await import("@hotwired/stimulus");

const controls = ["name", "agree", "size"];
export const names = ["Edited", "Édité", "編集", "x", "", "Ada"];
const sizes = ["small", "medium", "large"];

/** The generator's side of one submission: what it streams and how the bytes are split. */
export const generation = gen.record({
  name: gen.oneOf(gen.constant(null), text),
  agree: gen.bool(),
  size: gen.constantFrom(...sizes),
  stateAt: gen.int({ min: 0, max: 6 }),
  firstElement: gen.int({ min: 0, max: 3 }),
  rows: gen.array(text, { maxLength: 2 }),
  revisedName: gen.oneOf(gen.constant(null), text),
  // Real fetch rejects on abort. A wrapped fetch, or a response that has
  // already arrived, can still complete, so the controller must check.
  finishesAfterAbort: gen.bool(),
  transport,
});

const together = gen.bool(0.25);
const age = gen.frequency([[5, gen.constant(0)], [2, gen.constant(1)], [1, gen.constant(2)]]);
const parts = gen.int({ min: 1, max: 12 });
/** How far the first generation gets before anything overlaps it. */
export const headStart = gen.int({ min: 0, max: 16 });
/** `together` runs the next step in the same task, before any promise reaction. */
export const steps = gen.array(gen.frequency([
  [8, gen.record({ op: gen.constant("advance"), age, parts, together })],
  [4, gen.record({ op: gen.constant("edit"), control: gen.constantFrom(...controls), value: gen.int({ min: 0, max: 5 }), together })],
  [2, gen.record({ op: gen.constant("generate"), generation, together })],
  [1, gen.record({ op: gen.constant("fail"), age, together })],
  // Stimulus connects in a microtask, before a person could act on the widget again.
  [1, gen.record({ op: gen.constant("reattach") })],
  // Navigate away and back, with late deliveries for the old page in between.
  [1, gen.record({ op: gen.constant("visit"), cached: gen.bool(), age, parts })],
]), { maxLength: 20 });

function patchesFor(id, { name, agree, size, stateAt, firstElement, rows, revisedName }) {
  const add = (path, value) => ({ op: "add", path, value });
  const elements = [
    add("/elements/name", { type: "Field", props: { label: "Name", value: { $bindState: "/name" } } }),
    add("/elements/greeting", { type: "Note", props: { text: { $state: "/name" } } }),
    add("/elements/agree", { type: "Toggle", props: { label: "Agree", checked: { $bindState: "/agree" } } }),
    add("/elements/size", { type: "Choice", props: { options: sizes, value: { $bindState: "/size" } } }),
  ];
  const patches = [
    add("/root", "panel"),
    add("/elements/panel", {
      type: "Panel", props: { title: `Generation ${id}` }, children: ["name", "greeting", "agree", "size"],
    }),
    ...elements.slice(firstElement), ...elements.slice(0, firstElement),
  ];
  patches.splice(stateAt, 0, add("/state", name === null ? { agree, size } : { name, agree, size }));
  for (const [index, row] of rows.entries()) {
    patches.push(add(`/elements/row-${index}`, { type: "Note", props: { text: row } }));
    patches.push(add("/elements/panel/children/-", `row-${index}`));
  }
  if (revisedName !== null) patches.push(add("/state/name", revisedName));
  return patches;
}

/** One pending HTTP exchange. The schedule, not a clock, decides when each part arrives. */
class Exchange {
  finished = false;
  reading = false;

  constructor(signal, finishesAfterAbort) {
    this.response = new Promise((resolve, reject) => Object.assign(this, { resolve, reject }));
    signal.addEventListener("abort", () => {
      if (!finishesAfterAbort && !this.finished) this.fail(signal.reason);
    });
  }

  open(contentType) {
    const body = new ReadableStream({
      start: (controller) => { this.body = controller; },
      pull: () => { this.reading = true; },
      cancel: () => { this.finished = true; },
    }, { highWaterMark: 0 });
    this.resolve(new Response(body, { headers: { "Content-Type": contentType } }));
  }

  fail(error) {
    this.finished = true;
    if (this.body) this.body.error(error);
    else this.reject(error);
  }
}

/** Drives the shipped controller in a page and checks what a person would observe after each task. */
export class Widget {
  generations = [];
  active = null;
  edits = new Map();
  departed = [];
  errors = [];
  trace = [];

  static async open(Controller, rails, collect = () => {}) {
    const widget = new Widget();
    widget.rails = rails;
    widget.collect = collect;
    widget.originalFetch = globalThis.fetch;
    globalThis.fetch = (url, init) => widget.fetch(new URL(url).pathname, init);
    widget.page = document.createElement("main");
    document.body.replaceChildren(widget.page);
    widget.page.addEventListener("json-render:error", ({ detail }) => widget.errors.push(detail.error));
    widget.mount();
    widget.application = Application.start();
    widget.application.register("json-render", Controller);
    await widget.settle();
    return widget;
  }

  async close() {
    // Let Stimulus disconnect the controllers before it stops observing.
    document.body.replaceChildren();
    await new Promise((resolve) => setImmediate(resolve));
    this.application.stop();
    globalThis.fetch = this.originalFetch;
  }

  mount(element) {
    if (!element) {
      const template = document.createElement("template");
      template.innerHTML = `
        <section data-controller="json-render" data-json-render-stream-url-value="/generate" data-json-render-render-url-value="/render">
          <form data-action="submit->json-render#generate"><button>Generate</button></form>
          <p data-json-render-target="status"></p>
          <div data-json-render-target="output"></div>
        </section>`;
      element = template.content.firstElementChild;
    }
    this.element = element;
    this.page.replaceChildren(element);
    this.typedName = undefined;
  }

  get output() { return this.element.querySelector("[data-json-render-target=output]"); }
  get status() { return this.element.querySelector("[data-json-render-target=status]").textContent; }
  get shown() { return this.output.querySelector("h2")?.textContent; }
  get isActiveShown() { return this.active !== null && this.shown === `Generation ${this.active.id}`; }

  control(key) {
    const root = this.output.querySelector(`[data-json-render-key="${key}"]`);
    return !root || root.closest("[hidden]") ? null : root.matches("select") ? root : root.querySelector("input");
  }

  fetch(path, { body, signal }) {
    const owner = this.generations.find((generation) => generation.signal === signal) ?? this.submitting;
    const exchange = new Exchange(signal, owner.finishesAfterAbort);
    if (path === "/generate") {
      owner.signal = signal;
      owner.stream = exchange;
    } else {
      assert.equal(path, "/render");
      const { spec, partial } = JSON.parse(body);
      Object.assign(exchange, { spec, partial });
      this.rendering = Promise.all([this.rendering, this.rails.render(body).then((html) => { exchange.html = html; })]);
      owner.render = exchange;
      owner.renders.push(exchange);
    }
    return exchange.response;
  }

  generate(script, id = this.generations.length + 1, revisions = []) {
    const patches = [...patchesFor(id, script), ...revisions];
    const bytes = encodeStream(patches.map((patch) => JSON.stringify(patch)), script.transport);
    this.active = {
      id, script, patches, renders: [], phase: "running", received: 0, bytes,
      finishesAfterAbort: script.finishesAfterAbort,
      chunks: splitStream(bytes, script.transport, this.collect),
      seededName: undefined, applied: 0,
    };
    this.submitting = this.active;
    this.generations.push(this.active);
    this.edits.clear();
    this.element.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  }

  /** Deliver the next part of a generation's pending response: headers, HTML, a chunk, or the end. */
  advance(generation) {
    const { render, stream } = generation;
    if (render && !render.finished) {
      if (render.html === undefined) return false;
      if (!render.body) render.open("text/html; charset=utf-8");
      else {
        render.finished = true;
        render.body.enqueue(new TextEncoder().encode(render.html));
        render.body.close();
        generation.arrived = true;
        if (!render.partial) generation.delivered = true;
      }
    } else if (!stream.finished) {
      if (!stream.body) stream.open("application/x-ndjson");
      else if (!stream.reading) return false;
      else {
        stream.reading = false;
        const chunk = generation.chunks.shift();
        if (chunk) {
          stream.body.enqueue(chunk);
          generation.received += chunk.length;
        } else {
          stream.finished = true;
          stream.body.close();
          generation.closed = true;
        }
      }
    } else return false;
    if (generation !== this.active) this.collect("delivered a stale response");
    return true;
  }

  fail(generation) {
    const { render, stream } = generation;
    const exchange = render && !render.finished ? render : stream;
    // The controller only observes a broken stream while it is waiting for it.
    if (exchange.finished || (exchange === stream && stream.body && !stream.reading)) return;
    exchange.fail(new TypeError("Connection lost"));
    generation.failed = true;
    this.collect(`failed ${generation === this.active ? "the active" : "a stale"} generation`);
  }

  edit(key, choice) {
    const values = { name: names, agree: [true, false], size: sizes }[key];
    this.enter(key, values[choice % values.length]);
  }

  enter(key, value) {
    const control = this.control(key);
    if (!control) return;
    control.focus();
    if (key === "agree") control.checked = value;
    else control.value = value;
    if (key === "name") {
      control.setSelectionRange(Math.min(1, value.length), value.length);
      this.typedName = value;
    }
    control.dispatchEvent(new Event("input", { bubbles: true }));
    // The previous output stays visible until the new generation renders.
    // Only edits made to the active generation's output belong to it.
    if (this.isActiveShown) {
      this.edits.set(key, { control, value: valueOf(control), selection: selectionOf(control) });
    } else this.collect("edited the previous output");
  }

  async leave(cached) {
    if (this.active?.phase === "running") this.collect("left during a generation");
    this.snapshot = undefined;
    this.active = null;
    this.edits.clear();
    if (cached) {
      // Turbo announces the snapshot, yields one task, clones the page, then replaces it.
      document.dispatchEvent(new CustomEvent("turbo:before-cache"));
      await this.settle();
      this.snapshot = this.element.cloneNode(true);
    }
    const { output } = this;
    this.element = null;
    this.page.replaceChildren();
    // Stimulus disconnects the controller in a microtask after the removal.
    await this.settle();
    this.departed.push({ output, html: output.innerHTML });
  }

  reattach() {
    const { element } = this;
    if (this.active) this.collect("reattached");
    element.remove();
    this.page.append(element);
    if (this.active?.phase === "running") this.active.phase = "interrupted";
    for (const edit of this.edits.values()) edit.selection = null;
  }

  async run(schedule) {
    for (const step of schedule) {
      if (step.op === "visit") await this.leave(step.cached);
      this.perform(step);
      for (let part = 1; part < step.parts; part += 1) {
        await this.settle();
        this.perform(step);
      }
      if (step.op === "visit") this.mount(this.snapshot);
      if (!step.together) await this.settle();
    }
  }

  // Synchronous, so steps marked `together` share one task.
  perform(step) {
    if (step.op === "generate") {
      if (this.active?.phase === "running") this.collect("superseded a running generation");
      this.generate(step.generation);
    } else if (step.op === "edit") this.edit(step.control, step.value);
    else if (step.op === "reattach") this.reattach();
    else {
      const generation = this.generations.at(-1 - step.age);
      if (!generation) return;
      if (step.op === "fail") this.fail(generation);
      else this.advance(generation);
    }
  }

  /** Drain promise reactions, then wait for Rails so HTML is ready before the schedule asks for it. */
  async settle() {
    const generation = this.active;
    await new Promise((resolve) => setImmediate(resolve));
    await this.rendering;
    if (generation && !generation.over) {
      if (generation.phase === "running") {
        if (generation.failed) generation.phase = "failed";
        else if (generation.delivered) generation.phase = "complete";
        generation.rendered = generation.arrived;
      }
      // A chunk that shares a task with a move may still apply before Stimulus disconnects.
      this.applyStreamedState(generation);
      generation.over = generation.phase !== "running";
    }
    this.check();
  }

  // A streamed change to a bound value deliberately replaces the local edit.
  applyStreamedState(generation) {
    const received = new TextDecoder().decode(generation.bytes.slice(0, generation.received));
    const complete = generation.closed
      ? generation.patches.length : received.split("\n").slice(0, -1).filter((line) => line.trim()).length;
    for (const { path, value } of generation.patches.slice(generation.applied, complete)) {
      const seed = path === "/state" ? value.name : path === "/state/name" ? value : generation.seededName;
      if (seed !== generation.seededName) this.edits.delete("name");
      if (path === "/state") {
        this.edits.delete("agree");
        this.edits.delete("size");
      }
      generation.seededName = seed;
    }
    generation.applied = Math.max(generation.applied, complete);
  }

  check() {
    for (const { output, html } of this.departed) {
      assert.equal(output.innerHTML, html, "a removed widget changed after it left the page");
    }
    if (!this.element) return;

    const { shown } = this;
    this.trace.push([shown, this.status, this.output.innerHTML]);
    if (shown !== this.lastShown) {
      assert.ok(shown === undefined || this.isActiveShown, `${shown} replaced the active generation ${this.active?.id}`);
      this.lastShown = shown;
    }
    const status = { running: "Generating…", failed: "Could not render this response." };
    assert.equal(this.status, status[this.active?.phase] ?? "", "status describes the active generation");
    if (this.active?.phase !== "failed") assert.deepEqual(this.errors.splice(0), [], "unexpected render error");
    this.errors.length = 0;
    if (!this.isActiveShown) return;

    const name = this.control("name");
    const greeting = this.output.querySelector('[data-json-render-key="greeting"]:not([hidden])');
    // Until its first render, a generation's state applies to the previous HTML.
    if (this.active.rendered && name && greeting) {
      assert.equal(name.value, greeting.textContent, "the control and its bound text show the same state");
      // Text typed into the previous output may carry over. Another generation's data may not.
      if (this.active.seededName === undefined && !this.edits.has("name") && name.value !== "") {
        assert.equal(name.value, this.typedName, "an unseeded control shows only what was typed");
        this.collect("carried an edit into the next generation");
      }
    }
    for (const [key, { control, value, selection }] of this.edits) {
      assert.equal(this.control(key), control, `${key} keeps its DOM node`);
      assert.equal(valueOf(control), value, `${key} keeps the local edit`);
      if (selection && document.activeElement === control) {
        assert.deepEqual(selectionOf(control), selection, `${key} keeps its selection`);
      }
    }
    if (this.edits.size > 0) this.collect("checked a local edit");
  }

  /** Let the active generation finish, starting one if nothing can complete. */
  async finish(script) {
    await this.settle();
    if (!["running", "complete"].includes(this.active?.phase)) {
      this.generate(script);
      await this.settle();
    }
    const { active } = this;
    while (active.phase === "running") {
      assert.ok(this.advance(active), "the active generation stopped before its final render");
      await this.settle();
    }
    for (const generation of this.generations) {
      while (generation !== active && this.advance(generation)) await this.settle();
    }
    return active;
  }

  /** What the person sees, without attributes that only record when Rails rendered the HTML. */
  view() {
    return [...this.output.querySelectorAll("[data-json-render-key]")].map((root) => {
      const control = this.control(root.dataset.jsonRenderKey);
      return [root.dataset.jsonRenderKey, root.hidden, root.querySelector(":scope > h2")?.textContent ??
        (root.children.length === 0 ? root.textContent : null), control ? valueOf(control) : null];
    });
  }
}

function valueOf(control) {
  return control.type === "checkbox" ? control.checked : control.value;
}

function selectionOf(control) {
  return control.type === "text" ? [control.selectionStart, control.selectionEnd] : null;
}
