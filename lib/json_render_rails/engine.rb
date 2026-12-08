# frozen_string_literal: true

require "rails/engine"
require_relative "../../app/helpers/json_render_rails/render_helper"

module JsonRenderRails
  class Engine < ::Rails::Engine
    initializer "json_render_rails.helpers" do
      ActiveSupport.on_load(:action_controller_base) do
        helper JsonRenderRails::RenderHelper
      end
    end
  end
end
