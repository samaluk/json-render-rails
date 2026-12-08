class OrderStreamsController < ApplicationController
  include ActionController::Live
  include OrderAccess

  def create
    prompt = params[:prompt]
    return head :bad_request unless prompt.is_a?(String) && prompt.present? && prompt.bytesize <= OrderAgent::MAX_PROMPT_BYTES

    response.headers["Content-Type"] = "application/x-ndjson"
    response.headers["Cache-Control"] = "no-store"
    response.headers["Last-Modified"] = Time.now.httpdate
    response.headers["X-Accel-Buffering"] = "no"

    write_dashboard(prompt)
  rescue ActionController::Live::ClientDisconnected
    # The request belongs to a Turbo Frame that may have been replaced.
  ensure
    response.stream.close if response.committed?
  end

  private

  def write_dashboard(prompt)
    agent = OrderAgent.new(resources: order_resources, ability: current_ability, catalog: order_catalog, context: order_context)
    agent.stream(prompt) { |line| response.stream.write(line) }
  rescue OrderAgent::Error
    response.stream.write("{\"error\":\"Could not generate the dashboard.\"}\n")
  end
end
