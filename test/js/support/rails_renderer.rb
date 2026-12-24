# frozen_string_literal: true

# Renders one {"spec", "partial"} JSON line at a time so generated browser
# schedules can morph real Rails HTML without booting Rails for every case.
require "json"
require "action_controller/railtie"
require "json_render_rails"

class LifecycleApplication < Rails::Application
  config.eager_load = false
  config.secret_key_base = "json-render-rails-lifecycle"
  config.logger = Logger.new(File::NULL)
end
LifecycleApplication.initialize!

class PanelComponent < ViewComponent::Base
  extend T::Sig

  sig { params(title: String).void }
  def initialize(title:)
    @title = title
  end

  def call
    tag.section { safe_join([tag.h2(@title, data: {json_render_text: "title"}), content]) }
  end
end

class NoteComponent < ViewComponent::Base
  extend T::Sig

  sig { params(text: T.nilable(String)).void }
  def initialize(text: nil)
    @text = text
  end

  def call
    tag.p(@text, data: {json_render_text: "text"})
  end
end

class FieldComponent < ViewComponent::Base
  extend T::Sig

  sig { params(label: String, value: T.nilable(String)).void }
  def initialize(label:, value: nil)
    @label = label
    @value = value
  end

  def call
    tag.label { safe_join([@label, tag.input(type: "text", value: @value)]) }
  end
end

class ToggleComponent < ViewComponent::Base
  extend T::Sig

  sig { params(label: String, checked: T.nilable(T::Boolean)).void }
  def initialize(label:, checked: nil)
    @label = label
    @checked = checked
  end

  def call
    tag.label { safe_join([tag.input(type: "checkbox", checked: @checked), @label]) }
  end
end

class ChoiceComponent < ViewComponent::Base
  extend T::Sig

  sig { params(options: T::Array[String], value: T.nilable(String)).void }
  def initialize(options:, value: nil)
    @options = options
    @value = value
  end

  def call
    tag.select { safe_join(@options.map { |option| tag.option(option, value: option, selected: option == @value) }) }
  end
end

catalog = JsonRenderRails::Catalog.new([PanelComponent, NoteComponent, FieldComponent, ToggleComponent, ChoiceComponent])
renderer = JsonRenderRails::Renderer.new(view_context: ActionController::Base.new.view_context, catalog: catalog)
$stdout.sync = true
$stdin.each_line do |line|
  request = JSON.parse(line)
  html = renderer.render(request.fetch("spec"), partial: request.fetch("partial"))
  puts JSON.generate({html: html.to_s})
rescue JsonRenderRails::Error, JsonRenderRails::Catalog::InvalidProps => error
  puts JSON.generate({error: "#{error.class}: #{error.message}"})
end
