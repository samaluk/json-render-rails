// Fixtures adapted from Vercel's Apache-2.0 React tests at
// 35cd3fc05c471f9e1afdc343571fd506dbf1d77c. See docs/compatibility.md.
export const slotSpec = {
  root: "layout",
  elements: {
    layout: {
      type: "Layout",
      props: {},
      children: ["main"],
      slots: { header: ["header"], footer: ["footer"] },
    },
    header: { type: "Text", props: { text: "Header" } },
    main: { type: "Text", props: { text: "Main" } },
    footer: { type: "Text", props: { text: "Footer" } },
  },
};

export function nestedRepeatSpec(path) {
  return {
    root: "groups",
    state: {
      groups: [
        { subitems: [{ label: "a1" }, { label: "a2" }] },
        { subitems: [{ label: "b1" }] },
      ],
    },
    elements: {
      groups: {
        type: "Group",
        props: {},
        repeat: { statePath: "/groups" },
        children: ["subitems"],
      },
      subitems: {
        type: "Group",
        props: {},
        repeat: { statePath: { $item: path } },
        children: ["label"],
      },
      label: { type: "Text", props: { text: { $item: "label" } } },
    },
  };
}

const tasks = [
  { id: "1", title: "Auth flow", status: "todo" },
  { id: "2", title: "Push notifications", status: "in-progress" },
  { id: "3", title: "Dark mode", status: "todo" },
  { id: "4", title: "App icon", status: "done" },
];

export function filterSpec({ showTasks = true, shellVisibility, childVisibility } = {}) {
  return {
    root: "column",
    state: { tasks, showTasks },
    elements: {
      column: {
        type: "Stack",
        props: {},
        repeat: { statePath: "/tasks", key: "id" },
        visible: shellVisibility,
        children: ["card"],
      },
      card: {
        type: "Text",
        props: { text: { $item: "title" } },
        visible: childVisibility,
        children: [],
      },
    },
  };
}

export function textSpec(text, state = {}) {
  return { root: "main", state, elements: { main: { type: "Text", props: { text } } } };
}

export const incompleteSpec = {
  root: "root",
  elements: { root: { type: "Stack", props: {}, children: ["late"] } },
};
export const completeSpec = {
  root: "root",
  elements: {
    ...incompleteSpec.elements,
    late: { type: "Metric", props: { revision: 1 } },
  },
};

export const chainedActionsSpec = {
  state: { items: ["initial"], observed: "not yet set" },
  root: "root",
  elements: {
    root: { type: "Stack", props: {}, children: ["main", "items", "observed"] },
    main: {
      type: "Button",
      props: { label: "Add Item" },
      on: {
        press: [
          { action: "pushState", params: { statePath: "/items", value: "new-item" } },
          { action: "setState", params: { statePath: "/observed", value: { $state: "/items" } } },
        ],
      },
    },
    items: { type: "Text", props: { text: { $template: "${/items}" } } },
    observed: { type: "Text", props: { text: { $template: "${/observed}" } } },
  },
};
