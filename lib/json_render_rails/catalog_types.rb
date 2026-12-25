# frozen_string_literal: true

module JsonRenderRails
  class Catalog
    module Types
      Context = Data.define(:resources, :ability, :context, :preloaded) do
        def initialize(resources:, ability:, context:, preloaded: nil)
          super
        end
      end
      Value = Data.define(:schema, :parser) do
        def parse(value, path, context)
          parser.call(value, path, context)
        end
      end
      class ReferenceUnavailable < InvalidProps; end

      module_function

      def compile(declared_type, path, ancestors = [])
        unless declared_type
          raise InvalidDefinition, "#{path} needs a Sorbet type or a props override"
        end

        type = T::Utils.coerce(declared_type)
        case type
        when T::Types::Simple
          scalar(type.raw_type, path, ancestors)
        when T::Types::Union
          members = type.types
          if members.map(&:name).sort == %w[FalseClass TrueClass]
            primitive("boolean") { |value| value == true || value == false }
          else
            variants = members.map { |member| compile(member, path, ancestors) }
            union(variants)
          end
        when T::Types::TypedArray
          array(compile(type.type, path, ancestors))
        when T::Types::TypedHash
          unless type.keys.name == "String"
            raise InvalidDefinition, "#{path} hash keys must be strings"
          end

          dictionary(compile(type.values, path, ancestors))
        when T::Types::Untyped, T::Types::Anything
          unchecked
        else
          raise InvalidDefinition, "#{path} has unsupported type #{type}"
        end
      end

      def scalar(klass, path, ancestors)
        case klass.name
        when "String" then primitive("string") { |value| value.is_a?(String) }
        when "Integer" then primitive("integer") { |value| value.is_a?(Integer) }
        when "Float"
          Value.new({"type" => "number"}, ->(value, at, _context) do
            invalid(at, "number") unless value.is_a?(Numeric) && value.to_f.finite?
            value.to_f
          end)
        when "TrueClass", "FalseClass"
          literal = klass == TrueClass
          Value.new({"type" => "boolean", "const" => literal}, ->(value, at, _context) do
            invalid(at, literal.to_s) unless value.equal?(literal)
            value
          end)
        when "NilClass" then primitive("null", &:nil?)
        else
          return dto(klass, path, ancestors) if klass < T::Struct
          return enum(klass, path) if klass < T::Enum

          raise InvalidDefinition, "#{path} has unsupported type #{klass}; records need a references override"
        end
      end

      def primitive(type, &predicate)
        Value.new({"type" => type}, ->(value, path, _context) do
          invalid(path, type) unless predicate.call(value)
          value
        end)
      end

      def unchecked
        Value.new({}, ->(value, _path, _context) { value })
      end

      def union(variants)
        Value.new({"anyOf" => variants.map(&:schema)}, ->(value, path, context) do
          variants.each do |type|
            return type.parse(value, path, context)
          rescue ReferenceUnavailable
            raise
          rescue InvalidProps
            next
          end
          invalid(path, "a supported variant")
        end)
      end

      def array(item)
        Value.new({"type" => "array", "items" => item.schema}, ->(value, path, context) do
          invalid(path, "array") unless value.is_a?(Array)
          value.each_with_index.map { |child, index| item.parse(child, "#{path}[#{index}]", context) }
        end)
      end

      def dictionary(item)
        Value.new({"type" => "object", "additionalProperties" => item.schema}, ->(value, path, context) do
          invalid(path, "object") unless value.is_a?(Hash)
          value.transform_values { |child| item.parse(child, "#{path} entry", context) }
        end)
      end

      def shape(fields, required, &convert)
        schema = {
          "type" => "object",
          "properties" => fields.transform_values(&:schema),
          "required" => required,
          "additionalProperties" => false
        }
        Value.new(schema, ->(value, path, context) do
          invalid(path, "object") unless value.is_a?(Hash)
          raise InvalidProps, "#{path} has unknown properties" unless (value.keys - fields.keys).empty?

          missing = required - value.keys
          raise InvalidProps, "#{path} is missing #{missing.join(", ")}" unless missing.empty?

          kwargs = value.to_h { |key, child| [key.to_sym, fields.fetch(key).parse(child, "#{path}.#{key}", context)] }
          convert ? convert.call(kwargs) : kwargs
        end)
      end

      def dto(klass, path, ancestors)
        if ancestors.include?(klass)
          raise InvalidDefinition, "#{path} contains a recursive DTO"
        end

        fields = klass.props.to_h do |name, rules|
          [name.to_s, compile(rules.fetch(:type_object), "#{path}.#{name}", ancestors + [klass])]
        end
        required = klass.props.filter_map do |name, rules|
          name.to_s unless rules[:fully_optional] || rules.key?(:default) || rules.key?(:factory)
        end
        shape(fields, required) { |kwargs| klass.new(**kwargs) }
      end

      def enum(klass, path)
        values = klass.values.to_h { |value| [value.serialize, value] }
        unless values.keys.all? { |value| value.is_a?(String) }
          raise InvalidDefinition, "#{path} enum must serialize to strings"
        end

        Value.new({"type" => "string", "enum" => values.keys}, ->(value, at, _context) do
          values.fetch(value) { invalid(at, "one of the declared enum values") }
        end)
      end

      def reference(resource, declared_type, path)
        unless (resource.is_a?(String) || resource.is_a?(Symbol)) && resource.to_s.match?(/\A[a-z][a-z0-9_]{0,63}\z/)
          raise InvalidDefinition, "#{path} has an invalid reference resource name"
        end

        name = String.new(resource.to_s)
        type = T::Utils.coerce(declared_type) if declared_type
        nullable = type.is_a?(T::Types::Union) && type.types.any? { |member| member.name == "NilClass" }
        schema = {
          "type" => "object",
          "properties" => {
            "resource" => {"type" => "string", "const" => name},
            "id" => {"anyOf" => [{"type" => "integer"}, {"type" => "string"}]}
          },
          "required" => %w[resource id],
          "additionalProperties" => false
        }
        result = Value.new(schema, ->(value, at, context) do
          reference_record(value, name, type, at, context)
        end)
        nullable ? union([result, compile(NilClass, path)]) : result
      end

      def reference_record(value, name, type, path, context)
        unless value.is_a?(Hash) && value.size == 2 && value["resource"] == name &&
            (value["id"].is_a?(Integer) || (value["id"].is_a?(String) && value["id"].length.between?(1, 128)))
          invalid(path, "reference to #{name}")
        end
        unless context.resources && context.ability
          raise ReferenceUnavailable, "#{path} reference is unavailable"
        end

        record = if context.preloaded&.key?(name)
          context.preloaded.fetch(name)[value.fetch("id")]
        else
          context.resources.resolve(name, value.fetch("id"), ability: context.ability, context: context.context)
        end
        unless record && (!type || type.valid?(record))
          raise ReferenceUnavailable, "#{path} reference is unavailable"
        end
        record
      rescue StandardError => error
        raise unless defined?(Resources::Error) && error.is_a?(Resources::Error)

        raise ReferenceUnavailable, "#{path} reference is unavailable"
      end

      # Copy into ordinary Ruby JSON values so caller-supplied string subclasses
      # cannot carry ActiveSupport's HTML-safe marker past the boundary.
      def json_value(value, depth = 0, budget = [10_000])
        budget[0] -= 1
        raise InvalidProps, "props exceed JSON size limits" if depth > 32 || budget[0].negative?

        case value
        when String
          raise InvalidProps, "props string is too large or invalid" unless value.bytesize <= 65_536 && value.valid_encoding?

          String.new(value)
        when Integer, TrueClass, FalseClass, NilClass then value
        when Float
          raise InvalidProps, "props numbers must be finite" unless value.finite?

          value
        when Array
          value.map { |child| json_value(child, depth + 1, budget) }
        when Hash
          value.to_h do |key, child|
            raise InvalidProps, "props object keys must be strings" unless key.is_a?(String)

            [json_value(key, depth + 1, budget), json_value(child, depth + 1, budget)]
          end
        else
          raise InvalidProps, "props must contain JSON values"
        end
      end

      def invalid(path, expected)
        raise InvalidProps, "#{path} must be #{expected}"
      end
    end
  end
end
