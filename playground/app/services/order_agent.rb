# frozen_string_literal: true

require "json"

class OrderAgent
  class Error < StandardError; end

  MAX_QUERY_CALLS = 8
  MAX_PROMPT_BYTES = 2_000
  MAX_OUTPUT_BYTES = 128 * 1024
  MAX_LINES = 200
  MAX_LINE_BYTES = 16 * 1024
  PATCH_KEYS = %w[op path value].freeze
  ELEMENT_KEY = /[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}/
  ELEMENT_PATH = %r{\A/elements/(#{ELEMENT_KEY})(?:/(children|slots/(#{ELEMENT_KEY}))/-)?\z}
  DASHBOARD_SCAFFOLD = <<~JSONL
    {"op":"add","path":"/state","value":{"details":false}}
    {"op":"add","path":"/elements/dashboard","value":{"type":"OrderDashboard","props":{"title":"Your orders"},"children":[],"slots":{"controls":[],"metrics":[]}}}
    {"op":"add","path":"/elements/details-toggle","value":{"type":"OrderDetailsToggle","props":{"label":"Show order details","checked":{"$bindState":"/details"}},"children":[]}}
    {"op":"add","path":"/elements/dashboard/slots/controls/-","value":"details-toggle"}
    {"op":"add","path":"/root","value":"dashboard"}
  JSONL

  def self.configured_provider(env = ENV)
    case env.fetch("JSON_RENDER_RAILS_PROVIDER", "replay")
    when "replay"
      delay = Float(env.fetch("JSON_RENDER_RAILS_REPLAY_DELAY", "0.08"), exception: false)
      raise Error, "Set JSON_RENDER_RAILS_REPLAY_DELAY between 0 and 2 seconds." unless delay&.between?(0, 2)

      Replay.new(delay:)
    when "live"
      OpenAi.new(
        api_key: env.fetch("JSON_RENDER_RAILS_API_KEY", ""),
        base_url: env.fetch("JSON_RENDER_RAILS_BASE_URL", "https://api.openai.com/v1"),
        model: env.fetch("JSON_RENDER_RAILS_MODEL", "gpt-5-mini")
      )
    else
      raise Error, "Choose replay or live for JSON_RENDER_RAILS_PROVIDER."
    end
  end

  def initialize(resources:, ability:, catalog:, context: nil, provider: self.class.configured_provider, today: Date.current)
    @resources = resources
    @ability = ability
    @catalog = catalog
    @context = context
    @provider = provider
    @today = today
  end

  def stream(prompt)
    raise Error, "Enter a prompt of at most 2,000 bytes." unless
      prompt.is_a?(String) && !prompt.strip.empty? && prompt.bytesize <= MAX_PROMPT_BYTES

    calls = 0
    query = lambda do |input|
      calls += 1
      raise Error, "The provider exceeded the query limit." if calls > MAX_QUERY_CALLS

      @resources.query(input, ability: @ability, context: @context)
    rescue JsonRenderRails::Resources::Error
      { "error" => "Query rejected. Check the permitted fields, operations and input types." }
    end

    contract = @catalog.contract
    output = PatchOutput.new(contract.fetch("components")) { |line| yield line }
    @provider.stream(prompt:, catalog: contract, today: @today, query:, tool: @resources.tool_definition) do |chunk|
      output.push(chunk)
    end
    output.finish
  end

  # The generator uses a small append-only subset of RFC 6902. The browser
  # compiles it with upstream SpecStream and Rails validates resolved props.
  class PatchOutput
    def initialize(components, &emit)
      @components = components
      @emit = emit
      @buffer = +""
      @bytes = 0
      @lines = 0
      @parents = {}
      @slots = {}
      @root = nil
      @state_initialized = false
    end

    def push(chunk)
      @bytes += chunk.bytesize
      raise Error, "The provider exceeded the output limit." if @bytes > MAX_OUTPUT_BYTES

      @buffer << chunk
      while (newline = @buffer.index("\n"))
        accept(@buffer.slice!(0..newline).strip)
      end
      raise Error, "A provider output line is too long." if @buffer.bytesize > MAX_LINE_BYTES
    end

    def finish
      accept(@buffer.strip)
      raise Error, "The provider did not produce a dashboard." unless @root && @slots.key?(@root)
      raise Error, "The provider left an undefined dashboard element." unless (@parents.keys - @slots.keys).empty?
    end

    private

    def accept(line)
      return if line.empty? || line.match?(/\A```(?:spec|jsonl|json)?\z/)

      @lines += 1
      raise Error, "The provider exceeded the patch limit." if @lines > MAX_LINES
      raise Error, "A provider output line is too long." if line.bytesize > MAX_LINE_BYTES

      patch = JSON.parse(line, max_nesting: 30)
      unless patch.is_a?(Hash) && patch.keys.sort == PATCH_KEYS && patch["op"] == "add" &&
          patch["path"].is_a?(String) && valid_patch?(patch["path"], patch["value"])
        raise Error, "The provider returned an invalid dashboard patch."
      end

      @emit.call(JSON.generate(patch) + "\n")
    rescue JSON::ParserError
      raise Error, "The provider returned malformed dashboard JSON.", cause: nil
    end

    def valid_patch?(path, value)
      case path
      when "/root"
        return false if @root || !element_key?(value) || @parents[value]

        @root = value
        true
      when "/state"
        # The sample owns one browser-local toggle.
        return false if @state_initialized || value != { "details" => false }

        @state_initialized = true
      when ELEMENT_PATH
        key, append, slot = Regexp.last_match.captures
        if append
          @slots.key?(key) && link(key, value, slot)
        else
          define_element(key, value)
        end
      else
        false
      end
    end

    def define_element(key, value)
      return false if !element_key?(key) || @slots.key?(key) || !value.is_a?(Hash) ||
        !@components.key?(value["type"]) || !value["props"].is_a?(Hash) ||
        (value.keys - %w[type props children slots visible]).any?
      return false if value.key?("visible") && value["visible"] != { "$state" => "/details" }

      children = value.fetch("children", [])
      slots = value.fetch("slots", {})
      slot_definitions = @components.fetch(value["type"]).fetch("slots", {})
      return false unless children.is_a?(Array) && slots.is_a?(Hash) &&
        slots.all? { |name, entries| slot_definitions.key?(name) && entries.is_a?(Array) }

      @parents[key] ||= nil
      value["children"] = children
      @slots[key] = slots.keys.to_h { |name| [name, slot_definitions.fetch(name)["collection"]] }
      children.all? { |child| link(key, child, nil) } &&
        slots.all? { |name, entries| entries.all? { |child| link(key, child, name) } }
    end

    def link(parent, child, slot)
      return false unless element_key?(child) && @parents[child].nil? && child != @root
      return false if slot && (!@slots.fetch(parent).key?(slot) || @slots.fetch(parent).fetch(slot) == :full)

      ancestor = parent
      while ancestor
        return false if ancestor == child

        ancestor = @parents[ancestor]
      end
      @parents[child] = parent
      @slots.fetch(parent)[slot] = :full if slot && !@slots.fetch(parent)[slot]
      true
    end

    def element_key?(value)
      value.is_a?(String) && value.match?(/\A#{ELEMENT_KEY}\z/) &&
        !%w[constructor prototype __proto__].include?(value)
    end
  end
end
