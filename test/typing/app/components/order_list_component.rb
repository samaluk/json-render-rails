# typed: true
# frozen_string_literal: true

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
