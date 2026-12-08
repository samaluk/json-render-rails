# frozen_string_literal: true

module JsonRenderRails
  class Resources
    # One function tool can describe every exposed model. Database-specific
    # types and per-request permissions are checked again by #query.
    def tool_definition
      vocabulary = catalog
      raise ArgumentError, "Expose a resource before building a query tool" if vocabulary.empty?

      field = {"type" => "string", "enum" => vocabulary.values.flat_map(&:keys).uniq.sort}
      fields = ->(max) { {"type" => "array", "maxItems" => max, "uniqueItems" => true, "items" => field} }
      scalar = {"type" => %w[string number boolean null]}
      filter = tool_object(%w[field op value], {
        "field" => field,
        "op" => {"type" => "string", "enum" => FILTER_OPERATORS.keys},
        "value" => {"anyOf" => [scalar, {"type" => "array", "minItems" => 1, "maxItems" => MAX_LIST, "items" => scalar}]}
      })
      sort = tool_object(%w[field direction], {
        "field" => field,
        "direction" => {"type" => "string", "enum" => %w[asc desc]}
      })
      aggregate = tool_object(%w[op as], {
        "op" => {"type" => "string", "enum" => AGGREGATE_OPERATORS},
        "as" => {"type" => "string", "pattern" => "^[a-zA-Z_][a-zA-Z_0-9]{0,62}$"},
        "field" => field
      })
      properties = {
        "resource" => {"type" => "string", "enum" => vocabulary.keys},
        "select" => fields.call(field.fetch("enum").size).merge("minItems" => 1),
        "filters" => {"type" => "array", "maxItems" => MAX_FILTERS, "items" => filter},
        "sort" => {"type" => "array", "maxItems" => MAX_SORTS, "items" => sort},
        "group_by" => fields.call(MAX_GROUPS),
        "aggregates" => {"type" => "array", "maxItems" => MAX_AGGREGATES, "items" => aggregate},
        "limit" => {"type" => "integer", "minimum" => 1, "maximum" => MAX_LIMIT}
      }
      description = "Query rows visible to the current user. Select columns, or supply aggregates and optional group_by. " \
        "Omit select for aggregates. Use count without a field to count rows. " \
        "Only use columns belonging to this resource. Resource fields and types: #{vocabulary.to_json}"
      {"type" => "function", "function" => {
        "name" => "query_resources", "description" => description, "parameters" => tool_object(["resource"], properties)
      }}
    end

    private

    def tool_object(required, properties)
      {"type" => "object", "required" => required, "properties" => properties, "additionalProperties" => false}
    end
  end
end
