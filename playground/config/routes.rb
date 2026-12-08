Rails.application.routes.draw do
  root "orders#show"
  post "/generate", to: "order_streams#create", as: :generate_orders, format: false
  post "/render", to: "orders#render_spec", as: :render_orders, format: false
  post "/switch_account", to: "orders#switch_account"
  get "/examples/component", to: "docs_examples#component", as: :component_example
  get "/stimulus.js", to: "playground_assets#stimulus"
  get "/turbo.js", to: "playground_assets#turbo"
  get "/playground.css", to: "playground_assets#stylesheet"
  get "/playground.js", to: "playground_assets#javascript"
  get "/json-render-rails.js", to: "playground_assets#adapter"
end
