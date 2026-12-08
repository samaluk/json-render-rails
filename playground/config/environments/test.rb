Rails.application.configure do
  config.enable_reloading = false
  config.eager_load = false
  config.active_record.dump_schema_after_migration = false
  config.consider_all_requests_local = true
end
