import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { dirname, extname, join, posix, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Marked } from "marked"

const root = fileURLToPath(new URL("../", import.meta.url))
const output = resolve(root, process.env.SITE_OUT_DIR ?? ".build/site")
const playground = new URL(process.env.SITE_PLAYGROUND_URL ?? "http://127.0.0.1:5300/")
if (!["http:", "https:"].includes(playground.protocol)) {
  throw new Error("SITE_PLAYGROUND_URL must be an HTTP or HTTPS URL")
}
if (!playground.pathname.endsWith("/")) playground.pathname += "/"

const reader = (file) => readFile(join(root, file), "utf8")
async function save(file, content) {
  const destination = join(output, file)
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, content)
}

const escape = (text) => String(text).replace(/[&<>"']/g, (match) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[match])

const skill = ".agents/skills/json-render-rails/SKILL.md"
const examples = "docs/examples.md"
const pages = new Map([["README.md", "index.html"], [skill, "skill.html"], [examples, "examples.html"]])
for (const file of (await readdir(join(root, "docs"))).sort()) {
  if (extname(file) === ".md") pages.set(`docs/${file}`, `docs/${file.replace(/\.md$/, ".html")}`)
}
const navigation = [
  ["Getting started", "docs/getting-started.html"],
  ["Examples", "examples.html"],
  ["Architecture", "docs/architecture.html"],
  ["Permissions", "docs/permissions.html"],
  ["Typing", "docs/typing.html"],
  ["Compatibility", "docs/compatibility.html"],
].filter(([, path]) => [...pages.values()].includes(path))

function relative(from, to) {
  return posix.relative(posix.dirname(from), to)
}

function slug(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/\s+/g, "-")
}

function example(title, description, route, files) {
  const sourceLinks = files.map(([label, file]) => `- [${label}](../${file})`).join("\n")
  return `## ${title}

${description}

[Open live example](${new URL(route, playground).href})

${sourceLinks}
`
}

const renderedExamples = [
  "# Examples\n",
  "Start the Rails app with `bin/playground` to run the examples locally. Use `SITE_PLAYGROUND_URL` at build time to point this site at a running deployment. [Playground setup](playground.md).\n",
  example("Render a complete spec", "Register one ViewComponent, supply a flat spec, and render it with the Rails helper.", "examples/component", [
    ["Component", "playground/app/components/example_notice_component.rb"],
    ["Controller and spec", "playground/app/controllers/docs_examples_controller.rb"],
    ["ERB view", "playground/app/views/docs_examples/component.html.erb"],
  ]),
  example("Stream an authorized order report", "Switch demo accounts, generate an order report, and use the local details toggle while Rails supplies the HTML.", "", [
    ["Turbo Frame and Stimulus markup", "playground/app/views/orders/show.html.erb"],
    ["Generation endpoint", "playground/app/controllers/order_streams_controller.rb"],
    ["Rendering endpoint", "playground/app/controllers/orders_controller.rb"],
    ["Agent tool flow", "playground/app/services/order_agent.rb"],
  ]),
].join("\n")

const linkedFiles = new Set()
function rewriteLink(href, source, target) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(href)) return href
  const [path, suffix] = href.split(/(?=[?#])/u, 2)
  const resolved = posix.normalize(posix.join(posix.dirname(source), path))
  if (resolved.startsWith("../")) throw new Error(`Link escapes source tree: ${source}: ${href}`)
  if (!pages.has(resolved) && resolved !== "llms.txt") linkedFiles.add(resolved)
  return relative(target, pages.get(resolved) ?? resolved) + (suffix ?? "")
}

function render(source, raw, target) {
  const headings = new Map()
  const title = raw.match(/^# ([^\n]+)$/m)?.[1] ?? "json-render-rails"
  const html = new Marked({
    walkTokens: (token) => {
      if (token.type === "link" || token.type === "image") {
        token.href = rewriteLink(token.href, source, target)
      }
    },
    renderer: {
      heading({tokens, depth, text}) {
        const base = slug(text)
        const count = (headings.get(base) ?? 0) + 1
        headings.set(base, count)
        const id = count === 1 ? base : `${base}-${count}`
        return `<h${depth} id="${escape(id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
    },
  }).parse(raw)
  const nav = navigation.map(([label, href]) => {
    const current = href === target ? ' aria-current="page"' : ""
    return `<a href="${relative(target, href)}"${current}>${label}</a>`
  }).join("")
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · json-render-rails</title>
  <link rel="stylesheet" href="${relative(target, "assets/docs.css")}">
  <link rel="icon" href="${relative(target, "assets/icon.svg")}" type="image/svg+xml">
</head>
<body>
  <header><a href="${relative(target, "index.html")}">json-render-rails</a><nav aria-label="Documentation">${nav}</nav></header>
  <main>${html}</main>
  <footer><a href="${relative(target, source)}">Read this page as Markdown</a> <a href="${relative(target, "llms.txt")}">Agent index</a></footer>
</body>
</html>
`
}

for (const [source, target] of pages) {
  const raw = source === examples ? renderedExamples : await reader(source)
  await save(source, raw)
  await save(target, render(source, raw, target))
}

// Copy only source files deliberately linked from the checked-in guides.
for (const file of linkedFiles) {
  const destination = join(output, file)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(join(root, file), destination)
}
await save("llms.txt", (await reader("llms.txt")).replace(
  /^- \[Playground\]/m,
  "- [Live examples](docs/examples.md): Find runnable Rails routes and their implementation.\n- [Playground]",
))
await save("assets/docs.css", await reader("site/docs.css"))
await save("assets/icon.svg", await reader("assets/icon.svg"))
console.log(`Built ${pages.size} documentation pages in ${output}`)
