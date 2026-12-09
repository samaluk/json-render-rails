import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { dirname, join, posix, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Marked } from "marked"
import { buildDemo } from "./demo/index.mjs"
import { esc as escapeHtml } from "./html.mjs"
import { renderPage } from "./theme.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const output = resolve(root, process.env.SITE_OUT_DIR ?? ".build/site")

function siteUrl(variable) {
  if (!process.env[variable]) return undefined
  const url = new URL(process.env[variable])
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error(`${variable} must be an HTTP or HTTPS base URL`)
  }
  if (!url.pathname.endsWith("/")) url.pathname += "/"
  return url
}

const baseUrl = siteUrl("SITE_BASE_URL")
const repository = siteUrl("SITE_REPOSITORY_URL")?.href
const playground = siteUrl("SITE_PLAYGROUND_URL")
const reader = (file) => readFile(join(root, file), "utf8")

async function save(file, content) {
  const destination = join(output, file)
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, content)
}

const skill = ".agents/skills/json-render-rails/SKILL.md"
const pages = new Map([["README.md", "index.html"], [skill, "skill.html"]])
for (const file of (await readdir(join(root, "docs"))).sort()) {
  if (!file.endsWith(".md")) continue
  pages.set("docs/" + file, file === "examples.md" ? "examples.html" : "docs/" + file.replace(/\.md$/, ".html"))
}
const navigation = [
  ["Start here", [["Getting started", "docs/getting-started.md"], ["Examples", "docs/examples.md"], ["Rails playground", "docs/playground.md"]]],
  ["Guides", [["Architecture", "docs/architecture.md"], ["Streaming", "docs/streaming.md"], ["Permissions", "docs/permissions.md"], ["Sorbet and Tapioca", "docs/typing.md"]]],
  ["Reference", [["Compatibility", "docs/compatibility.md"], ["Verification", "docs/verification.md"], ["Agent skill", skill]]],
]
const groups = navigation.map(([title, entries]) => ({
  title, items: entries.map(([label, file]) => {
    if (!pages.has(file)) throw new Error(`Missing guide: ${file}`)
    return { label, href: pages.get(file) }
  }),
}))
const items = groups.flatMap(({ items }) => items)
const demo = await buildDemo()
const linkedFiles = new Set(["LICENSE", "NOTICE", ...((await readdir(join(root, "licenses"))).map(file => "licenses/" + file))])

function render(source, raw, target) {
  const relative = (path) => posix.relative(posix.dirname(target), path)
  const headingIds = new Set()
  const toc = []
  let title = "json-render-rails"
  const markdown = new Marked({
    walkTokens(token) {
      if (token.type !== "link" && token.type !== "image") return
      if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(token.href)) return
      const [, path, suffix] = /^([^?#]*)(.*)$/.exec(token.href)
      const resolved = posix.normalize(posix.join(posix.dirname(source), path))
      if (resolved.startsWith("../")) throw new Error(`Link escapes source tree: ${source}: ${token.href}`)
      if (!pages.has(resolved) && resolved !== "llms.txt") linkedFiles.add(resolved)
      token.href = relative(pages.get(resolved) ?? resolved) + suffix
    },
    renderer: {
      heading({ tokens, depth, text }) {
        const label = text.replaceAll("`", "")
        const base = label.toLowerCase().replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/\s+/g, "-")
        let id = base
        for (let n = 2; headingIds.has(id); n++) id = `${base}-${n}`
        headingIds.add(id)
        if (depth === 1) title = label
        if (depth === 2 || depth === 3) toc.push({ id, title: label, depth })
        return `<h${depth} id="${escapeHtml(id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`
      },
    },
  })
  const body = source === skill ? raw.replace(/^---\n[\s\S]*?\n---\n/, "") : raw
  let article = markdown.parse(body)
  if (target === "examples.html" && playground) {
    article += `<p><a href="${escapeHtml(playground.href)}">Open the hosted Rails playground →</a></p>`
  }
  const current = items.findIndex(({ href }) => href === target)
  return renderPage({
    title, target, relative, groups, toc, article, source, demo: demo.html, frames: demo.frames,
    previous: current > 0 ? items[current - 1] : undefined, next: items[current + 1],
    repository, canonical: baseUrl && new URL(target === "index.html" ? "" : target, baseUrl).href,
  })
}

for (const [source, target] of pages) {
  const raw = await reader(source)
  await save(source, raw)
  await save(target, render(source, raw, target))
}

for (const file of linkedFiles) {
  const destination = join(output, file)
  await mkdir(dirname(destination), { recursive: true })
  await copyFile(join(root, file), destination)
}
await save("llms.txt", await reader("llms.txt"))
await save("assets/icon.svg", await reader("assets/icon.svg"))
for (const name of ["docs.css", "client.js", "explorer.js"]) await save("assets/" + name, await reader("site/" + name))
await mkdir(join(output, "assets/fonts"), { recursive: true })
for (const name of await readdir(join(root, "site/fonts"))) {
  await copyFile(join(root, "site/fonts", name), join(output, "assets/fonts", name))
}
for (const [file, content] of Object.entries(demo.assets)) await save(file, content)
console.log(`Built ${pages.size} documentation pages in ${output}`)
