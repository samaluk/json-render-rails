# Compatibility and implementation tracker

This adapter uses `@json-render/core` 0.24.0. Its behavior reference is
`@json-render/react` 0.24.0 at upstream revision
[`35cd3fc05c471f9e1afdc343571fd506dbf1d77c`](https://github.com/vercel-labs/json-render/tree/35cd3fc05c471f9e1afdc343571fd506dbf1d77c).
React runs only in the conformance test. The production path uses Stimulus and
Rails ViewComponent. [Release notes](https://github.com/vercel-labs/json-render/releases/tag/v0.24.0) ·
[Changes since v0.23.2](https://github.com/vercel-labs/json-render/compare/v0.23.2...v0.24.0).
Both npm releases and their source manifests match the tagged revision.
The gem and Stimulus package both use release version `0.24.0`. Their
major and minor follow upstream. Their patch number can advance for adapter
fixes. `JsonRenderRails::UPSTREAM_VERSION` reports the exact Core version.
[Core on npm](https://www.npmjs.com/package/@json-render/core/v/0.24.0) ·
[React on npm](https://www.npmjs.com/package/@json-render/react/v/0.24.0).

Run `bin/conformance` after `bin/setup`. The harness renders each shared spec
with the installed React package and with the Rails adapter. The Rails side
calls Core through the adapter's render planner, validates the resulting flat
spec and renders actual ViewComponents with a Rails view context. Assertions
compare visible text, named-slot placement and native control values. The
interactive cases mount both React and Stimulus in jsdom and use real Rails
HTML for the single initial Stimulus response. `bin/test-browser` covers the
transport, focus and Turbo behavior in Chromium, including cancellation of a
superseded stream after a late chunk arrives.

## Verified against the React reference

The harness passed all 24 behavior observations. Each case checks both
renderers against an explicit expected result. The directive-based repeat
filter also matches the React static server renderer.

| Behavior | Observations | Source in upstream's `packages/react/src/` |
| --- | ---: | --- |
| Default, header and footer content occupy the expected slots | 1 | [renderer.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/renderer.test.tsx) |
| Nested repeats resolve relative and slash-prefixed item paths | 2 | [renderer.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/renderer.test.tsx) |
| Repeat containers and children obey item, state and mixed visibility predicates | 6 | [repeat-filter.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/repeat-filter.test.tsx) |
| Repeat filters resolve `$value`, computed functions and directive operands with the current item | 2 | [repeat-filter.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/repeat-filter.test.tsx) · [server.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/server.test.tsx) |
| Templates interpolate state and handle missing paths. Computations receive resolved arguments | 3 | [dynamic-forms.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/dynamic-forms.test.tsx) |
| An installed directive resolves a prop | 1 | [directives.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/directives.test.tsx) |
| The bound native input receives its initial value and writes edits back to browser state | 2 | [dynamic-forms.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/dynamic-forms.test.tsx) |
| Required-field validation writes the expected validity flag to browser state for empty and filled inputs | 2 | [dynamic-forms.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/dynamic-forms.test.tsx) |
| A missing child is omitted and appears in a later snapshot | 2 | [streaming-render.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/streaming-render.test.tsx) |
| A chained action sees state written by an earlier action in the chain | 1 | [chained-actions.test.tsx](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/chained-actions.test.tsx) |
| Ordered success and error follow-ups write state before dispatching the next action, including `$error.message` on failure | 2 | [Core actions.test.ts](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/core/src/actions.test.ts) |

The named-slot and repeated-list specs are adapted from the upstream tests.
The action and validation tests expose state through text props to match how
the Rails adapter presents local state. [Fixture source](../test/conformance/fixtures.mjs)

## Adapter coverage and limits

| Area | Implementation and limits |
| --- | --- |
| Catalog and props | Rails generates the component and slot contract. Core validates concrete props against the selected component, retains initial `state` and describes event binding values and action names under `on`. Event names are open because ViewComponent markup and host code declare them. Ruby checks resolved props before constructing a component. Props exchanged with Rails use JSON values. React-only object identity, BigInt, NaN and non-serializable values fall outside the Rails contract. |
| Structure and streaming | The public format is upstream's flat `root` and `elements`. Core applies SpecStream JSONL patches, including add and replace through null parents. The adapter bounds keys, patch size, tree size and nesting. Incomplete child references can appear in later snapshots. Rails renders each snapshot with ViewComponents. Core's static evaluator produces a separate tree for static-only renderers. The Rails planner retains bindings and hidden nodes for live updates. Mixed prose and spec streams and React Server Components fall outside the Rails transport and renderer. |
| Slots | Default children fill ViewComponent content. Named children fill declared ViewComponent slots. For a typed slot writer, the Rails catalog exposes a `Parent.slot` entry whose props pass through the declared keyword types. This entry can have default children. The slot writer renders its output without a separate adapter key, so the entry has no independent visibility or event bindings. Polymorphic slot declarations are outside this renderer. |
| Repeat and visibility | Core supplies repeat scope and evaluates predicates. The browser can hide or show already-rendered descendants with the native `hidden` attribute. Hidden HTML remains present in the authorized page response. Apply data permissions in Rails, including for content initially hidden by a spec. |
| State and controls | The adapter keeps local state in an upstream store and writes bound native controls. A bound control keeps its edit across renders until the generator changes that value. An edit also carries into a new generation that supplies no value for it. Moving the element, as Turbo does with permanent elements, stops an open stream and keeps the output interactive. Before Turbo caches a page, the adapter clears its output, including in a widget that stays on the page. Rails still owns server data and arbitrary component markup. A state change can update eligible text, controls, accessibility attributes and visibility without a request. Structural changes and other Ruby-rendered props need another Rails snapshot. |
| Actions and validation | Spec actions use adapter-supported built-ins or app-registered handlers. `onSuccess` and `onError` accept a single step or an ordered array. The adapter caps dispatches and follow-up steps at 32 each per event. A follow-up can navigate through the host's registered navigation handler. Native Rails actions use the app's normal endpoints and ability. Spec `watch` bindings and generated regular-expression checks are outside this release. React provider hooks, component invocation counts, component-specific validation UX and React devtools are outside the browser contract. |
| Host features | Turbo owns Rails navigation and frames. Rails and ViewComponent own HTML, layout, styles, and normal forms. React component libraries, hooks, message-part adapters and React-specific loading or fallback components fall outside this adapter. |
