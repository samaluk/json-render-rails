# frozen_string_literal: true

require_relative "lib/json_render_rails/version"

Gem::Specification.new do |spec|
  spec.name = "json-render-rails"
  spec.version = JsonRenderRails::VERSION
  spec.authors = ["json-render-rails contributors"]
  spec.summary = "Render json-render specs with Rails, ViewComponent and Stimulus"
  spec.description = "Expose a catalog of typed ViewComponents, query authorized Rails records and render streaming json-render specs."
  spec.homepage = "https://samaluk.github.io/json-render-rails/"
  spec.metadata["source_code_uri"] = "https://github.com/samaluk/json-render-rails"
  spec.license = "Apache-2.0"
  spec.required_ruby_version = ">= 3.3"
  spec.files = Dir[
    "lib/**/*.rb", "rbi/**/*.rbi", "app/helpers/**/*.rb", "app/assets/javascripts/json_render_rails.js",
    "docs/**/*.md", ".agents/skills/json-render-rails/**/*", "licenses/**/*",
    "playground/app/**/*",
    "test/typing/{app,config,sorbet}/**/*", "test/typing/*.rb", "test/typing/*.json", "test/conformance/**/*",
    "README.md", "LICENSE", "NOTICE", "llms.txt"
  ].select { |file| File.file?(file) }
  spec.require_paths = ["lib"]

  spec.add_dependency "rails", "= 8.1.4.1"
  spec.add_dependency "view_component", "= 4.25.0"
  spec.add_dependency "cancancan", "= 3.7.1"
  spec.add_dependency "sorbet-runtime", "= 0.6.13743"
  spec.add_dependency "yard", "~> 0.9.46"
end
