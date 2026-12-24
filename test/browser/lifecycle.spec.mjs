import { expect, test } from "@playwright/test";
import { gen, property } from "@anomaly/tear/pbt";
import { encodeStream, splitStream, transport } from "../js/support/spec_stream_gen.mjs";

const generation = gen.record({ details: gen.bool(), late: gen.bool(), transport });
const age = gen.frequency([[4, gen.constant(0)], [1, gen.constant(1)]]);
const parts = gen.int({ min: 1, max: 6 });
const headStart = gen.int({ min: 0, max: 12 });
const steps = gen.array(gen.frequency([
  [4, gen.record({ op: gen.constant("advance"), age, parts })],
  [3, gen.record({ op: gen.constant("toggle") })],
  [2, gen.record({ op: gen.constant("generate"), generation })],
  [1, gen.record({ op: gen.constant("visit"), age, parts })],
]), { maxLength: 8 });

/** Real Rails renders every request at once. The schedule decides when the page receives each response. */
function controlTransport() {
  const send = window.fetch.bind(window);
  const generations = [];
  const errors = [];
  document.addEventListener("json-render:error", ({ detail }) => errors.push(String(detail.error)));
  // The playground opts out of Turbo's cache. These schedules restore from it.
  document.addEventListener("DOMContentLoaded", () => document.querySelector("meta[name=turbo-cache-control]")?.remove());

  window.fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input, location.href);
    if (pathname === "/generate") {
      const current = { ...window.nextGeneration, signal: init.signal };
      generations.push(current);
      const body = new ReadableStream({
        start(controller) { current.body = controller; },
        pull() { current.reading = true; },
        cancel() { current.closed = true; },
      }, { highWaterMark: 0 });
      return new Response(body, { headers: { "Content-Type": "application/x-ndjson" } });
    }
    if (pathname !== "/render") return send(input, init);

    const { signal, ...options } = init;
    const current = generations.find((candidate) => candidate.signal === signal);
    const render = { response: send(input, options) };
    current.render = render;
    return new Promise((resolve, reject) => {
      render.deliver = resolve;
      signal.addEventListener("abort", () => { if (!current.late) reject(signal.reason); });
    });
  };

  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await Promise.all(generations.map(({ render }) => render?.response));
    await new Promise((resolve) => setTimeout(resolve));
  };
  window.schedule = {
    settle,
    async advance(age) {
      const current = generations.at(-1 - age);
      if (current?.render) {
        const { deliver, response } = current.render;
        current.render = null;
        deliver(await response);
      } else if (current?.reading && !current.closed) {
        current.reading = false;
        const chunk = current.chunks.shift();
        if (chunk) current.body.enqueue(new Uint8Array(chunk));
        else {
          current.closed = true;
          current.body.close();
        }
      }
      await settle();
    },
    observe() {
      const output = document.querySelector("[data-json-render-target=output]");
      const visible = (element) => Boolean(element) && !element.closest("[hidden]");
      const toggle = output.querySelector("#order-details-toggle");
      return {
        title: output.querySelector("#result-title")?.textContent ?? null,
        status: document.querySelector("[data-json-render-target=status]").textContent,
        toggle: visible(toggle) ? toggle.checked : null,
        sameToggle: toggle === window.editedToggle,
        details: [...output.querySelectorAll("[data-order-details]")].map(visible),
        orders: [...output.querySelectorAll("[data-order-number]")].map((order) => order.dataset.orderNumber),
        errors: errors.splice(0),
      };
    },
  };
}

function reportFor(id, details) {
  const add = (path, value) => ({ op: "add", path, value });
  const order = (id) => ({ order: { resource: "orders", id } });
  return [
    add("/root", "report"),
    add("/state", { details }),
    add("/elements/report", {
      type: "OrderDashboard", props: { title: `Report ${id}` }, children: ["first", "second"], slots: { controls: ["toggle"] },
    }),
    add("/elements/toggle", { type: "OrderDetailsToggle", props: { label: "Détails 👩‍🚀", checked: { $bindState: "/details" } } }),
    add("/elements/first", { type: "OrderCard", props: order(6), children: ["details"] }),
    add("/elements/details", { type: "OrderDetails", props: order(6), visible: { $state: "/details" } }),
    add("/elements/second", { type: "OrderCard", props: order(5) }),
  ].map((patch) => JSON.stringify(patch));
}

async function followSchedule(page, first, start, schedule, collect) {
  let count = 0;
  let active;
  let edit = null;

  const check = async () => {
    const seen = await page.evaluate(() => window.schedule.observe());
    expect(seen.errors).toEqual([]);
    if (!active) {
      expect(seen, "a restored page starts empty").toMatchObject({ title: null, status: "", orders: [] });
      return seen;
    }
    if (seen.title !== active.previousTitle) expect(seen.title).toBe(active.title);
    if (edit !== null) {
      expect(seen.toggle, "the toggle keeps its edit").toBe(edit);
      expect(seen.sameToggle, "the toggle keeps its DOM node").toBe(true);
      collect("checked a local edit");
    }
    if (seen.title === active.title && seen.toggle !== null) {
      expect(seen.details.every((visible) => visible === seen.toggle), "details follow the toggle").toBe(true);
    }
    return seen;
  };
  const generate = async ({ details, late, transport }) => {
    const { title: previousTitle } = await page.evaluate(() => window.schedule.observe());
    if (active) collect("superseded a generation");
    count += 1;
    active = { title: `Report ${count}`, previousTitle, details };
    edit = null;
    const chunks = splitStream(encodeStream(reportFor(count, details), transport), transport, collect).map((chunk) => [...chunk]);
    await page.evaluate((next) => { window.nextGeneration = next; }, { chunks, late });
    await page.getByRole("button", { name: "Generate dashboard" }).click();
    await page.evaluate(() => window.schedule.settle());
  };
  const advance = async (age, parts) => {
    for (let part = 0; part < parts; part += 1) await page.evaluate((age) => window.schedule.advance(age), age);
  };

  await page.goto("/");
  await generate(first);
  await advance(0, start);
  for (const step of schedule) {
    if (step.op === "generate") await generate(step.generation);
    else if (step.op === "advance") await advance(step.age, step.parts);
    else if (step.op === "toggle") {
      const { title, toggle } = await check();
      if (active && title === active.title && toggle !== null) {
        await page.locator("#order-details-toggle").click();
        await page.evaluate(() => { window.editedToggle = document.querySelector("#order-details-toggle"); });
        edit = !toggle;
      }
    } else {
      await page.getByRole("link", { name: "Component example" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Render a registered component");
      active = undefined;
      edit = null;
      await advance(step.age, step.parts);
      await page.goBack();
      await expect(page.getByRole("button", { name: "Generate dashboard" })).toBeVisible();
      await page.evaluate(() => window.schedule.settle());
      collect("restored a cached page");
    }
    await check();
  }

  if (!active) await generate(first);
  // Every chunk needs at most a delivery and a render, plus the end of the stream and its final render.
  let seen = await check();
  for (let part = 0; seen.status !== "" && part < 20; part += 1) {
    await advance(0, 1);
    seen = await check();
  }
  await advance(1, 4);
  seen = await check();
  expect(seen.status).toBe("");
  expect(seen.title).toBe(active.title);
  expect(seen.orders).toEqual(["NORTH-1006", "NORTH-1005"]);
  expect(seen.toggle).toBe(edit ?? active.details);
}

test("generated schedules keep the active report through real Rails renders and Turbo restoration", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(controlTransport);
  const quiet = { details: false, late: true, transport: { finalNewline: false, lineEnding: "\n", cuts: [] } };
  const split = { ...quiet, transport: { ...quiet.transport, cuts: [{ near: "newline", at: 11 }] } };
  await property(generation, headStart, steps, (first, start, schedule, cx) =>
    followSchedule(page, first, start, schedule, (label) => cx.collect(label)))
    .example([split, 2, [{ op: "toggle" }, { op: "advance", age: 0, parts: 6 }]])
    .example([quiet, 1, [{ op: "generate", generation: quiet }, { op: "advance", age: 1, parts: 2 }]])
    .example([quiet, 2, [{ op: "toggle" }, { op: "visit", age: 0, parts: 2 }]])
    .withOptions({
      name: test.info().title,
      testCommand: `bin/test-browser lifecycle -g ${JSON.stringify(test.info().title)}`,
      seed: 1, maxRuns: 15, maxShrinkTrials: 40, suppressHealthChecks: ["TooSlow"],
      // A real server is involved, so a replayed failure can still depend on it.
      failureDir: "none",
    })
    .run();
});

test("a permanent widget keeps its report and live controls across a Turbo visit", async ({ page }) => {
  await page.route("**/examples/component", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("<main", '<div id="widget" data-turbo-permanent></div><main');
    await route.fulfill({ response, body });
  });
  await page.goto("/");
  await page.locator("[data-controller=json-render]").evaluate((widget) => {
    widget.id = "widget";
    widget.dataset.turboPermanent = "";
  });
  await page.getByRole("button", { name: "Generate dashboard" }).click();
  await expect(page.locator("[data-order-number]")).toHaveCount(5);
  await expect(page.getByRole("status")).toBeEmpty();
  await page.locator("#order-details-toggle").check();

  await page.getByRole("link", { name: "Component example" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Render a registered component");
  await expect(page.locator("#order-details-toggle")).toBeChecked();
  await expect(page.locator("[data-order-details]").first()).toBeVisible();
  await page.locator("#order-details-toggle").uncheck();
  await expect(page.locator("[data-order-details]").first()).toBeHidden();
});
