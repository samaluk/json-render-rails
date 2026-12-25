import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const script = fileURLToPath(new URL("rails_renderer.rb", import.meta.url));

/** One Rails process answers every render of a test file. Identical requests reuse its HTML. */
export function startRailsHtml() {
  const renderer = startRailsRenderer(script);
  const cache = new Map();
  return {
    render(body) {
      if (!cache.has(body)) cache.set(body, renderer.request(body));
      return cache.get(body).then(({ html, error }) => {
        assert.equal(error, undefined, "Rails rejected a generated specification");
        return html;
      });
    },
    stop: renderer.stop,
  };
}

export function startRailsRenderer(path, { timeout } = {}) {
  const child = spawn("bundle", ["exec", "ruby", path], { cwd: root });
  const waiting = [];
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
  child.stdin.on("error", failed);
  const closed = new Promise((resolve) => {
    child.on("close", (code, signal) => {
      failed(new Error(`Rails renderer exited with ${signal ?? code}\n${errors}`));
      resolve(code);
    });
  });

  return {
    request(body) {
      if (exited) return Promise.reject(exited);
      const timer = timeout && setTimeout(() => child.kill(), timeout);
      return new Promise((resolve, reject) => {
        waiting.push({ resolve, reject });
        child.stdin.write(body + "\n");
      }).finally(() => clearTimeout(timer));
    },
    async stop() {
      child.stdin.end();
      if (await closed !== 0) throw exited;
    },
  };
}
