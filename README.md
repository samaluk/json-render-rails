# json-render-rails

Render json-render specs with the ViewComponents in your Rails app. Expose a
catalog of typed components, let a generator compose them into a flat JSON
spec, and render the result as Rails HTML. Stimulus handles streaming and
browser-local state. Turbo fits the generated UI into your existing pages
and forms.

**[Documentation](https://samaluk.github.io/json-render-rails/)** · **[Quickstart](docs/getting-started.md)** · **[Examples](docs/examples.md)** · **[Agent index](llms.txt)**

## Render your first spec

Register an existing ViewComponent with a typed `message:` keyword. The
catalog exposes its props to your generator and validates them when Rails
builds the component.

```ruby
@catalog = JsonRenderRails::Catalog.new([ExampleNoticeComponent])
```

A spec names its root and carries all its elements in a flat map. The
`ExampleNotice` type resolves to the registered `ExampleNoticeComponent`.

```json
{
  "root": "notice",
  "elements": {
    "notice": {
      "type": "ExampleNotice",
      "props": { "message": "Your order is ready." },
      "children": []
    }
  }
}
```

Pass the spec as a Ruby hash to the Rails view helper.

```erb
<%= json_render(@spec, catalog: @catalog) %>
```

See the complete component, controller and view in the
[quickstart](docs/getting-started.md#render-a-spec). Add a provider and
incremental updates in the [streaming guide](docs/streaming.md).

## Run the Rails playground

Use Ruby 4.0.10, Node.js 24 or 26, and npm.

```sh
git clone https://github.com/samaluk/json-render-rails.git
cd json-render-rails
bin/setup
bin/playground
```

Open <http://127.0.0.1:5300> and generate an order report. Switch accounts,
then generate the same report to see how the app scopes order queries.
The default replay uses seeded data and runs without a provider key.
[Playground guide](docs/playground.md).

## Build or integrate

- Build the gem and npm archive with `bin/build`. Use the checkout as a Rails dependency and install the matching browser adapter when needed. [Installation](docs/getting-started.md#install-from-source).
- Give an agent the integration guide for your app's components, authorization and Turbo setup. [Agent skill](.agents/skills/json-render-rails/SKILL.md).
- Run `bin/test` for the full verification suite. Build the interactive documentation site with `npm run build:site`. [Serve the docs locally](docs/verification.md#build-the-documentation-site).

The adapter uses json-render Core `0.23.2`.
[Upstream json-render](https://json-render.dev) · [Compatibility and limits](docs/compatibility.md) · [Apache 2.0 license](LICENSE).
