---
name: json-render-rails
description: Integrate json-render into a Rails app using existing ViewComponents, the Stimulus adapter, Turbo, and authorized ActiveRecord resources. Use when installing json-render-rails, rendering a flat spec or SpecStream, or exposing app data to a UI generator.
---

# Integrate json-render with Rails

Start at [Getting started](../../../docs/getting-started.md) in this checkout or the installed gem. Match the gem and npm archive from the same build. Reuse the Rails app's Stimulus application, layout, session, authorization, and component CSS.

1. Register the existing ViewComponent classes and inspect the catalog contract. Keep constructor keyword names and types aligned with their Ruby declarations. Use an explicit override when reflection cannot recover the contract.
2. Render a small flat spec and verify server-rendered markup before adding generation. Reuse the app's Turbo frame and CSRF protection when wiring the stream and render endpoints.
3. For record props, register a resource and expose only the fields the generator needs. Pass the app's authenticated `current_ability` and trusted context to the query and reference resolver. Check an allowed row and a row from another account.
4. Use browser-local state for transient display and control values. Use existing Rails endpoints and authorizations for changes to application records.

Read only the guides relevant to the integration.

- [Query and field permissions](../../../docs/permissions.md) for agent tools, query scoping, and record references.
- [Sorbet and Tapioca](../../../docs/typing.md) for typed props, DTOs, and generated slot methods.
- [Playground](../../../docs/playground.md) for the stream, Turbo frame, and replay/live examples.
- [Compatibility](../../../docs/compatibility.md) for verified upstream behavior and gaps.
