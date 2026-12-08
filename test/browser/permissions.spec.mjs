import { expect, test } from "@playwright/test";

function orderSpec(id) {
  return {
    root: "order",
    elements: {
      order: { type: "OrderCard", props: { order: { resource: "orders", id } } },
    },
  };
}

test("re-authorizes record references with the request's session and CSRF token", async ({ page }) => {
  await page.goto("/");
  const token = await page.locator('meta[name="csrf-token"]').getAttribute("content");
  const appHeaders = { "X-CSRF-Token": token };

  const noCsrf = await page.request.post("/render", { data: { spec: orderSpec(6) } });
  expect(noCsrf.status()).toBe(422);

  const own = await page.request.post("/render", {
    data: { spec: orderSpec(6) },
    headers: appHeaders,
  });
  expect(own.status()).toBe(200);
  expect(own.headers()["cache-control"]).toContain("no-store");
  expect(await own.text()).toContain('data-order-number="NORTH-1006"');

  const foreign = await page.request.post("/render", {
    data: { spec: orderSpec(16) },
    headers: appHeaders,
  });
  expect(foreign.status()).toBe(422);
  expect(await foreign.text()).toBe("");

  // Partial rendering may omit denied components while more patches are in flight.
  const partial = await page.request.post("/render", {
    data: { spec: orderSpec(16), partial: true },
    headers: appHeaders,
  });
  expect(partial.status()).toBe(200);
  expect(await partial.text()).toBe("");

  const forgedContext = await page.request.post("/render", {
    data: { spec: orderSpec(16), context: { user_id: 2, account_id: 2 } },
    headers: appHeaders,
  });
  expect(forgedContext.status()).toBe(400);
});

test("bounds request bodies and rejects malformed specs", async ({ page }) => {
  await page.goto("/");
  const token = await page.locator('meta[name="csrf-token"]').getAttribute("content");
  const headers = { "X-CSRF-Token": token };

  const oversized = await page.request.post("/render", {
    data: { spec: { ...orderSpec(6), junk: "x".repeat(512 * 1024) } },
    headers,
  });
  expect(oversized.status()).toBe(413);

  const malformed = await page.request.post("/render", {
    data: { spec: { root: "missing", elements: {} }, partial: false },
    headers,
  });
  expect(malformed.status()).toBe(422);
  expect(await malformed.text()).toBe("");
});
