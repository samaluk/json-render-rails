# Sorbet and Tapioca

Use the Sorbet signatures already on your ViewComponents to describe the
arguments a generator can supply. The catalog reads the original constructor
parameters, including which keywords are required. It publishes a JSON Schema
for props and validates values against the same declarations before calling
your component. A typed `T::Struct` becomes a nested object in the schema and
a Ruby object at the constructor.

## Configure a Rails app

Add Sorbet and Tapioca to your development dependencies if your app does not
already use them.

```ruby
group :development do
  gem "sorbet", "0.6.13743", require: false
  gem "tapioca", "0.20.0", require: false
end
```

Run `bundle exec tapioca init` once for a new Sorbet setup. If the app already
has a Tapioca binstub, use it for these commands.

```sh
bundle exec tapioca gem json-render-rails view_component
bundle exec tapioca dsl
bundle exec srb tc
```

Tapioca discovers the `JsonRenderRailsSlots` compiler from the gem as it loads
your Rails application. Commit generated RBIs to your app and refresh them
when you change a slot declaration or its callable signature. To regenerate
slots on one component, run:

```sh
bundle exec tapioca dsl OrderListComponent --only JsonRenderRailsSlots
```

## Register existing component types

The same class works as an ordinary ViewComponent and as a catalog entry.
This example uses a typed summary, a plain content slot, and a typed collection
slot.

```ruby
# typed: true

class OrderSummary < T::Struct
  const :title, String
  const :count, Integer
end

class OrderListComponent < ViewComponent::Base
  extend T::Sig

  class ItemComponent < ViewComponent::Base
    extend T::Sig

    sig { params(label: String, quantity: Integer).void }
    def initialize(label:, quantity: 1)
      @label = label
      @quantity = quantity
    end

    def call
      content_tag(:li, "#{@label} (#{@quantity})")
    end
  end

  renders_one :heading
  renders_many :items, "ItemComponent"

  sig { params(summary: OrderSummary).void }
  def initialize(summary:)
    @summary = summary
  end
end
```

A spec references each slot entry by its element key. Use the type named
by the slot's `entryType` in the catalog contract. Rails passes that entry's
validated props to the slot setter.

```json
{
  "root": "orders",
  "elements": {
    "orders": {
      "type": "OrderList",
      "props": { "summary": { "title": "Open orders", "count": 2 } },
      "slots": { "items": ["one"] }
    },
    "one": {
      "type": "OrderList.items",
      "props": { "label": "Order 1", "quantity": 2 }
    }
  }
}
```

The compiler emits typed `with_item(label:, quantity:)` and `items` methods.
When assigning slots from typed Ruby, Sorbet catches a String used where the
quantity takes an Integer. The generated collection setter `with_items` takes
an array and leaves each element's type open. Use the individual item setter
for static checking of slot arguments.

For a component that deliberately takes an Active Record object, annotate the
Ruby keyword with its record type. Map that keyword to an exposed resource
when building the catalog.

```ruby
# typed: true

class OrderCardComponent < ViewComponent::Base
  extend T::Sig

  sig { params(order: Order).void }
  def initialize(order:)
    @order = order
  end
end

catalog = JsonRenderRails::Catalog.new(
  [OrderListComponent, OrderCardComponent],
  overrides: { OrderCardComponent => { references: { order: :orders } } }
)
```

The generator supplies a reference such as `{"resource":"orders","id":123}`.
The renderer resolves it with the app's current ability and passes the
authorized `Order` to the constructor. For registration and query scope
configuration, see the [permissions guide](permissions.md).

Untyped or unsupported interfaces can declare a JSON-friendly type with a
catalog override or be adapted with a small keyword-based ViewComponent.
For a keyword-based callable slot whose lambda has no discoverable Sorbet
signature, supply the missing types to the catalog.

```ruby
# For a slot declared as renders_one :badge, ->(label:) { ... }
overrides = { OrderListComponent => { slots: { badge: { props: { label: String } } } } }
```

Overrides change the catalog's JSON contract. Add Sorbet signatures to
component and slot constructors for static checks in Ruby. Polymorphic
slots are outside the catalog and compiler support. You can register a
component with a polymorphic `badge` slot by excluding that slot with
`slots: { badge: false }`.

## Verify this example

Run `bin/typing` from the repository to boot the Rails fixture, generate gem
and DSL RBIs and run Sorbet. The check constructs a typed DTO, supplies
typed slot arguments, and resolves an order with CanCanCan. It also checks
that an order from a different account cannot be passed by reference.
Sorbet accepts the valid Ruby calls and rejects all three intentionally
invalid argument types.

[Ruby type-check fixture](../test/typing/check.rb) · [Order list template](../test/typing/app/components/order_list_component.html.erb) · [Order card template](../test/typing/app/components/order_card_component.html.erb)
