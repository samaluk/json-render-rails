import { build } from "esbuild";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = new URL("./", import.meta.url);
const repoRoot = new URL("../../", packageRoot);
function rootPath(relative) {
  return fileURLToPath(new URL(relative, repoRoot));
}
function packagePath(relative) {
  return fileURLToPath(new URL(relative, packageRoot));
}

await build({
  entryPoints: [packagePath("src/index.js")],
  outfile: packagePath("dist/json-render-rails.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  external: ["@hotwired/stimulus"],
  legalComments: "eof",
  minify: true,
});

for (const path of [
  "LICENSE", "NOTICE", "README.md", "licenses", "docs", "llms.txt",
  ".agents/skills/json-render-rails", "playground/app", "test/typing", "test/conformance",
]) {
  const destination = packagePath(path);
  // Rebuild the generated package contents so removed examples cannot survive a rebuild.
  await rm(destination, { recursive: true, force: true });
  await cp(rootPath(path), destination, {
    recursive: true,
    filter: (source) => !["log", "tmp", "storage", "node_modules"].includes(basename(source)),
  });
}

const skill = await readFile(rootPath(".agents/skills/json-render-rails/SKILL.md"), "utf8");
await writeFile(packagePath("SKILL.md"), skill.replaceAll("../../../", ""));
