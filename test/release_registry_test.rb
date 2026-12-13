# frozen_string_literal: true

require "minitest/autorun"
require "tmpdir"
load File.expand_path("../bin/release-registry", __dir__)

class ReleaseRegistryTest < Minitest::Test
  GEM_API = "https://rubygems.org/api/v2/rubygems/json-render-rails/versions/0.24.0.json"
  GEM_HISTORY = "https://rubygems.org/api/v1/versions/json-render-rails.json"
  NPM_API = "https://registry.npmjs.org/@samaluk%2fjson-render-rails-stimulus"
  GEM_DOWNLOAD = "https://rubygems.org/gems/json-render-rails-0.24.0.gem"
  NPM_DOWNLOAD = "https://registry.npmjs.org/@samaluk/json-render-rails-stimulus/-/json-render-rails-stimulus-0.24.0.tgz"

  def setup
    @directory = Dir.mktmpdir
    @gem_bytes = "\x00test gem\xff".b
    @npm_bytes = "\x00test npm archive\xff".b
    @responses = { GEM_API => nil, GEM_HISTORY => nil, NPM_API => nil }
    @registry = registry("0.24.0")
  end

  def teardown
    FileUtils.remove_entry(@directory)
  end

  def test_first_publish_and_partial_retry
    assert_equal({ gem: "missing", npm: "missing" }, @registry.check)
    public_gem
    assert_equal({ gem: "published", npm: "missing" }, @registry.check)
    @responses[GEM_API] = nil
    public_npm
    assert_equal({ gem: "missing", npm: "published" }, @registry.check)
  end

  def test_confirmation_requires_both_public_downloads_to_match
    download = File.join(@directory, "public")
    public_gem
    error = assert_raises(RuntimeError) { @registry.check(download_to: download) }
    assert_match(/Waiting for public packages: npm/, error.message)
    refute_path_exists download

    public_npm
    @responses[NPM_DOWNLOAD] = "different npm archive"
    error = assert_raises(RuntimeError) { @registry.check(download_to: download) }
    assert_match(/Public download differs/, error.message)
    refute_path_exists download

    @responses[NPM_DOWNLOAD] = @npm_bytes
    assert_equal({ gem: "published", npm: "published" }, @registry.check(download_to: download))
    assert_equal @gem_bytes, File.binread(File.join(download, "json-render-rails-0.24.0.gem"))
    assert_equal @npm_bytes, File.binread(File.join(download, "samaluk-json-render-rails-stimulus-0.24.0.tgz"))
  end

  def test_rejects_an_existing_version_with_a_different_checksum
    public_gem(sha: Digest::SHA256.hexdigest("different gem"))

    error = assert_raises(RuntimeError) { @registry.check }
    assert_match(/RubyGems metadata differs/, error.message)
  end

  def test_rejects_publishing_an_old_version
    @responses[NPM_API] = JSON.generate(versions: { "0.25.0" => {} })
    error = assert_raises(RuntimeError) { @registry.check }
    assert_match(/Refusing to publish 0\.24\.0 with stable 0\.25\.0/, error.message)
  end

  def test_a_new_minor_line_starts_at_the_upstream_patch
    history("0.23.99")

    assert_equal({ gem: "missing", npm: "missing" }, registry("0.24.2", upstream: "0.24.2").check)
    error = assert_raises(RuntimeError) { registry("0.24.3", upstream: "0.24.2").check }
    assert_match(/Expected adapter release 0\.24\.2/, error.message)
    error = assert_raises(RuntimeError) { registry("0.25.2", upstream: "0.24.2") }
    assert_match(/must match upstream/, error.message)
  end

  def test_a_new_patch_uses_the_higher_of_the_upstream_patch_and_next_adapter_patch
    history("0.24.3")

    assert_equal({ gem: "missing", npm: "missing" }, registry("0.24.4", upstream: "0.24.2").check)
    assert_equal({ gem: "missing", npm: "missing" }, registry("0.24.6", upstream: "0.24.6").check)
    error = assert_raises(RuntimeError) { registry("0.24.5", upstream: "0.24.2").check }
    assert_match(/Expected adapter release 0\.24\.4/, error.message)
  end

  def test_a_new_release_waits_for_the_current_partial_release
    @responses[NPM_API] = JSON.generate(versions: { "0.24.0" => {} })

    error = assert_raises(RuntimeError) { registry("0.24.1").check }
    assert_match(/Finish publishing the existing adapter release 0\.24\.0 first/, error.message)
  end

  private

  def registry(version, upstream: "0.24.0")
    File.binwrite(File.join(@directory, "json-render-rails-#{version}.gem"), @gem_bytes)
    File.binwrite(File.join(@directory, "samaluk-json-render-rails-stimulus-#{version}.tgz"), @npm_bytes)
    @responses["https://rubygems.org/api/v2/rubygems/json-render-rails/versions/#{version}.json"] ||= nil
    ReleaseRegistry.new(version:, upstream:, archives: @directory, read: @responses.method(:fetch))
  end

  def history(version)
    @responses[GEM_HISTORY] = JSON.generate([{ number: version, platform: "ruby" }])
    @responses[NPM_API] = JSON.generate(versions: { version => {} })
  end

  def public_gem(sha: Digest::SHA256.hexdigest(@gem_bytes))
    @responses[GEM_API] = JSON.generate(name: "json-render-rails", version: "0.24.0", platform: "ruby", sha:)
    @responses[GEM_DOWNLOAD] = @gem_bytes
  end

  def public_npm
    integrity = "sha512-#{Base64.strict_encode64(Digest::SHA512.digest(@npm_bytes))}"
    release = { name: "@samaluk/json-render-rails-stimulus", version: "0.24.0", dist: { integrity: } }
    @responses[NPM_API] = JSON.generate(versions: { "0.24.0" => release })
    @responses[NPM_DOWNLOAD] = @npm_bytes
  end
end
