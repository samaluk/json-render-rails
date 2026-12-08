# Architecture

The Rails catalog maps spec component names to the ViewComponent classes
explicitly registered by the application. It infers the input contract
from the constructor, Sorbet signatures when present, and ViewComponent
slot declarations. The generator sees the resulting JSON-facing contract.
Rails validates JSON values and builds the Ruby values expected by each
constructor and slot.

A spec uses the upstream flat format. `root` is the key of an element in
`elements`. Each element names a registered `type` and supplies `props`.
The `children` array references elements rendered as ViewComponent's
render-block `content`. The `slots` object maps names from `renders_one` or
`renders_many` to element keys. Keys identify elements across incremental
updates. Keep them stable when a user can interact with the rendered DOM.

## A streamed render

1. The application authenticates the user, chooses the catalog and resource
   registry, and starts generation. The generator can request structured
   resource queries using the trusted execution context.
2. Rails streams SpecStream JSONL. The Stimulus adapter applies patches
   through upstream core and projects renderable trees as they arrive.
3. The browser sends a resolved flat spec to a Rails render endpoint. Treat
   this payload as untrusted regardless of its origin. Rails validates
   supported props and tree structure, resolves record references against
   current authorization, and renders HTML through ViewComponent.
4. The adapter applies the Rails HTML to the existing output. Stable keys
   give the adapter a way to retain DOM identity and preserve native control
   state during updates. Turbo manages the containing frame and navigation.

The [playground](playground.md) shows the interactions and the
[compatibility guide](compatibility.md) records what the tests cover.

## State and component ownership

Browser-local state belongs to the upstream core state store. Use it for
transient visibility, local actions, and bindings managed by the adapter.
A local state update can project values onto connected native controls and
change visibility without asking Rails to render again. A ViewComponent's
Ruby template runs on the server, so changing a local value cannot recompute
arbitrary Ruby-generated content. Choose a native projection for interactive
props or use a Rails request when the component needs new server content.
See [compatibility](compatibility.md) for the supported projection behavior.

Rails components own their HTML, accessibility, and escaping. Use ordinary
Rails helpers and keep app-specific styling with the app. A safe component
contract includes the semantic type of each prop and the contexts in which
the component can use it. For example, check allowed schemes in URL props
at the application boundary. Keep trusted HTML generation inside the
component.

Turbo and application controllers retain their normal responsibilities for
forms and persistent mutations. The app authenticates each request,
checks authorization, and commits changes using its usual models and
transactions. A generated spec may refer to app-approved interactions.
It carries no authority of its own.

## The resource boundary

A resource registers a model, exposed fields, and the applicable read
action. The query tool uses the application's CanCanCan ability and can
further narrow the relation using trusted tenant context. Field rules apply
to which columns the query can use as well as what values it can return.
This matters for filtering, sorting, grouping and aggregates, where query
results can reveal data beyond their projected columns.

A record reference carries a resource name and an ID. Rendering resolves
that reference through the same authorized registry using the current
request's ability and context. Rails keeps the model instance on the
server. Registered record-taking components should render only the fields
appropriate for the requesting principal. [Permission contract](permissions.md).

The playground uses SQLite for its seed data. In an existing Rails app,
the resource registry uses that app's configured ActiveRecord connection.

## Upstream responsibilities

The browser adapter depends on `@json-render/core` 0.23.2 for the public
semantics it supports. The Rails catalog supplies the generator-facing
component vocabulary. `@json-render/react` at the same version serves as a
behavioral reference in tests. See the [upstream
spec format](https://json-render.dev/docs/specs.md) and the
[pinned source](https://github.com/vercel-labs/json-render/tree/c926907855d95dde328264350ac5464b60be201d).

## ViewComponent discovery

The catalog reads `registered_slots` on the class and uses Sorbet's original
method signature to recover keyword parameters hidden by a runtime wrapper.
This applies to the component constructor and the class or callable behind
a slot. The Tapioca compiler uses the same reflection helpers to generate
typed slot methods from those declarations.
