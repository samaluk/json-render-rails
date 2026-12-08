require_relative "boot"

require "rails"
require "active_record/railtie"
require "action_controller/railtie"
require "action_view/railtie"
require "turbo-rails"
require "view_component"
require "cancan"
require "sorbet-runtime"
require "json_render_rails"
require "stringio"
require_relative "../lib/order_request_limits"

module OrdersPlayground
  class Application < Rails::Application
    config.load_defaults 8.1
    config.secret_key_base = ENV.fetch("SECRET_KEY_BASE") if Rails.env.production?
    config.session_store :cookie_store, key: "_orders_playground"
    config.filter_parameters += %i[prompt spec]
    config.middleware.insert_before 0, OrderRequestLimits
    config.active_record.schema_format = :ruby
  end
end
