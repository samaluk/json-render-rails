import { expect, test } from "@playwright/test";

const workspace = (page) => page.locator("turbo-frame#orders_workspace");
const output = (page) => workspace(page).locator('[data-json-render-target="output"]');
const orders = (page) => output(page).locator("[data-order-number]");
const toggle = (page) => output(page).locator("#order-details-toggle");
const details = (page) => output(page).locator("[data-order-details]");
const orderNumbers = (prefix, first) => Array.from({ length: 5 }, (_, index) => `${prefix}-${first - index}`);

async function generate(page) {
  const form = workspace(page).locator('form[data-action~="submit->json-render#generate"]');
  await form.getByRole("button").click();
}

async function expectOrders(page, expected) {
  await expect(orders(page)).toHaveCount(expected.length);
  expect(await orders(page).evaluateAll((rows) => rows.map((row) => row.dataset.orderNumber))).toEqual(expected);
}

async function observeFetch(page) {
  await page.addInitScript(() => {
    window.playgroundStream = { chunks: 0, text: "", ended: false, rendered: false };
    document.addEventListener("json-render:rendered", (event) => {
      const stream = window.playgroundStream;
      if (!event.detail.partial) stream.rendered = true;
      else if (!stream.ended && event.target.querySelector("#order-details-toggle")?.checkVisibility()) {
        stream.streamedToggle = true;
      }
    });
    const fetch = window.fetch.bind(window);

    window.fetch = async (input, options) => {
      const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
      const response = await fetch(input, options);
      if (path === "/generate" && response.body) {
        // The cloned stream lets the test observe bytes without consuming the adapter's body.
        const reader = response.clone().body.getReader();
        const decoder = new TextDecoder();
        const stream = window.playgroundStream;
        void (async () => {
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              stream.chunks += 1;
              stream.text += decoder.decode(value, { stream: true });
            }
            stream.text += decoder.decode();
            stream.ended = true;
          } catch (error) {
            stream.error = error.name;
          }
        })();
      }
      return response;
    };
  });
}

test("renders a partial Rails response during the stream and preserves a native bound control", async ({ page }) => {
  const exceptions = [];
  const requests = [];
  page.on("pageerror", (error) => exceptions.push(error.message));
  page.on("request", (request) => requests.push(request.url()));
  await observeFetch(page);
  await page.goto("/");

  let finishRenders;
  const paused = new Promise((resolve) => { finishRenders = resolve; });
  const serverBodies = [];
  await page.route("**/render", async (route) => {
    const { spec } = route.request().postDataJSON();
    if (Object.values(spec.elements).some(({ type }) => type === "OrderCard")) {
      await paused;
    }
    const response = await route.fetch();
    serverBodies.push(await response.text());
    await route.fulfill({ response });
  });

  try {
    const streamResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/generate");
    await generate(page);
    expect((await streamResponse).headers()["content-type"]).toContain("application/x-ndjson");
    await expect(toggle(page)).toBeVisible();
    await expect(orders(page)).toHaveCount(0);
    expect(serverBodies.some((body) => body.includes('id="order-details-toggle"'))).toBe(true);
    expect(await page.evaluate(() => window.playgroundStream.streamedToggle)).toBe(true);

    await toggle(page).check();
    await toggle(page).focus();
    await toggle(page).evaluate((element) => { window.originalDetailsToggle = element; });
  } finally {
    finishRenders();
  }

  await expectOrders(page, orderNumbers("NORTH", 1006));
  expect(serverBodies.some((body) => body.includes('data-order-number="NORTH-1006"'))).toBe(true);
  await expect(toggle(page)).toBeFocused();
  await expect(toggle(page)).toBeChecked();
  expect(await toggle(page).evaluate((element) => element === window.originalDetailsToggle)).toBe(true);
  await expect(details(page)).toHaveCount(5);
  await expect(details(page).first()).toBeVisible();

  await expect.poll(() => page.evaluate(() => window.playgroundStream.rendered)).toBe(true);
  const stream = await page.evaluate(() => window.playgroundStream);
  expect(stream.ended).toBe(true);
  expect(stream.chunks).toBeGreaterThan(1);
  const patches = stream.text.trim().split("\n").map((line) => JSON.parse(line));
  expect(patches.some((patch) => patch.path === "/root")).toBe(true);
  expect(patches.some((patch) => patch.path?.startsWith("/elements/"))).toBe(true);

  const requestsBeforeToggle = requests.slice();
  await toggle(page).uncheck();
  await expect(details(page).first()).toBeHidden();
  await toggle(page).check();
  await expect(details(page).first()).toBeVisible();
  expect(requests).toEqual(requestsBeforeToggle);
  expect(exceptions).toEqual([]);
});

test("stalled readers are cancelled on replacement and Turbo navigation", async ({ page }) => {
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    const streams = [];
    window.testStreams = streams;
    window.fetch = async (url, options) => {
      if (new URL(url, location.href).pathname !== "/generate") return fetch(url, options);
      const title = streams.length === 0 ? "First dashboard" : "Replacement dashboard";
      const stream = { waiting: false, cancelled: false };
      streams.push(stream);
      const body = new ReadableStream({
        start(controller) {
          stream.controller = controller;
          const patches = [
            { op: "add", path: "/root", value: "dashboard" },
            { op: "add", path: "/elements/dashboard", value: { type: "OrderDashboard", props: { title } } },
          ];
          controller.enqueue(new TextEncoder().encode(patches.map((patch) => JSON.stringify(patch) + "\n").join("")));
        },
        pull() { stream.waiting = true; },
        cancel() { stream.cancelled = true; },
      }, { highWaterMark: 0 });
      stream.body = body;
      return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
    };
  });
  await page.goto("/");
  await generate(page);
  await expect(output(page).getByRole("heading")).toHaveText("First dashboard");
  await expect.poll(() => page.evaluate(() => window.testStreams[0].waiting)).toBe(true);

  await generate(page);
  await expect(output(page).getByRole("heading")).toHaveText("Replacement dashboard");
  const released = (index) => page.evaluate((index) => {
    const stream = window.testStreams[index];
    return stream.cancelled && !stream.body.locked;
  }, index);
  await expect.poll(() => released(0)).toBe(true);
  await expect(workspace(page).getByRole("status")).toHaveText("Generating…");

  await page.evaluate(() => window.testStreams[1].controller.close());
  await expect(workspace(page).getByRole("status")).toBeEmpty();
  await expect(output(page).getByRole("heading")).toHaveText("Replacement dashboard");

  await generate(page);
  await expect.poll(() => page.evaluate(() => window.testStreams[2].waiting)).toBe(true);
  await page.getByRole("link", { name: "Component example" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Render a registered component");
  await expect.poll(() => released(2)).toBe(true);
});

test("reconnects inside a Turbo Frame and replaces data when the demo session switches accounts", async ({ page }) => {
  await page.goto("/");
  await generate(page);
  await expectOrders(page, orderNumbers("NORTH", 1006));
  await expect(output(page)).not.toContainText(/SOUTH-|Private operational note/);
  await expect(output(page).locator(".metric dt")).toHaveText(["delivered", "pending", "shipped"]);
  await expect(output(page).locator(".metric dd")).toHaveText(["2", "2", "2"]);
  await toggle(page).check();
  await page.evaluate(() => {
    window.originalWorkspace = document.querySelector("#orders_workspace");
    window.originalWidget = window.originalWorkspace.querySelector('[data-controller~="json-render"]');
    window.accountFrameLoads = 0;
    document.addEventListener("turbo:frame-load", (event) => {
      if (event.target.id === "orders_workspace") window.accountFrameLoads += 1;
    });
  });

  const switchAccount = page.locator('form[action$="/switch_account"]');
  await switchAccount.getByRole("button").click();
  await expect.poll(() => page.evaluate(() => window.accountFrameLoads)).toBe(1);
  expect(await page.evaluate(() => ({
    sameFrame: document.querySelector("#orders_workspace") === window.originalWorkspace,
    oldWidgetDisconnected: !window.originalWidget.isConnected,
  }))).toEqual({ sameFrame: true, oldWidgetDisconnected: true });
  await expect(orders(page)).toHaveCount(0);

  await generate(page);
  await expectOrders(page, orderNumbers("SOUTH", 2006));
  await expect(output(page)).not.toContainText(/NORTH-|Private operational note/);
  await expect(output(page).locator(".metric dt")).toHaveText(["delivered", "pending", "shipped"]);
  await expect(output(page).locator(".metric dd")).toHaveText(["1", "3", "2"]);
  await expect(toggle(page)).not.toBeChecked();
  await expect(details(page).first()).toBeHidden();
});

test("discards an in-flight rendering when Turbo removes the widget", async ({ page }) => {
  await page.goto("/");
  let releasePendingRender;
  let markDelivered;
  const release = new Promise((resolve) => { releasePendingRender = resolve; });
  const delivered = new Promise((resolve) => { markDelivered = resolve; });
  let pendingBody;
  let held = false;
  await page.route("**/render", async (route) => {
    const { spec } = route.request().postDataJSON();
    if (held || !Object.values(spec.elements).some(({ type }) => type === "OrderCard")) {
      await route.continue();
      return;
    }

    held = true;
    const response = await route.fetch();
    pendingBody = await response.text();
    await release;
    try {
      await route.fulfill({ response });
    } catch (error) {
      // Aborting the outgoing widget may already have canceled this request.
      if (!/interception|canceled|cancelled/i.test(error.message)) throw error;
    } finally {
      markDelivered();
    }
  });

  try {
    await generate(page);
    await expect(toggle(page)).toBeVisible();
    await expect.poll(() => pendingBody).toContain('data-order-number="NORTH-1006"');
    const switchAccount = page.locator('form[action$="/switch_account"]');
    await switchAccount.getByRole("button").click();
    await expect(workspace(page).locator(".identity strong")).toContainText("Theo");
  } finally {
    releasePendingRender();
  }

  await delivered;
  await expect(output(page)).toBeEmpty();
  await generate(page);
  await expectOrders(page, orderNumbers("SOUTH", 2006));
});

test("renders the live documentation example", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Component example" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Render a registered component");
  await expect(page.locator('[data-json-render-key="message"]')).toHaveText("Your order is ready.");
});
