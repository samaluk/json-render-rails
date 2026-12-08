# typed: true

class Account < ApplicationRecord
  has_many :users
  has_many :orders
end
