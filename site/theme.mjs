import { renderExplorer } from "./explorer.mjs"
import { specMap } from "./diagram.mjs"
import { esc as escapeHtml } from "./html.mjs"

const defaultDescription = "Render streaming json-render specs with Rails ViewComponents, Stimulus, and Turbo Frames."

const home = "index.html"
const examples = "examples.html"
const quickstart = "docs/getting-started.html"
const streaming = "docs/streaming.html"

function link({ relative, target }, href, label) {
  const current = href === target ? ' aria-current="page"' : ""
  return `<a href="${escapeHtml(relative(href))}"${current}>${escapeHtml(label)}</a>`
}

function header(options) {
  return `<header class="sa-header">
    <div class="sa-brand">${link(options, home, "json-render-rails")}</div>
    <nav aria-label="Project links">
      ${link(options, "llms.txt", "Agent index")}
      ${options.repository ? `<a href="${escapeHtml(options.repository)}">GitHub <span aria-hidden="true">↗</span></a>` : ""}
    </nav>
  </header>`
}

function sidebar(options) {
  return `<aside class="sa-sidebar">
    <details class="sa-mobile-navigation">
      <summary>Documentation menu</summary>
      ${navigation(options)}
    </details>
    <div class="sa-desktop-navigation">${navigation(options)}</div>
  </aside>`
}

function navigation(options) {
  return `<nav aria-label="Documentation">
    <div class="sa-nav-home">${link(options, home, "Stream Atlas")}</div>
    ${options.groups.map(({ title, items }) => `<section class="sa-nav-group">
      <h2>${escapeHtml(title)}</h2>
      <ul>${items.map(({ href, label }) => `<li>${link(options, href, label)}</li>`).join("")}</ul>
    </section>`).join("")}
  </nav>`
}

function overview(options) {
  return `<main id="main-content" tabindex="-1" class="sa-main sa-overview">
    <header class="sa-overview-intro">
      <div>
        <h1>Stream Atlas</h1>
        <p>Follow an order report as SpecStream patches build its ViewComponent tree. Select any element to inspect its JSON, children, and named slots.</p>
      </div>
      <div class="sa-primary-link">${link(options, quickstart, "Render your first spec →")}</div>
    </header>
    <div id="component-map">${renderExplorer(options)}</div>
    <nav class="sa-next-links" aria-label="Related guides">
      ${link(options, quickstart + "#default-content-and-named-slots", "Children and named slots →")}
      ${link(options, streaming, "Connect a stream →")}
      ${link(options, examples, "Try the interactive report →")}
      ${link(options, options.source, "Read the project README →")}
    </nav>
  </main>`
}

function contents({ toc }) {
  if (!toc.length) return ""
  return `<details class="sa-contents">
    <summary>On this page</summary>
    <nav aria-label="On this page"><ul>${toc.map(({ id, title, depth }) =>
      `<li class="sa-level-${depth}"><a href="#${escapeHtml(id)}">${escapeHtml(title)}</a></li>`
    ).join("")}</ul></nav>
  </details>`
}

function pager(options) {
  const { previous, next } = options
  return `<nav class="sa-pager" aria-label="Related pages">
    ${previous ? link(options, previous.href, "← " + previous.label) : ""}
    ${next ? link(options, next.href, next.label + " →") : ""}
  </nav>`
}

function diagramReference(options) {
  const entry = {
    [quickstart]: ["details-toggle", "Inspect the details toggle →"],
    [streaming]: ["dashboard", "Explore the streamed component diagram →"],
    [examples]: ["order-0", "Inspect a rendered order →"],
    "docs/architecture.html": ["dashboard", "Inspect the dashboard root →"],
    "docs/permissions.html": ["order-0", "Inspect the order reference →"],
    "docs/typing.html": ["metric-0", "Inspect a typed metric →"],
  }[options.target]
  if (!entry) return ""
  const [key, label] = entry
  const { element, relation } = specMap(options.frames.at(-1).spec).get(key)
  const source = relation ? `${relation.parent} → ${relation.name}[${relation.index}]` : "root"
  return `<aside class="sa-diagram-link" aria-label="Component in the example">
    <div class="sa-diagram-path"><code>${escapeHtml(source)}</code><span aria-hidden="true">→</span><strong>${escapeHtml(element.type)}</strong></div>
    ${link(options, home + "?node=" + encodeURIComponent(key) + "#component-map", label)}
  </aside>`
}

function guide(options) {
  const { target, article, source, demo, groups } = options
  const group = groups.find(({ items }) => items.some(({ href }) => href === target))
  const example = target === examples ? `<div class="sa-example">${demo}</div>` : ""
  const body = article.replace(/<h2\b/, () => diagramReference(options) + "<h2")
  return `<main id="main-content" tabindex="-1" class="sa-main sa-guide">
    <div class="sa-guide-meta"><span>${escapeHtml(group?.title ?? "Documentation")}</span>${link(options, source, "View Markdown ↗")}</div>
    <article class="prose">${body.replace(/<\/h1>/i, (heading) => heading + contents(options) + example)}</article>
    ${pager(options)}
  </main>`
}

export function renderPage(options) {
  const { title, target, relative, canonical, description = defaultDescription } = options
  const isHome = target === home
  const hasDemo = target === examples
  const asset = (filename) => escapeHtml(relative("assets/" + filename))
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${isHome ? "Stream Atlas · json-render-rails" : escapeHtml(title) + " · json-render-rails"}</title>
  ${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ""}
  <link rel="icon" href="${asset("icon.svg")}" type="image/svg+xml">
  <link rel="stylesheet" href="${asset("fonts/fonts.css")}">
  ${hasDemo ? `<link rel="stylesheet" href="${asset("demo.css")}">` : ""}
  <link rel="stylesheet" href="${asset("docs.css")}">
  <script defer src="${asset("client.js")}"></script>
  ${isHome ? `<script defer src="${asset("explorer.js")}"></script>` : ""}
  ${hasDemo ? `<script defer src="${asset("demo.js")}"></script>` : ""}
</head>
<body class="stream-atlas">
  <a class="sa-skip" href="#main-content">Skip to content</a>
  ${header(options)}
  <div class="sa-shell">${sidebar(options)}${isHome ? overview(options) : guide(options)}</div>
</body>
</html>
`
}
