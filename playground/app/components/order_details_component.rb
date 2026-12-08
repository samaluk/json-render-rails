# typed: true

class OrderDetailsComponent < ViewComponent::Base
  extend T::Sig

  sig { params(order: Order).void }
  def initialize(order:)
    @order = order
  end
end
