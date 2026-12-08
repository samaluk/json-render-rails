# typed: true

class Ability
  include CanCan::Ability
  extend T::Sig

  sig { params(user: User).void }
  def initialize(user)
    can :read, Order, account_id: user.account_id
  end
end
