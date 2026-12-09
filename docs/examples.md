# Examples

## Explore an order report

“Show my order counts by status this month, and list my five newest orders.”

Stream Atlas, the documentation homepage, follows North Studio's report through six checkpoints. Select a component to see its JSON and its place in the tree. **Patch** shows the operation that reached that checkpoint. **Rails preview** shows the HTML rendered from the spec at that point.

In the interactive report, switch between North Studio and South Studio to compare their orders. Open **Spec** to see the flat spec, or check **Show order details** to change browser-local state. The site build runs the playground's authorized queries for both synthetic accounts and renders each report with its ViewComponents.

In the Rails playground you can run the same report as a stream. Rails renders each growing spec in a Turbo Frame. Use replay for a repeatable result or configure a provider to generate a report from a prompt. [Run the playground](playground.md#stream-an-authorized-order-report).

- [Query and generation flow](../playground/app/services/order_agent.rb)
- [Authorized resource](../playground/app/models/order_access.rb)
- [Dashboard component](../playground/app/components/order_dashboard_component.html.erb)
- [Rendering endpoint](../playground/app/controllers/orders_controller.rb)

## Render a complete spec

A single notice shows the smallest integration. The controller registers the component and passes the spec to an ERB view. Follow the quickstart to use the same three pieces in your app. [Quickstart](getting-started.md#render-a-spec).

- [Notice component](../playground/app/components/example_notice_component.rb)
- [Controller and spec](../playground/app/controllers/docs_examples_controller.rb)
- [ERB view](../playground/app/views/docs_examples/component.html.erb)
