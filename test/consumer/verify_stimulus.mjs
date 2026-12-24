import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Controller } from "@hotwired/stimulus";
import * as adapter from "@samaluk/json-render-rails-stimulus";
import * as bundle from "@samaluk/json-render-rails-stimulus/bundle";

const contract = JSON.parse(readFileSync(join(process.env.JSON_RENDER_RAILS_GEM_DIRECTORY, "consumer-catalog.json"), "utf8"));
for (const integration of [adapter, bundle]) {
  assert.match(integration.createRailsCatalog(contract).prompt(), /text: The notice shown to the customer\./);
  const registrations = new Map();
  integration.registerJsonRender({ register: (name, controller) => registrations.set(name, controller) });
  assert.equal(registrations.get("json-render"), integration.JsonRenderController);
  assert.ok(integration.JsonRenderController.prototype instanceof Controller);
  assert.equal(typeof integration.startJsonRender, "function");
}

const packageDirectory = fileURLToPath(new URL("node_modules/@samaluk/json-render-rails-stimulus/", import.meta.url));
const metadata = JSON.parse(readFileSync(join(packageDirectory, "package.json")));
const manifest = JSON.parse(readFileSync(process.env.JSON_RENDER_RAILS_MANIFEST));
assert.equal(metadata.version, process.env.JSON_RENDER_RAILS_VERSION);
for (const field of ["name", "version", "license", "repository", "dependencies", "peerDependencies", "exports"]) {
  assert.deepEqual(metadata[field], manifest[field]);
}
const installedCore = JSON.parse(readFileSync(new URL("node_modules/@json-render/core/package.json", import.meta.url)));
assert.equal(installedCore.version, manifest.dependencies["@json-render/core"]);
for (const developmentPackage of ["@json-render/react", "@anomaly"]) {
  assert.ok(!existsSync(new URL(`node_modules/${developmentPackage}`, import.meta.url)), `Installed ${developmentPackage}`);
}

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
const gemDirectory = join(gemsDirectory, `json-render-rails-${metadata.version}`);
const gemBundle = join(gemDirectory, "app/assets/javascripts/json_render_rails.js");
assert.deepEqual(readFileSync(gemBundle), readFileSync(join(packageDirectory, "dist/json-render-rails.js")));

// Property tests and their tooling stay in the repository.
for (const directory of [packageDirectory, gemDirectory]) {
  for (const path of readdirSync(directory, { recursive: true })) {
    assert.doesNotMatch(path, /^test\/(?:js|browser)(?:\/|$)|tear/i, `Published ${path}`);
    if (/\.(?:[cm]?js|json|rb)$/.test(path)) {
      assert.ok(!readFileSync(join(directory, path), "utf8").includes("@anomaly/tear"), `${path} refers to Tear`);
    }
  }
}

console.log("Installed npm package exports the Stimulus controller and ships the same browser bundle as the gem.");
