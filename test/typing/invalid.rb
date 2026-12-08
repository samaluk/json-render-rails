# typed: true
# frozen_string_literal: true

summary = OrderSummary.new(title: "Open orders", count: "two")
OrderListComponent.new(summary: summary).with_item(label: 123)
OrderCardComponent.new(order: "orders/123")
