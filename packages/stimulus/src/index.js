import { Application } from "@hotwired/stimulus";
import { registerJsonRender } from "./controller.js";

export { JsonRenderController, registerJsonRender } from "./controller.js";
export { createRailsCatalog } from "./catalog.js";
export { buildRenderPlan } from "./plan.js";
export { createRailsSpecStream } from "./input.js";

/** Start a Stimulus instance for pages that do not already have one. */
export function startJsonRender(runtime) {
  return registerJsonRender(Application.start(), runtime);
}
