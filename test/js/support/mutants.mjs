import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Each regression edits one place in the shipped source as it loads. Nothing on disk changes.
export const mutants = {
  "skips the final unterminated line": {
    file: "controller.js", from: "        stream.finish();\n", to: "",
  },
  "decodes each chunk on its own": {
    file: "controller.js", from: "decoder.decode(value, { stream: true })", to: "decoder.decode(value)",
  },
  "applies a render that arrives after its generation was replaced": {
    file: "controller.js",
    from: "    if (this.session !== session || session.abort.signal.aborted || !this.hasOutputTarget) return;\n    const firstRender",
    to: "    const firstRender",
  },
  "seeds the whole streamed state again on every update": {
    file: "state.js", from: "      seed = next;\n", to: "",
  },
  "keeps a widget running after Turbo removes it": {
    file: "controller.js", from: "    this.stop();\n    if (session?.generating)", to: "    if (session?.generating)",
  },
  "treats values it wrote itself as a person's edits": {
    file: "dom.js", from: "written.get(element) === nativeValue(element)", to: "false",
  },
};

const source = new URL("../../../packages/stimulus/src/", import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const resolved = nextResolve(specifier, context);
    const mutant = context.parentURL && new URL(context.parentURL).searchParams.get("mutant");
    // The adapter's own modules join the mutated copy. Packages stay shared.
    if (mutant && specifier.startsWith("./") && resolved.url.startsWith(source)) {
      const url = new URL(resolved.url);
      url.searchParams.set("mutant", mutant);
      return { ...resolved, url: url.href };
    }
    return resolved;
  },
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    const { searchParams, pathname } = new URL(url);
    const mutant = url.startsWith(source) && mutants[searchParams.get("mutant")];
    if (!mutant || !pathname.endsWith("/" + mutant.file)) return loaded;
    const code = String(loaded.source);
    assert.equal(code.split(mutant.from).length, 2, `Update the mutant for ${mutant.file}: its source line changed`);
    return { ...loaded, source: code.replace(mutant.from, () => mutant.to) };
  },
});

export async function loadMutant(name) {
  const url = new URL("controller.js", source);
  url.searchParams.set("mutant", name);
  return (await import(url.href)).JsonRenderController;
}
