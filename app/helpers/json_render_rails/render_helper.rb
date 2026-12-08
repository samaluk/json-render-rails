# frozen_string_literal: true

module JsonRenderRails
  module RenderHelper
    def json_render(spec, catalog:, resources: nil, ability: nil, context: nil, partial: false)
      Renderer.new(view_context: self, catalog: catalog, resources: resources, ability: ability, context: context)
        .render(spec, partial: partial)
    end
  end
end
