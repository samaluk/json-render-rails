import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { JSDOM } from "jsdom";

const root = fileURLToPath(new URL("../../", import.meta.url));
const site = resolve(root, process.env.SITE_OUT_DIR ?? ".build/site");
const prefix = "/json-render-rails/";
const publicURL = new URL(prefix, "https://example.github.io");
const loopbacks = new Set(["localhost", "127.0.0.1", "[::1]"]);
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

function sitePath(url) {
  const pathname = decodeURIComponent(url.pathname);
  if (!pathname.startsWith(prefix)) return null;

  const path = resolve(site, pathname.slice(prefix.length));
  if (path !== site && !path.startsWith(site + sep)) return null;

  return pathname.endsWith("/") ? join(path, "index.html") : path;
}

async function artifact(path) {
  try {
    return await readFile(join(site, path), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      assert.fail(`Missing published file ${path}. Run npm run build:site first.`);
    }
    throw error;
  }
}

test("published HTML, Markdown and agent links resolve under a Pages project path", async () => {
  await artifact("index.html");
  await artifact("examples.html");
  const htmlFiles = (await readdir(site, { recursive: true })).filter((file) => file.endsWith(".html"));
  const pageIds = new Map();
  const unresolved = [];
  for (const filename of htmlFiles) {
    const pageURL = new URL(filename, publicURL);
    const { window } = new JSDOM(await artifact(filename), { url: pageURL.href });
    try {
      const document = window.document;
      assert.doesNotMatch(document.querySelector('meta[name="robots"]')?.content ?? "", /\b(noindex|none)\b/i);
      if (process.env.SITE_BASE_URL) {
        const base = new URL(process.env.SITE_BASE_URL);
        if (!base.pathname.endsWith("/")) base.pathname += "/";
        const canonical = new URL(filename === "index.html" ? "" : filename, base).href;
        assert.equal(document.querySelector('link[rel="canonical"]')?.href, canonical, filename);
      }
      const ids = [...document.querySelectorAll("[id]")].map(({ id }) => id);
      assert.equal(new Set(ids).size, ids.length, `Duplicate IDs in ${filename}`);
      pageIds.set(sitePath(pageURL), new Set(ids));
      for (const element of window.document.querySelectorAll("a[href], link[href], script[src], img[src]")) {
        const link = element.getAttribute("href") ?? element.getAttribute("src");
        const url = new URL(link, pageURL);
        if (["index.html", "examples.html"].includes(filename) && !process.env.SITE_PLAYGROUND_URL) {
          assert.ok(!loopbacks.has(url.hostname), `${filename} ships a loopback link to ${link}`);
        }
        if (url.origin === publicURL.origin) unresolved.push({ filename, link, url });
      }
    } finally {
      window.close();
    }
  }

  for (const { filename, link, url } of unresolved) {
    const path = sitePath(url);
    assert.ok(path, `${filename} links outside of the project path: ${link}`);
    const file = await stat(path).catch(() => null);
    assert.ok(file?.isFile(), `${filename} links to a missing file: ${link}`);
    if (url.hash && pageIds.has(path)) {
      assert.ok(pageIds.get(path).has(decodeURIComponent(url.hash.slice(1))), `${filename} links to a missing fragment: ${link}`);
    }
  }

  const index = await artifact("llms.txt");
  assert.match(index, /getting-started\.md/);
  assert.match(index, /SKILL\.md/);
  for (const [, link] of index.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^https?:\/\//.test(link)) continue;

    const path = sitePath(new URL(link, publicURL));
    assert.ok(path && (await stat(path)).isFile(), `Broken llms.txt link: ${link}`);
  }
  assert.match(await artifact("docs/getting-started.md"), /ExampleNoticeComponent/);
  assert.match(await artifact(".agents/skills/json-render-rails/SKILL.md"), /json-render-rails/);
});

async function serveSite() {
  const server = createServer(async (request, response) => {
    try {
      const path = sitePath(new URL(request.url, publicURL));
      if (!path) {
        response.writeHead(404).end();
        return;
      }
      const body = await readFile(path);
      response.writeHead(200, { "content-type": mimeTypes[extname(path)] ?? "text/plain; charset=utf-8" }).end(body);
    } catch (error) {
      response.writeHead(error.code === "ENOENT" || error.code === "EISDIR" ? 404 : 500).end();
    }
  });
  await new Promise((accept, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", accept);
  });
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

async function withSite(run) {
  const { server, origin } = await serveSite();
  try {
    const browser = await chromium.launch();
    try {
      await run(browser, origin);
    } finally {
      await browser.close();
    }
  } finally {
    await new Promise((accept, reject) => server.close((error) => error ? reject(error) : accept()));
  }
}

function trackFailures(page, origin) {
  const failures = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.url().startsWith(origin + "/") && !response.ok()) {
      failures.push(`${response.status()} ${response.url()}`);
    }
  });
  return failures;
}

function visit(page, origin, path = "") {
  return page.goto(origin + prefix + path);
}

test("desktop explores the streamed component map and follows its guide links", async () => {
  await withSite(async (browser, origin) => {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      permissions: ["clipboard-read", "clipboard-write"],
    });
    const failures = trackFailures(page, origin);
    await visit(page, origin);
    await expect(page.getByRole("heading", { level: 1, name: "Stream Atlas" })).toBeVisible();

    const slider = page.getByRole("slider", { name: "Stream checkpoint" });
    const node = (key) => page.locator(`[data-atlas-node="${key}"]`);
    const relation = page.locator("[data-stream-relation]");
    const element = page.locator("[data-stream-element]");
    await expect(slider).toHaveAttribute("aria-valuetext", "Three orders");
    await node("metric-0").press("Enter");
    await expect(relation).toHaveText(/dashboard.*slots\.metrics\[0\]/);
    assert.equal(JSON.parse(await element.textContent()).type, "OrderMetric");

    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuetext", "Complete report");
    await expect(node("metric-0")).toHaveAttribute("aria-pressed", "true");
    await node("order-4").click();
    await expect(relation).toHaveText(/dashboard.*children\[4\]/);
    assert.equal(JSON.parse(await element.textContent()).type, "OrderCard");
    await page.getByRole("radio", { name: "Patch", exact: true }).press("Space");
    const patch = page.locator("[data-stream-patch]");
    await expect(patch).toBeVisible();
    assert.deepEqual(JSON.parse(await patch.textContent()), {
      op: "add", path: "/elements/order-4/children/-", value: "details-4",
    });

    await page.getByRole("radio", { name: "Rails preview" }).press("Space");
    const orders = page.locator("[data-stream-preview] [data-order-number]");
    await expect(orders.first()).toContainText("NORTH-");
    await expect(orders).toHaveCount(5);
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuetext", "Dashboard root");
    await expect(orders).toHaveCount(0);
    await expect(node("order-4")).toBeHidden();
    await expect(node("dashboard")).toHaveAttribute("aria-pressed", "true");

    await page.clock.install();
    const play = page.getByRole("button", { name: /Replay stream/ });
    await play.click();
    await page.clock.runFor(1200);
    await expect(slider).toHaveAttribute("aria-valuetext", "First metric");
    await page.getByRole("button", { name: /Pause replay/ }).click();
    await expect(play).toBeVisible();
    await page.getByRole("radio", { name: "Element", exact: true }).press("Space");
    await expect(relation).toHaveText("root");
    assert.deepEqual(JSON.parse(await element.textContent()).children, []);

    await page.getByRole("link", { name: /Render your first spec/ }).click();
    await expect(page).toHaveURL(origin + prefix + "docs/getting-started.html");
    await expect(page.getByRole("heading", { level: 1, name: "Quickstart" })).toBeVisible();
    const docsNavigation = page.getByRole("navigation", { name: "Documentation", exact: true });
    await expect(docsNavigation.locator('a[aria-current="page"]')).toHaveText("Getting started");
    await page.getByText("On this page", { exact: true }).click();
    const toc = page.getByRole("navigation", { name: "On this page", exact: true });
    await expect(toc.getByRole("link", { name: "Install a release" })).toBeVisible();
    await expect(toc.getByRole("link", { name: "Install from source" })).toBeVisible();
    const copy = page.locator(".code-example").filter({ hasText: "git clone https://github.com/samaluk/json-render-rails.git" })
      .getByRole("button", { name: "Copy code", exact: true });
    await copy.click();
    await expect(copy).toHaveText("Copied");
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /git clone/);
    await expect(page.getByRole("link", { name: /View Markdown/ })).toHaveAttribute("href", /getting-started\.md$/);

    await page.getByRole("link", { name: /Inspect the details toggle/ }).click();
    await expect(page).toHaveURL(/\/json-render-rails\/(?:index\.html)?\?node=details-toggle#component-map$/);
    await expect(node("details-toggle")).toHaveAttribute("aria-pressed", "true");
    await expect(relation).toHaveText(/dashboard.*slots\.controls\[0\]/);
    assert.deepEqual(failures, []);
  });
});

test("mobile keeps examples and documentation usable at narrow viewports", async () => {
  await withSite(async (browser, origin) => {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const failures = trackFailures(page, origin);
    await visit(page, origin, "index.html?node=order-4#component-map");
    await expect(page.locator('[data-atlas-node="order-4"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("slider", { name: "Stream checkpoint" })).toHaveAttribute("aria-valuetext", "Complete report");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.getByRole("navigation", { name: "Related guides" }).getByRole("link", { name: /Try the interactive report/ }).click();
    await expect(page).toHaveURL(origin + prefix + "examples.html");
    await expect(page.getByRole("main").getByRole("heading", { level: 1, name: "Examples" })).toBeVisible();
    const preview = page.getByRole("tab", { name: "Preview", exact: true });
    const spec = page.getByRole("tab", { name: "Spec", exact: true });
    await expect(preview).toHaveAttribute("aria-selected", "true");
    await preview.press("ArrowRight");
    await expect(spec).toHaveAttribute("aria-selected", "true");
    await expect(spec).toBeFocused();
    await expect(page.getByRole("tabpanel", { name: "Spec" })).toContainText('"elements"');
    await preview.click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

    const runtimeRequests = [];
    page.on("request", (request) => runtimeRequests.push(request));
    const demo = page.getByRole("region", { name: "Sample order report" });
    const records = demo.locator("[data-order-number]");
    const details = demo.locator("[data-order-details]");
    const showDetails = demo.getByRole("checkbox", { name: "Show order details" });
    await expect(records).toHaveCount(5);
    await expect(records.first()).toContainText(/NORTH-/);
    await expect(details.first()).toBeHidden();
    await showDetails.check();
    await expect(details.first()).toBeVisible();
    await demo.getByRole("combobox", { name: "Demo account" }).selectOption({ label: "South Studio" });
    await expect(records.first()).toContainText(/SOUTH-/);
    await expect(showDetails).not.toBeChecked();
    await expect(details.first()).toBeHidden();
    assert.deepEqual(runtimeRequests.map((request) => request.url()), []);

    await visit(page, origin, "docs/getting-started.html");
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    const docsNavigation = page.getByRole("navigation", { name: "Documentation", exact: true });
    await expect(docsNavigation).toBeHidden();
    await page.getByText("Documentation menu", { exact: true }).click();
    await docsNavigation.getByRole("link", { name: /permissions/i }).click();
    await expect(page).toHaveURL(/\/json-render-rails\/docs\/permissions\.html$/);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    assert.deepEqual(failures, []);
  });
});
