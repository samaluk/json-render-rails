# frozen_string_literal: true

class OrderAgent
  class Replay
    QUERIES = {
      "monthly_counts" => {
        "resource" => "orders",
        "group_by" => ["status"].freeze,
        "aggregates" => [{ "op" => "count", "as" => "count" }.freeze].freeze,
        "sort" => [{ "field" => "status", "direction" => "asc" }.freeze].freeze
      }.freeze,
      "recent_orders" => {
        "resource" => "orders",
        "select" => ["id"].freeze,
        "sort" => [
          { "field" => "created_at", "direction" => "desc" }.freeze,
          { "field" => "id", "direction" => "desc" }.freeze
        ].freeze,
        "limit" => 5
      }.freeze
    }.freeze

    def initialize(delay: 0.08, sleeper: Kernel.method(:sleep))
      @delay = delay
      @sleeper = sleeper
    end

    def stream(prompt:, catalog:, today:, query:, tool:)
      return enum_for(__method__, prompt:, catalog:, today:, query:, tool:) unless block_given?

      patch = ->(path, value) { yield JSON.generate("op" => "add", "path" => path, "value" => value) + "\n" }
      element = lambda do |key, type, props, parent: nil, slot: nil, **directives|
        patch.call("/elements/#{key}", { type:, props:, children: [], **directives })
        patch.call("/elements/#{parent}/#{slot ? "slots/#{slot}" : "children"}/-", key) if parent
      end

      yield DASHBOARD_SCAFFOLD
      pause

      counts = query.call(QUERIES.fetch("monthly_counts").merge(
        "filters" => [
          { "field" => "created_at", "op" => "gte", "value" => today.beginning_of_month.in_time_zone.iso8601 },
          { "field" => "created_at", "op" => "lt", "value" => today.next_month.beginning_of_month.in_time_zone.iso8601 }
        ]
      ))
      raise Error, "The order counts query was rejected." unless counts.is_a?(Array)

      counts.each_with_index do |row, index|
        pause
        element.call("metric-#{index}", "OrderMetric", {
          metric: { label: row.fetch("status"), count: row.fetch("count") }
        }, parent: "dashboard", slot: "metrics")
      end

      rows = query.call(QUERIES.fetch("recent_orders"))
      raise Error, "The recent orders query was rejected." unless rows.is_a?(Array)

      rows.each_with_index do |row, index|
        pause
        reference = { order: { resource: "orders", id: row.fetch("id") } }
        element.call("order-#{index}", "OrderCard", reference, parent: "dashboard")
        element.call("details-#{index}", "OrderDetails", reference, parent: "order-#{index}", visible: { "$state" => "/details" })
      end
    end

    private

    def pause
      @sleeper.call(@delay) if @delay.positive?
    end
  end
end
