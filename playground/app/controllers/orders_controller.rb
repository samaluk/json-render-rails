class OrdersController < ApplicationController
  include OrderAccess
  wrap_parameters false

  ACCOUNTS = %w[maya theo].freeze

  def show
    response.headers["Cache-Control"] = "no-store"
    @user = current_user
    @other_user = User.find_by!(handle: (ACCOUNTS - [@user.handle]).first)
    @provider_mode = ENV.fetch("JSON_RENDER_RAILS_PROVIDER", "replay")
  end

  def switch_account
    handle = params[:handle]
    return head :bad_request unless ACCOUNTS.include?(handle)

    session[:demo_user_id] = User.find_by!(handle: handle).id
    redirect_to root_path, status: :see_other
  end

  def render_spec
    return head :unsupported_media_type unless request.media_type == "application/json"

    body = request.request_parameters
    spec = body["spec"]
    partial = body.fetch("partial", false)
    return head :bad_request unless (body.keys - %w[spec partial]).empty? &&
      spec.is_a?(Hash) && [true, false].include?(partial)

    response.headers["Cache-Control"] = "no-store"
    html = helpers.json_render(spec, catalog: order_catalog, resources: order_resources,
      ability: current_ability, context: order_context, partial: partial)
    render html: html, layout: false
  rescue JsonRenderRails::Error, JsonRenderRails::Catalog::InvalidProps
    head :unprocessable_entity
  end
end
