# typed: true
# frozen_string_literal: true

module TypedOrderUI
  extend T::Sig

  sig { params(order: Order).returns(OrderCardComponent) }
  def self.card(order)
    OrderCardComponent.new(order: order)
  end

  sig { returns(OrderListComponent) }
  def self.list
    summary = OrderSummary.new(title: "Open orders", count: 2)
    list = OrderListComponent.new(summary: summary)
    list.with_heading_content(summary.title)
    T.assert_type!(list.with_item(label: "Order 1", quantity: 2), ViewComponent::Slot)
    T.assert_type!(list.items, T::Array[ViewComponent::Slot])
    list
  end
end
