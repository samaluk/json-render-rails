# frozen_string_literal: true

require "sorbet-runtime"
require "active_support/inflector"

module JsonRenderRails
  # ViewComponent 4.25 stores slot targets in registered_slots.
  module Reflection
    module_function

    def constructor(component)
      method = component.method(:new)
      method.owner == Class ? component.instance_method(:initialize) : method
    end

    def signature(method)
      T::Utils.signature_for_method(method) if method
    end

    def parameters(method)
      signature(method)&.method&.parameters || method&.parameters || []
    end

    def slot_callable(component, definition)
      return definition[:renderable_function] if definition[:renderable_function]

      renderable = definition[:renderable]
      renderable ||= component.const_get(definition[:renderable_class_name]) if definition[:renderable_class_name]
      constructor(renderable) if renderable
    end

    def slot_setter(name, definition)
      name = ActiveSupport::Inflector.singularize(name.to_s) if definition[:collection]
      :"with_#{name}"
    end
  end
end
