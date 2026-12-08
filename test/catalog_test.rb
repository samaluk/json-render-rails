# frozen_string_literal: true

require "minitest/autorun"
require "active_support/core_ext/string/output_safety"
require "json_render_rails/catalog"

class CatalogTest < Minitest::Test
  Catalog = JsonRenderRails::Catalog

  class Color < T::Enum
    enums do
      Red = new("red")
      Blue = new("blue")
    end
  end

  class Metric < T::Struct
    const :label, String
    const :count, Integer
    const :precision, Float, default: 0.0
    const :unit, T.nilable(String)
    const :tags, T::Array[String], factory: -> { [] }
  end

  class PanelComponent < ViewComponent::Base
    extend T::Sig

    class BadgeComponent < ViewComponent::Base
      extend T::Sig

      # @param color [Color] The badge color.
      sig { params(color: Color).void }
      def initialize(color:)
        @color = color
      end
    end

    renders_one :heading
    renders_many :badges, "BadgeComponent"

    renders_one :caption, ->(label:, emphasis: false) { emphasis ? label.upcase : label }

    # @param [String] title Short panel title.
    #   Shown above the metrics.
    # @param reading [String] Source of the reading.
    # @param internal [String] Never exposed.
    sig do
      params(
        title: String,
        metric: Metric,
        reading: T.any(Integer, String),
        payloads: T::Array[T::Hash[String, T.nilable(Integer)]],
        featured: T::Boolean
      ).void
    end
    # @param reading [Integer, String] Latest reading.
    def initialize(title:, metric:, reading:, payloads: [], featured: false)
      @title = title
      @metric = metric
      @reading = reading
      @payloads = payloads
      @featured = featured
    end

    attr_reader :title, :metric, :reading, :payloads, :featured
  end

  class UnsignedComponent < ViewComponent::Base
    attr_reader :label, :options

    def initialize(label:, debug: false, **options)
      @label = label
      @options = options
    end
  end

  Order = Data.define(:id)

  class OrderComponent < ViewComponent::Base
    extend T::Sig

    sig { params(order: T.nilable(Order)).void }
    def initialize(order:)
      @order = order
    end

    attr_reader :order
  end

  def test_contract_reflects_original_sorbet_signatures_dto_defaults_and_slot_targets
    catalog = panel_catalog
    contract = catalog.contract.fetch("components").fetch("Panel")
    props = contract.fetch("props")
    assert_equal %w[title metric reading], props.fetch("required")
    assert_equal %w[label count], props.dig("properties", "metric", "required")
    assert_equal "boolean", props.dig("properties", "featured", "type")
    assert_equal %w[integer string], props.dig("properties", "reading", "anyOf").map { |type| type["type"] }.sort
    assert_equal %w[red blue], contract.dig("slots", "badges", "props", "properties", "color", "enum")
    assert_equal %w[label], contract.dig("slots", "caption", "props", "required")
    assert_equal({setter: :with_badge, collection: true, entry_type: "Panel.badges"}, catalog.slots("Panel").fetch("badges"))
    assert_equal "Panel.caption", contract.dig("slots", "caption", "entryType")
    assert_equal({"component" => "Panel", "slot" => "caption"}, catalog.contract.dig("components", "Panel.caption", "slot_entry"))
    assert_raises(Catalog::UnknownComponent) { catalog.build("Panel.caption", {"label" => "outside slot"}) }
    assert_equal({color: Color::Red}, catalog.slot_kwargs("Panel", "badges", {"color" => "red"}))
    assert_equal({label: "text", emphasis: true}, catalog.slot_kwargs("Panel", "caption", {"label" => "text", "emphasis" => true}))

    props.dig("properties", "title")["type"] = "changed"
    assert_equal "string", catalog.contract.dig("components", "Panel", "props", "properties", "title", "type")
  end

  def test_constructor_docs_describe_only_registered_props_and_slot_keywords
    catalog = panel_catalog
    components = catalog.contract.fetch("components")
    props = components.dig("Panel", "props", "properties")
    assert_equal "Short panel title. Shown above the metrics.", props.dig("title", "description")
    assert_equal "Latest reading.", props.dig("reading", "description")
    refute props.key?("internal")
    refute props.fetch("metric").key?("description")
    assert_equal "The badge color.", components.dig("Panel", "slots", "badges", "props", "properties", "color", "description")
    assert_equal "The badge color.", components.dig("Panel.badges", "props", "properties", "color", "description")
  end

  def test_build_converts_dto_and_strips_html_safe_marker
    catalog = panel_catalog
    component = catalog.build("Panel", {
      "title" => "<script>alert(1)</script>".html_safe,
      "metric" => {"label" => "Acres", "count" => 3, "precision" => 2},
      "reading" => "steady",
      "payloads" => [{"first" => 1, "second" => nil}]
    })

    assert_instance_of String, component.title
    refute component.title.html_safe?
    assert_instance_of Metric, component.metric
    assert_equal 3, component.metric.count
    assert_instance_of Float, component.metric.precision
    assert_nil component.metric.unit
    assert_empty component.metric.tags
    assert_equal [{"first" => 1, "second" => nil}], component.payloads
    assert_equal false, component.featured
  end

  def test_rejects_unknown_wrong_and_nested_values_before_build
    catalog = panel_catalog
    valid = {"title" => "Data", "metric" => {"label" => "Acres", "count" => 3}, "reading" => 1}
    assert_raises(Catalog::UnknownComponent) { catalog.build("Object", valid) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Panel", valid.merge("admin" => true)) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Panel", valid.merge("featured" => "false")) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Panel", valid.merge("reading" => Float::INFINITY)) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Panel", valid.merge("reading" => 1.1)) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Panel", valid.merge("metric" => {"label" => "Acres", "count" => "3"})) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Panel", valid.merge("payloads" => [{"first" => {}}])) }
    assert_raises(Catalog::InvalidProps) { catalog.slot_kwargs("Panel", "badges", {}) }
  end

  def test_unsigned_keywords_and_keyrest_take_explicit_overrides
    assert_raises(Catalog::InvalidDefinition) { Catalog.new([UnsignedComponent]) }

    catalog = Catalog.new([UnsignedComponent], overrides: {
      UnsignedComponent => {name: "Plain", props: {label: String, debug: false, emphasis: T::Boolean}}
    })
    component = catalog.build("Plain", {"label" => "one", "emphasis" => true})
    assert_equal "one", component.label
    assert_equal({emphasis: true}, component.options)
    assert_raises(Catalog::InvalidProps) { catalog.build("Plain", {"label" => "one", "debug" => true}) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Plain", {"label" => "one", "unlisted" => true}) }
  end

  def test_reference_only_accepts_declared_resource_and_passes_trusted_context
    catalog = Catalog.new([OrderComponent], overrides: {OrderComponent => {references: {order: :orders}}})
    resources = Object.new
    ability = Object.new
    context = Object.new
    lookups = []
    resources.define_singleton_method(:resolve) do |resource, id, ability:, context:|
      lookups << [resource, id, ability, context]
      Order.new(id)
    end
    ref = {"resource" => "orders", "id" => 3}
    assert_equal Order.new(3), catalog.build("Order", {"order" => ref}, resources:, ability:, context:).order
    assert_nil catalog.build("Order", {"order" => nil}).order
    assert_raises(Catalog::InvalidProps) { catalog.build("Order", {"order" => ref}, resources:) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Order", {"order" => ref.merge("resource" => "users")}, resources:, ability:) }
    assert_raises(Catalog::InvalidProps) { catalog.build("Order", {"order" => Order.new(3)}, resources:, ability:) }
    assert_equal [["orders", 3, ability, context]], lookups
  end

  private

  def panel_catalog
    Catalog.new([PanelComponent], overrides: {
      PanelComponent => {slots: {caption: {props: {label: String, emphasis: T::Boolean}}}}
    })
  end
end
