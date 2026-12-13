# frozen_string_literal: true

require "rails"
require "action_controller/railtie"
require "view_component"
require "sorbet-runtime"
require "propshaft"
require "importmap-rails"
require "stimulus-rails"
require "json_render_rails"
require "json"
require "nokogiri"
require "pathname"
require "rack/mock"

class MessageComponent < ViewComponent::Base
  extend T::Sig

  # @param text The notice shown to the customer.
  sig { params(text: String).void }
  def initialize(text:)
    @text = text
  end

  def call
    tag.p(@text, class: "consumer-message")
  end
end

class MessagesController < ActionController::Base
  def show
    catalog = JsonRenderRails::Catalog.new([MessageComponent])
    spec = {
      "root" => "message",
      "elements" => {
        "message" => { "type" => "Message", "props" => { "text" => "<script>untrusted()</script>" } }
      }
    }
    render inline: <<~ERB, locals: { spec:, catalog: }
      <%= javascript_importmap_tags %>
      <%= json_render(spec, catalog: catalog) %>
    ERB
  end
end

class ConsumerApplication < Rails::Application
  config.load_defaults "8.1"
  config.root = File.expand_path(__dir__)
  config.eager_load = false
  config.secret_key_base = "local-packaged-consumer"
  config.action_dispatch.show_exceptions = :none
  config.hosts.clear
end

Rails.application.initialize!
Rails.application.routes.draw { get "/message", to: "messages#show" }

gem_path = File.realpath(Gem.loaded_specs.fetch("json-render-rails").full_gem_path)
install_directory = File.realpath(ENV.fetch("JSON_RENDER_RAILS_GEM_DIRECTORY"))
raise "Rails loaded a different gem: #{gem_path}" unless gem_path.start_with?("#{install_directory}/")

# Exercise the installed Ruby-to-JavaScript contract across both package formats.
contract = JsonRenderRails::Catalog.new([MessageComponent]).contract
File.write(File.join(install_directory, "consumer-catalog.json"), JSON.generate(contract))

package = Pathname(gem_path)
docs = %w[README.md llms.txt .agents/skills/json-render-rails/SKILL.md]
asset = "app/assets/javascripts/json_render_rails.js"
(docs + [asset]).each do |path|
  raise "Installed gem is missing #{path}" unless package.join(path).file?
end

docs.map { |path| package.join(path) }.concat(package.glob("docs/**/*.md")).each do |document|
  document.readlines.each do |line|
    line.scan(/\]\(([^\s)]+)\)/).flatten.each do |link|
      path = link.split("#", 2).first
      next if path.nil? || path.empty? || path.match?(%r{\A(?:[a-z][a-z\d+.-]*:|/)}i)

      target = document.dirname.join(path).cleanpath
      unless target.to_s.start_with?("#{package}/") && target.exist?
        raise "#{document.relative_path_from(package)} links to a file missing from the gem: #{link}"
      end
    end
  end
end

client = Rack::MockRequest.new(Rails.application)
response = client.get("/message")
raise "Unexpected response: #{response.status} #{response.body}" unless response.status == 200

fragment = Nokogiri::HTML.fragment(response.body)
message = fragment.at_css(".consumer-message")
raise "Missing ViewComponent output: #{response.body}" unless message&.text == "<script>untrusted()</script>"
raise "Missing renderer element key: #{response.body}" unless fragment.at_css('[data-json-render-key="message"]')
raise "Component rendered unescaped HTML: #{response.body}" if fragment.xpath(".//script").any? { |tag| tag.text == "untrusted()" }

import_map = fragment.at_css('script[type="importmap"]')
raise "Rails did not render an import map" unless import_map

imports = JSON.parse(import_map.text).fetch("imports")
application = client.get(imports.fetch("application"))
adapter_path = imports.fetch("@samaluk/json-render-rails-stimulus")
raise "Expected a fingerprinted adapter path: #{adapter_path}" unless adapter_path.match?(%r{\A/assets/json_render_rails-[0-9a-f]+\.js\z})

adapter = client.get(adapter_path)
stimulus = client.get(imports.fetch("@hotwired/stimulus"))
[application, adapter, stimulus].each do |asset_response|
  unless asset_response.status == 200 && asset_response.content_type&.include?("javascript")
    raise "Propshaft did not serve a JavaScript module: #{asset_response.status}"
  end
end
raise "Propshaft served a different application" unless application.body.b == File.binread(File.join(__dir__, "app/javascript/application.js"))
raise "Propshaft served a different adapter" unless adapter.body.b == package.join(asset).binread

puts "Rails #{Rails.version} rendered an escaped ViewComponent from #{gem_path}."
puts "Importmap resolved the packaged adapter and Stimulus modules through Propshaft."
