import morphdom from "morphdom";

export const keySelector = "[data-json-render-key]";
const controls = "input,textarea,select";
const bindingSelector = controls + ",[data-json-render-bind]";
const updateSelector = bindingSelector + ",button,[data-json-render-text],[data-json-render-disabled],[data-json-render-attribute]";
// Values this adapter last wrote, so a morph can tell them from a person's edits.
const written = new WeakMap();

export function componentRoot(element) {
  return element?.closest?.(keySelector);
}

function ownMatches(root, selector) {
  return [root, ...root.querySelectorAll(selector)].filter((element) =>
    element.matches(selector) && componentRoot(element) === root
  );
}

export function bindingProp(control, root) {
  if (!control.matches(controls) || control.matches("input[type=file]")) return null;
  if (control.hasAttribute("data-json-render-bind")) {
    return control.getAttribute("data-json-render-bind") || null;
  }
  if (!root.matches(controls) && ownMatches(root, controls).length !== 1) return null;
  return control.matches("input[type=checkbox],input[type=radio]") ? "checked" : "value";
}

function controlValue(control, prop, currentValue) {
  if (prop === "checked") return control.checked;
  if (control.matches("select[multiple]")) return Array.from(control.selectedOptions, (option) => option.value);
  if (typeof currentValue === "number" && control.matches("input[type=number],input[type=range]")) {
    return Number.isNaN(control.valueAsNumber) ? null : control.valueAsNumber;
  }
  return control.value;
}

export function readControl(control, prop, currentValue) {
  return controlValue(control, prop, currentValue);
}

function nativeValue(control) {
  if (control.matches("input[type=checkbox],input[type=radio]")) return control.checked;
  if (control.matches("select")) return JSON.stringify(Array.from(control.selectedOptions, (option) => option.value));
  return control.value;
}

function writeControl(control, prop, value) {
  const previous = nativeValue(control);
  if (prop === "checked" && typeof value === "boolean") {
    control.checked = value;
  } else if (prop === "value" && control.matches("select[multiple]") && Array.isArray(value)) {
    const selected = new Set(value.map(String));
    for (const option of control.options) option.selected = selected.has(option.value);
  } else if (prop === "value" && ["string", "number"].includes(typeof value) && control.value !== String(value)) {
    control.value = String(value);
  }
  if (nativeValue(control) !== previous) written.set(control, nativeValue(control));
}

export function updateLocalDom(output, plan) {
  for (const root of output.querySelectorAll(keySelector)) {
    const node = plan.nodes.get(root.dataset.jsonRenderKey);
    if (!node) {
      root.hidden = true;
      continue;
    }
    if (!root.hasAttribute("data-json-render-static-hidden")) {
      root.hidden = node.hidden;
    }

    for (const element of ownMatches(root, updateSelector)) {
      const prop = bindingProp(element, root);
      if (prop && Object.hasOwn(node.bindings ?? {}, prop)) writeControl(element, prop, node.props[prop]);
      const textProp = element.getAttribute("data-json-render-text");
      if (textProp && Object.hasOwn(node.props, textProp)) {
        const value = node.props[textProp];
        if (value == null || ["string", "number", "boolean"].includes(typeof value)) {
          const text = value == null ? "" : String(value);
          if (element.textContent !== text && element.childElementCount === 0) element.textContent = text;
        }
      }
      const disabledProp = element.getAttribute("data-json-render-disabled");
      if (disabledProp && "disabled" in element && typeof node.props[disabledProp] === "boolean") {
        element.disabled = node.props[disabledProp];
      }
      // Only sync explicitly named safe accessibility attributes. Rails owns
      // link destinations, form actions, CSS, HTML, and all other attributes.
      const ariaProp = element.getAttribute("data-json-render-attribute");
      if (ariaProp === "expanded" && typeof node.props.expanded === "boolean") {
        element.setAttribute("aria-expanded", String(node.props.expanded));
      }
    }
  }
}

function snapshotControl(element) {
  if (element.matches("input[type=file]") || written.get(element) === nativeValue(element)) return null;
  if (element.matches("input[type=checkbox],input[type=radio]")) {
    return element.checked !== element.defaultChecked ? { checked: element.checked } : null;
  }
  if (element.matches("select")) {
    const options = [...element.options];
    const defaults = options.filter((option) => option.defaultSelected);
    if (defaults.length === 0 && !element.multiple && options[0]) defaults.push(options[0]);
    const current = [...element.selectedOptions];
    if (current.length === defaults.length && current.every((option, index) => option === defaults[index])) return null;
    return { options: new Set(current.map((option) => option.value)) };
  }
  if (element.value === element.defaultValue) return null;
  return { value: element.value };
}

function nodeKey(node) {
  if (node.nodeType !== 1) return undefined;
  const componentKey = node.getAttribute("data-json-render-key");
  if (componentKey !== null) return "component:" + componentKey;
  if (node.id) return "id:" + node.id;
  return undefined;
}

/**
 * Morph trusted Rails HTML, preserving dirty native controls and selection.
 * `project` receives the controls that kept an edit and applies browser state.
 */
export function morphRailsOutput(output, html, project = () => {}) {
  const next = output.cloneNode(false);
  next.innerHTML = html;
  next.querySelectorAll("script").forEach((script) => script.remove());

  const active = output.ownerDocument.activeElement;
  const hasFocus = active && output.contains(active);
  const selection = hasFocus && typeof active.selectionStart === "number"
    ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null;
  const dirty = new Map();
  for (const element of output.querySelectorAll(controls)) {
    const snapshot = snapshotControl(element);
    if (snapshot) dirty.set(element, { type: element.type, ...snapshot });
  }
  morphdom(output, next, {
    childrenOnly: true,
    getNodeKey: nodeKey,
    onBeforeElUpdated(from, to) {
      // A chosen FileList cannot be reconstructed from the returned HTML.
      return !(from.matches("input[type=file]") && to.matches("input[type=file]") && from.files.length > 0);
    },
  });
  for (const [element, snapshot] of dirty) {
    if (!output.contains(element) || element.type !== snapshot.type) {
      dirty.delete(element);
      continue;
    }
    if ("value" in snapshot) element.value = snapshot.value;
    if ("checked" in snapshot) element.checked = snapshot.checked;
    if ("options" in snapshot) {
      for (const option of element.options) option.selected = snapshot.options.has(option.value);
    }
  }
  project(dirty.keys());
  if (hasFocus && output.contains(active) && output.ownerDocument.activeElement !== active) {
    active.focus({ preventScroll: true });
  }
  if (selection && output.contains(active)) active.setSelectionRange(...selection);
}
