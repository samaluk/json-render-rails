# typed: true
# frozen_string_literal: true

class OrderCardComponent < ViewComponent::Base
  extend T::Sig

  sig { params(order: Order).void }
  def initialize(order:)
    @order = order
  end
end
