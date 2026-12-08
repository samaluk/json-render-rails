# frozen_string_literal: true

class DocsExamplesController < ApplicationController
  def component
    @catalog = JsonRenderRails::Catalog.new([ExampleNoticeComponent])
    @spec = {
      "root" => "message",
      "elements" => {
        "message" => {
          "type" => "ExampleNotice",
          "props" => {"message" => "Your order is ready."}
        }
      }
    }
  end
end
