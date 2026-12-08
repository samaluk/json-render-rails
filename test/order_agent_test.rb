# frozen_string_literal: true

require "minitest/autorun"
require "json_render_rails"
require_relative "../playground/app/services/order_agent"
require_relative "../playground/app/services/order_agent/open_ai"
require_relative "../playground/app/services/order_agent/replay"

class OrderAgentTest < Minitest::Test
  class Record < ActiveRecord::Base
    self.abstract_class = true
  end

  class Order < Record
    self.table_name = "agent_orders"
  end

  class Ability
    include CanCan::Ability

    def initialize(account_id)
      can :read, Order, account_id:
    end
  end

  class RecordedOpenAi < OrderAgent::OpenAi
    attr_reader :requests

    def initialize(responses)
      super(api_key: "test-key", base_url: "https://example.invalid/v1", model: "test-model")
      @responses = responses
      @requests = []
    end

    private

    def post(payload)
      @requests << Marshal.load(Marshal.dump(payload))
      @responses.shift.each { |part| yield part }
    end
  end

  def setup
    Record.establish_connection(adapter: "sqlite3", database: ":memory:")
    Record.with_connection do |connection|
      connection.create_table(:agent_orders) do |table|
        table.integer :account_id, null: false
        table.string :status, null: false
        table.string :private_note
        table.datetime :created_at, null: false
      end
    end
    @resources = JsonRenderRails::Resources.new do |registry|
      registry.expose(:orders, model: Order, fields: %i[id status created_at])
    end
    @catalog = Struct.new(:contract).new({
      "components" => {
        "OrderDashboard" => { "slots" => { "controls" => { "collection" => false }, "metrics" => { "collection" => true } } },
        "OrderDetailsToggle" => {},
        "OrderMetric" => {},
        "OrderCard" => {},
        "OrderDetails" => {}
      }
    })
    @today = Date.new(2026, 12, 8)
    @first = Order.create!(account_id: 1, status: "open", created_at: @today, private_note: "first private")
    @second = Order.create!(account_id: 1, status: "open", created_at: @today, private_note: "second private")
    @other = Order.create!(account_id: 2, status: "shipped", created_at: @today, private_note: "other private")
    @historic = Order.create!(account_id: 1, status: "archived", created_at: @today.prev_month)
  end

  def teardown
    Record.remove_connection
  end

  def test_replay_uses_real_queries_and_emits_the_local_control_first
    pauses = []
    provider = OrderAgent::Replay.new(sleeper: pauses.method(:<<))
    first = run_stream(1, provider)
    second = run_stream(2, provider)

    assert_equal ["dashboard", "details-toggle"], first.take(5).filter_map { |line| line["path"][/\A\/elements\/([\w-]+)\z/, 1] }
    assert_equal ["details-toggle"], first.filter_map { |line| line["value"] if line["path"] == "/elements/dashboard/slots/controls/-" }
    assert_equal [{ "label" => "open", "count" => 2 }], props_for(first, "OrderMetric").map { |prop| prop["metric"] }
    assert_equal [{ "label" => "shipped", "count" => 1 }], props_for(second, "OrderMetric").map { |prop| prop["metric"] }
    assert_equal [@second.id, @first.id, @historic.id], props_for(first, "OrderCard").map { |prop| prop.dig("order", "id") }
    assert_equal [@other.id], props_for(second, "OrderCard").map { |prop| prop.dig("order", "id") }
    assert pauses.all?(&:positive?)
    assert_equal [{ "label" => "Show order details", "checked" => { "$bindState" => "/details" } }],
      props_for(first, "OrderDetailsToggle")
    refute_includes JSON.generate(first), "private"
  end

  def test_tool_call_and_chunked_sse_run_through_the_same_authorized_stream
    arguments = {
      resource: "orders", select: ["id"], filters: [{ field: "status", op: "eq", value: "open" }],
      sort: [{ field: "id", direction: "desc" }]
    }
    tool_call = { id: "query-1", type: "function", function: { name: "query_resources", arguments: JSON.generate(arguments) } }
    plan = JSON.generate(choices: [{ message: { tool_calls: [tool_call] } }])
    ready = JSON.generate(choices: [{ message: { content: "Ready" } }])
    # Include SSE boundaries split at arbitrary transport offsets and a UTF-8
    # character split across byte boundaries.
    records = [
      patch("/elements/metric-1", {
        "type" => "OrderMetric", "props" => { "metric" => { "label" => "Préparation", "count" => 2 } }, "children" => []
      }),
      patch("/elements/dashboard/slots/metrics/-", "metric-1")
    ]
    sse = records.map { |line| "data: #{JSON.generate(choices: [{ delta: { content: line } }])}\r\n\r\n" }.join
    sse << "data: [DONE]\r\n\r\n"
    provider = RecordedOpenAi.new([[plan], [ready], sse.b.bytes.map(&:chr)])

    lines = run_stream(1, provider)

    assert_equal "Préparation", props_for(lines, "OrderMetric").first.dig("metric", "label")
    assert_equal "details-toggle", lines.fetch(3).fetch("value")
    assert_equal 3, provider.requests.size
    assert_equal @resources.tool_definition, provider.requests.first.fetch(:tools).first
    assert_equal "required", provider.requests.first.fetch(:tool_choice)
    assert provider.requests.last.fetch(:stream)
    tool_message = provider.requests.last.fetch(:messages).find { |message| message["role"] == "tool" }
    assert_equal "query-1", tool_message.fetch("tool_call_id")
    assert_equal [{ "id" => @second.id }, { "id" => @first.id }], JSON.parse(tool_message.fetch("content"))
  end

  def test_partial_root_in_an_interrupted_response_is_reported
    provider = Object.new
    provider.define_singleton_method(:stream) do |**_args, &emit|
      emit.call(JSON.generate(op: "add", path: "/root", value: "missing"))
    end
    error = assert_raises(OrderAgent::Error) { run_stream(1, provider) }
    assert_equal "The provider did not produce a dashboard.", error.message
  end

  def test_unknown_component_and_cycles_are_rejected
    unknown = Object.new
    unknown.define_singleton_method(:stream) do |**_args, &emit|
      emit.call(JSON.generate(op: "add", path: "/elements/unknown", value: { type: "Unregistered", props: {}, children: [] }))
    end
    assert_raises(OrderAgent::Error) { run_stream(1, unknown) }

    cycle = Object.new
    cycle.define_singleton_method(:stream) do |**_args, &emit|
      [
        ["/elements/a", { type: "OrderDashboard", props: {}, children: [] }],
        ["/elements/b", { type: "OrderDashboard", props: {}, children: [] }],
        ["/elements/b/children/-", "a"],
        ["/elements/a/children/-", "b"]
      ].each { |path, value| emit.call(JSON.generate(op: "add", path:, value:) + "\n") }
    end
    assert_raises(OrderAgent::Error) { run_stream(1, cycle) }
  end

  def test_parent_can_reference_a_child_defined_by_a_later_patch
    updates = [
      patch("/elements/dashboard", { type: "OrderDashboard", props: {}, children: ["card"] }),
      patch("/root", "dashboard"),
      patch("/elements/card", { type: "OrderCard", props: {} })
    ]
    provider = Object.new
    provider.define_singleton_method(:stream) { |**_args, &emit| updates.each(&emit) }

    lines = run_stream(1, provider)

    assert_equal ["card"], lines.first.dig("value", "children")
    assert_equal [], lines.last.dig("value", "children")
  end

  def test_live_configuration_requires_an_explicit_key
    assert_instance_of OrderAgent::Replay, OrderAgent.configured_provider({})
    assert_raises(OrderAgent::Error) { OrderAgent.configured_provider({ "JSON_RENDER_RAILS_PROVIDER" => "live" }) }
    assert_raises(OrderAgent::Error) { OrderAgent.configured_provider({ "JSON_RENDER_RAILS_REPLAY_DELAY" => "invalid" }) }
  end

  private

  def run_stream(account_id, provider)
    agent = OrderAgent.new(resources: @resources, catalog: @catalog, ability: Ability.new(account_id), provider:, today: @today)
    lines = []
    agent.stream("Show my order counts by status this month, and list my five newest orders.") { |line| lines << JSON.parse(line) }
    lines
  end

  def props_for(lines, type)
    lines.filter_map do |line|
      value = line["value"]
      value["props"] if value.is_a?(Hash) && value["type"] == type
    end
  end

  def patch(path, value)
    JSON.generate(op: "add", path:, value:) + "\n"
  end
end
