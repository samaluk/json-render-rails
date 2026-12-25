# frozen_string_literal: true

require "view_component"
require "active_support/core_ext/object/deep_dup"
require_relative "reflection"
require_relative "parameter_documentation"

module JsonRenderRails
  # The same metadata describes the generator-facing contract and validates Ruby inputs.
  class Catalog
    class InvalidDefinition < ArgumentError; end
    class InvalidProps < ArgumentError; end
    class UnknownComponent < InvalidProps; end

    require_relative "catalog_types"

    Entry = Data.define(:component, :constructor, :props, :slots, :description, :references)
    Slot = Data.define(:setter, :collection, :callable, :props, :references)
    EMPTY_REFERENCES = {}.freeze
    private_constant :EMPTY_REFERENCES

    def initialize(components, overrides: {})
      unless components.is_a?(Array) && overrides.is_a?(Hash) && (overrides.keys - components).empty?
        raise InvalidDefinition, "provide a component list and overrides keyed by registered component class"
      end

      @entries = {}
      components.each do |component|
        unless component.is_a?(Class) && component < ViewComponent::Base && component.name
          raise InvalidDefinition, "register named ViewComponent classes"
        end

        options = overrides.fetch(component, {})
        check_options(options, %i[name description props references slots], component.name)
        name = options.fetch(:name) { component.name.split("::").last.delete_suffix("Component") }
        unless name.is_a?(String) && name.match?(/\A[A-Za-z][A-Za-z0-9_-]{0,63}\z/)
          raise InvalidDefinition, "invalid component name for #{component.name}"
        end
        raise InvalidDefinition, "duplicate component name #{name}" if @entries.key?(name)

        description = options[:description]
        if !description.nil? && !description.is_a?(String)
          raise InvalidDefinition, "#{name} description must be a string"
        end

        constructor = Reflection.constructor(component)
        props, references = keyword_props(constructor, options, name)
        slots = reflect_slots(component, options.fetch(:slots, {}))
        @entries[name] = Entry.new(component:, constructor:, props:, slots:, description: description&.dup&.freeze, references:)
      end
      @entries.freeze
    end

    def contract
      documentation = ParameterDocumentation.new
      components = {}
      @entries.each do |name, entry|
        spec = {
          "props" => documentation.schema_for(entry.props, entry.constructor),
          "slots" => {}
        }
        spec["description"] = String.new(entry.description) if entry.description
        components[name] = spec

        entry.slots.each do |slot_name, slot|
          slot_props = documentation.schema_for(slot.props, slot.callable)
          slot_spec = {"collection" => slot.collection, "props" => slot_props}
          spec.fetch("slots")[slot_name] = slot_spec
          next unless (type = slot_entry_type(name, slot_name, slot))

          slot_spec["entryType"] = type
          components[type] = {
            "props" => slot_props.deep_dup,
            "slots" => {},
            "slot_entry" => {"component" => name, "slot" => slot_name}
          }
        end
      end
      {"components" => components}
    end

    def build(type, props, resources: nil, ability: nil, context: nil, preloaded: nil)
      component = entry(type)
      kwargs = build_kwargs(component.props, props, resources:, ability:, context:, preloaded:)
      component.component.new(**kwargs)
    end

    def slots(type)
      entry(type).slots.to_h do |slot_name, slot|
        metadata = {setter: slot.setter, collection: slot.collection}
        if (entry_type = slot_entry_type(type, slot_name, slot))
          metadata[:entry_type] = entry_type
        end
        [slot_name, metadata]
      end
    end

    def slot_kwargs(type, slot, props, resources: nil, ability: nil, context: nil, preloaded: nil)
      definition = entry(type).slots.fetch(slot) { raise InvalidProps, "unknown slot" }
      build_kwargs(definition.props, props, resources:, ability:, context:, preloaded:)
    end

    def referenced_records(elements, keys)
      requests = Hash.new { |hash, name| hash[name] = [] }
      keys.each do |key|
        element = elements[key]
        next unless element.is_a?(Hash)

        references = references_for(element["type"])
        next if references.empty?

        props = element["props"]
        next unless props.is_a?(Hash)

        references.each do |prop, resource_name|
          ref = props[prop]
          next unless ref.is_a?(Hash) && ref.size == 2 && ref["resource"] == resource_name

          id = ref["id"]
          requests[resource_name] << id if id.is_a?(Integer) || (id.is_a?(String) && id.length.between?(1, 128))
        end
      end
      requests
    end

    private

    def entry(type)
      @entries.fetch(type) { raise UnknownComponent, "unknown component type" }
    end

    def references_for(type)
      return EMPTY_REFERENCES unless type.is_a?(String)

      if (component = @entries[type])
        component.references
      elsif type.include?(".")
        owner, slot = type.split(".", 2)
        @entries[owner]&.slots&.[](slot)&.references || EMPTY_REFERENCES
      else
        EMPTY_REFERENCES
      end
    end

    def build_kwargs(types, props, resources:, ability:, context:, preloaded:)
      value = Types.json_value(props)
      types.parse(value, "props", Types::Context.new(resources:, ability:, context:, preloaded:))
    end

    def slot_entry_type(type, name, slot)
      "#{type}.#{name}" unless slot.props.schema.fetch("properties").empty?
    end

    def reflect_slots(component, overrides)
      metadata = component.registered_slots
      options = keyword_options(overrides, component.name).transform_keys(&:to_s)
      unless (options.keys - metadata.keys.map(&:to_s)).empty?
        raise InvalidDefinition, "#{component.name} has overrides for undeclared slots"
      end

      metadata.each_with_object({}) do |(name, definition), result|
        slot_options = options.fetch(name.to_s, {})
        next if slot_options == false

        path = "#{component.name}.#{name}"
        check_options(slot_options, %i[props references], path)
        if definition[:renderable_hash]
          raise InvalidDefinition, "#{path} is polymorphic (exclude with slots: {#{name}: false})"
        end

        callable = Reflection.slot_callable(component, definition)
        props, references = keyword_props(callable, slot_options, path)
        result[name.to_s] = Slot.new(setter: Reflection.slot_setter(name, definition), collection: definition.fetch(:collection), callable:, props:, references:)
      end.freeze
    end

    def keyword_props(callable, options, path)
      signature = Reflection.signature(callable)
      parameters = signature&.method&.parameters || callable&.parameters || []
      if parameters.any? { |kind, _| kind == :req }
        raise InvalidDefinition, "#{path} uses required positional arguments; use an adapter component with keywords"
      end

      props = keyword_options(options.fetch(:props, {}), path)
      references = keyword_options(options.fetch(:references, {}), path)
      keywords = parameters.select { |kind, _| kind == :key || kind == :keyreq }.to_h { |kind, name| [name, kind] }
      accepts_extra = parameters.any? { |kind, _| kind == :keyrest }
      extras = (props.keys | references.keys) - keywords.keys
      if !accepts_extra && !extras.empty?
        raise InvalidDefinition, "#{path} has overrides for undeclared keywords: #{extras.join(", ")}"
      end
      if (props.keys & references.keys).any? { |key| props[key] == false }
        raise InvalidDefinition, "#{path} excludes a record reference keyword"
      end

      reference_names = {}
      fields = {}
      required = []
      keywords.merge(extras.to_h { |key| [key, :key] }).each do |name, kind|
        if props[name] == false
          raise InvalidDefinition, "#{path}.#{name} is required and cannot be excluded" if kind == :keyreq
          next
        end

        type = props.fetch(name) { signature&.kwarg_types&.[](name) }
        fields[name.to_s] =
          if references.key?(name)
            resource_name = references.fetch(name)
            reference_names[name.to_s] = String.new(resource_name.to_s).freeze
            Types.reference(resource_name, type, "#{path}.#{name}")
          else
            Types.compile(type, "#{path}.#{name}")
          end
        required << name.to_s if kind == :keyreq
      end

      [Types.shape(fields, required), reference_names.freeze]
    end

    def check_options(options, keys, path)
      unless options.is_a?(Hash) && (options.keys - keys).empty?
        raise InvalidDefinition, "unknown options for #{path}"
      end
    end

    def keyword_options(options, path)
      unless options.is_a?(Hash) && options.keys.all? { |key| key.is_a?(Symbol) || key.is_a?(String) }
        raise InvalidDefinition, "invalid keyword options for #{path}"
      end

      options.transform_keys(&:to_sym)
    end
  end
end
