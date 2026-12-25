import assert from "node:assert/strict";
import test, { after } from "node:test";
import { property, PropertyFailureError } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { JsonRenderController } from "../../packages/stimulus/src/controller.js";
import { generation, headStart, names, steps, Widget } from "./support/lifecycle.mjs";
import { loadMutant, mutants } from "./support/mutants.mjs";
import { startRailsHtml } from "./support/rails_html.mjs";

const rails = startRailsHtml();
after(() => rails.stop());

async function withWidget(Controller, collect, use) {
  const widget = await Widget.open(Controller, rails, collect);
  try {
    return await use(widget);
  } finally {
    await widget.close();
  }
}

/** The same patches in one chunk, with nothing overlapping, followed by the edits that should have survived. */
function undisturbed({ id, script }, entries) {
  return withWidget(JsonRenderController, undefined, async (widget) => {
    const transport = { lineEnding: "\n", finalNewline: true, cuts: [] };
    widget.generate({ ...script, transport }, id);
    const { renders } = await widget.finish();
    for (const [key, value] of entries) widget.enter(key, value);
    await widget.settle();
    return { elements: structure(renders.at(-1).spec), view: widget.view() };
  });
}

// Bound values depend on when Rails rendered them. The view covers them.
function structure({ root, elements }) {
  return [root, Object.entries(elements).map(([key, { type, children, props: { value, checked, text, ...props } }]) =>
    [key, type, children, props, key === "greeting" ? null : text]).sort()];
}

function lifecycle(Controller) {
  return property(generation, headStart, steps, generation, async (first, start, schedule, last, cx) => {
    await withWidget(Controller, (label) => cx.collect(label), async (widget) => {
      widget.generate(first);
      await widget.settle();
      await widget.run([{ op: "advance", age: 0, parts: start }, ...schedule]);
      const active = await widget.finish(last);

      const entries = [...widget.edits].map(([key, { value }]) => [key, value]);
      // `check` has already established that this can only be carried-over typing.
      if (active.seededName === undefined && !widget.edits.has("name")) entries.push(["name", widget.control("name").value]);
      const expected = await undisturbed(active, entries);
      assert.deepEqual(structure(active.renders.at(-1).spec), expected.elements, "the final specification is complete");
      assert.deepEqual(widget.view(), expected.view, "the final page matches an undisturbed run");
    });
  });
}

const plain = {
  name: null, agree: false, size: "small", stateAt: 0, firstElement: 0, rows: [], revisedName: null,
  finishesAfterAbort: false, transport: { finalNewline: false, lineEnding: "\n", cuts: [] },
};
const seeded = { ...plain, name: "Ada" };
const splitBeforeLast = (script) => ({ ...script, transport: { ...script.transport, cuts: [{ near: "newline", at: 9 }] } });
const advance = { op: "advance", age: 0 };
const type = (value) => ({ op: "edit", control: "name", value: names.indexOf(value) });

propTest("overlapping generations, edits and Turbo navigation leave the active result intact", { seed: 1, maxRuns: 150 },
  lifecycle(JsonRenderController)
    // Each of these failed before the adapter was fixed.
    // Moving the widget left its status at "Generating…" and its controls disconnected from state.
    .example([seeded, 0, [{ op: "reattach" }], plain])
    .example([seeded, 12, [{ op: "reattach" }, type("Edited")], plain])
    // A value seeded by one generation showed up in the next.
    .example([{ ...plain, revisedName: "Ada" }, 5, [{ op: "generate", generation: plain }], plain])
    // An edit survived into the next generation on screen but not in its state.
    .example([plain, 12, [type("Edited"), { op: "generate", generation: plain }], plain])
    // Typing a value and undoing it during a render moved the caret.
    .example([splitBeforeLast(seeded), 4, [type("x"), advance, type("Ada"), advance, advance], plain])
    .cover("checked a local edit", 10)
    .cover("superseded a running generation", 8)
    .cover("delivered a stale response", 8)
    .cover("left during a generation", 4)
    .cover("reattached", 8)
    .cover("split inside a character", 25));

test("a value the generator clears stays cleared after the next render", async () => {
  await withWidget(JsonRenderController, undefined, async (widget) => {
    // The native control still shows the typed text here, so skip the usual agreement check.
    widget.check = () => {};
    widget.generate({ ...seeded, transport: { ...plain.transport, cuts: [{ near: "newline", at: 13 }] } }, 1, [
      { op: "remove", path: "/state/name" },
      { op: "add", path: "/elements/panel/props/title", value: "Revised" },
    ]);
    await widget.settle();
    await widget.run([{ ...advance, parts: 4 }, type("Edited")]);
    assert.equal(widget.output.querySelector('[data-json-render-key="greeting"]').textContent, "Edited");
    await widget.finish(plain);
    assert.equal(widget.shown, "Revised");
    assert.equal(widget.output.querySelector('[data-json-render-key="greeting"]').textContent, "");
  });
});

propTest("a schedule always produces the same page history", { seed: 1, maxRuns: 20 },
  property(generation, headStart, steps, generation, async (...schedule) => {
    const [first, start, overlapping, last] = schedule;
    const history = () => withWidget(JsonRenderController, undefined, async (widget) => {
      widget.generate(first);
      await widget.run([{ op: "advance", age: 0, parts: start }, ...overlapping]);
      await widget.finish(last);
      return widget.trace;
    });
    assert.deepEqual(await history(), await history());
  }));

for (const name of Object.keys(mutants)) {
  test(`Tear finds, shrinks and replays a controller that ${name}`, async () => {
    // Fixed inputs, independent of PBT_* settings meant for the property above.
    const options = { testId: name, seed: 5, maxRuns: 1_000, maxShrinkTrials: 100, failureDir: "none", env: {} };
    const broken = lifecycle(await loadMutant(name));
    const failure = await broken.run(options).then(() => assert.fail("the regression went unnoticed"), (error) => error);
    assert.ok(failure instanceof PropertyFailureError, failure.stack);
    assert.ok(failure.details.minimalAtoms < failure.details.initialAtoms, failure.message);

    const replay = { ...options, replay: failure.token };
    await assert.rejects(broken.run(replay), (error) => {
      assert.deepEqual(error.minimalArgs, failure.minimalArgs);
      assert.equal(error.cause.message, failure.cause.message);
      return true;
    });
    await lifecycle(JsonRenderController).run(replay);
    if (process.env.PBT_STATS) console.log(failure.message);
  });
}
