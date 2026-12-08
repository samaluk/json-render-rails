# frozen_string_literal: true

require "minitest/autorun"
require "action_controller/railtie"
require "view_component"
require "json_render_rails"

module RendererFixtures
  class TextComponent < ViewComponent::Base
    extend T::Sig

    sig { params(value: String).void }
    def initialize(value:)
      @value = value
    end

    def call
      tag.p(@value, data: {json_render_text: "value"})
    end
  end

  class PanelComponent < ViewComponent::Base
    renders_one :heading
    renders_many :rows

    def call
      tag.section do
        safe_join([heading, tag.main(content), tag.ul(safe_join(rows.map { |row| tag.li(row) }))])
      end
    end
  end

  class HeadingComponent < ViewComponent::Base
    extend T::Sig

    sig { params(label: String).void }
    def initialize(label:)
      @label = label
    end

    def call
      tag.header(safe_join([tag.h2(@label), content]))
    end
  end

  class TypedPanelComponent < ViewComponent::Base
    renders_one :heading, HeadingComponent
    renders_many :subheadings, HeadingComponent

    def call
      tag.section { safe_join([heading, *subheadings]) }
    end
  end

  class HiddenControlComponent < ViewComponent::Base
    def call
      tag.input(type: :checkbox, checked: true, hidden: true, id: "native-input")
    end
  end

  class TableRowComponent < ViewComponent::Base
    def call
      tag.tr(tag.td("Cell"))
    end
  end

  class TableComponent < ViewComponent::Base
    def call
      tag.table(tag.tbody(content))
    end
  end

  class InvalidRootComponent < ViewComponent::Base
    def call
      "Unexpected text".html_safe
    end
  end

  class ReservedMarkerComponent < ViewComponent::Base
    def call
      tag.div(data: {json_render_key: "app-key"})
    end
  end
end

class RendererTest < Minitest::Test
  COMPONENTS = [
    RendererFixtures::TextComponent,
    RendererFixtures::PanelComponent,
    RendererFixtures::TypedPanelComponent,
    RendererFixtures::HiddenControlComponent,
    RendererFixtures::TableRowComponent,
    RendererFixtures::TableComponent,
    RendererFixtures::InvalidRootComponent,
    RendererFixtures::ReservedMarkerComponent
  ].freeze

  def setup
    view_context = ActionController::Base.new.view_context
    @renderer = JsonRenderRails::Renderer.new(view_context: view_context, catalog: JsonRenderRails::Catalog.new(COMPONENTS))
  end

  def test_escapes_props_and_marker_keys
    key = %q{p" onclick="alert(1)}.html_safe
    html = @renderer.render(spec(key, key => text("<script>alert(1)</script>")))

    assert_predicate html, :html_safe?
    assert_includes html, "&lt;script&gt;alert(1)&lt;/script&gt;"
    node = Nokogiri::HTML5.fragment(html).at_css("p")
    assert_equal key, node["data-json-render-key"]
    assert_nil node["onclick"]
    assert_nil node.at_css("script")
  end

  def test_children_and_slots_use_view_component_content
    elems = {
      "panel" => {"type" => "Panel", "children" => ["main"], "slots" => {"heading" => ["heading"], "rows" => %w[first second]}},
      "heading" => text("Title"), "main" => text("Body"), "first" => text("First"), "second" => text("Second")
    }
    html = parse(@renderer.render(spec("panel", elems)))

    assert_equal "Title", html.at_css("section > p").text
    assert_equal "Body", html.at_css("main > p").text
    assert_equal %w[First Second], html.css("li > p").map(&:text)
    assert_equal %w[panel heading main first second], html.css("[data-json-render-key]").map { |node| node["data-json-render-key"] }
  end

  def test_semantic_table_rows_keep_their_native_parent
    html = parse(@renderer.render(spec("table", "table" => {"type" => "Table", "children" => ["row"]}, "row" => {"type" => "TableRow"})))
    assert_equal "Cell", html.at_css("table > tbody > tr[data-json-render-key='row'] > td").text
  end

  def test_typed_slot_entries_supply_keywords_to_singular_and_collection_writers
    elements = {
      "panel" => {"type" => "TypedPanel", "slots" => {"heading" => ["title"], "subheadings" => %w[one two]}},
      "title" => {"type" => "TypedPanel.heading", "props" => {"label" => "<Orders>"}, "children" => ["note"]},
      "one" => {"type" => "TypedPanel.subheadings", "props" => {"label" => "New"}},
      "two" => {"type" => "TypedPanel.subheadings", "props" => {"label" => "Shipped"}},
      "note" => text("Note")
    }
    html = parse(@renderer.render(spec("panel", elements)))

    assert_equal ["<Orders>", "New", "Shipped"], html.css("h2").map(&:text)
    assert_equal "Note", html.at_css("header > p[data-json-render-key='note']").text
    assert_raises(JsonRenderRails::Renderer::InvalidSpec) { @renderer.render(spec("title", elements)) }

    elements["one"]["props"] = {"label" => false}
    assert_raises(JsonRenderRails::Catalog::InvalidProps) { @renderer.render(spec("panel", elements)) }
    partial = parse(@renderer.render(spec("panel", elements), partial: true))
    assert_equal ["<Orders>", "Shipped"], partial.css("h2").map(&:text)
  end

  def test_initial_visibility_distinguishes_component_controlled_hidden
    html = parse(@renderer.render(spec("panel",
      "panel" => {"type" => "Panel", "children" => %w[input text]},
      "input" => {"type" => "HiddenControl"},
      "text" => text("Toggle me").merge("hidden" => true))))
    input = html.at_css("input#native-input")
    paragraph = html.at_css("p")

    assert input.key?("hidden")
    assert input.key?("checked")
    assert input.key?("data-json-render-static-hidden")
    assert paragraph.key?("hidden")
    refute paragraph.key?("data-json-render-static-hidden")
  end

  def test_partial_stream_can_omit_dangling_children_or_required_props
    unresolved = spec("panel",
      "panel" => {"type" => "Panel", "children" => %w[id missing ready]},
      "id" => {"type" => "Text", "props" => {}},
      "ready" => text("Ready"))

    assert_raises(JsonRenderRails::Renderer::InvalidSpec) { @renderer.render(unresolved) }
    html = parse(@renderer.render(unresolved, partial: true))
    assert_equal ["Ready"], html.css("p").map(&:text)
    assert_equal "", @renderer.render({"root" => "later", "elements" => {}}, partial: true)
  end

  def test_rejects_malformed_and_duplicate_subtrees
    plans = [
      spec("self", "self" => {"type" => "Panel", "children" => ["self"]}),
      spec("panel", "panel" => {"type" => "Panel", "children" => %w[same same]}, "same" => text("duplicate")),
      spec("panel", "panel" => {"type" => "Panel", "slots" => {"unknown" => []}}),
      spec("panel", "panel" => {"type" => "Panel", "children" => "single"}),
      spec("panel", "panel" => {"type" => "Panel", "on" => {"press" => {}}}),
      spec("invalid", "invalid" => {"type" => "InvalidRoot"}),
      spec("reserved", "reserved" => {"type" => "ReservedMarker"})
    ]

    plans.each do |plan|
      assert_raises(JsonRenderRails::Renderer::InvalidSpec) { @renderer.render(plan, partial: true) }
    end
  end

  def test_rejects_oversized_graph_or_nested_json
    oversized = (0..JsonRenderRails::Renderer::MAX_ELEMENTS).to_h { |key| [key.to_s, text("x")] }
    deep_json = JsonRenderRails::Renderer::MAX_DEPTH.times.reduce({}) { |value| {"nested" => value} }
    long_value = "x" * JsonRenderRails::Renderer::MAX_STRING_BYTES

    assert_raises(JsonRenderRails::Renderer::InvalidSpec) { @renderer.render(spec("0", oversized)) }
    assert_raises(JsonRenderRails::Renderer::InvalidSpec) { @renderer.render(spec("x", "x" => text(deep_json))) }
    assert_raises(JsonRenderRails::Renderer::InvalidSpec) { @renderer.render(spec("x", "x" => text(long_value))) }
  end

  private

  def spec(root, elements)
    {"root" => root, "elements" => elements}
  end

  def text(value)
    {"type" => "Text", "props" => {"value" => value}}
  end

  def parse(html)
    Nokogiri::HTML5.fragment(html)
  end
end
