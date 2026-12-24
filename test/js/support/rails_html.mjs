import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const script = fileURLToPath(new URL("rails_renderer.rb", import.meta.url));

/** One Rails process answers every render of a test file. Identical requests reuse its HTML. */
export function startRailsHtml() {
  const child = spawn("bundle", ["exec", "ruby", script], { cwd: root, stdio: ["pipe", "pipe", "pipe"] });
  const waiting = [];
  const cache = new Map();
  let errors = "";
  let exited;
  child.stderr.on("data", (chunk) => { errors += chunk; });
  // readline also splits on U+2028, which JSON strings may contain unescaped.
  let pending = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) waiting.shift().resolve(JSON.parse(line));
  });
  const failed = (error) => {
    exited = error;
    for (const { reject } of waiting.splice(0)) reject(error);
  };
  child.on("error", failed);
  child.on("close", (code) => failed(new Error(`Rails renderer exited with ${code}\n${errors}`)));

  return {
    render(body) {
      if (exited) return Promise.reject(exited);
      if (!cache.has(body)) {
        cache.set(body, new Promise((resolve, reject) => {
          waiting.push({ resolve, reject });
          child.stdin.write(body + "\n");
        }));
      }
      return cache.get(body).then(({ html, error }) => {
        assert.equal(error, undefined, "Rails rejected a generated specification");
        return html;
      });
    },
    stop: () => child.stdin.end(),
  };
}
