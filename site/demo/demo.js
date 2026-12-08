import { createLocalState } from "../../packages/stimulus/src/state.js";
import { buildRenderPlan } from "../../packages/stimulus/src/plan.js";
import { componentRoot, updateLocalDom } from "../../packages/stimulus/src/dom.js";

for (const demo of document.querySelectorAll("[data-site-demo]")) {
  const specs = JSON.parse(demo.querySelector("[data-demo-specs]").textContent);
  const accountSelect = demo.querySelector("select");
  const preview = demo.querySelector(".site-demo-preview");
  const code = demo.querySelector(".site-demo-spec code");
  const tabs = [...demo.querySelectorAll('[role="tab"]')];
  const templates = new Map(
    [...demo.querySelectorAll("template")].map((template) => [template.dataset.account, template])
  );
  let state;
  let spec;

  function showAccount() {
    const account = accountSelect.value;
    spec = specs[account];
    state = createLocalState();
    state.seed(spec.state);
    preview.replaceChildren(templates.get(account).content.cloneNode(true));
    code.textContent = JSON.stringify(spec, null, 2);
  }

  accountSelect.addEventListener("change", showAccount);
  preview.addEventListener("change", (event) => {
    const control = event.target;
    if (!control.matches('[data-json-render-bind="checked"]')) return;
    const plan = buildRenderPlan(spec, state.snapshot());
    const node = plan.nodes.get(componentRoot(control).dataset.jsonRenderKey);
    state.set(node.bindings.checked, control.checked);
    updateLocalDom(preview, buildRenderPlan(spec, state.snapshot()));
  });

  function showTab(tab) {
    for (const candidate of tabs) {
      const selected = candidate === tab;
      candidate.setAttribute("aria-selected", String(selected));
      candidate.tabIndex = selected ? 0 : -1;
      document.getElementById(candidate.getAttribute("aria-controls")).hidden = !selected;
    }
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => showTab(tab));
    tab.addEventListener("keydown", (event) => {
      const first = event.key === "Home";
      const last = event.key === "End";
      const arrow = event.key === "ArrowLeft" || event.key === "ArrowRight";
      if (!first && !last && !arrow) return;
      event.preventDefault();
      const next = first ? tabs[0] : last ? tabs.at(-1) : tabs.find((item) => item !== tab);
      showTab(next);
      next.focus();
    });
  }
  showAccount();
}
