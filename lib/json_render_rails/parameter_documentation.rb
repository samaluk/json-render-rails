# frozen_string_literal: true

module JsonRenderRails
  # Read constructor comments only when producing a generator contract.
  # The per-contract index lets components and slot classes share a source file.
  class ParameterDocumentation
    def initialize
      @files = {}
    end

    def schema_for(props, callable)
      schema = props.schema.deep_dup
      return schema if !callable || schema.fetch("properties").empty?

      method = Reflection.signature(callable)&.method || callable
      path, line = method.source_location
      return schema unless path

      methods = @files[path] ||= index_file(path)
      methods.fetch([line, method.original_name], {}).each do |name, description|
        property = schema.fetch("properties")[name]
        property["description"] = description.dup if property
      end
      schema
    end

    private

    def index_file(path)
      return {} unless File.file?(path)

      source = File.read(path)
      return {} unless source.valid_encoding? && source.include?("@param")

      require "yard"
      methods = {}
      YARD::Parser::Ruby::RubyParser.parse(source, path).root.traverse do |list|
        next unless list.type == :list

        previous = nil
        list.children.each do |statement|
          if statement.def?
            # Sorbet's sig and the Ruby def are sibling statements in the same scope.
            signature_doc = previous.docstring if previous&.call? && previous.method_name(true) == :sig
            tags = param_tags(signature_doc).merge(param_tags(statement.docstring))
            methods[[statement.line, statement.method_name(true)]] = tags unless tags.empty?
          end
          previous = statement
        end
      end
      methods
    rescue Errno::ENOENT, Errno::EACCES, YARD::Parser::ParserSyntaxError
      {}
    end

    def param_tags(comment)
      return {} unless comment

      # Pass only @param entries to YARD's tag parser. Other documentation,
      # including YARD directives, has no role in the generator contract.
      entries = comment.scan(/^@param[ \t]+([^\n]*(?:\n[ \t]+[^\n]*)*)/)
      entries.each_with_object({}) do |(body), descriptions|
        tag = YARD::Tags::DefaultFactory.new.parse_tag_with_types_and_name("param", body)
        if tag.name && tag.text.present?
          descriptions[tag.name.delete_suffix(":")] = tag.text.strip.gsub(/\s+/, " ")
        end
      rescue YARD::Tags::TagFormatError
        next
      end
    end
  end
end
