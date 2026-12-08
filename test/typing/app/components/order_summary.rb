# typed: true
# frozen_string_literal: true

class OrderSummary < T::Struct
  const :title, String
  const :count, Integer
end
