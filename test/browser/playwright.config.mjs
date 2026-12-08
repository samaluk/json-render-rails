import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const port = Number(process.env.JSON_RENDER_BROWSER_PORT ?? 5301);
const externalURL = process.env.JSON_RENDER_BROWSER_URL;
const baseURL = externalURL ?? `http://127.0.0.1:${port}`;
const databaseDirectory = externalURL ? undefined : mkdtempSync(join(tmpdir(), "json-render-browser-"));
if (databaseDirectory) {
  process.once("exit", () => rmSync(databaseDirectory, { recursive: true, force: true }));
}

export default defineConfig({
  testDir: ".",
  outputDir: "../../.build/browser-results",
  workers: 1,
  timeout: 30_000,
  expect: { timeout: 8000 },
  use: { baseURL, trace: "retain-on-failure" },
  webServer: externalURL
    ? undefined
    : {
        command: `playground/bin/rails db:prepare && exec playground/bin/rails server -b 127.0.0.1 -p ${port}`,
        cwd: root,
        env: {
          RAILS_ENV: "test",
          PIDFILE: join(databaseDirectory, "server.pid"),
          JSON_RENDER_RAILS_PROVIDER: "replay",
          PLAYGROUND_TEST_DATABASE: join(databaseDirectory, "orders.sqlite3"),
          JSON_RENDER_RAILS_REPLAY_DELAY: "0.35",
        },
        url: baseURL,
        timeout: 30_000,
      },
});
