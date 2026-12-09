import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { createRailsSpecStream } from "../../packages/stimulus/src/input.js";
import { esc, jsonScript } from "../html.mjs";
import { buildRenderPlan } from "../../packages/stimulus/src/plan.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const run = promisify(execFile);

async function rails(mode, specs) {
  const process = run("bundle", ["exec", "ruby", "site/demo/render.rb", mode], { cwd: root });
  process.child.stdin.end(specs && JSON.stringify(specs));
  const { stdout } = await process;
  return JSON.parse(stdout);
}

const atlasAccount = "North Studio";
const atlasCheckpoints = [
  ["/root", "dashboard", "Dashboard root"],
  ["/elements/dashboard/slots/metrics/-", "metric-0", "First metric"],
  ["/elements/dashboard/slots/metrics/-", "metric-2", "All three metrics"],
  ["/elements/dashboard/children/-", "order-0", "First order"],
  ["/elements/dashboard/children/-", "order-2", "Three orders"],
  ["/elements/order-4/children/-", "details-4", "Complete report"],
];

function captureCheckpoints(patches) {
  const stream = createRailsSpecStream();
  const frames = [];
  const lines = patches.trimEnd().split("\n");
  for (const [index, line] of lines.entries()) {
    stream.push(line + "\n");
    const { path, value } = JSON.parse(line);
    const checkpoint = atlasCheckpoints[frames.length];
    if (checkpoint && path === checkpoint[0] && value === checkpoint[1]) {
      frames.push({ label: checkpoint[2], line, patchNumber: index + 1, spec: structuredClone(stream.getResult()) });
    }
  }
  stream.finish();
  if (frames.length !== atlasCheckpoints.length || frames.at(-1).patchNumber !== lines.length) {
    throw new Error("The Stream Atlas checkpoints no longer match the order replay.");
  }
  return frames;
}

export async function buildDemo() {
  const streams = await rails("stream");
  const sample = streams.find(({ account }) => account === atlasAccount);
  if (!sample) throw new Error("Missing the Stream Atlas replay account.");

  const frames = captureCheckpoints(sample.patches);
  const specs = Object.fromEntries(streams.map(({ account, patches }) => {
    if (account === atlasAccount) return [account, frames.at(-1).spec];
    const stream = createRailsSpecStream();
    stream.push(patches);
    stream.finish();
    return [account, stream.getResult()];
  }));
  const snapshots = Object.fromEntries(Object.entries(specs).map(([account, spec]) => {
    const states = account === atlasAccount ? frames.map((frame) => frame.spec) : [spec];
    return [account, states.map((state) => buildRenderPlan(state, state.state, {}, { strict: true }).spec)];
  }));
  const reports = await rails("render", snapshots);
  const rendered = reports.map(({ account, snapshots }) => ({ account, html: snapshots.at(-1) }));
  const atlasSnapshots = reports.find(({ account }) => account === atlasAccount).snapshots;
  for (const [index, frame] of frames.entries()) frame.html = atlasSnapshots[index];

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
        <select aria-label="Demo account">${rendered.map(({ account }) => `<option>${esc(account)}</option>`).join("")}</select>
      </label>
    </div>
    <p class="site-demo-prompt">Show my order counts by status this month, and list my five newest orders.</p>
    <div class="site-demo-preview" role="tabpanel" id="site-demo-preview" aria-labelledby="site-demo-preview-tab">${rendered[0].html}</div>
    <div class="site-demo-spec" role="tabpanel" id="site-demo-spec" aria-labelledby="site-demo-spec-tab" tabindex="0" hidden><pre><code></code></pre></div>
    ${rendered.map(({ account, html }) => `<template data-account="${esc(account)}">${html}</template>`).join("")}
    <script type="application/json" data-demo-specs>${jsonScript(specs)}</script>
  </section>`;
  return { html, frames, assets: {
    "assets/demo.css": await readFile(new URL("demo.css", import.meta.url), "utf8"),
    "assets/demo.js": outputFiles[0].text,
  } };
}
