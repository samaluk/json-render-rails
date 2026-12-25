# frozen_string_literal: true

require "minitest/autorun"
require "json_render_rails"

class ResourcesTest < Minitest::Test
  class Record < ActiveRecord::Base
    self.abstract_class = true
  end

  class Account < Record
    self.table_name = "resource_test_accounts"
  end

  class Order < Record
    self.table_name = "resource_test_orders"
    belongs_to :account, class_name: "ResourcesTest::Account"
    enum :status, { open: 0, shipped: 1 }
  end

  class StiOrder < Record
    self.table_name = "resource_test_sti_orders"
  end

  class Ability
    include CanCan::Ability

    def initialize(&rules)
      instance_eval(&rules)
    end
  end

  def setup
    unless Record.connected?
      Record.establish_connection(adapter: "sqlite3", database: ":memory:")
      Record.with_connection do |connection|
        connection.create_table(Account.table_name) { |table| table.string :region }
        connection.create_table(Order.table_name) do |table|
          table.integer :account_id, null: false
          table.integer :status, null: false
          table.string :description
          table.integer :total_cents, null: false
          table.string :private_note
          table.datetime :placed_at, null: false
        end
        connection.create_table(StiOrder.table_name) { |table| table.string :type }
      end
    end
    Order.delete_all
    Account.delete_all
    Account.create!(id: 1, region: "local")
    Account.create!(id: 2, region: "remote")
    Order.create!(id: 11, account_id: 1, status: :open, description: "<b>A</b>", total_cents: 100, private_note: "never expose", placed_at: "2026-12-02T10:00:00Z")
    Order.create!(id: 12, account_id: 1, status: :shipped, total_cents: 200, private_note: "never expose", placed_at: "2026-12-04T10:00:00Z")
    Order.create!(id: 13, account_id: 2, status: :open, description: "other account", total_cents: 900, private_note: "never expose", placed_at: "2026-12-03T10:00:00Z")
    @registry = registry
    @ability = Ability.new { can :read, Order, account_id: 1 }
  end

  def test_composes_filters_sort_projection_and_limit_with_row_authorization
    results = query(
      "select" => %w[id description status],
      "filters" => [filter("placed_at", "gte", "2026-12-01T00:00:00Z"), filter("status", "in", %w[open shipped])],
      "sort" => [{ "field" => "placed_at", "direction" => "desc" }],
      "limit" => 1
    )
    assert_equal [{ "id" => 12, "description" => nil, "status" => "shipped" }], results
    assert_equal [{ "id" => 11 }], query("select" => %w[id], "filters" => [filter("status", "eq", "open")])
    assert_equal [{ "id" => 12 }], query("select" => %w[id], "filters" => [filter("description", "eq", nil)])
    refute_includes query.first, "private_note"
  end

  def test_aggregates_only_the_authorized_rows_and_composes_grouping
    aggregates = [aggregate("count", "count"), aggregate("sum", "total", "total_cents")]
    result = query("group_by" => %w[status], "aggregates" => aggregates, "sort" => [{ "field" => "status", "direction" => "asc" }])
    assert_equal [{ "status" => "open", "count" => 1, "total" => 100 }, { "status" => "shipped", "count" => 1, "total" => 200 }], result
    assert_equal [{ "count" => 2 }], query("aggregates" => [aggregate("count", "count")])
    assert_equal [{ "count" => 1 }], query("aggregates" => [aggregate("count", "count", "description")])
    assert_equal [{ "min" => "open" }], query("aggregates" => [aggregate("min", "min", "status")])
  end

  def test_attribute_denials_are_enforced_for_every_query_operation_and_projection
    @ability = Ability.new do
      can :read, Order, account_id: 1
      cannot :read, Order, [:total_cents]
    end
    result = query("select" => %w[id total_cents])
    assert_equal [{ "id" => 11 }, { "id" => 12 }], result.sort_by { |row| row.fetch("id") }
    assert_error { query("filters" => [filter("total_cents", "eq", 100)]) }
    assert_error { query("sort" => [{ "field" => "total_cents", "direction" => "desc" }]) }
    assert_error { query("group_by" => %w[total_cents], "aggregates" => [aggregate("count", "count")]) }
    assert_error { query("aggregates" => [aggregate("count", "count", "total_cents")]) }
    assert_equal [{ "count" => 2 }], query("aggregates" => [aggregate("count", "count")])
  end

  def test_row_varying_field_permissions_require_a_sql_scope_for_participation
    @ability = Ability.new do
      can :read, Order, account_id: 1
      cannot :read, Order, [:total_cents], status: :shipped
    end
    assert_equal [{ "id" => 11, "total_cents" => 100 }, { "id" => 12 }], query("select" => %w[id total_cents]).sort_by { |row| row.fetch("id") }
    assert_error { query("aggregates" => [aggregate("sum", "total", "total_cents")]) }

    @registry = registry(query_scopes: {
      total_cents: ->(_relation, context) { Order.unscoped.where(status: context.fetch(:permitted_statuses)) }
    })
    result = @registry.query({ "resource" => "orders", "aggregates" => [aggregate("sum", "total", "total_cents")] },
      ability: @ability, context: { permitted_statuses: [:open] })
    assert_equal [{ "total" => 100 }], result
  end

  def test_attribute_only_grants_do_not_enable_query_participation_for_other_fields
    @ability = Ability.new do
      can :read, Order, [:id], account_id: 1
      can :read, Order, [:total_cents], id: 11
    end
    assert_equal [{ "id" => 11, "total_cents" => 100 }, { "id" => 12 }], query("select" => %w[id total_cents]).sort_by { |row| row.fetch("id") }
    assert_error { query("aggregates" => [aggregate("sum", "total", "total_cents")]) }
    assert_error { query("filters" => [filter("description", "eq", "value")]) }
  end

  def test_resource_scope_can_only_narrow_and_uses_trusted_context
    @registry = registry(scope: ->(relation, context) { relation.rewhere(account_id: context.fetch(:account_id)) })
    result = @registry.query({ "resource" => "orders", "aggregates" => [aggregate("count", "count")] },
      ability: @ability, context: { account_id: 2 })
    assert_equal [{ "count" => 0 }], result
    assert_error { @registry.resolve("orders", 13, ability: @ability, context: { account_id: 2 }) }

    @registry = registry(scope: ->(_relation, _context) { Order.unscoped })
    assert_equal [{ "count" => 2 }], query("aggregates" => [aggregate("count", "count")])

    @registry = registry(scope: ->(relation, _context) { relation.unscope!(:where) })
    assert_equal [{ "count" => 2 }], query("aggregates" => [aggregate("count", "count")])
  end

  def test_cancancan_association_join_is_used_for_row_authorization
    @ability = Ability.new { can :read, Order, account: { region: "local" } }
    assert_equal [{ "count" => 2 }], query("aggregates" => [aggregate("count", "count")])
    assert_equal 11, @registry.resolve("orders", 11, ability: @ability).id
  end

  def test_resolve_rechecks_row_and_reference_field_permissions
    assert_equal 11, @registry.resolve("orders", 11, ability: @ability).id
    denied = assert_error { @registry.resolve("orders", 13, ability: @ability) }
    missing = assert_error { @registry.resolve("orders", 14, ability: @ability) }
    assert_equal denied.message, missing.message

    @ability = Ability.new do
      can :read, Order, account_id: 1
      cannot :read, Order, [:total_cents], status: :shipped
    end
    assert_equal 11, @registry.resolve("orders", 11, ability: @ability).id
    assert_error { @registry.resolve("orders", 12, ability: @ability) }
    @registry = registry(reference_fields: [:id, :status])
    assert_equal 12, @registry.resolve("orders", 12, ability: @ability).id
  end

  def test_resolve_many_batches_authorized_records_and_enforces_field_and_ability_rules
    queries = 0
    subscription = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
      queries += 1 unless payload[:name] == "SCHEMA"
    end
    resolved = @registry.resolve_many("orders", [11, 11, 12, 13, 14, "11 OR 1=1"], ability: @ability)
    assert_equal 1, queries
    assert_equal [11, 12], resolved.keys.sort
    assert_equal 11, resolved[11].id
    assert_equal 12, resolved[12].id

    @ability = Ability.new do
      can :read, Order, account_id: 1
      cannot :read, Order, [:total_cents], status: :shipped
    end
    assert_equal [11], @registry.resolve_many("orders", [11, 12], ability: @ability).keys

    @ability = Ability.new { can(:read, Order) { |order| order.account_id == 1 } }
    assert_error { @registry.resolve_many("orders", [11], ability: @ability) }
  ensure
    ActiveSupport::Notifications.unsubscribe(subscription) if subscription
  end

  def test_custom_ability_actions_apply_to_both_entry_points
    @registry = registry(action: :report)
    assert_empty query
    assert_error { @registry.resolve("orders", 11, ability: @ability) }
    @ability = Ability.new { can :report, Order, account_id: 2 }
    assert_equal [{ "id" => 13 }], query("select" => %w[id])
    assert_equal 13, @registry.resolve("orders", 13, ability: @ability).id
  end

  def test_ruby_only_and_raw_sql_only_rules_fail_closed
    @ability = Ability.new do
      can :read, Order do |order|
        order.account_id == 1
      end
    end
    assert_error { query }
    assert_error { @registry.resolve("orders", 11, ability: @ability) }
    @ability = Ability.new { can :read, Order, ["account_id = ?", 1] }
    assert_error { query }
    assert_error { @registry.resolve("orders", 11, ability: @ability) }
  end

  def test_resource_definition_rejects_sti_without_needing_to_load_descendants
    error = assert_raises(ArgumentError) do
      @registry.expose(:sti_orders, model: StiOrder, fields: [:id])
    end
    assert_match(/Single-table inheritance/, error.message)
  end

  def test_function_definition_describes_only_registered_vocabulary
    tool = @registry.tool_definition
    assert_equal "function", tool.fetch("type")
    assert_equal "query_resources", tool.dig("function", "name")
    assert_includes tool.dig("function", "description"), '"values":["open","shipped"]'
    refute_includes tool.to_json, "private_note"

    parameters = tool.dig("function", "parameters")
    assert_equal false, parameters.fetch("additionalProperties")
    assert_equal ["resource"], parameters.fetch("required")
    properties = parameters.fetch("properties")
    assert_equal ["orders"], properties.dig("resource", "enum")
    assert_equal %w[description id placed_at status total_cents], properties.dig("select", "items", "enum")
    assert_equal JsonRenderRails::Resources::MAX_LIMIT, properties.dig("limit", "maximum")
    assert_equal JsonRenderRails::Resources::MAX_FILTERS, properties.dig("filters", "maxItems")
  end

  def test_rejects_malformed_unsupported_or_unbounded_queries
    invalid = [
      { "resource" => "private", "select" => ["id"] }, { "account_id" => 2 }, { "join" => "account" },
      { "select" => [] }, { "select" => ["private_note"] }, { "select" => ["id", "id"] },
      { "select" => "id" }, { "limit" => 101 }, { "limit" => 0 }, { "limit" => 1.5 },
      { "filters" => [filter("status", "eq", 0)] }, { "filters" => [filter("id", "eq", "11")] },
      { "filters" => [filter("id", "gte", nil)] }, { "filters" => [filter("id", "eq", 2**70)] },
      { "filters" => [filter("id", "in", [11] * 51)] }, { "filters" => [filter("id", "eq", 11)] * 13 },
      { "filters" => [filter("id", "LIKE", 11)] }, { "filters" => [filter("placed_at", "gte", "December 4")] },
      { "sort" => [{ "field" => "id", "direction" => "asc NULLS LAST" }] },
      { "aggregates" => [aggregate("count", "count) FROM private", "id")] },
      { "aggregates" => [aggregate("count", "count").merge("field" => nil)] },
      { "aggregates" => [aggregate("sum", "total", "status")] },
      { "aggregates" => [aggregate("count", "count"), aggregate("count", "count")] },
      { "aggregates" => [aggregate("count", "status")], "group_by" => %w[status] },
      { "group_by" => %w[status] }, { "aggregates" => [aggregate("count", "count")], "select" => %w[id] },
      { "aggregates" => [aggregate("count", "count")], "sort" => [{ "field" => "id", "direction" => "asc" }] }
    ]
    invalid.each { |input| assert_error(input.inspect) { query(input) } }
    assert_error { @registry.query([], ability: @ability) }
    assert_error { @registry.resolve("orders", "11 OR 1=1", ability: @ability) }
    assert_empty query("filters" => [filter("description", "eq", "' OR 1=1 --")])
  end

  private

  def registry(**options)
    JsonRenderRails::Resources.new do |resources|
      resources.expose(:orders, model: Order, fields: %i[id status total_cents description placed_at], **options)
    end
  end

  def query(input = {})
    @registry.query({ "resource" => "orders" }.merge(input), ability: @ability)
  end

  def filter(field, op, value)
    { "field" => field, "op" => op, "value" => value }
  end

  def aggregate(op, name, field = nil)
    { "op" => op, "as" => name }.tap { |entry| entry["field"] = field if field }
  end

  def assert_error(*messages, &block)
    assert_raises(JsonRenderRails::Resources::Error, *messages, &block)
  end
end
