# frozen_string_literal: true

require "json"
require "action_controller/railtie"
require "json_render_rails"

class ConformanceApplication < Rails::Application
  config.eager_load = false
  config.secret_key_base = "json-render-rails-conformance"
  config.logger = Logger.new(File::NULL)
end
ConformanceApplication.initialize!

class ConformanceTextComponent < ViewComponent::Base
  extend T::Sig

  sig { params(text: String).void }
  def initialize(text:)
    @text = text
  end

  def call
    tag.span(@text, data: { testid: "text", json_render_text: "text" })
  end
end

class ConformanceStackComponent < ViewComponent::Base
  def call
    tag.div(content, data: { testid: "stack" })
  end
end

class ConformanceLayoutComponent < ViewComponent::Base
  renders_one :header
  renders_one :footer

  def call
    tag.section do
      safe_join([
        tag.header(header, data: { testid: "header-slot" }),
        tag.main(content, data: { testid: "default-slot" }),
        tag.footer(footer, data: { testid: "footer-slot" })
      ])
    end
  end
end

class ConformanceMetricComponent < ViewComponent::Base
  extend T::Sig

  sig { params(revision: Integer).void }
  def initialize(revision:)
    @revision = revision
  end

  def call
    tag.span(@revision.to_s, data: { testid: "metric" })
  end
end

class ConformanceInputFieldComponent < ViewComponent::Base
  extend T::Sig

  sig { params(value: String).void }
  def initialize(value:)
    @value = value
  end

  def call
    tag.input(type: "text", value: @value, data: { testid: "input" })
  end
end

class ConformanceButtonComponent < ViewComponent::Base
  extend T::Sig

  sig { params(label: String).void }
  def initialize(label:)
    @label = label
  end

  def call
    tag.button(@label, type: "button", data: { testid: "button" })
  end
end

class ConformanceGroupComponent < ConformanceStackComponent; end

catalog = JsonRenderRails::Catalog.new(
  [
    ConformanceTextComponent,
    ConformanceStackComponent,
    ConformanceGroupComponent,
    ConformanceLayoutComponent,
    ConformanceMetricComponent,
    ConformanceInputFieldComponent,
    ConformanceButtonComponent
  ],
  overrides: {
    ConformanceTextComponent => {name: "Text"},
    ConformanceStackComponent => {name: "Stack"},
    ConformanceGroupComponent => {name: "Group"},
    ConformanceLayoutComponent => {name: "Layout"},
    ConformanceInputFieldComponent => {name: "InputField"},
    ConformanceMetricComponent => {name: "Metric"},
    ConformanceButtonComponent => {name: "Button"}
  }
)
$stdout.sync = true
$stdin.each_line do |line|
  view = ActionController::Base.new.view_context
  renderer = JsonRenderRails::Renderer.new(view_context: view, catalog: catalog)
  puts JSON.generate(JSON.parse(line).map { |spec| renderer.render(spec).to_s })
end
