# Quickstart

Render a flat json-render spec with a Rails ViewComponent. The example starts
with a complete spec, so the page can render before you connect a generator.
[Documentation site](https://samaluk.github.io/json-render-rails/).

## Install a release

Check that the same release version is listed for both packages before
installing it. The examples use `0.24.0`. Use the source instructions below
if the registries do not yet list the pair.
[RubyGems](https://rubygems.org/gems/json-render-rails) ·
[npm](https://www.npmjs.com/package/@samaluk/json-render-rails-stimulus) ·
[Release notes](https://github.com/samaluk/json-render-rails/releases).

Add the gem to your application's Gemfile, then run `bundle install`.

```ruby
gem "json-render-rails", "0.24.0"
```

With jsbundling-rails, install the matching adapter and register it with
your app's Stimulus application. With Importmap, the gem includes the
adapter asset. [Stimulus setup](streaming.md#register-the-stimulus-adapter).

```sh
npm install --save-exact @samaluk/json-render-rails-stimulus@0.24.0
```

To upgrade, review the release notes and compatibility tracker for the
target version. Update the Gemfile pin and run `bundle update json-render-rails`.
For jsbundling-rails, rerun the npm command with the same target version.
For Importmap, the gem upgrade replaces the bundled asset. Commit the
updated lockfiles with the version pins. The release's major and minor
identify the upstream line. Check the compatibility tracker for the exact
upstream patch. [Upstream compatibility](compatibility.md).

## Install from source

Build the gem asset and matching npm archive from a single checkout. The
build uses Ruby 4.0.10, Node.js 24 or 26, and npm. Confirm the Rails and
ViewComponent versions for your app before adding the gem. [Verified versions](verification.md#verified-dependency-versions).

```sh
git clone https://github.com/samaluk/json-render-rails.git
cd json-render-rails
bundle install
npm ci
bin/build
```

Use a local path dependency in your Rails app's Gemfile. This example
assumes the Rails app and adapter checkout are sibling directories.

```ruby
gem "json-render-rails", path: "../json-render-rails"
```

```sh
bundle install
```

The archives are in `pkg/`. The build also creates a gem with the
browser asset included. Add the JavaScript adapter when you need
SpecStream or browser-local state. [Install the JavaScript adapter](streaming.md#register-the-stimulus-adapter).

## Register a ViewComponent

Use the ViewComponent already in your application. Its constructor keywords
give the catalog the prop names and presence requirements. Sorbet
signatures supply JSON-friendly types. This minimal component uses Rails
helpers to escape the message.

```ruby
# app/components/example_notice_component.rb
class ExampleNoticeComponent < ViewComponent::Base
  extend T::Sig

  # @param message The notice shown to the customer.
  sig { params(message: String).void }
  def initialize(message:)
    @message = message
  end

  def call
    tag.p(@message)
  end
end
```

## Render a spec

Add the following to a controller action. The catalog strips a
`Component` suffix when it infers a type name. The spec uses string keys
and a flat `elements` map.

```ruby
@catalog = JsonRenderRails::Catalog.new([ExampleNoticeComponent])
@spec = {
  "root" => "message",
  "elements" => {
    "message" => {
      "type" => "ExampleNotice",
      "props" => { "message" => "Your order is ready." },
      "children" => []
    }
  }
}
```

Render the spec in an ERB view.

```erb
<%= json_render(@spec, catalog: @catalog) %>
```

The example produces a paragraph with the escaped message. The renderer
attaches the stable element key to the component's root. Give each
registered component one semantic HTML element at its root. The
[complete spec example](playground.md#render-a-complete-spec) runs through
this API.

The catalog copies the constructor’s YARD `@param message` text into
`@catalog.contract.dig("components", "ExampleNotice", "props", "properties", "message", "description")`.
The generator can use that description alongside the type inferred from Sorbet.
Write the comment above `sig` or directly above `def initialize`. A YARD
type annotation is optional. When the Ruby source or tag is unavailable,
the contract omits the description.

Use a catalog override when a constructor or slot needs an explicit JSON type.
[Typed DTOs, record references and slot helpers](typing.md).

### Default content and named slots

The adapter gives the element keys in `children` to the component's render
block. The component displays them with `<%= content %>`. The `slots` object
fills slots declared with `renders_one` and `renders_many`, using their names
as keys.

For example, the playground's `OrderDashboardComponent` displays order
cards through `content`, a toggle through `renders_one :controls`, and
metrics through `renders_many :metrics`. Here is the dashboard entry from
a spec, with each child or slot key pointing to another entry in `elements`.

```json
{
  "type": "OrderDashboard",
  "props": { "title": "Your orders" },
  "children": ["order-1"],
  "slots": { "controls": ["details-toggle"], "metrics": ["pending-count"] }
}
```

Rails accepts hand-written leaves without a `children` key. For generated
specs, include the canonical `children` array even on leaves. Use `children` for the default slot and `slots` for
named slots. [Dashboard template](../playground/app/components/order_dashboard_component.html.erb) ·
[Upstream schema](https://github.com/vercel-labs/json-render/blob/35cd3fc05c471f9e1afdc343571fd506dbf1d77c/packages/react/src/schema.ts#L16).

## Next steps

- Stream a spec into an existing Turbo Frame and add browser-local state. [Streaming guide](streaming.md).
- Give a generator read-only access to authorized records from your app. [Resource permissions](permissions.md).
- Run the Rails demo with its credential-free order dashboard. [Playground](playground.md).
