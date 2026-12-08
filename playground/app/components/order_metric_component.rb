# typed: true

class OrderMetricComponent < ViewComponent::Base
  extend T::Sig

  sig { params(metric: OrderMetric).void }
  def initialize(metric:)
    @metric = metric
  end
end
