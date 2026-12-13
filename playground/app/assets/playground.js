import "@hotwired/turbo-rails"
import { Application } from "@hotwired/stimulus"
import { registerJsonRender } from "@samaluk/json-render-rails-stimulus"

registerJsonRender(Application.start())
