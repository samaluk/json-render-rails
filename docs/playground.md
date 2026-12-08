# Playground

The playground runs as a real Rails application. Start it from the project
checkout.

```sh
bin/setup
bin/playground
```

## Render a complete spec

Open <http://127.0.0.1:5300/examples/component>. The example registers one
typed ViewComponent and renders a hand-written flat spec. It works before
Stimulus connects and is a small starting point for an existing Rails
controller and view.

- [ViewComponent](../playground/app/components/example_notice_component.rb)
- [Controller and spec](../playground/app/controllers/docs_examples_controller.rb)
- [ERB view](../playground/app/views/docs_examples/component.html.erb)

## Stream an authorized order report

Open <http://127.0.0.1:5300>. Select a demo identity and ask:

> Show my order counts by status this month, and list my five newest orders.

The page streams the report into a Turbo Frame. The count query groups the
current month's rows by status. The list query sorts the authorized orders
by recency and selects five. Switch to the other identity and ask again to
see results for a different account. Toggle the order details on the rendered
report to exercise local state. The toggle requires no network round trip.

Both modes stream the initial dashboard and its toggle from a small
application-defined spec. Live mode asks the provider to choose queries
and generate the result elements as additional SpecStream patches.

The default replay uses deterministic tool calls and SpecStream patches. It
reads the seeded orders with the same resource registry and per-request
ability used in live mode. The identity switch is designed for the demo.
In an existing app, pass its authenticated actor, ability, and tenant to
the generation and rendering endpoints.

- [Workspace](../playground/app/views/orders/show.html.erb)
- [Resource registration](../playground/app/models/order_access.rb)
- [CanCanCan ability](../playground/app/models/ability.rb)
- [Order card with a record prop](../playground/app/components/order_card_component.rb)

## Configure a live provider

The live path uses a configurable provider and the same authorized Rails
queries. The app sends the exposed catalog and authorized results to that
provider. Use the playground's seeded data when trying a new provider.

Export your key from a local secret store or shell session, then start the
app in live mode. The key variable must already be set in the shell.

```sh
JSON_RENDER_RAILS_PROVIDER=live bin/playground
```

| Environment variable | Live configuration |
| --- | --- |
| `JSON_RENDER_RAILS_API_KEY` | Required provider key |
| `JSON_RENDER_RAILS_MODEL` | Defaults to `gpt-5-mini` |
| `JSON_RENDER_RAILS_BASE_URL` | Defaults to `https://api.openai.com/v1`. For another service, use its HTTPS base URL for OpenAI-compatible Chat Completions with streaming tool calls. |

Use the normal prompt in the UI once the app starts. To return to replay,
start `bin/playground` with the default provider configuration. Set
`JSON_RENDER_RAILS_REPLAY_DELAY` to change the pause in seconds between
replay stages.

- [Shared tool and generation flow](../playground/app/services/order_agent.rb)
- [Replay provider](../playground/app/services/order_agent/replay.rb)
- [OpenAI-compatible live provider](../playground/app/services/order_agent/open_ai.rb)
