# frozen_string_literal: true

require "rails"
require "active_record/railtie"
require "action_controller/railtie"
require "view_component"
require "json_render_rails"

module TypingExample
  class Application < Rails::Application
    config.load_defaults 8.1
    config.eager_load = false
    config.secret_key_base = "test-only"
    config.logger = Logger.new(File::NULL)
  end
end
