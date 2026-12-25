import { Controller } from "@hotwired/stimulus";
import { bindingsFor, dispatchActions } from "./actions.js";
import { bindingProp, componentRoot, morphRailsOutput, readControl, updateLocalDom } from "./dom.js";
import { createRailsSpecStream, maxBytes, validateSpecInput } from "./input.js";
import { buildRenderPlan } from "./plan.js";
import { createLocalState } from "./state.js";

const runtimes = new WeakMap();
const events = ["click", "input", "change", "submit", "focusout", "json-render:emit"];

function eventName(event, target, root) {
  if (event.type === "json-render:emit") return event.detail?.name;
  if (event.type === "focusout") return "blur";
  if (event.type !== "click") return event.type;
  const source = target.closest("[data-json-render-event],button,a,[role=button]");
  if (source && componentRoot(source) === root) return source.dataset.jsonRenderEvent || "press";
  return null;
}

function sameOriginURL(value, document) {
  const url = new URL(value, document.baseURI);
  if (!["http:", "https:"].includes(url.protocol) || url.origin !== document.location.origin ||
      url.username || url.password) {
    throw new Error("json-render endpoints must be same-origin HTTP URLs");
  }
  return url;
}

export class JsonRenderController extends Controller {
  static targets = ["output", "status"];
  static values = { spec: Object, streamUrl: String, renderUrl: String };

  connect() {
    this.handleEvent = this.handleEvent.bind(this);
    this.beforeCache = this.beforeCache.bind(this);
    for (const name of events) this.element.addEventListener(name, this.handleEvent);
    this.element.ownerDocument.addEventListener("turbo:before-cache", this.beforeCache);
    const { detached } = this;
    this.detached = null;
    if (this.hasSpecValue && !detached?.rendered) {
      try {
        this.renderSpec(this.specValue);
      } catch (error) {
        this.reportError(error, this.begin());
      }
    } else if (detached) {
      this.sync(this.begin(detached));
    }
  }

  disconnect() {
    const { session } = this;
    this.stop();
    if (session?.generating) this.setStatus("");
    // Moving the element reconnects this controller with its output in place.
    this.detached = session?.plan ? session : null;
    for (const name of events) this.element.removeEventListener(name, this.handleEvent);
    this.element.ownerDocument.removeEventListener("turbo:before-cache", this.beforeCache);
  }

  beforeCache() {
    this.stop();
    this.setStatus("");
    if (this.hasOutputTarget) this.outputTarget.replaceChildren();
  }

  stop() {
    if (this.session) {
      this.session.abort.abort();
      this.session.unsubscribe();
    }
    this.session = null;
  }

  begin({ state = createLocalState(), spec = null, rendered = false } = {}) {
    this.stop();
    const session = { state, abort: new AbortController(), spec, rendered, plan: null, previous: null, generating: false };
    session.unsubscribe = state.subscribe(() => this.sync(session));
    this.session = session;
    return session;
  }

  get runtime() {
    return runtimes.get(this.application) ?? {};
  }

  async renderSpec(spec) {
    const session = this.begin();
    try {
      await this.publish(session, validateSpecInput(spec), false);
      if (this.session === session) this.setStatus("");
      return this.session === session;
    } catch (error) {
      this.reportError(error, session);
      return false;
    }
  }

  /**
   * Stimulus submit action for a form under the controller root. The endpoint
   * receives the native form fields and returns raw JSONL SpecStream.
   */
  async generate(event) {
    event.preventDefault();
    if (!this.hasStreamUrlValue) return;
    const session = this.begin();
    const form = event.currentTarget;
    const FormData = this.element.ownerDocument.defaultView.FormData;
    session.generating = true;
    this.setStatus("Generating…");

    try {
      const response = await this.request(this.streamUrlValue, {
        body: event.submitter ? new FormData(form, event.submitter) : new FormData(form),
        headers: { Accept: "application/x-ndjson" },
      }, session);
      if (!response.body) throw new Error("SpecStream response has no body");
      const reader = response.body.getReader();
      const stream = createRailsSpecStream();
      const decoder = new TextDecoder("utf-8", { fatal: true });
      const { signal } = session.abort;
      const cancel = () => reader.cancel().catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      let complete = false;
      try {
        while (!signal.aborted) {
          const { done, value } = await reader.read();
          if (done || signal.aborted) break;
          if (stream.push(decoder.decode(value, { stream: true }))) {
            await this.publish(session, stream.getResult(), true);
          }
        }
        if (signal.aborted) return;
        stream.push(decoder.decode());
        stream.finish();
        await this.publish(session, stream.getResult(), false);
        complete = true;
      } finally {
        signal.removeEventListener("abort", cancel);
        if (!complete) cancel();
        reader.releaseLock();
      }
      if (this.session === session) this.setStatus("");
    } catch (error) {
      this.reportError(error, session);
    } finally {
      session.generating = false;
    }
  }

  async request(path, options, session) {
    const document = this.element.ownerDocument;
    const url = sameOriginURL(path, document);
    const csrf = document.querySelector("meta[name=csrf-token]")?.content;
    const headers = { ...options.headers };
    if (csrf) headers["X-CSRF-Token"] = csrf;
    const response = await fetch(url.href, {
      ...options,
      headers,
      method: "POST",
      credentials: "same-origin",
      redirect: "error",
      signal: session.abort.signal,
    });
    if (!response.ok) throw new Error("json-render request failed (" + response.status + ")");
    return response;
  }

  async publish(session, spec, partial) {
    if (this.session !== session || session.abort.signal.aborted) return;
    session.spec = spec;
    session.state.seed(spec.state);
    const plan = buildRenderPlan(spec, session.state.snapshot(), this.runtime, { strict: !partial });
    if (!plan) {
      if (partial) return;
      throw new Error("SpecStream produced no renderable root");
    }
    if (!this.hasRenderUrlValue || !this.hasOutputTarget) throw new Error("json-render renderer is not configured");

    const body = JSON.stringify({ spec: plan.spec });
    if (new TextEncoder().encode(body).length > maxBytes) throw new Error("Resolved specification exceeds the size limit");
    if (partial && body === session.previous) return;
    session.previous = body;
    const response = await this.request(this.renderUrlValue, {
      body: JSON.stringify({ spec: plan.spec, partial }),
      headers: { Accept: "text/html", "Content-Type": "application/json" },
    }, session);
    const responseType = response.headers.get("Content-Type");
    if (responseType && !/^text\/html(?:;|$)/i.test(responseType)) throw new Error("Expected Rails HTML");
    const html = await response.text();
    if (this.session !== session || session.abort.signal.aborted || !this.hasOutputTarget) return;
    const firstRender = !session.rendered;
    session.rendered = true;
    morphRailsOutput(this.outputTarget, html, (edited) => {
      this.sync(session);
      if (firstRender) this.adoptEdits(session, edited);
    });
    this.element.dispatchEvent(new CustomEvent("json-render:rendered", { bubbles: true, detail: { partial } }));
  }

  sync(session) {
    if (!session.spec || !this.hasOutputTarget || this.session !== session) return;
    const plan = buildRenderPlan(session.spec, session.state.snapshot(), this.runtime);
    if (!plan) return;
    session.plan = plan;
    updateLocalDom(this.outputTarget, plan);
  }

  // An edit can outlive the generation it was made in. Record it when the new
  // generation first renders, unless that generation supplies its own value.
  adoptEdits(session, edited) {
    for (const control of edited) {
      const root = componentRoot(control);
      const node = session.plan?.nodes.get(root?.dataset.jsonRenderKey);
      const prop = node && bindingProp(control, root);
      const path = prop && node.bindings?.[prop];
      if (path && session.state.get(path) === undefined) {
        session.state.set(path, readControl(control, prop, node.props[prop]));
      }
    }
  }

  handleEvent(event) {
    const session = this.session;
    if (!session?.plan || !this.hasOutputTarget) return;
    const target = event.target;
    const root = componentRoot(target);
    if (!root || !this.outputTarget.contains(root) || root.closest("[hidden]")) return;
    const key = root.dataset.jsonRenderKey;
    let node = session.plan.nodes.get(key);
    if (!node) return;

    if (event.type === "input" || event.type === "change") {
      const prop = bindingProp(target, root);
      const path = prop && node.bindings?.[prop];
      if (path) {
        session.state.set(path, readControl(target, prop, node.props[prop]));
        node = session.plan.nodes.get(key) ?? node;
      }
    }

    const name = eventName(event, target, root);
    const bindings = bindingsFor(node, name);
    if (bindings.length === 0) return;
    if (bindings.some(({ preventDefault }) => preventDefault === true)) event.preventDefault();
    dispatchActions(bindings, node, session, this.runtime, root, () => session.plan)
      .catch((error) => this.reportError(error, session));
  }

  setStatus(message) {
    if (this.hasStatusTarget) this.statusTarget.textContent = message;
  }

  reportError(error, session) {
    if (this.session !== session || session.abort.signal.aborted) return;
    this.setStatus("Could not render this response.");
    this.element.dispatchEvent(new CustomEvent("json-render:error", { bubbles: true, detail: { error } }));
  }
}

/** Register with the Rails application's existing Stimulus instance. */
export function registerJsonRender(application, runtime = {}) {
  runtimes.set(application, runtime);
  application.register("json-render", JsonRenderController);
  return application;
}
