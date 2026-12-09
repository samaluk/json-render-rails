# frozen_string_literal: true

ENV["RAILS_ENV"] = "test"
ENV["PLAYGROUND_TEST_DATABASE"] = %q{":memory:"}
ENV.delete("DATABASE_URL")
ENV.delete("TEST_DATABASE_URL")

require_relative "../../playground/config/application"
require "active_support/testing/time_helpers"

Rails.application.config.logger = Logger.new(File::NULL)
Rails.application.initialize!
ActiveRecord::Schema.verbose = false

include ActiveSupport::Testing::TimeHelpers
include OrderAccess

today = Date.new(2026, 1, 25)
specs = JSON.parse($stdin.read) if ARGV.first == "render"
travel_to(today.midnight) do
  load Rails.root.join("db/schema.rb")
  Rails.application.load_seed
end

samples = User.includes(:account).order(:id).map do |user|
  ability = Ability.new(user)
  context = {user_id: user.id, account_id: user.account_id}
  if specs
    renderer = JsonRenderRails::Renderer.new(view_context: ActionController::Base.new.view_context,
      catalog: order_catalog, resources: order_resources, ability:, context:)
    snapshots = specs.fetch(user.account.name).map { |spec| renderer.render(spec).to_s }
    {account: user.account.name, snapshots:}
  else
    agent = OrderAgent.new(resources: order_resources, ability:, catalog: order_catalog, context:,
      provider: OrderAgent::Replay.new(delay: 0), today:)
    patches = +""
    agent.stream("Show my order counts by status this month, and list my five newest orders.") do |line|
      patches << line
    end
    {account: user.account.name, patches:}
  end
end

puts JSON.generate(samples)
