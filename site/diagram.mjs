import { esc } from "./html.mjs"

function groupsFor(element) {
  const slots = Object.entries(element.slots ?? {}).map(([name, keys]) => ({
    name: `slots.${name}`, keys: Array.isArray(keys) ? keys : [keys],
  }))
  return [...slots, {name: "children", keys: element.children ?? []}].filter(({keys}) => keys.length)
}

export function specMap(spec) {
  const records = new Map()
  function visit(key, relation) {
    const element = spec.elements[key]
    if (!element || records.has(key)) return
    records.set(key, { element, relation })
    for (const group of groupsFor(element)) {
      group.keys.forEach((childKey, index) => visit(childKey, {
        parent: key, name: group.name, index,
      }))
    }
  }
  visit(spec.root, null)
  return records
}

function node(key, spec, root = false) {
  return `<button type="button" class="atlas-node" data-atlas-node="${esc(key)}"
      aria-pressed="${root}" aria-controls="atlas-inspector">
    <span>${esc(spec.elements[key].type)}</span><code>${esc(key)}</code>
  </button>`
}

function branches(spec) {
  return groupsFor(spec.elements[spec.root]).map(({ name, keys }) =>
    `<li class="atlas-branch">
      <div class="atlas-edge"><code>${esc(name)}</code></div>
      <ul class="atlas-children">${keys.map((key) => {
        const children = groupsFor(spec.elements[key])
        return `<li class="atlas-child">
          ${node(key, spec)}
          ${children.map((group) => `<ul class="atlas-descendants" aria-label="${esc(group.name)}">
            ${group.keys.map((child) => `<li>${node(child, spec)}</li>`).join("")}
          </ul>`).join("")}
        </li>`
      }).join("")}</ul>
    </li>`).join("")
}

export function renderDiagram(spec) {
  return `<div class="atlas-diagram" role="group" aria-label="Component relationships">
    <div class="atlas-root"><span>Root</span>${node(spec.root, spec, true)}</div>
    <ul class="atlas-branches">${branches(spec)}</ul>
  </div>`
}
