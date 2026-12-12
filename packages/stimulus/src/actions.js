import {
  builtInValidationFunctions,
  executeAction,
  resolveAction,
  resolveActionParam,
  runValidation,
} from "@json-render/core";
import { isRecord, safeJson, safeKey } from "./input.js";

const maxActions = 32;
const stateActions = new Set(["setState", "pushState", "removeState", "push", "pop", "validateForm"]);

export function bindingsFor(node, event) {
  if (!isRecord(node?.element.on) || !Object.hasOwn(node.element.on, event) || !safeKey(event)) return [];
  const bindings = node.element.on[event];
  return (Array.isArray(bindings) ? bindings : [bindings])
    .slice(0, maxActions).filter((binding) => isRecord(binding) && safeKey(binding.action));
}

function validatedFields(plan, state, runtime) {
  const errors = Object.create(null);
  const stateModel = state.snapshot();
  const customFunctions = runtime.validationFunctions ?? {};
  for (const node of plan?.nodes.values() ?? []) {
    const config = node.validation;
    const bindings = node.bindings ?? {};
    const path = bindings.value ?? bindings.checked;
    if (!path || !Array.isArray(config?.checks)) continue;

    // Generated regexes can monopolize the main thread. Only built-ins with
    // bounded operations and consumer-registered functions may run here.
    const available = config.checks.every(({ type }) => safeKey(type) && type !== "pattern" &&
      (Object.hasOwn(builtInValidationFunctions, type) || Object.hasOwn(customFunctions, type)));
    if (!available) {
      errors[path] = ["Unsupported validation check"];
      continue;
    }
    const result = runValidation(config, { value: state.get(path), stateModel, customFunctions });
    if (!result.valid) errors[path] = result.errors;
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

function pushValue(value) {
  if (value === "$id") return globalThis.crypto.randomUUID();
  if (Array.isArray(value)) return value.map(pushValue);
  if (!isRecord(value)) return value;
  const entries = Object.entries(value);
  if (entries.length === 1 && Object.hasOwn(value, "$id")) return globalThis.crypto.randomUUID();
  return Object.fromEntries(entries.map(([key, child]) => [key, pushValue(child)]));
}

function applyStateAction(name, params, state, getPlan, runtime) {
  const { statePath, value, index, clearStatePath, screen } = params;
  switch (name) {
    case "setState":
      state.set(statePath, value);
      break;
    case "pushState": {
      const array = state.get(statePath);
      if (array !== undefined && !Array.isArray(array)) return;
      const written = state.set(statePath, [...(array ?? []), pushValue(value)]);
      if (written && clearStatePath) state.set(clearStatePath, "");
      break;
    }
    case "removeState": {
      const array = state.get(statePath);
      if (Array.isArray(array) && Number.isInteger(index)) state.set(statePath, array.filter((_, i) => i !== index));
      break;
    }
    case "push":
      if (typeof screen === "string" && screen) {
        const stack = state.get("/navStack");
        state.set("/navStack", [...(Array.isArray(stack) ? stack : []), state.get("/currentScreen") ?? ""]);
        state.set("/currentScreen", screen);
      }
      break;
    case "pop": {
      const stack = state.get("/navStack");
      if (Array.isArray(stack) && stack.length > 0) {
        state.set("/currentScreen", stack.at(-1) || undefined);
        state.set("/navStack", stack.slice(0, -1));
      }
      break;
    }
    case "validateForm":
      state.set(statePath ?? "/formValidation", validatedFields(getPlan(), state, runtime));
      break;
  }
}

/** Execute a declared component event using Core resolution and callbacks. */
export async function dispatchActions(bindings, node, session, runtime, element, getPlan) {
  let steps = 0;
  const stepBudget = { remaining: maxActions, limit: maxActions, reported: false };
  const { state, abort } = session;

  async function dispatch(binding) {
    if (++steps > maxActions || abort.signal.aborted || !safeKey(binding.action)) return;
    const handlers = runtime.actions ?? {};
    const handler = Object.hasOwn(handlers, binding.action) ? handlers[binding.action] : undefined;
    const builtin = stateActions.has(binding.action);
    if (!builtin && typeof handler !== "function") return;

    const snapshot = state.snapshot();
    const context = {
      ...node.context,
      stateModel: snapshot,
    };
    if (context.repeatBasePath !== undefined) context.repeatItem = state.get(context.repeatBasePath);
    if (binding.params !== undefined && !safeJson(binding.params, { maxInterpolations: 32 })) return;
    const entries = isRecord(binding.params) ? Object.entries(binding.params) : [];
    const params = Object.fromEntries(entries.map(([name, value]) => [
      name,
      name === "value" && binding.action === "pushState" && isRecord(value)
        ? Object.fromEntries(Object.entries(value).map(([key, part]) => [key, resolveActionParam(part, context)]))
        : resolveActionParam(value, context),
    ]));
    const confirm = isRecord(binding.confirm) &&
      typeof binding.confirm.title === "string" && typeof binding.confirm.message === "string"
      ? binding.confirm : undefined;
    if (confirm && !safeJson({ $template: confirm.title + "\n" + confirm.message }, { maxInterpolations: 8 })) return;
    const action = resolveAction({ ...binding, params, confirm }, snapshot);
    if (action.confirm) {
      const message = action.confirm.title + "\n\n" + action.confirm.message;
      const approved = runtime.confirm ? await runtime.confirm(action.confirm) : element.ownerDocument.defaultView.confirm(message);
      if (!approved || abort.signal.aborted) return;
    }

    await executeAction({
      action: { ...action, stepBudget },
      handler: (params) => builtin
        ? applyStateAction(binding.action, params, state, getPlan, runtime)
        : handler(params, { element, signal: abort.signal, getState: state.get }),
      setState: (path, value) => {
        if (!abort.signal.aborted) state.set(path, value);
      },
      navigate: runtime.navigate && ((path) => {
        if (!abort.signal.aborted) runtime.navigate(path, { element, signal: abort.signal });
      }),
      executeAction: dispatch,
    });
  }

  for (const binding of bindings) await dispatch(binding);
}
