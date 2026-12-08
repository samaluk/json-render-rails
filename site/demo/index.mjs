import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { createRailsSpecStream } from "../../packages/stimulus/src/input.js";
import { buildRenderPlan } from "../../packages/stimulus/src/plan.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const run = promisify(execFile);

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

async function rails(mode, specs) {
  const process = run("bundle", ["exec", "ruby", "site/demo/render.rb", mode], { cwd: root });
  process.child.stdin.end(specs && JSON.stringify(specs));
  const { stdout } = await process;
  return JSON.parse(stdout);
}

export async function buildDemo() {
  const streams = await rails("stream");
  const specs = Object.fromEntries(streams.map(({ account, patches }) => {
    const stream = createRailsSpecStream();
    stream.push(patches);
    stream.finish();
    return [account, stream.getResult()];
  }));
  const rendered = await rails("render", Object.fromEntries(
    Object.entries(specs).map(([account, spec]) => [account, buildRenderPlan(spec, spec.state, {}, { strict: true }).spec])
  ));
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("demo.js", import.meta.url))],
    bundle: true,
    format: "iife",
    minify: true,
    platform: "browser",
    target: ["es2022"],
    write: false,
  });
  const html = `<section class="site-demo" data-site-demo aria-label="Sample order report">
    <div class="site-demo-toolbar">
      <div class="site-demo-tabs" role="tablist" aria-label="Report view">
        <button type="button" role="tab" id="site-demo-preview-tab" aria-controls="site-demo-preview" aria-selected="true">Preview</button>
        <button type="button" role="tab" id="site-demo-spec-tab" aria-controls="site-demo-spec" aria-selected="false" tabindex="-1">Spec</button>
      </div>
      <label class="site-demo-account">Account
        <select aria-label="Demo account">${rendered.map(({ account }) => `<option>${escapeHtml(account)}</option>`).join("")}</select>
      </label>
    </div>
    <p class="site-demo-prompt">Show my order counts by status this month, and list my five newest orders.</p>
    <div class="site-demo-preview" role="tabpanel" id="site-demo-preview" aria-labelledby="site-demo-preview-tab">${rendered[0].html}</div>
    <div class="site-demo-spec" role="tabpanel" id="site-demo-spec" aria-labelledby="site-demo-spec-tab" tabindex="0" hidden><pre><code></code></pre></div>
    ${rendered.map(({ account, html }) => `<template data-account="${escapeHtml(account)}">${html}</template>`).join("")}
    <script type="application/json" data-demo-specs>${JSON.stringify(specs).replaceAll("<", "\\u003c")}</script>
  </section>`;
  return { html, assets: {
    "assets/demo.css": await readFile(new URL("demo.css", import.meta.url), "utf8"),
    "assets/demo.js": outputFiles[0].text,
  } };
}
