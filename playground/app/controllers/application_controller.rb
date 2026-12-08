class ApplicationController < ActionController::Base
  private

  def current_user
    @current_user ||= begin
      selected_id = session[:demo_user_id]
      selected = User.find_by(id: selected_id) if selected_id
      selected || User.find_by!(handle: "maya")
    end
  end

  def order_context
    @order_context ||= {user_id: current_user.id, account_id: current_user.account_id}.freeze
  end

  def current_ability
    @current_ability ||= Ability.new(current_user)
  end
end
