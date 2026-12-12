import {
  evaluateVisibility,
  getByPath,
  resolveBindings,
  resolveElementProps,
  resolveRepeatItemStatePath,
  resolveRepeatStatePath,
  splitRepeatVisibility,
  ValidationConfigSchema,
  VisibilityConditionSchema,
} from "@json-render/core";
import { createJsonBudget, isRecord, pathParts, safeJson, safeKey } from "./input.js";

const maxDepth = 32;
const maxElements = 256;
const typeName = /^[A-Za-z][A-Za-z0-9_-]{0,63}(?:\.[A-Za-z][A-Za-z0-9_]*)?$/;
const invalidCharacters = /[\u0000-\u001f\u007f]/;

function validKey(key) {
  return safeKey(key) && key.length > 0 && key.length <= 512 &&
    !invalidCharacters.test(key) && new TextEncoder().encode(key).length <= 512;
}
const slotName = /^[A-Za-z][A-Za-z0-9_]*$/;

// Repeat instances use a compact stable identifier independent of item
// position, including nested repeat scope and slot ancestry.
function qualifiedKey(identity) {
  let hash = 0xcbf29ce484222325n;
  for (const character of JSON.stringify(identity)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(character.codePointAt(0))) * 0x100000001b3n);
  }
  return "jr:" + hash.toString(36);
}

function checkedVisibility(condition, context) {
  if (condition === undefined) return true;
  return VisibilityConditionSchema.safeParse(condition).success && evaluateVisibility(condition, context);
}

function isStatePath(path) {
  return path === "" || pathParts(path) !== null;
}

function repeatScope(repeat, context) {
  if (!isRecord(repeat)) return null;
  const { statePath } = repeat;
  if (typeof statePath !== "string" && (!isRecord(statePath) || typeof statePath.$item !== "string")) return null;
  const resolved = resolveRepeatStatePath(statePath, context.repeatBasePath);
  if (!isStatePath(resolved)) return null;
  const items = getByPath(context.stateModel, resolved);
  return Array.isArray(items) ? { path: resolved, items } : null;
}

/**
 * Resolve upstream expressions to the flat JSON accepted by Rails.
 * Invisible but structurally present elements are pre-rendered once so a
 * browser-local state change can toggle visibility without a new request.
 */
export function buildRenderPlan(spec, stateModel = spec?.state ?? {}, runtime = {}, { strict = false } = {}) {
  if (!isRecord(spec?.elements) || typeof spec.root !== "string" || !validKey(spec.root)) return null;

  if (strict) validateTree(spec);
  const nodes = new Map();
  const elements = Object.create(null);
  const ancestors = new Set();
  const budget = createJsonBudget({ allowUndefined: true });
  const initialContext = {
    stateModel,
    functions: Object.assign(Object.create(null), runtime.functions),
    directives: runtime.directives,
  };

  function walk(key, context, depth, identity, itemFilter) {
    if (!validKey(key) || depth > maxDepth || ancestors.has(key) || nodes.size >= maxElements) {
      if (strict) throw new Error("Projected spec exceeds the tree limits");
      return null;
    }
    const element = Object.hasOwn(spec.elements, key) && spec.elements[key];
    if (!isRecord(element) || typeof element.type !== "string" || !typeName.test(element.type)) return null;
    const rawProps = element.props ?? {};
    if (!isRecord(rawProps)) return null;

    const outputKey = context.repeatBasePath !== undefined || nodes.has(key) ? qualifiedKey(identity) : key;
    if (nodes.has(outputKey)) {
      if (strict) throw new Error("Invalid generated element identity");
      return null;
    }
    const repeat = element.repeat !== undefined;
    if (element.visible !== undefined && !safeJson(element.visible, { maxInterpolations: 32 })) {
      throw new Error("Visibility condition exceeds the expression budget");
    }
    const { container, itemFilter: childFilter } = repeat && context.repeatBasePath === undefined
      ? splitRepeatVisibility(element.visible, context.directives)
      : { container: element.visible };
    const hidden = !checkedVisibility(itemFilter, context) || !checkedVisibility(container, context);
    if (!safeJson(rawProps, { maxInterpolations: 32 })) throw new Error("Component props exceed the expression budget");
    const props = resolveElementProps(rawProps, context);
    if (!budget(props)) throw new Error("Resolved props exceed the size limit");
    const bindings = resolveBindings(rawProps, context);
    const validation = ValidationConfigSchema.safeParse(props.validation);
    const { validation: _, ...otherProps } = props;
    // Validation is a browser convention. Only remove the metadata when it
    // actually declares a config, leaving ordinary Ruby props untouched.
    const nodeProps = validation.success && Array.isArray(validation.data.checks) ? otherProps : props;
    nodes.set(outputKey, { element, props, bindings, context, hidden, validation: validation.success ? validation.data : null });
    ancestors.add(key);

    const children = Array.isArray(element.children) ? element.children : [];
    function visit(children, childContext, prefix, filter) {
      return children.slice(0, maxElements).flatMap((childKey, index) => {
        const child = walk(childKey, childContext, depth + 1, [...prefix, childKey, index], filter);
        return child === null ? [] : [child];
      });
    }

    const slots = Object.create(null);
    if (isRecord(element.slots)) {
      for (const [name, children] of Object.entries(element.slots).slice(0, maxElements)) {
        if (safeKey(name) && slotName.test(name) && name !== "default" && Array.isArray(children)) {
          slots[name] = visit(children, context, [...identity, "slot", name]);
        }
      }
    }

    let resolvedChildren = [];
    if (repeat) {
      const scope = repeatScope(element.repeat, context);
      if (scope) {
        if (strict && scope.items.length > maxElements) throw new Error("Repeat exceeds the item limit");
        const usedKeys = new Set();
        for (const [index, item] of scope.items.slice(0, maxElements).entries()) {
          if (nodes.size >= maxElements) {
            if (strict) throw new Error("Projected spec exceeds the tree limits");
            break;
          }
          const itemContext = {
            ...context,
            repeatItem: item,
            repeatIndex: index,
            repeatBasePath: resolveRepeatItemStatePath(scope.path, index),
          };
          const field = element.repeat.key;
          const value = isRecord(item) && safeKey(field) && Object.hasOwn(item, field) ? item[field] : index;
          let itemKey = String(["number", "string", "boolean"].includes(typeof value) ? value : index);
          if (usedKeys.has(itemKey)) itemKey = JSON.stringify([itemKey, index]);
          usedKeys.add(itemKey);
          resolvedChildren.push(...visit(children, itemContext, [...identity, "item", itemKey], childFilter));
        }
      }
    } else {
      resolvedChildren = visit(children, context, identity);
    }

    elements[outputKey] = { type: element.type, props: nodeProps, children: resolvedChildren };
    if (Object.keys(slots).length) elements[outputKey].slots = slots;
    if (hidden) elements[outputKey].hidden = true;
    ancestors.delete(key);
    return outputKey;
  }

  const root = walk(spec.root, initialContext, 0, [spec.root]);
  return root === null ? null : { spec: { root, elements }, nodes };
}

// Validate the complete source tree independently of local state. A repeat
// whose initial array is empty still has to reference real template elements.
function validateTree(spec) {
  const seen = new Map();
  const ancestors = new Set();

  function visit(key, depth) {
    if (!validKey(key) || !Object.hasOwn(spec.elements, key)) throw new Error("Spec references a missing element");
    if (depth > maxDepth || ancestors.has(key)) throw new Error("Spec contains a cycle or is nested too deeply");
    if ((seen.get(key) ?? -1) >= depth) return;
    seen.set(key, depth);
    if (seen.size > maxElements) throw new Error("Spec contains too many elements");

    const element = spec.elements[key];
    if (!isRecord(element) || typeof element.type !== "string" || !typeName.test(element.type)) {
      throw new Error("Expected a component type");
    }
    if (element.props !== undefined && !isRecord(element.props)) throw new Error("Expected a props object");
    if (element.children !== undefined && !Array.isArray(element.children)) throw new Error("Expected child keys");
    if (element.slots !== undefined && !isRecord(element.slots)) throw new Error("Expected named slots");
    if (element.visible !== undefined && !VisibilityConditionSchema.safeParse(element.visible).success) {
      throw new Error("Expected a visibility condition");
    }
    if (element.repeat !== undefined) {
      const path = element.repeat?.statePath;
      if (!isRecord(element.repeat) || !(isStatePath(path) || (isRecord(path) && typeof path.$item === "string"))) {
        throw new Error("Expected a repeat state path");
      }
    }

    ancestors.add(key);
    const children = element.children ?? [];
    for (const [name, childKeys] of Object.entries(element.slots ?? {})) {
      if (!safeKey(name) || !slotName.test(name) || name === "default" || !Array.isArray(childKeys)) {
        throw new Error("Expected a named slot containing child keys");
      }
      for (const child of childKeys) visit(child, depth + 1);
    }
    for (const child of children) visit(child, depth + 1);
    ancestors.delete(key);
  }
  visit(spec.root, 0);
}
