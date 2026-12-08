# Compatibility and implementation tracker

This adapter uses `@json-render/core` 0.23.2. Its behavior reference is
`@json-render/react` 0.23.2 at upstream revision
[`c926907855d95dde328264350ac5464b60be201d`](https://github.com/vercel-labs/json-render/tree/c926907855d95dde328264350ac5464b60be201d).
The React package runs only in the conformance test. The production path uses
Stimulus and Rails ViewComponent.

Run `bin/conformance` after `bin/setup`. The harness renders each shared spec
with the installed React package and with the Rails adapter. The Rails side
calls Core through the adapter's render planner, validates the resulting flat
spec and renders actual ViewComponents with a Rails view context. Assertions
compare visible text, named-slot placement and native control values. The
interactive cases mount both React and Stimulus in jsdom and use real Rails
HTML for the single initial Stimulus response. `bin/test-browser` covers the
separate transport, focus and Turbo behavior in Chromium.

## Verified against the React reference

The harness passed all 20 behavior observations. Each case also verifies an
explicit expected result so an identical regression in both paths cannot make
the comparison pass.

| Behavior | Observations | Source in upstream's `packages/react/src/` |
| --- | ---: | --- |
| Default, header and footer content occupy the expected slots | 1 | [renderer.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/renderer.test.tsx) |
| Nested repeats resolve relative and slash-prefixed item paths | 2 | [renderer.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/renderer.test.tsx) |
| Repeat containers and children obey item, state and mixed visibility predicates | 6 | [repeat-filter.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/repeat-filter.test.tsx) |
| Templates interpolate state and handle missing paths. Computations receive resolved arguments | 3 | [dynamic-forms.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/dynamic-forms.test.tsx) |
| An installed directive resolves a prop | 1 | [directives.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/directives.test.tsx) |
| The bound native input receives its initial value and writes edits back to browser state | 2 | [dynamic-forms.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/dynamic-forms.test.tsx) |
| Required-field validation writes the expected validity flag to browser state for empty and filled inputs | 2 | [dynamic-forms.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/dynamic-forms.test.tsx) |
| A missing child is omitted and appears in a later snapshot | 2 | [streaming-render.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/streaming-render.test.tsx) |
| A chained action sees state written by an earlier action in the chain | 1 | [chained-actions.test.tsx](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/chained-actions.test.tsx) |

The named-slot and repeated-list specs are adapted from the upstream tests.
The action and validation tests expose state through text props to match how
the Rails adapter presents local state. [Fixture source](../test/conformance/fixtures.mjs)

## Adapter coverage and limits

| Area | Implementation and limits |
| --- | --- |
| Catalog and props | Rails generates the component and slot contract. The JS package builds an upstream Core catalog from it. Ruby checks resolved props against its declared types before constructing a component. Props exchanged with Rails use JSON scalar, array and object representations. React-only object identity, BigInt, NaN, and non-serializable runtime values fall outside the Rails contract. |
| Structure and streaming | The public format is upstream's flat `root` and `elements`. Core applies SpecStream JSONL patches. The adapter limits keys, patch size, tree size and nesting. Incomplete child references can appear in later snapshots. Rails components supply the HTML at each rendered snapshot. React memoization and its component invocation counts are framework-specific and have no Rails equivalent. |
| Slots | Default children fill ViewComponent content. Named children fill declared ViewComponent slots. For a typed slot writer, the Rails catalog exposes a `Parent.slot` entry whose props pass through the declared keyword types. This entry can have default children. The slot writer renders its output without a separate adapter key, so the entry has no independent visibility or event bindings. Polymorphic slot declarations are outside this renderer. |
| Repeat and visibility | Core supplies repeat scope and evaluates predicates. The browser can hide or show already-rendered descendants with the native `hidden` attribute. Hidden HTML remains present in the authorized page response. Apply data permissions in Rails, including for content initially hidden by a spec. |
| State and controls | The adapter keeps local state in an upstream store and writes bound native controls. Rails still owns server data and arbitrary component markup. A state change can update eligible text, controls, accessibility attributes and visibility without a request. Structural changes and other Ruby-rendered props need another Rails snapshot. |
| Actions and validation | Spec actions use adapter-supported built-ins or app-registered handlers. The adapter uses Core for action resolution and validation. Native Rails application actions use the app's normal endpoints and ability. Spec `watch` action bindings and generated regular-expression checks are outside this release. React provider lifecycle hooks, component-specific validation UX and React devtools are outside the browser contract. |
| Host features | Turbo owns Rails navigation and frames. Rails and ViewComponent own HTML, layout, styles, and normal forms. React component libraries, hooks, message-part adapters and React-specific loading or fallback components fall outside this adapter. |
