# frozen_string_literal: true

require "active_support/core_ext/string/output_safety"
require "active_support/core_ext/object/blank"
require "json_render_rails/error"
require "json_render_rails/catalog"

module JsonRenderRails
  # Renders the flat tree after json-render core has resolved its directives.
  class Renderer
    class InvalidSpec < JsonRenderRails::Error; end

    MAX_ELEMENTS = 500
    MAX_DEPTH = 32
    MAX_JSON_NODES = 15_000
    MAX_STRING_BYTES = 500_000
    MAX_KEY_BYTES = 512

    SPEC_KEYS = %w[root elements].freeze
    ELEMENT_KEYS = %w[type props children slots hidden].freeze
    ATTRIBUTE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/
    ROOT_TAG = /\A\s*(?:<!--(?:(?!-->).)*-->\s*)*<(?<tag>[a-zA-Z][\w:-]*)(?<attributes>(?:\s+#{ATTRIBUTE})*)\s*\/?>/m
    MARKER_ATTRIBUTES = %w[data-json-render-key data-json-render-static-hidden].freeze
    EMPTY = "".html_safe.freeze

    def initialize(view_context:, catalog:, resources: nil, ability: nil, context: nil)
      @view_context = view_context
      @catalog = catalog
      @access = {resources: resources, ability: ability, context: context}.freeze
    end

    # Partial trees can have dangling children and props that haven't arrived yet.
    # Structural errors are rejected even while a stream is in flight.
    def render(spec, partial: false)
      validate_json(spec)
      raise InvalidSpec, "Expected a resolved spec object" unless object_with_keys?(spec, SPEC_KEYS)

      root = spec["root"]
      elements = spec.fetch("elements", partial ? {} : nil)
      raise InvalidSpec, "Expected an elements object" unless elements.is_a?(Hash)
      raise InvalidSpec, "Too many elements" if elements.size > MAX_ELEMENTS

      elements.each { |key, element| validate_element(key, element, partial) }
      return EMPTY if partial && root.nil?
      raise InvalidSpec, "Expected a root element key" unless element_key?(root)

      seen = {}
      validate_tree(root, elements, partial, seen, 0)
      access = with_preloaded_references(elements, seen.keys)
      render_element(root, elements, partial, access)
    end

    private

    def validate_json(spec)
      stack = [[spec, 0]]
      nodes = 0
      string_bytes = 0
      until stack.empty?
        value, depth = stack.pop
        nodes += 1
        if nodes > MAX_JSON_NODES || depth > MAX_DEPTH || string_bytes > MAX_STRING_BYTES
          raise InvalidSpec, "Spec exceeds the JSON size limit"
        end

        case value
        when Hash
          raise InvalidSpec, "Too many JSON values" if nodes + stack.size + value.size > MAX_JSON_NODES

          value.each do |key, prop|
            raise InvalidSpec, "Expected JSON object keys" unless key.is_a?(String) && key.valid_encoding?

            string_bytes += key.bytesize
            stack << [prop, depth + 1]
          end
        when Array
          raise InvalidSpec, "Too many JSON values" if nodes + stack.size + value.size > MAX_JSON_NODES

          value.each { |item| stack << [item, depth + 1] }
        when String
          raise InvalidSpec, "Invalid JSON string" unless value.valid_encoding?

          string_bytes += value.bytesize
        when Float
          raise InvalidSpec, "Invalid JSON number" unless value.finite?
        when Integer, TrueClass, FalseClass, NilClass
          # JSON scalars
        else
          raise InvalidSpec, "Expected JSON values"
        end
      end
      raise InvalidSpec, "Spec exceeds the JSON size limit" if string_bytes > MAX_STRING_BYTES
    end

    def element_key?(key)
      key.is_a?(String) && !key.empty? && key.bytesize <= MAX_KEY_BYTES && !key.match?(/[[:cntrl:]]/)
    end

    def object_with_keys?(value, keys)
      value.is_a?(Hash) && (value.keys - keys).empty?
    end

    def child_keys?(value)
      value.is_a?(Array) && value.size <= MAX_ELEMENTS && value.all? { |key| element_key?(key) }
    end

    def validate_element(key, element, partial)
      unless element_key?(key) && object_with_keys?(element, ELEMENT_KEYS)
        raise InvalidSpec, "Expected a resolved element object"
      end
      if (!partial || element.key?("type")) && !element_key?(element["type"])
        raise InvalidSpec, "Expected a component type"
      end
      if element.key?("props") && !element["props"].is_a?(Hash)
        raise InvalidSpec, "Expected a props object"
      end
      if element.key?("children") && !child_keys?(element["children"])
        raise InvalidSpec, "Expected an array of child keys"
      end
      if element.key?("slots")
        slots = element["slots"]
        unless slots.is_a?(Hash) && slots.all? { |name, keys| element_key?(name) && child_keys?(keys) }
          raise InvalidSpec, "Expected an object of named child arrays"
        end
      end
      if element.key?("hidden") && ![true, false].include?(element["hidden"])
        raise InvalidSpec, "Expected a boolean hidden flag"
      end
    end

    def validate_tree(key, elements, partial, seen, depth, slot_entry_type: nil)
      raise InvalidSpec, "Tree exceeds the nesting limit" if depth > MAX_DEPTH
      raise InvalidSpec, "An element key appeared more than once in the tree" if seen[key]

      element = elements[key]
      return if partial && !element
      raise InvalidSpec, "Missing referenced element" unless element

      type = element["type"]
      if type&.include?(".") && type != slot_entry_type
        raise InvalidSpec, "A typed slot entry must appear in its owning named slot"
      end

      seen[key] = true
      element.fetch("children", []).each { |child| validate_tree(child, elements, partial, seen, depth + 1) }
      element.fetch("slots", {}).each do |name, keys|
        keys.each do |child|
          validate_tree(child, elements, partial, seen, depth + 1, slot_entry_type: "#{type}.#{name}")
        end
      end
    end

    def with_preloaded_references(elements, keys)
      resources = @access[:resources]
      ability = @access[:ability]
      return @access unless resources&.respond_to?(:resolve_many) && ability

      requests = @catalog.referenced_records(elements, keys)
      return @access if requests.empty?

      preloaded = {}
      requests.each do |name, ids|
        preloaded[name] = resources.resolve_many(name, ids, ability: ability, context: @access[:context])
      rescue Resources::Error
        preloaded[name] = {}
      end
      @access.merge(preloaded: preloaded).freeze
    end

    def build_component(element, partial, access)
      return if partial && !element["type"]

      @catalog.build(element["type"], element.fetch("props", {}), **access)
    rescue Catalog::InvalidProps
      raise unless partial
    end

    def render_element(key, elements, partial, access)
      element = elements[key]
      return EMPTY unless element

      component = build_component(element, partial, access)
      return EMPTY unless component

      children = element.fetch("children", [])
      slots = slot_contents(element, elements, partial, access)
      html = if children.empty? && slots.empty?
        component.render_in(@view_context)
      else
        component.render_in(@view_context) do
          slots.each do |setter, kwargs, slot_children|
            if slot_children.empty?
              component.public_send(setter, **kwargs)
            else
              component.public_send(setter, **kwargs) { render_children(slot_children, elements, partial, access) }
            end
          end
          render_children(children, elements, partial, access)
        end
      end
      mark_root(html, key, hidden: element["hidden"])
    end

    def slot_contents(element, elements, partial, access)
      type = element["type"]
      supplied = element.fetch("slots", {})
      return [] if supplied.empty?

      declared = @catalog.slots(type)
      supplied.flat_map do |name, keys|
        slot = declared[name]
        raise InvalidSpec, "Unknown named slot" unless slot
        keys = keys.select { |key| elements.key?(key) } if partial
        next [] if keys.empty?

        groups = slot.fetch(:collection) ? keys.map { |key| [key] } : [keys]
        groups.filter_map do |group|
          slot_entry(type, name, slot, group, elements, partial, access)
        end
      end
    end

    def slot_entry(type, name, slot, keys, elements, partial, access)
      entry_type = slot[:entry_type]
      virtual = entry_type && keys.find { |key| elements.fetch(key)["type"] == entry_type }
      unless virtual
        kwargs = @catalog.slot_kwargs(type, name, {}, **access)
        return [slot.fetch(:setter), kwargs, keys]
      end

      raise InvalidSpec, "A typed slot entry must be the sole child of its setter call" if keys.length > 1

      entry = elements.fetch(virtual)
      if !entry.fetch("slots", {}).empty? || entry["hidden"]
        raise InvalidSpec, "A typed slot entry accepts props and default children"
      end
      kwargs = @catalog.slot_kwargs(type, name, entry.fetch("props", {}), **access)
      [slot.fetch(:setter), kwargs, entry.fetch("children", [])]
    rescue Catalog::InvalidProps
      raise unless partial
    end

    def render_children(keys, elements, partial, access)
      @view_context.safe_join(keys.map { |key| render_element(key, elements, partial, access) })
    end

    def mark_root(html, key, hidden:)
      return EMPTY if html.blank?

      root = ROOT_TAG.match(html)
      raise InvalidSpec, "Expected a ViewComponent HTML root element" unless root

      attributes = root[:attributes].scan(ATTRIBUTE).flatten.map(&:downcase)
      unless (attributes & MARKER_ATTRIBUTES).empty?
        raise InvalidSpec, "ViewComponent root uses a reserved attribute"
      end

      marker = %( data-json-render-key="#{ERB::Util.html_escape(String.new(key))}")
      if attributes.include?("hidden")
        marker << ' data-json-render-static-hidden=""'
      elsif hidden
        marker << ' hidden=""'
      end

      # Insert after the tag name and preserve the component's HTML and
      # existing attributes as rendered, including context-sensitive table tags.
      offset = root.end(:tag)
      source = String.new(html)
      (source[0...offset] + marker + source[offset..]).html_safe
    end
  end
end
