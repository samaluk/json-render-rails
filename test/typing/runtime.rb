# frozen_string_literal: true

require_relative "config/environment"

ActiveRecord::Schema.verbose = false
ActiveRecord::Schema.define do
  create_table(:orders) { |table| table.integer :account_id, null: false }
end

allowed = Order.create!(account_id: 1)
denied = Order.create!(account_id: 2)

ability = Object.new.extend(CanCan::Ability)
ability.can(:read, Order, account_id: 1)

resources = JsonRenderRails::Resources.new do |registry|
  registry.expose(:orders, model: Order, fields: [:id])
end
catalog = JsonRenderRails::Catalog.new(
  [OrderListComponent, OrderCardComponent],
  overrides: { OrderCardComponent => { references: { order: :orders } } }
)

list = catalog.build("OrderList", { "summary" => { "title" => "Open orders", "count" => 2 } })
raise "Expected a typed OrderSummary" unless list.instance_variable_get(:@summary).is_a?(OrderSummary)

slot_props = catalog.slot_kwargs("OrderList", "items", { "label" => "Order 1", "quantity" => 2 })
raise "Expected a ViewComponent slot" unless list.with_item(**slot_props).is_a?(ViewComponent::Slot)

card = catalog.build("OrderCard", { "order" => { "resource" => "orders", "id" => allowed.id } }, resources:, ability:)
raise "Expected the authorized Order" unless card.instance_variable_get(:@order) == allowed

begin
  catalog.build("OrderCard", { "order" => { "resource" => "orders", "id" => denied.id } }, resources:, ability:)
  raise "Catalog accepted a reference from a different account"
rescue JsonRenderRails::Catalog::InvalidProps
end

puts "Catalog passed a typed DTO, slot arguments, and an authorized record to the components."

renderer = JsonRenderRails::Renderer.new(view_context: ActionController::Base.new.view_context, catalog:)
spec = JSON.parse(File.read(File.join(__dir__, "order_list_spec.json")))
html = renderer.render(spec)
raise "Expected the typed slot to render" unless html.include?("<li>Order 1 (2)</li>")

puts "Rails rendered the named slot from a flat spec."
