const project = "json-render-rails"
const defaultDescription = "Render streaming json-render specs with Rails ViewComponents, Stimulus, and Turbo Frames."

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character])
}

function pageLink(relative, href, label, current = false, className = "") {
  const classAttribute = className ? ` class="${className}"` : ""
  const currentAttribute = current ? ' aria-current="page"' : ""
  return `<a href="${escapeHtml(relative(href))}"${classAttribute}${currentAttribute}>${escapeHtml(label)}</a>`
}

function header({ relative, target, repository }) {
  const isDocs = target.startsWith("docs/") || target === "skill.html"
  return `
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="${escapeHtml(relative("index.html"))}">
          <span class="brand-mark" aria-hidden="true">{<span>/</span>}</span>
          ${project}
        </a>
        <nav class="primary-nav" aria-label="Main navigation">
          ${pageLink(relative, "docs/getting-started.html", "Docs", isDocs)}
          ${pageLink(relative, "examples.html", "Examples", target === "examples.html")}
        </nav>
        <div class="header-links">
          ${repository
            ? `<a href="${escapeHtml(repository)}">GitHub <span aria-hidden="true">↗</span></a>`
            : pageLink(relative, "llms.txt", "llms.txt")}
        </div>
      </div>
    </header>`
}

function footer({ relative, source, repository }) {
  return `
    <footer class="site-footer">
      <div class="footer-inner">
        ${pageLink(relative, "index.html", project, false, "footer-brand")}
        <nav aria-label="Project links">
          ${pageLink(relative, source, "Markdown")}
          ${pageLink(relative, "llms.txt", "Agent index")}
          <a href="https://json-render.dev">Upstream json-render <span aria-hidden="true">↗</span></a>
          ${repository ? `<a href="${escapeHtml(repository)}">Source on GitHub <span aria-hidden="true">↗</span></a>` : ""}
        </nav>
      </div>
    </footer>`
}

function home({ relative, demo, groups }) {
  const catalog = `@catalog = JsonRenderRails::Catalog.new(
  [ExampleNoticeComponent]
)`
  const spec = JSON.stringify({
    root: "notice",
    elements: {
      notice: {
        type: "ExampleNotice",
        props: { message: "Your order is ready." },
        children: [],
      },
    },
  }, null, 2)
  const render = `<%= json_render(
  @spec, catalog: @catalog
) %>`
  const cards = [
    ["Core concepts", [
      ["docs/architecture.html", "Architecture", "Follow a spec from Rails to the browser."],
      ["docs/permissions.html", "Permissions", "Scope data and resolve authorized record references."],
      ["docs/typing.html", "Ruby types", "Describe props, slots, and DTOs with Sorbet."],
    ]],
    ["Build with json-render", [
      ["docs/streaming.html", "Streaming", "Connect SpecStream, Rails, and Turbo."],
      ["docs/playground.html", "Rails playground", "Run order reports against a seeded database."],
      ["skill.html", "Agent skill", "Give a coding agent the integration steps."],
    ]],
  ]
  const knownPages = new Set(groups.flatMap(({ items }) => items.map(({ href }) => href)))
  return `
    <main id="main-content" class="home" tabindex="-1">
      <section class="home-hero">
        <div class="hero-intro">
          <h1>Generative UI <span>for Rails<span class="hero-period">.</span></span></h1>
          <p>Turn a json-render spec into HTML with the ViewComponents already in your app. As the spec grows, Stimulus updates your Turbo Frame with fresh HTML from Rails.</p>
          <div class="hero-links">
            ${pageLink(relative, "docs/getting-started.html", "Get started →", false, "site-button site-button-primary")}
            ${pageLink(relative, "examples.html", "Explore examples", false, "site-button")}
          </div>
        </div>
        <div class="hero-demo">${demo}</div>
      </section>
      <section class="home-flow" aria-labelledby="flow-title">
        <div class="section-heading">
          <h2 id="flow-title">From JSON to ViewComponent</h2>
          ${pageLink(relative, "docs/getting-started.html", "Build this example →")}
        </div>
        <div class="flow-grid">
          ${flowStep("Register a component", "The catalog reads constructor keywords, types, and slots from your Ruby class.", catalog, "ruby")}
          ${flowStep("Describe the UI", "A flat json-render spec names the component, its props, and its children.", spec, "json")}
          ${flowStep("Render the spec", "Rails validates the props and renders the ViewComponent.", render, "erb")}
        </div>
      </section>
      <section class="home-guides" aria-label="Documentation guides">
        ${cards.map(([heading, links]) => `<div><h2>${heading}</h2><ul>${
          links.filter(([href]) => knownPages.has(href) || href === "skill.html").map(([href, name, summary]) => `
            <li>
              ${pageLink(relative, href, name)}
              <p>${summary}</p>
            </li>`).join("")
        }</ul></div>`).join("")}
      </section>
    </main>`
}

function flowStep(title, description, example, language) {
  return `
    <section class="flow-step">
      <h3>${title}</h3>
      <p>${description}</p>
      <pre><code class="language-${language}">${escapeHtml(example)}</code></pre>
    </section>`
}

function sidebar({ relative, groups, target }) {
  return `
    <aside class="docs-sidebar">
      <details class="sidebar-panel" open data-docs-menu>
        <summary>Documentation menu</summary>
        <nav aria-label="Documentation">
          ${groups.map(({ title, items }) => `
            <section class="sidebar-group">
              <h2>${escapeHtml(title)}</h2>
              <ul>${items.map(({ label, href }) => `
                <li>${pageLink(relative, href, label, href === target)}</li>`).join("")}
              </ul>
            </section>`).join("")}
        </nav>
      </details>
    </aside>`
}

function outline(toc, compact = false) {
  if (!toc.length) return ""
  const links = `<nav aria-label="On this page">
      ${compact ? "" : "<h2>On this page</h2>"}
      <ul>${toc.map(({ id, title, depth }) => `
        <li class="toc-level-${depth}"><a href="#${escapeHtml(id)}">${escapeHtml(title)}</a></li>`).join("")}
      </ul>
    </nav>`
  if (compact) return `<details class="compact-toc"><summary>On this page</summary>${links}</details>`
  return `
    <aside class="docs-toc">
      ${links}
    </aside>`
}

function pager({ relative, previous, next }) {
  if (!previous && !next) return ""
  return `
    <nav class="page-links" aria-label="Related pages">
      ${previous ? related(previous, relative, false) : ""}
      ${next ? related(next, relative, true) : ""}
    </nav>`
}

function related({ label, href }, relative, isNext) {
  return `
    <a href="${escapeHtml(relative(href))}" class="${isNext ? "next" : "previous"}">
      <span>${isNext ? "Next" : "Previous"}</span>
      <strong>${isNext ? "" : "← "}${escapeHtml(label)}${isNext ? " →" : ""}</strong>
    </a>`
}

function guide(options) {
  const { article, demo, target, toc, relative, source } = options
  const example = target === "examples.html" ? `<div class="examples-demo">${demo}</div>` : ""
  const articleBody = article.replace(/<\/h1>/i, (heading) => heading + outline(toc, true) + example)
  return `
    <div class="docs-layout">
      ${sidebar(options)}
      <main id="main-content" class="guide" tabindex="-1">
        <article class="prose">
          <div class="article-tools">${pageLink(relative, source, "View Markdown")}</div>
          ${articleBody}
        </article>
        ${pager(options)}
      </main>
      ${outline(toc)}
    </div>`
}

export function renderPage(options) {
  const {
    title, target, relative, description = defaultDescription, canonical,
  } = options
  const isHome = target === "index.html"
  const hasDemo = isHome || target === "examples.html"
  const asset = (filename) => escapeHtml(relative("assets/" + filename))
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${isHome ? project + " · Generative UI for Rails" : escapeHtml(title) + " · " + project}</title>
  ${canonical ? `<link rel="canonical" href="${escapeHtml(canonical)}">` : ""}
  <link rel="icon" href="${asset("icon.svg")}" type="image/svg+xml">
  <link rel="stylesheet" href="${asset("docs.css")}">
  ${hasDemo ? `<link rel="stylesheet" href="${asset("demo.css")}">` : ""}
  <script defer src="${asset("client.js")}"></script>
  ${hasDemo ? `<script defer src="${asset("demo.js")}"></script>` : ""}
</head>
<body class="${isHome ? "home-page" : "docs-page"}">
  <a class="skip-link" href="#main-content">Skip to content</a>
  ${header(options)}
  ${isHome ? home(options) : guide(options)}
  ${footer(options)}
</body>
</html>
`
}
