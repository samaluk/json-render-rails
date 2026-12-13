# Stream generated UI

Send SpecStream patches from your generator to a Stimulus controller. As
valid elements arrive, Stimulus requests rendered HTML from Rails and
updates the existing page. Use the same component catalog in the generation
and render routes. [Quickstart](getting-started.md).

## Register the Stimulus adapter

Reuse your app's existing Stimulus application. With jsbundling-rails,
install the [matching npm release](getting-started.md#install-a-release).
For a source installation, use the archive built from the gem's checkout.
Adjust the relative checkout path to match your project layout.

```sh
version=$(ruby -r ../json-render-rails/lib/json_render_rails/version -e 'print JsonRenderRails::VERSION')
archive="samaluk-json-render-rails-stimulus-$version.tgz"
mkdir -p vendor/packages
cp "../json-render-rails/pkg/$archive" vendor/packages/
npm install "./vendor/packages/$archive"
```

With Propshaft and importmap-rails, pin the built asset from the gem in
`config/importmap.rb`. Keep the app's existing `@hotwired/stimulus` pin
and `javascript_importmap_tags`.

```ruby
pin "@samaluk/json-render-rails-stimulus", to: "json_render_rails.js"
```

In either setup, add the following to
`app/javascript/controllers/index.js`. Use the `application` already
imported by that file. The default jsbundling layout imports
`./application` and the default Importmap layout imports
`controllers/application`.

```js
import { registerJsonRender } from "@samaluk/json-render-rails-stimulus"

registerJsonRender(application)
```

## Add generation and rendering routes

Stimulus consumes SpecStream and updates the DOM using HTML from Rails.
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

## Connect a Turbo Frame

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
