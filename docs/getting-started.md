# Getting started

Start by rendering one existing ViewComponent from a complete spec. Connect
the Stimulus controller when you want the browser to consume a SpecStream
or manage local interactions. See [Compatibility](compatibility.md) for
the tested versions and supported upstream behavior.

## Install a matching pair

Build both packages from the same source checkout. Use Ruby 4.0.10, Node.js
24 or 26, and npm for the build.

```sh
cd /path/to/json-render-rails
bin/setup
bin/build
```

For a Rails app next to the adapter checkout, run the following from the
Rails app directory. Adjust the relative checkout path if needed. Keep
the source checkout and npm archive available in your build environment.

```sh
mkdir -p vendor/packages
cp ../json-render-rails/pkg/json-render-rails-stimulus-0.1.0.tgz vendor/packages/
```

Add the gem to your app's `Gemfile`.

```ruby
gem "json-render-rails", path: "../json-render-rails"
```

```sh
bundle install
```

The same build produces `pkg/json-render-rails-0.1.0.gem`. See
[verification](verification.md) for the standalone build and install
check. Use the app's existing ActiveRecord and Stimulus setup. The SQLite
database in this repository belongs to the playground.

## Render a complete spec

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

Add the following to the controller action. The catalog strips a
`Component` suffix when it infers a type name. The spec uses string keys
and a flat `elements` map.

```ruby
@catalog = JsonRenderRails::Catalog.new([ExampleNoticeComponent])
@spec = {
  "root" => "message",
  "elements" => {
    "message" => {
      "type" => "ExampleNotice",
      "props" => { "message" => "Your order is ready." }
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
That description reaches the generator alongside the type inferred from Sorbet.
Write the comment above `sig` or directly above `def initialize`. A YARD
type annotation is optional. When the Ruby source or tag is unavailable,
the contract omits the description.

If a constructor or slot needs an explicit JSON type, use a catalog override. See
[Typing](typing.md) for typed DTOs, record references, and slot helpers.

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

The hand-written Rails leaf above omits `children`. For generated specs,
follow the upstream React schema and emit a `children` array on each element,
using `[]` for leaves. Use `children` for the default slot and `slots` for
named slots. [Dashboard template](../playground/app/components/order_dashboard_component.html.erb) ·
[Upstream schema](https://github.com/vercel-labs/json-render/blob/c926907855d95dde328264350ac5464b60be201d/packages/react/src/schema.ts#L83).

## Register the Stimulus adapter

Reuse your app's existing Stimulus application. With jsbundling-rails,
install the package archive in your app.

```sh
npm install ./vendor/packages/json-render-rails-stimulus-0.1.0.tgz
```

With Propshaft and importmap-rails, pin the built asset from the gem in
`config/importmap.rb`. Keep the app's existing `@hotwired/stimulus` pin
and `javascript_importmap_tags`.

```ruby
pin "@json-render-rails/stimulus", to: "json_render_rails.js"
```

In either setup, add the following to
`app/javascript/controllers/index.js`. Use the `application` already
imported by that file. The default jsbundling layout imports
`./application` and the default Importmap layout imports
`controllers/application`.

```js
import { registerJsonRender } from "@json-render-rails/stimulus"

registerJsonRender(application)
```

The adapter handles SpecStream and updates the DOM using HTML from Rails.
Mount two POST routes in your app. The generation action handles the prompt
and should stream an `application/x-ndjson` response. Adapt the
[playground's generation action](../playground/app/controllers/order_streams_controller.rb)
to your provider and app context.

```ruby
# config/routes.rb, inside Rails.application.routes.draw
post "/generate", to: "order_streams#create", as: :generate_orders
post "/render", to: "generated_specs#create", as: :render_orders
```

For the notice component, this controller renders a resolved spec in
isolation. Register the components you want to expose in `catalog`.
When a catalog uses record references, also pass your authorized registry,
`current_ability`, and trusted context to the helper.

```ruby
# app/controllers/generated_specs_controller.rb
class GeneratedSpecsController < ApplicationController
  wrap_parameters false

  def create
    return head :unsupported_media_type unless request.media_type == "application/json"

    body = request.request_parameters
    partial = body.fetch("partial", false)
    spec = body["spec"]
    return head :bad_request unless spec.is_a?(Hash) &&
      [true, false].include?(partial) && (body.keys - %w[spec partial]).empty?

    catalog = JsonRenderRails::Catalog.new([ExampleNoticeComponent])
    html = helpers.json_render(spec, catalog: catalog, partial: partial)
    response.headers["Cache-Control"] = "no-store"
    render html: html, layout: false
  rescue JsonRenderRails::Error, JsonRenderRails::Catalog::InvalidProps
    head :unprocessable_entity
  end
end
```

Put the adapter in the app's view or an existing Turbo Frame.

```erb
<%= turbo_frame_tag "order_report" do %>
  <section data-controller="json-render"
           data-json-render-stream-url-value="<%= generate_orders_path %>"
           data-json-render-render-url-value="<%= render_orders_path %>">
    <%= form_with url: generate_orders_path, method: :post,
                  data: { turbo: false, action: "submit->json-render#generate" } do |form| %>
      <%= form.label :prompt, "What do you want to see?" %>
      <%= form.text_field :prompt, required: true %>
      <%= form.submit "Generate" %>
    <% end %>
    <p role="status" data-json-render-target="status"></p>
    <div data-json-render-target="output"></div>
  </section>
<% end %>
```

- The generation route accepts the submitted form and streams JSONL
  SpecStream patches. Use the Rails catalog contract to define what the
  generator can emit. A JavaScript generator can pass that contract to
  `createRailsCatalog(contract)` from the adapter package and call the
  upstream catalog's `prompt()` method. [Upstream streaming format](https://json-render.dev/docs/streaming.md).
- The render route accepts JSON with `spec` and an optional `partial` boolean.
  While a stream is open, the adapter uses partial mode to tolerate references
  to elements that are still arriving. [Playground render
  controller](../playground/app/controllers/orders_controller.rb).

Keep your app's authentication and CSRF protection, including
`csrf_meta_tags` in the layout. Apply request body limits appropriate to
your application. If a page includes account-specific generated content,
configure HTTP and Turbo caching for that page and its responses. The
[playground](playground.md) shows a working stream and a browser-local
action inside a Turbo Frame.

## Expose data only when needed

Register the resource and its fields in application code. Query execution
takes the authenticated `current_ability` and trusted app context.
Record props can use a structured resource reference, which is resolved
again when the renderer handles the request. Test the app with both an
allowed row and a row from a different account before sending real data to
a provider. [Resource queries and permissions](permissions.md).
