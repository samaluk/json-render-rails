import { renderDiagram, specMap } from "./diagram.mjs"
import { esc, jsonScript } from "./html.mjs"

const renderJson = (value) => esc(JSON.stringify(value, null, 2))

function guides(relative) {
  const slots = ["docs/getting-started.html#default-content-and-named-slots", "Children and named slots"]
  const references = ["docs/permissions.html#record-references", "Authorized record references"]
  const localState = ["docs/architecture.html#state-and-component-ownership", "Browser-local state"]
  return Object.fromEntries(Object.entries({
    OrderDashboard: slots, OrderMetric: slots, OrderCard: references, OrderDetails: references, OrderDetailsToggle: localState,
  }).map(([type, [path, title]]) => [type, { href: relative(path), title }]))
}

export function renderExplorer({ frames, relative }) {
  const index = Math.max(0, frames.findIndex(({ label }) => label === "Three orders"))
  const views = frames.map(({ spec, line, html, patchNumber, label }) => ({
    label, patchNumber, html, patch: JSON.parse(line), spec, records: Object.fromEntries(specMap(spec)),
  }))
  const current = views[index]
  const root = current.spec.elements[current.spec.root]
  const links = guides(relative)
  return `<div class="stream-explorer" data-stream-atlas>
    <div class="stream-caption">
      <h2>Orders dashboard</h2>
      <span class="stream-caption-account">North Studio · SpecStream replay</span>
    </div>
    <div class="stream-steps" role="group" aria-label="Stream checkpoints">
      ${views.map(({ label, patchNumber }, step) => `<button type="button" data-stream-step="${step}" aria-pressed="${step === index}"><span class="stream-step-number">${String(patchNumber).padStart(2, "0")}</span><span>${esc(label)}</span></button>`).join("")}
    </div>
    <div class="stream-workspace">
      <div class="stream-map-workspace">
        <div class="stream-map-header"><span>Component map</span><span data-stream-count>${Object.keys(current.records).length} elements</span></div>
        <div data-stream-map>${renderDiagram(current.spec)}</div>
      </div>
      <aside id="atlas-inspector" class="stream-panel" aria-label="Checkpoint details" tabindex="-1">
        <div class="stream-views" role="radiogroup" aria-label="Checkpoint view">
          <label><input type="radio" name="stream-view" value="element" aria-controls="stream-element-pane" checked><span>Element</span></label>
          <label><input type="radio" name="stream-view" value="patch" aria-controls="stream-patch-pane"><span>Patch</span></label>
          <label><input type="radio" name="stream-view" value="preview" aria-controls="stream-preview-pane"><span>Rails preview</span></label>
        </div>
        <div class="stream-pane" id="stream-element-pane" data-stream-pane="element">
          <div class="stream-node-caption"><h3 data-stream-type>${esc(root.type)}</h3><button type="button" data-stream-back hidden>↑ Back to node</button></div>
          <dl class="stream-meta"><div><dt>Key</dt><dd data-stream-key>${esc(current.spec.root)}</dd></div><div><dt>Relation</dt><dd data-stream-relation>root</dd></div></dl>
          <pre tabindex="0" aria-label="Element JSON"><code data-stream-element>${renderJson(root)}</code></pre>
          <a data-stream-guide href="${esc(links[root.type].href)}">${esc(links[root.type].title)} →</a>
        </div>
        <div class="stream-pane" id="stream-patch-pane" data-stream-pane="patch" hidden>
          <h3 data-stream-patch-title>Patch ${current.patchNumber}</h3>
          <pre tabindex="0" aria-label="JSON Patch"><code data-stream-patch>${renderJson(current.patch)}</code></pre>
          <a href="${esc(relative("docs/streaming.html"))}">Streaming guide →</a>
        </div>
        <div class="stream-pane" id="stream-preview-pane" data-stream-pane="preview" hidden>
          <p class="stream-snapshot">Read-only Rails snapshot</p>
          <div class="stream-preview" data-stream-preview></div>
          <a href="${esc(relative("examples.html"))}">Try the interactive report →</a>
        </div>
      </aside>
    </div>
    <div class="stream-transport">
      <button type="button" data-stream-play>▶ Replay stream</button>
      <input type="range" aria-label="Stream checkpoint" data-stream-range min="0" max="${views.length - 1}" value="${index}" aria-valuetext="${esc(current.label)}">
      <output data-stream-position>${index + 1} / ${views.length}</output>
    </div>
    ${views.map(({ spec }, frame) => `<template data-stream-diagram="${frame}">${renderDiagram(spec)}</template>`).join("")}
    <script type="application/json" data-stream-data>${jsonScript({ views: views.map(({ spec, ...view }) => ({ ...view, root: spec.root })), links })}</script>
  </div>`
}
