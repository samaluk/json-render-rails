# Cap request bodies before Rails parses parameters or formats request logs.
class OrderRequestLimits
  RENDER_LIMIT = 512 * 1024
  FORM_LIMIT = 16 * 1024
  PAYLOAD_TOO_LARGE = [413, {"content-type" => "text/plain"}, ["Request body is too large."]].freeze

  def initialize(app)
    @app = app
  end

  def call(env)
    return @app.call(env) unless env["REQUEST_METHOD"] == "POST"

    limit = env["PATH_INFO"].delete_suffix("/") == "/render" ? RENDER_LIMIT : FORM_LIMIT
    return PAYLOAD_TOO_LARGE if env["CONTENT_LENGTH"].to_i > limit

    input = env["rack.input"]
    if input
      body = input.read(limit + 1)
      return PAYLOAD_TOO_LARGE if body && body.bytesize > limit

      env["rack.input"] = StringIO.new(body || "")
    end

    @app.call(env)
  end
end
