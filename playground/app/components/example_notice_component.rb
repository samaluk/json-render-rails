# frozen_string_literal: true

class ExampleNoticeComponent < ViewComponent::Base
  extend T::Sig

  # @param message The notice shown to the customer.
  sig { params(message: String).void }
  def initialize(message:)
    @message = message
  end

  def call
    tag.p(@message)
  end
end
