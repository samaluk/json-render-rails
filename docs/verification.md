# Reproduce the verification

The checked-in lockfiles pin the dependencies for this release. Development
and verification use Ruby 4.0.10 and Bundler 4.0.20. The browser adapter is
ESM. SQLite belongs to the playground and test fixtures.

```sh
bin/setup
npx playwright install chromium
bin/test
```

## Verified dependency versions

| Layer | Exact versions |
| --- | --- |
| Rails rendering and data | Rails 8.1.4.1, ViewComponent 4.25.0, CanCanCan 3.7.1 |
| Prop documentation | YARD 0.9.46 reads constructor parameter comments when generating a catalog |
| Ruby typing | Sorbet and sorbet-runtime 0.6.13743, Tapioca 0.20.0 |
| Rails JavaScript integrations | turbo-rails 2.0.23, stimulus-rails 1.3.4 |
| Browser | @hotwired/stimulus 3.2.2, @hotwired/turbo-rails 8.0.23 |
| Spec behavior and reference | @json-render/core and @json-render/react 0.24.0 |
| JSON Schema conversion | Zod 4.6.7, imported by the adapter for the catalog conversion and bundled for Importmap |
| Demo and data tests | sqlite3 gem 2.10.2 |
| Generated schedules | @anomaly/tear 0.4.0, a development dependency of the repository |

## Checks

The steps below can also run individually.

| Command | What it checks |
| --- | --- |
| `bin/test-ruby` | Ruby contracts, rendering, queries, authorization and application-level boundaries |
| `npm test` | SpecStream, local browser behavior, [generated schedules](#generated-schedules) and comparison with the matching React package |
| `bin/conformance` | Differential behavior against the pinned React renderer |
| `bin/typing` | A typed Rails app that generates gem and slot RBIs, runs Sorbet, and exercises DTOs and authorized records |
| `bin/test-browser` | A seeded Rails app in Chromium with incremental HTML, native controls, Turbo navigation and a short run of generated schedules |
| `npm run build:site` | Builds the six-checkpoint Stream Atlas, two-account report, HTML guides and Markdown in `.build/site/` |
| `npm run test:site` | Checks links and fragments, then exercises checkpoint replay, component inspection, the interactive report, navigation and code copying in desktop and mobile Chromium |
| `bin/build` | A Ruby gem and matching npm archive in `pkg/` |
| `bin/verify-consumer` | Builds both archives and installs them into a new temporary consumer outside the repository |

The independent consumer uses a separate Gemfile and JavaScript project,
installs the local archives and their dependencies in a temporary gem home,
requests a real Rails route, and checks the
escaped ViewComponent response and its element key. It imports the npm
package against the consumer's Stimulus installation and checks the
browser bundle against the copy shipped in the gem. Propshaft 1.3.2 and
importmap-rails 2.2.3 serve the fingerprinted gem bundle and the
consumer's Stimulus 3.2.2 through Rails' standard import map. The check
also follows relative documentation links in both packages. To verify
a specific pair of archives, pass their paths to `bin/verify-consumer`.
Set `CLEAN_CONSUMER=1` to install the Ruby dependencies into the temporary
gem home without access to the development gem installation.

The [compatibility tracker](compatibility.md) describes the upstream features
covered and the differences that matter to applications. The [playground
guide](playground.md) explains how to repeat the live provider path.

## Generated schedules

[Tear](https://github.com/anomalyco/tear) generates inputs for the shipped
parser and Stimulus controller, shrinks a failure to its simplest case and
prints a command that replays it.

| File | What varies |
| --- | --- |
| `test/js/spec_stream.property.test.mjs` | Patches, ignored lines, line endings, the final newline and byte splits, including splits inside UTF-8 characters |
| `test/js/lifecycle.property.test.mjs` | Chunks, partial renders, edits, failures, overlapping generations, moved widgets and Turbo removal or restoration, in jsdom with HTML from a real Rails process |
| `test/browser/lifecycle.spec.mjs` | A smaller set of the same events in Chromium with the playground's Rails renders and Turbo's own cache |

The lifecycle test also loads the controller with one source line changed,
for six different regressions. Tear has to find each one, shrink it,
reproduce it from its token, and see the unmodified controller pass the
same input.

Failures print a `PBT_REPLAY` command. Node failures are also saved in the
ignored `.tear-failures/` directory and run first next time. The default
seeds are fixed, so CI checks the same cases on every change. Choose another
seed and more cases to search further.

```sh
PBT_SEED=7 PBT_PROFILE=nightly node --test test/js/lifecycle.property.test.mjs
PBT_SEED=7 PBT_MAX_RUNS=50 bin/test-browser lifecycle
```

A Node token replays the whole schedule, because the test decides when
every response arrives and the page has no timers. Steps in one task share
the order JavaScript gives their promise reactions. In Chromium the token
replays the same actions and response order. Rails, layout and Chromium's
own task timing stay outside its control. Neither covers real network
buffering or browsers other than Chromium.

A bound control keeps its edit until the generator changes that value or a
new generation supplies one. Before a new generation's first render, its
state applies to the previous HTML, so the tests only compare a control
with its state after that render.

`@anomaly/tear-browser` 0.4.0 was also tried with real Turbo and recorded
Rails HTML. It replayed exactly and shrank a planted bug to six steps. It
needs Bun, a second Chromium build and recorded responses in place of
Rails. Its scheduler does not see same-origin requests, which the adapter
requires, and the form's `FormData` body never arrived. Both needed a
replacement `fetch`. The Playwright test covers the same events against
real Rails.

## Build the documentation site

The static site build uses Ruby to render both sample accounts and Node.js to
compile the example and guides. After `bundle install` and `npm ci`, build
the site and preview it with Python’s static HTTP server.

```sh
npm run build:site
python3 -m http.server 5302 --bind 127.0.0.1 --directory .build/site
```

Open `http://127.0.0.1:5302`. The exported site includes the HTML pages,
raw Markdown, source examples, third-party notices and `llms.txt`. The
demo works on a static host without a Rails server or provider key.

For deployment, choose **GitHub Actions** in the repository’s Pages
settings. The workflow uses the repository and Pages URLs supplied by
GitHub. For another static host, set `SITE_BASE_URL` to the site root
(including its project subpath) and `SITE_REPOSITORY_URL` to the public
source repository before building. Set `SITE_PLAYGROUND_URL` to display
a link to a separately hosted Rails playground on the examples page.

## Initial source verification

The December 8, 2026 verification used Ruby 4.0.10, Node.js 26.14.0
and npm 11.21.3 on x86-64 Linux.

| Check | Observed result |
| --- | --- |
| Ruby | 33 tests and 198 assertions passed with zero skips. Covered rendering, catalog inference, typed slots, separate accounts, field permissions, reference resolution and both provider adapters. |
| JavaScript and compatibility | 31 Node tests passed. These include the grouped React conformance suite with 20 individual behavior comparisons. |
| Browser | All six Chromium tests passed. Rails returned intermediate HTML while the stream was open. The same focused checkbox survived a later update, and toggling it after generation issued zero requests. Switching the Turbo Frame changed both the counts and the five recent orders. |
| Sorbet and Tapioca | Generated gem and slot RBIs, verified regeneration, and passed the valid examples. Sorbet rejected all three deliberately invalid DTO, slot and record calls. |
| Packages | Both source-built archives installed in a separate Rails app. Verified an HTTP response, Importmap/Propshaft resolution, the npm exports and byte-identical JS bundles. |
| Documentation | Built 11 HTML pages, raw Markdown, a two-account interactive example and the agent index. Three site tests passed under a GitHub Pages project subpath, including desktop and mobile Chromium interactions. |

The live check sent the example prompt to Claude Haiku 4.5 through a
configured OpenAI-compatible endpoint using synthetic North Studio orders.
Rails served a dashboard with an operable toggle before the first order.
Across 26 streamed patches, the render endpoint progressed from zero to
five cards. The final strict render returned HTTP 200 with two delivered,
two pending and two shipped orders, the five newest North Studio orders
in order, and their five details. The check found no South Studio order
or private note in the markup.

Provider output varies. A separate live completion reached the render
endpoint with an invalid spec and received HTTP 422. The repeatable browser
suite uses replay and checks the tenant switch independently of model output.

## Publish a release

The gem and npm package share one version with upstream's major and minor.
Start a new line at the upstream patch. Within the line, use the higher
of the upstream patch and the last adapter patch plus one. For example,
if the adapter already shipped `0.24.2` when upstream ships `0.24.1`,
the next adapter release is `0.24.3`.

For a release-worthy PR, update `lib/json_render_rails/version.rb`,
`packages/stimulus/package.json` and both lockfiles together. Set
`JsonRenderRails::UPSTREAM_VERSION` to the exact Core npm version and
record the Core and React versions and upstream commit in
`docs/releases/VERSION.md` with upgrade notes. Keep versions on
documentation-only changes and retry a partial release from its original
commit with the same version.

Wait for the reviewed PR to merge and verification to succeed on the
merged default-branch commit. Run **Release the gem and Stimulus adapter**
with the full commit SHA. Leave `publish` off to test the build and produce
the archives. Select `publish` to enable the registry steps. The workflow
checks the version, tests and installs both archives, and uploads them as
`packages-COMMIT`. It verifies any existing public version against the
tested bytes before skipping it. After both are public, it downloads them,
checks and installs them together, and creates `vVERSION` and the GitHub
release at that commit. [Release workflow](https://github.com/samaluk/json-render-rails/actions/workflows/release.yml).

### Set up the registries for the first release

1. From an existing RubyGems account, create a pending trusted publisher
   for gem `json-render-rails`, repository owner `samaluk`, repository
   `json-render-rails`, and workflow `release.yml`. Leave the environment
   blank. Set the GitHub Actions repository variable `RUBYGEMS_OWNER_ID`
   to the numerical RubyGems user ID. RubyGems converts the pending entry
   after the first successful push. [RubyGems trusted publishing](https://guides.rubygems.org/trusted-publishing/#pushing-a-new-gem-with-a-trusted-publisher).
2. npm requires the package to exist before you can configure a trusted
   publisher. Sign in to the npm account that owns `@samaluk`.
   From the workflow run for the exact merged commit,
   download `packages-COMMIT` and check its SHA-256 against the **Record the
   version and archive digests** step. Publish the tested 0.24.0 archive with
   an interactive npm session and account 2FA.

   ```sh
   npm login --auth-type=web --registry=https://registry.npmjs.org/
   npm publish ./samaluk-json-render-rails-stimulus-0.24.0.tgz --access public --ignore-scripts --registry=https://registry.npmjs.org/
   ```

   For subsequent npm versions, add a GitHub Actions trusted publisher for
   `samaluk/json-render-rails`, workflow `release.yml`, with direct
   publishing enabled and the environment blank. Set it up within the two
   days before the first OIDC publish so the configuration stays valid.
   [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

If a step fails, rerun the failed jobs from the same publishing run. The
workflow uses the original commit and checks both registries again before
attempting a push. For registry propagation delays, rerun once the
missing version is publicly visible. Stop if an existing version or tag
differs from the tested archive or commit.
