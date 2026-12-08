# typed: false

module OrderAccess
  def order_resources
    @order_resources ||= JsonRenderRails::Resources.new do |resources|
      resources.expose(
        :orders, model: Order, fields: %i[id number status created_at total_cents],
        reference_fields: %i[number status created_at total_cents], action: :read,
        scope: ->(relation, context) { relation.where(account_id: context.fetch(:account_id)) }
      )
    end
  end

  def order_catalog
    @order_catalog ||= JsonRenderRails::Catalog.new(
      [OrderDashboardComponent, OrderMetricComponent, OrderCardComponent, OrderDetailsToggleComponent, OrderDetailsComponent],
      overrides: {
        OrderCardComponent => {references: {order: :orders}},
        OrderDetailsComponent => {references: {order: :orders}}
      }
    )
  end
end
