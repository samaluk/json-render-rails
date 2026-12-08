# json-render-rails

Render a json-render spec with the ViewComponents already in your Rails app.
Rails owns the HTML, authorization, and persistence. Stimulus connects to
json-render core for SpecStream, expressions, and browser-local state. Turbo
can carry the generated interface through ordinary Rails navigation and
updates.

- [Integrate in an existing Rails app](docs/getting-started.md)
- [Read the architecture](docs/architecture.md)
- [Check supported behavior](docs/compatibility.md)
- [Find instructions for an agent](llms.txt)

## Run the playground

Use Ruby 4.0.10, Node.js 24 or 26, and npm. Run these commands from a checkout.

```sh
bin/setup
bin/playground
```

Open <http://127.0.0.1:5300>. Ask **Show my order counts by status this
month, and list my five newest orders.** The credential-free replay queries
the local database through the same authorized resource interface as the
live provider. Try both demo identities and toggle the order details.
[Playground guide](docs/playground.md).

## Install from this checkout

Run `bin/build` to create the Ruby gem and the matching
`@json-render-rails/stimulus` npm archive in `pkg/`. The getting-started guide
shows how to use the gem from the checkout, install the JavaScript adapter,
and render a registered component in an existing app. [Getting started](docs/getting-started.md).

## Render an existing component

For a ViewComponent with a signed `message:` keyword, register the class in
your controller and give each spec element a stable key.

```ruby
@catalog = JsonRenderRails::Catalog.new([ExampleNoticeComponent])
@spec = {
  "root" => "notice",
  "elements" => {
    "notice" => { "type" => "ExampleNotice", "props" => { "message" => "Your order is ready." } }
  }
}
```

```erb
<%= json_render(@spec, catalog: @catalog) %>
```

A YARD `@param message` on the constructor supplies the generator’s prop description.
Rails validates the props and renders the component. The same catalog can
describe the allowed components and their arguments to a generator.
[Runnable example](playground/app/components/example_notice_component.rb).

In a spec, `children` supplies ViewComponent's render-block `content`.
`slots` supplies slots declared with `renders_one` or `renders_many`.
This hand-written leaf can omit `children`. The upstream React schema asks
generators to emit `"children": []` for leaves. [Default content and named slots](docs/getting-started.md#default-content-and-named-slots).

## Integrate with an agent

Point an agent to the repository's `.agents/skills/json-render-rails/SKILL.md`
and ask it to integrate one of your existing ViewComponents. Provide the
component and, for records, the existing application authorization action.
[Agent skill](.agents/skills/json-render-rails/SKILL.md).

## Develop and verify

```sh
bin/test
bin/build
bin/verify-consumer
npm run build:site
```

The documentation export is in `.build/site/`, with HTML guides, raw Markdown,
and an `llms.txt` index. Open `.build/site/index.html` and follow the examples
to the running playground. Set `SITE_PLAYGROUND_URL` before building to
link to a different playground instance.

The compatibility guide records the behavior
measured against upstream `v0.23.2` at commit
`c926907855d95dde328264350ac5464b60be201d`. [Compatibility](docs/compatibility.md).
[Verification](docs/verification.md).

[Apache 2.0 license](LICENSE).
