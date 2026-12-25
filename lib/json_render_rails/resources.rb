# frozen_string_literal: true

require "active_record"
require "cancan"
require "date"
require "time"
require_relative "query_tool"

module JsonRenderRails
  # Builds read-only Active Record queries from JSON against an explicit resource allowlist.
  class Resources
    class Error < StandardError; end

    Resource = Struct.new(:model, :fields, :action, :scope, :query_scopes, :reference_fields, keyword_init: true)
    private_constant :Resource

    DEFAULT_LIMIT = 20
    MAX_LIMIT = 100
    MAX_FILTERS = 12
    MAX_SORTS = 4
    MAX_GROUPS = 4
    MAX_AGGREGATES = 8
    MAX_LIST = 50
    MAX_STRING_BYTES = 1_024

    QUERY_KEYS = %w[resource select filters sort limit group_by aggregates].freeze
    FILTER_OPERATORS = {
      "eq" => :eq, "neq" => :not_eq, "lt" => :lt, "lte" => :lteq, "gt" => :gt, "gte" => :gteq,
      "in" => :in, "not_in" => :not_in
    }.freeze
    AGGREGATE_OPERATORS = %w[count sum avg min max].freeze
    COLUMN_TYPES = %i[string text uuid integer decimal float boolean date datetime timestamp].freeze
    NUMERIC_TYPES = %i[integer decimal float].freeze
    IDENTIFIER = /\A[a-zA-Z_][a-zA-Z_0-9]{0,62}\z/
    UUID = /\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i
    ISO_DATE = /\A\d{4}-\d{2}-\d{2}\z/
    ISO_TIME = /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})\z/

    def initialize
      @resources = {}
      yield self if block_given?
    end

    def expose(name, model:, fields:, action: :read, scope: nil, query_scopes: {}, reference_fields: fields)
      name = name.to_s
      fields = fields.map(&:to_s).uniq.freeze
      reference_fields = reference_fields.map(&:to_s).uniq.freeze
      query_scopes = query_scopes.transform_keys(&:to_s).freeze
      unless IDENTIFIER.match?(name) && !@resources.key?(name) && model.is_a?(Class) && model < ActiveRecord::Base &&
          model.primary_key.is_a?(String) && !fields.empty? && fields.all? { |field| supported_column?(model, field) }
        raise ArgumentError, "Invalid resource definition for #{name}"
      end
      if model.columns_hash.key?(model.inheritance_column)
        raise ArgumentError, "Single-table inheritance is unsupported for #{name}"
      end
      unless (reference_fields - fields).empty? && (query_scopes.keys - fields).empty? &&
          (!scope || scope.respond_to?(:call)) && query_scopes.values.all? { |value| value.respond_to?(:call) }
        raise ArgumentError, "Invalid field or scope configuration for #{name}"
      end

      @resources[name] = Resource.new(model:, fields:, action: action.to_sym, scope:, query_scopes:, reference_fields:).freeze
    end

    # Generator-facing vocabulary. Actual field and row access still depends on the current ability.
    def catalog
      @resources.transform_values do |resource|
        resource.fields.to_h do |field|
          values = resource.model.defined_enums[field]
          [field, values ? { "type" => "enum", "values" => values.keys } : { "type" => type_for(resource.model, field).to_s }]
        end
      end
    end

    def query(input, ability:, context: nil)
      check_object!(input, required: %w[resource], allowed: QUERY_KEYS)
      resource = resource_for(input.fetch("resource"))
      limit = input.fetch("limit", DEFAULT_LIMIT)
      raise Error, "Limit must be an integer between 1 and #{MAX_LIMIT}" unless limit.is_a?(Integer) && (1..MAX_LIMIT).cover?(limit)

      filters = parse_filters(resource, input.fetch("filters", []))
      sorts = parse_sorts(resource, input.fetch("sort", []))
      groups = parse_fields(resource, input.fetch("group_by", []), max: MAX_GROUPS)
      aggregates = parse_aggregates(resource, input.fetch("aggregates", []), groups)
      if aggregates.empty?
        raise Error, "Grouping requires one or more aggregates" unless groups.empty?
        selection = parse_fields(resource, input.fetch("select", resource.fields), min: 1, max: resource.fields.size)
      else
        raise Error, "Aggregate queries use group_by and aggregates in place of select" if input.key?("select")
        raise Error, "Aggregate queries can sort only by grouped fields" unless (sorts.map(&:first) - groups).empty?
      end

      rules = authorization_rules(resource, ability)
      relation = authorized_relation(resource, ability, context)
      participation = filters.map(&:first) + sorts.map(&:first) + groups + aggregates.filter_map { |aggregate| aggregate.fetch("field", nil) }
      relation = restrict_fields(relation, resource, rules, participation.uniq, context)
      filters.each { |_, predicate| relation = relation.where(predicate) }
      sorts.each { |_, order| relation = relation.order(order) }
      relation = relation.limit(limit)

      if aggregates.empty?
        project(relation, resource, ability, selection)
      else
        aggregate(relation, resource, groups, aggregates)
      end
    rescue CanCan::Error
      raise Error, "The resource requires CanCanCan rules that support both SQL queries and record checks"
    end

    def resolve(name, id, ability:, context: nil)
      resource = resource_for(name)
      authorization_rules(resource, ability)
      primary_key = resource.model.primary_key
      id = cast_value(resource.model, primary_key, id, nullable: false)
      relation = authorized_relation(resource, ability, context)
      record = relation.where(primary_key => id).first
      return record if record && authorized_record?(resource, record, ability)

      raise Error, "Record reference unavailable"
    rescue Error, CanCan::Error
      raise Error, "Record reference unavailable"
    end

    def resolve_many(name, ids, ability:, context: nil)
      resource = resource_for(name)
      authorization_rules(resource, ability)
      primary_key = resource.model.primary_key
      cast_by_raw = {}
      ids.each do |raw_id|
        next if cast_by_raw.key?(raw_id)

        begin
          cast_by_raw[raw_id] = cast_value(resource.model, primary_key, raw_id, nullable: false)
        rescue Error
          next
        end
      end
      return {} if cast_by_raw.empty?

      relation = authorized_relation(resource, ability, context)
      key_type = resource.model.type_for_attribute(primary_key)
      records_by_id = {}
      cast_by_raw.values.uniq.each_slice(500) do |batch|
        relation.where(primary_key => batch).each do |record|
          next unless authorized_record?(resource, record, ability)

          records_by_id[key_type.serialize(record[primary_key])] = record
        end
      end

      cast_by_raw.each_with_object({}) do |(raw_id, cast_id), resolved|
        record = records_by_id[cast_id]
        resolved[raw_id] = record if record
      end
    rescue CanCan::Error
      raise Error, "Record reference unavailable"
    end

    private

    def authorized_record?(resource, record, ability)
      ability.can?(resource.action, record) &&
        resource.reference_fields.all? { |field| ability.can?(resource.action, record, field) }
    end

    def resource_for(name)
      raise Error, "Unknown resource" unless name.is_a?(String) && @resources.key?(name)

      @resources.fetch(name)
    end

    def check_object!(object, required:, allowed: required)
      return if object.is_a?(Hash) && (required - object.keys).empty? && (object.keys - allowed).empty?

      raise Error, "Expected an object with keys #{allowed.join(', ')}"
    end

    def check_list!(value, max:, min: 0)
      return if value.is_a?(Array) && (min..max).cover?(value.length)

      raise Error, "Expected an array of #{min} to #{max} entries"
    end

    def check_field!(resource, field)
      return if field.is_a?(String) && resource.fields.include?(field)

      raise Error, "Field is unavailable"
    end

    def parse_fields(resource, fields, max:, min: 0)
      check_list!(fields, max:, min:)
      fields.each { |field| check_field!(resource, field) }
      raise Error, "Fields must be unique" unless fields.uniq.size == fields.size

      fields
    end

    def parse_filters(resource, filters)
      check_list!(filters, max: MAX_FILTERS)
      filters.map do |entry|
        check_object!(entry, required: %w[field op value])
        field, operation, value = entry.values_at("field", "op", "value")
        check_field!(resource, field)
        operator = FILTER_OPERATORS.fetch(operation) { raise Error, "Unsupported filter operator" }
        if %w[in not_in].include?(operation)
          check_list!(value, max: MAX_LIST, min: 1)
          value = value.map { |item| cast_value(resource.model, field, item, nullable: false) }
        else
          value = cast_value(resource.model, field, value, nullable: %w[eq neq].include?(operation))
        end
        [field, resource.model.arel_table[field].public_send(operator, value)]
      end
    end

    def parse_sorts(resource, sorts)
      check_list!(sorts, max: MAX_SORTS)
      sorts.map do |entry|
        check_object!(entry, required: %w[field direction])
        field, direction = entry.values_at("field", "direction")
        check_field!(resource, field)
        raise Error, "Sort direction must be asc or desc" unless %w[asc desc].include?(direction)

        column = resource.model.arel_table[field]
        [field, direction == "asc" ? column.asc : column.desc]
      end
    end

    def parse_aggregates(resource, aggregates, groups)
      check_list!(aggregates, max: MAX_AGGREGATES)
      names = groups.dup
      aggregates.each do |entry|
        check_object!(entry, required: %w[op as], allowed: %w[op field as])
        operation, field, name = entry.values_at("op", "field", "as")
        raise Error, "Unsupported aggregate operator" unless AGGREGATE_OPERATORS.include?(operation)
        unless name.is_a?(String) && IDENTIFIER.match?(name) && !names.include?(name)
          raise Error, "Aggregate names must be unique identifiers"
        end
        names << name
        next if operation == "count" && !entry.key?("field")

        check_field!(resource, field)
        if %w[sum avg].include?(operation) && (resource.model.defined_enums.key?(field) || !NUMERIC_TYPES.include?(type_for(resource.model, field)))
          raise Error, "Sum and average require a numeric field"
        end
        if %w[min max].include?(operation) && type_for(resource.model, field) == :boolean
          raise Error, "Minimum and maximum require an ordered field"
        end
      end
    end

    def supported_column?(model, field)
      IDENTIFIER.match?(field) && model.columns_hash.key?(field) && COLUMN_TYPES.include?(type_for(model, field))
    end

    def type_for(model, field)
      model.type_for_attribute(field).type
    end

    def cast_value(model, field, value, nullable:)
      return if nullable && value.nil?

      enum = model.defined_enums[field]
      expected = type_for(model, field)
      unless enum ? value.is_a?(String) && enum.key?(value) : valid_value?(expected, value)
        raise Error, "Invalid value for #{field}"
      end

      model.type_for_attribute(field).serialize(value)
    rescue RangeError, ArgumentError
      raise Error, "Invalid value for #{field}"
    end

    def valid_value?(type, value)
      case type
      when :string, :text then value.is_a?(String) && value.valid_encoding? && value.bytesize <= MAX_STRING_BYTES && !value.include?("\0")
      when :uuid then value.is_a?(String) && value.bytesize == 36 && UUID.match?(value)
      when :integer then value.is_a?(Integer)
      when :decimal, :float then (value.is_a?(Float) || value.is_a?(Integer)) && value.to_f.finite?
      when :boolean then value == true || value == false
      when :date then value.is_a?(String) && value.bytesize == 10 && ISO_DATE.match?(value) && Date.iso8601(value)
      when :datetime, :timestamp then value.is_a?(String) && value.bytesize <= 35 && ISO_TIME.match?(value) && Time.iso8601(value)
      end
    end

    def authorization_rules(resource, ability)
      unless ability.is_a?(CanCan::Ability)
        raise Error, "A current CanCanCan ability is required"
      end
      # CanCanCan 3.7.1 has no public metadata API for distinguishing field rules
      # from row rules. Ask the same matcher that powers both can? and accessible_by.
      rules = ability.send(:relevant_rules, resource.action, resource.model)
      if rules.any? { |rule| rule.only_block? || rule.only_raw_sql? }
        raise Error, "The resource requires CanCanCan rules that support both SQL queries and record checks"
      end

      rules
    end

    def authorized_relation(resource, ability, context)
      model = resource.model
      base = model.unscoped
      relation = intersect(base, model.accessible_by(ability, resource.action))
      resource.scope ? intersect(relation, resource.scope.call(relation.spawn, context)) : relation
    end

    # Use an ID subquery to keep row constraints when a scope uses joins, rewhere or unscope.
    def intersect(relation, restriction)
      model = relation.klass
      unless restriction.is_a?(ActiveRecord::Relation) && restriction.klass == model &&
          restriction.group_values.empty? && restriction.having_clause.empty? && restriction.from_clause.empty?
        raise Error, "Authorization scopes must return an ungrouped relation for the resource model"
      end

      primary_key = model.arel_table[model.primary_key]
      restriction = restriction.reselect(primary_key)
      restriction = restriction.reorder(nil) unless restriction.limit_value || restriction.offset_value
      relation.where(model.primary_key => restriction)
    end

    def restrict_fields(relation, resource, rules, fields, context)
      fields.reduce(relation) do |scope, field|
        case participation_permission(rules, field)
        when :allowed
          scope
        when :conditional
          restriction = resource.query_scopes[field]
          raise Error, "Field requires an authorization scope for query operations" unless restriction

          intersect(scope, restriction.call(scope.spawn, context))
        when :denied
          raise Error, "Field is unavailable for query operations"
        end
      end
    end

    def participation_permission(rules, field)
      field_rules = rules.select { |rule| rule.matches_attributes?(field) }
      first = field_rules.first
      return :denied unless field_rules.any?(&:base_behavior)
      return first.base_behavior ? :allowed : :denied if first.conditions == {} && !first.block

      # A row grant also grants the field when both checks use identical rules.
      return :allowed if rules.all? { |rule| rule.matches_attributes?(field) == rule.matches_attributes?(nil) }

      :conditional
    end

    def project(relation, resource, ability, selection)
      relation.filter_map do |record|
        next unless ability.can?(resource.action, record)

        selection.each_with_object({}) do |field, output|
          output[field] = record[field].as_json if ability.can?(resource.action, record, field)
        end
      end
    end

    def aggregate(relation, resource, groups, aggregates)
      model = resource.model
      table = model.arel_table
      columns = groups.map { |field| table[field] }
      calculations = aggregates.map do |entry|
        # COUNT(primary_key) counts rows without accessing a nullable or restricted column.
        field = entry.fetch("field", model.primary_key)
        Arel::Nodes::NamedFunction.new(entry.fetch("op").upcase, [table[field]])
      end
      keys = groups + aggregates.map { |entry| entry.fetch("as") }
      relation = relation.group(*columns) unless columns.empty?
      relation.pluck(*columns, *calculations).map do |result|
        values = keys.size == 1 ? [result] : result
        aggregates.each_with_index do |entry, index|
          next unless %w[min max].include?(entry.fetch("op"))

          position = groups.size + index
          values[position] = model.type_for_attribute(entry.fetch("field")).deserialize(values[position])
        end
        keys.zip(values.map(&:as_json)).to_h
      end
    end
  end
end
