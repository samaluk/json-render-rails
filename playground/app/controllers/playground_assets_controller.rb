class PlaygroundAssetsController < ActionController::Metal
  include ActionController::Head
  include ActionController::DataStreaming
  def stylesheet
    serve_asset(Rails.root.join("app/assets/playground.css"), "text/css")
  end

  def javascript
    serve_asset(Rails.root.join("app/assets/playground.js"), "text/javascript")
  end

  def adapter
    serve_asset(Rails.root.join("../packages/stimulus/dist/json-render-rails.js"), "text/javascript")
  end

  def stimulus
    serve_asset(Rails.root.join("../node_modules/@hotwired/stimulus/dist/stimulus.js"), "text/javascript")
  end

  def turbo
    serve_asset(Turbo::Engine.root.join("app/assets/javascripts/turbo.js"), "text/javascript")
  end

  private

  def serve_asset(path, type)
    return head :not_found unless File.file?(path)

    send_file path, type: type, disposition: "inline"
  end
end
