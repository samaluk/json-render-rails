# frozen_string_literal: true

return unless defined?(::ViewComponent::Base)

require "json_render_rails/reflection"

module Tapioca
  module Dsl
    module Compilers
      class JsonRenderRailsSlots < Compiler
        extend T::Generic

        ConstantType = type_member { { fixed: T.class_of(::ViewComponent::Base) } }

        class << self
          def gather_constants
            descendants_of(::ViewComponent::Base).select do |component|
              component.name && !slots(component).empty?
            end
          end

          def slots(component)
            component.registered_slots.filter_map do |name, definition|
              next if definition.key?(:renderable_hash)

              setter = ::JsonRenderRails::Reflection.slot_setter(name, definition)
              next unless generated?(component, setter, :renders_one, :renders_many)

              [name, definition, setter]
            end
          end

          def generated?(component, name, *declarations)
            return false unless component.public_method_defined?(name, false)

            source = component.instance_method(name).source_location&.first
            declarations.any? do |declaration|
              source && source == ::ViewComponent::Slotable::ClassMethods.instance_method(declaration).source_location&.first
            end
          end
        end

        def decorate
          root.create_path(constant) do |scope|
            self.class.slots(constant).each do |name, definition, setter|
              callable = ::JsonRenderRails::Reflection.slot_callable(constant, definition)
              parameters = callable ? compile_method_parameters_to_rbi(callable) : []
              unless callable && ::JsonRenderRails::Reflection.parameters(callable).any? { |kind, _| kind == :block }
                parameters << create_block_param("block", type: "T.untyped")
              end
              scope.create_method(setter.to_s, parameters: parameters, return_type: "::ViewComponent::Slot")

              content_setter = :"#{setter}_content"
              if self.class.generated?(constant, content_setter, :renders_one, :renders_many)
                scope.create_method(content_setter.to_s,
                  parameters: [create_param("content", type: "T.untyped")], return_type: "T.self_type")
              end

              if definition[:collection] && self.class.generated?(constant, :"with_#{name}", :renders_many)
                scope.create_method("with_#{name}",
                  parameters: [
                    create_param("collection_args", type: "T::Array[T.untyped]"),
                    create_block_param("block", type: "T.untyped")
                  ],
                  return_type: "T::Array[::ViewComponent::Slot]")
              end

              generated_readers = constant.const_get(:GeneratedSlotMethods, false)
              if generated_readers.public_method_defined?(name, false) && constant.instance_method(name).owner == generated_readers
                type = definition[:collection] ? "T::Array[::ViewComponent::Slot]" : "T.nilable(::ViewComponent::Slot)"
                scope.create_method(name.to_s, return_type: type)
              end

              predicate = :"#{name}?"
              if generated_readers.public_method_defined?(predicate, false) && constant.instance_method(predicate).owner == generated_readers
                scope.create_method(predicate.to_s, return_type: "T::Boolean")
              end
            end
          end
        end
      end
    end
  end
end
