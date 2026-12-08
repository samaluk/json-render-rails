import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Controller } from "@hotwired/stimulus";
import * as adapter from "@json-render-rails/stimulus";
import * as bundle from "@json-render-rails/stimulus/bundle";

const contract = JSON.parse(readFileSync(join(process.env.JSON_RENDER_RAILS_GEM_DIRECTORY, "consumer-catalog.json"), "utf8"));
for (const integration of [adapter, bundle]) {
  assert.match(integration.createRailsCatalog(contract).prompt(), /text: The notice shown to the customer\./);
  const registrations = new Map();
  integration.registerJsonRender({ register: (name, controller) => registrations.set(name, controller) });
  assert.equal(registrations.get("json-render"), integration.JsonRenderController);
  assert.ok(integration.JsonRenderController.prototype instanceof Controller);
  assert.equal(typeof integration.startJsonRender, "function");
}

const packageDirectory = fileURLToPath(new URL("node_modules/@json-render-rails/stimulus/", import.meta.url));
const metadata = JSON.parse(readFileSync(join(packageDirectory, "package.json")));
assert.equal(metadata.version, process.env.JSON_RENDER_RAILS_VERSION);
assert.equal(metadata.dependencies["@json-render/core"], "0.23.2");

const documents = [
  "README.md", "llms.txt", "SKILL.md", ".agents/skills/json-render-rails/SKILL.md",
  ...readdirSync(join(packageDirectory, "docs"), { recursive: true })
    .filter((path) => path.endsWith(".md"))
    .map((path) => join("docs", path)),
];
for (const document of documents) {
  const path = join(packageDirectory, document);
  const contents = readFileSync(path, "utf8");
  assert.ok(contents.trim(), `Empty ${document}`);
  for (const match of contents.matchAll(/\]\(([^\s)]+)\)/g)) {
    const link = match[1].split("#", 1)[0];
    if (!link || /^(?:[a-z][a-z\d+.-]*:|\/)/i.test(link)) continue;
    const target = resolve(dirname(path), link);
    assert.ok(!relative(packageDirectory, target).startsWith("..") && existsSync(target),
      `${document} links to a file missing from the npm package: ${link}`);
  }
}

const gemsDirectory = join(process.env.JSON_RENDER_RAILS_GEM_DIRECTORY, "gems");
const installedGems = readdirSync(gemsDirectory);
assert.equal(installedGems.length, 1);
const gemBundle = join(gemsDirectory, installedGems[0], "app/assets/javascripts/json_render_rails.js");
assert.deepEqual(readFileSync(gemBundle), readFileSync(join(packageDirectory, "dist/json-render-rails.js")));

console.log("Installed npm package exports the Stimulus controller and ships the same browser bundle as the gem.");
