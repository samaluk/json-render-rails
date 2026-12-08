# typed: true

class OrderDashboardComponent < ViewComponent::Base
  extend T::Sig

  renders_one :controls
  renders_many :metrics

  sig { params(title: String).void }
  def initialize(title:)
    @title = title
  end
end
