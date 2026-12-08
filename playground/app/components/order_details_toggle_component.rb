# typed: true

class OrderDetailsToggleComponent < ViewComponent::Base
  extend T::Sig

  sig { params(label: String, checked: T::Boolean).void }
  def initialize(label:, checked:)
    @label = label
    @checked = checked
  end
end
