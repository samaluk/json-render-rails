import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDirectiveRegistry, defineDirective, resolvePropValue } from "@json-render/core";
import { JSONUIProvider, Renderer, useBoundProp, useFieldValidation } from "@json-render/react";
import { renderSpec } from "@json-render/react/server";
import { z } from "zod";
import { startRailsRenderer } from "../js/support/rails_html.mjs";
import {
  chainedActionsSpec,
  completeSpec,
  filterSpec,
  incompleteSpec,
  nestedRepeatSpec,
  slotSpec,
  textSpec,
} from "./fixtures.mjs";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost/",
});
for (const name of [
  "window", "document", "navigator", "MutationObserver", "CustomEvent", "Node",
  "Element", "HTMLElement", "HTMLInputElement", "HTMLSelectElement", "HTMLTextAreaElement",
  "KeyboardEvent", "MouseEvent", "Event", "CSS", "FormData",
]) {
  Object.defineProperty(globalThis, name, {
    value: name === "window" ? dom.window : dom.window[name],
    configurable: true,
  });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { buildRenderPlan, registerJsonRender } = await import("@samaluk/json-render-rails-stimulus");

const registry = {
  Text: ({ element }) => h("span", { "data-testid": "text" }, element.props.text),
  Stack: ({ children }) => h("div", { "data-testid": "stack" }, children),
  Group: ({ children }) => h("div", null, children),
  Layout: ({ children, slots }) => h("section", null,
    h("header", { "data-testid": "header-slot" }, slots?.header),
    h("main", { "data-testid": "default-slot" }, children),
    h("footer", { "data-testid": "footer-slot" }, slots?.footer)),
  Metric: ({ element }) => h("span", { "data-testid": "metric" }, String(element.props.revision)),
  InputField: ({ element, bindings }) => {
    useFieldValidation(bindings?.value ?? "", element.props.validation);
    const [value, setValue] = useBoundProp(element.props.value, bindings?.value);
    return h("input", {
      "data-testid": "input",
      value: value ?? "",
      onChange: (event) => setValue(event.target.value),
    });
  },
  Button: ({ element, emit }) => h("button", {
    type: "button",
    "data-testid": "button",
    onClick: () => emit("press"),
  }, element.props.label),
};

function reactElement(spec, overrides = {}) {
  return h(JSONUIProvider, { registry, initialState: spec?.state, ...overrides },
    h(Renderer, { registry, spec }));
}

const rails = startRailsRenderer(fileURLToPath(new URL("./render.rb", import.meta.url)), { timeout: 30_000 });
after(rails.stop);

async function renderRails(specs) {
  const responses = await rails.request(JSON.stringify(specs));
  assert.equal(responses.length, specs.length);
  return responses;
}

function markup(markup) {
  const container = document.createElement("div");
  container.innerHTML = markup;
  return container;
}

function texts(container, testId = "text") {
  return [...container.querySelectorAll(`[data-testid="${testId}"]`)]
    .filter((element) => !element.closest("[hidden]"))
    .map((element) => element.textContent);
}

const todo = { $item: "status", eq: "todo" };
const showTasks = { $state: "/showTasks", eq: true };
const functions = { fullName: ({ first, last }) => `${first} ${last}` };
const directives = [defineDirective({
  name: "$upper",
  schema: z.object({ $upper: z.unknown() }),
  resolve(value, context) {
    return String(resolvePropValue(value.$upper, context)).toUpperCase();
  },
})];
const directiveOptions = { directives };
const directiveRuntime = { directives: createDirectiveRegistry(directives) };
const cases = [
  {
    name: "renderer / Unicode line separators stay inside the HTML response",
    spec: textSpec("first\u2028line\u2029paragraph"),
    expected: ["first\u2028line\u2029paragraph"],
  },
  {
    name: "renderer / named header and footer slots plus default content",
    spec: slotSpec,
    project: (container) => ["header-slot", "default-slot", "footer-slot"]
      .flatMap((name) => texts(container, name)),
    expected: ["Header", "Main", "Footer"],
  },
  {
    name: "renderer / nested repeat with a relative item path",
    spec: nestedRepeatSpec("subitems"),
    expected: ["a1", "a2", "b1"],
  },
  {
    name: "renderer / nested repeat with a slash-prefixed item path",
    spec: nestedRepeatSpec("/subitems"),
    expected: ["a1", "a2", "b1"],
  },
  {
    name: "repeat filter / container item predicate",
    spec: filterSpec({ shellVisibility: todo }),
    expected: ["Auth flow", "Dark mode"],
  },
  {
    name: "repeat filter / all items without a predicate",
    spec: filterSpec(),
    expected: ["Auth flow", "Push notifications", "Dark mode", "App icon"],
  },
  {
    name: "repeat filter / false container state predicate",
    spec: filterSpec({ showTasks: false, shellVisibility: showTasks }),
    expected: [],
  },
  {
    name: "repeat filter / per-child item predicate",
    spec: filterSpec({ childVisibility: { $item: "status", eq: "done" } }),
    expected: ["App icon"],
  },
  {
    name: "repeat filter / false state gate hides the mixed-predicate container",
    spec: filterSpec({ showTasks: false, shellVisibility: { $and: [showTasks, todo] } }),
    project: (container) => [texts(container, "stack").length, texts(container)],
    expected: [0, []],
  },
  {
    name: "repeat filter / true state gate retains only matching items",
    spec: filterSpec({ shellVisibility: { $and: [showTasks, todo] } }),
    project: (container) => [texts(container, "stack").length, texts(container)],
    expected: [1, ["Auth flow", "Dark mode"]],
  },
  {
    name: "repeat filter / a directive operand reads the current item",
    spec: filterSpec({ shellVisibility: { $value: "TODO", eq: { $upper: { $item: "status" } } } }),
    options: directiveOptions,
    runtime: directiveRuntime,
    serverComponents: {
      Stack: registry.Stack,
      Text: ({ props }) => h(registry.Text, { element: { props } }),
    },
    expected: ["Auth flow", "Dark mode"],
  },
  {
    name: "repeat filter / a computed value reads the current item",
    spec: filterSpec({ shellVisibility: {
      $value: { $computed: "fullName", args: { first: { $item: "id" }, last: { $item: "status" } } },
      eq: "4 done",
    } }),
    options: { functions },
    expected: ["App icon"],
  },
  {
    name: "dynamic forms / state template interpolates two paths",
    spec: textSpec({ $template: "Hello, ${/user/name}! You have ${/count} messages." },
      { user: { name: "Alice" }, count: 3 }),
    expected: ["Hello, Alice! You have 3 messages."],
  },
  {
    name: "dynamic forms / a missing template path becomes empty text",
    spec: textSpec({ $template: "Hi ${/name}!" }),
    expected: ["Hi !"],
  },
  {
    name: "dynamic forms / named computation receives resolved arguments",
    spec: textSpec({
      $computed: "fullName",
      args: { first: { $state: "/first" }, last: { $state: "/last" } },
    }, { first: "Jane", last: "Doe" }),
    options: { functions },
    expected: ["Jane Doe"],
  },
  {
    name: "directives / a registered directive resolves props",
    spec: textSpec({ $upper: "hello" }),
    options: directiveOptions,
    runtime: directiveRuntime,
    expected: ["HELLO"],
  },
  {
    name: "dynamic forms / a bound control uses the initial state",
    spec: {
      root: "main",
      state: { name: "Alice" },
      elements: {
        main: { type: "InputField", props: { value: { $bindState: "/name" } } },
      },
    },
    project: (container) => container.querySelector("input").value,
    expected: "Alice",
  },
  {
    name: "streaming / missing child is omitted until its element arrives",
    spec: incompleteSpec,
    project: (container) => texts(container, "metric"),
    expected: [],
  },
  {
    name: "streaming / child becomes visible in the completed snapshot",
    spec: completeSpec,
    project: (container) => texts(container, "metric"),
    expected: ["1"],
  },
];

test("pinned React observations match Rails HTML", async (suite) => {
  const projections = cases.map(({ spec, options, runtime }) => buildRenderPlan(spec, spec.state ?? {}, runtime ?? options).spec);
  const responses = await renderRails(projections);
  for (const [index, entry] of cases.entries()) {
    await suite.test(entry.name, () => {
      const project = entry.project ?? texts;
      const react = markup(renderToStaticMarkup(reactElement(entry.spec, entry.options)));
      const rails = markup(responses[index]);
      assert.deepEqual(project(react), entry.expected, "React fixture outcome");
      assert.deepEqual(project(rails), entry.expected, "Stimulus projection and Rails HTML outcome");
      if (entry.serverComponents) {
        const staticTree = renderSpec(entry.spec, { ...entry.options, components: entry.serverComponents });
        assert.deepEqual(project(markup(renderToStaticMarkup(staticTree))), entry.expected, "React server outcome");
      }
    });
  }
});

test("chained actions / later $state expression reads the earlier write", async () => {
  await compareClients(chainedActionsSpec, async ({ reactContainer, stimulusContainer, requests }) => {
    assert.deepEqual(texts(reactContainer), ["initial", "not yet set"]);
    assert.deepEqual(texts(stimulusContainer), ["initial", "not yet set"]);
    await act(async () => reactContainer.querySelector("button").click());
    stimulusContainer.querySelector("button").click();
    const expected = ["initial,new-item", "initial,new-item"];
    await waitFor(() => texts(stimulusContainer)[1] === expected[1]);

    assert.deepEqual(texts(reactContainer), expected);
    assert.deepEqual(texts(stimulusContainer), expected);
    assert.equal(requests(), 1, "the action chain only changes local state");
  });
});

for (const [phase, failure, expected] of [
  ["onSuccess", false, ["Saved", "Saved"]],
  ["onError", true, ["Could not save", "Could not save"]],
]) {
  test(`action follow-ups / ${phase} writes state before dispatching the next action`, async () => {
    const spec = structuredClone(chainedActionsSpec);
    spec.state.items = ["Pending"];
    spec.elements.main.on.press = {
      action: "save",
      [phase]: [
        { set: { "/items": failure ? "$error.message" : "Saved" } },
        { action: "setState", params: { statePath: "/observed", value: { $state: "/items" } } },
      ],
    };
    const save = async () => {
      if (failure) throw new Error("Could not save");
    };
    await compareClients(spec, async ({ reactContainer, stimulusContainer, requests }) => {
      assert.deepEqual(texts(reactContainer), ["Pending", "not yet set"]);
      assert.deepEqual(texts(stimulusContainer), ["Pending", "not yet set"]);
      await act(async () => reactContainer.querySelector("button").click());
      stimulusContainer.querySelector("button").click();
      await waitFor(() => texts(stimulusContainer)[1] === expected[1]);
      assert.deepEqual(texts(reactContainer), expected);
      assert.deepEqual(texts(stimulusContainer), expected);
      assert.equal(requests(), 1);
    }, { save });
  });
}

test("dynamic forms / a native control writes to bound state", async () => {
  const spec = {
    root: "root",
    state: { name: "Alice" },
    elements: {
      root: { type: "Stack", props: {}, children: ["main", "probe"] },
      main: { type: "InputField", props: { value: { $bindState: "/name" } } },
      probe: { type: "Text", props: { text: { $template: "Hi ${/name}!" } } },
    },
  };

  await compareClients(spec, async ({ reactContainer, stimulusContainer, requests }) => {
    const reactInput = reactContainer.querySelector("input");
    const stimulusInput = stimulusContainer.querySelector("input");
    assert.equal(reactInput.value, "Alice");
    assert.equal(stimulusInput.value, "Alice");

    // Use the native setter so React observes the same change as a user's input.
    const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const input = (element) => {
      nativeSetter.call(element, "Bea");
      element.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(async () => input(reactInput));
    input(stimulusInput);
    await waitFor(() => texts(stimulusContainer)[0] === "Hi Bea!");

    assert.deepEqual(texts(reactContainer), ["Hi Bea!"]);
    assert.deepEqual(texts(stimulusContainer), ["Hi Bea!"]);
    assert.equal(requests(), 1, "native binding only changes local state");
  });
});

for (const [email, valid] of [["", false], ["test@example.com", true]]) {
  test(`dynamic forms / validateForm records valid=${valid} for a required field`, async () => {
    const spec = {
      root: "root",
      state: { form: { email }, result: null },
      elements: {
        root: { type: "Stack", props: {}, children: ["emailInput", "submit", "probe"] },
        emailInput: {
          type: "InputField",
          props: {
            value: { $bindState: "/form/email" },
            validation: { checks: [{ type: "required", message: "Email is required" }] },
          },
        },
        submit: {
          type: "Button",
          props: { label: "Submit" },
          on: { press: { action: "validateForm", params: { statePath: "/result" } } },
        },
        probe: {
          type: "Text",
          props: { text: { $template: "Valid: ${/result/valid}" } },
        },
      },
    };
    await compareClients(spec, async ({ reactContainer, stimulusContainer, requests }) => {
      await act(async () => reactContainer.querySelector("button").click());
      stimulusContainer.querySelector("button").click();
      const expected = `Valid: ${valid}`;
      await waitFor(() => texts(stimulusContainer)[0] === expected);
      assert.deepEqual(texts(reactContainer), [expected]);
      assert.deepEqual(texts(stimulusContainer), [expected]);
      assert.equal(requests(), 1, "validation only changes local state");
    });
  });
}

async function compareClients(spec, compare, actions = {}) {
  const { Application } = await import("@hotwired/stimulus");
  const { createRoot } = await import("react-dom/client");
  const reactContainer = document.createElement("div");
  document.body.append(reactContainer);
  const react = createRoot(reactContainer);

  const stimulusContainer = document.createElement("div");
  stimulusContainer.dataset.controller = "json-render";
  stimulusContainer.dataset.jsonRenderRenderUrlValue = "/render";
  stimulusContainer.innerHTML = '<div data-json-render-target="output"></div>';
  document.body.append(stimulusContainer);
  const application = Application.start();
  registerJsonRender(application, { actions });

  let requests = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url, "http://localhost").pathname, "/render");
    assert.equal(init.method, "POST");
    requests += 1;
    const { spec } = JSON.parse(init.body);
    const [html] = await renderRails([spec]);
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  };

  try {
    await act(async () => react.render(reactElement(spec, { handlers: actions })));
    const controller = await waitFor(() =>
      application.getControllerForElementAndIdentifier(stimulusContainer, "json-render"));
    assert.equal(await controller.renderSpec(spec), true);
    await waitFor(() => stimulusContainer.querySelector("[data-json-render-key]"));
    await compare({ reactContainer, stimulusContainer, requests: () => requests });
  } finally {
    await act(async () => react.unmount());
    application.stop();
    reactContainer.remove();
    stimulusContainer.remove();
    globalThis.fetch = originalFetch;
  }
}

async function waitFor(condition) {
  const deadline = Date.now() + 5_000;
  do {
    const value = condition();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  } while (Date.now() < deadline);
  assert.fail("Expected an observable renderer update within five seconds");
}
