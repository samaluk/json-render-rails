import "@hotwired/turbo-rails"
import { Application } from "@hotwired/stimulus"
import { registerJsonRender } from "@json-render-rails/stimulus"

registerJsonRender(Application.start())
