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
| Spec behavior and reference | @json-render/core and @json-render/react 0.23.2 |
| JSON Schema conversion | Zod 4.6.7, imported by the adapter for the catalog conversion and bundled for Importmap |
| Demo and data tests | sqlite3 gem 2.10.2 |

## Checks

The steps below can also run individually.

| Command | What it checks |
| --- | --- |
| `bin/test-ruby` | Ruby contracts, rendering, queries, authorization and application-level boundaries |
| `npm test` | SpecStream, local browser behavior and comparison with the matching React package |
| `bin/conformance` | Differential behavior against the pinned React renderer |
| `bin/typing` | A typed Rails app that generates gem and slot RBIs, runs Sorbet, and exercises DTOs and authorized records |
| `bin/test-browser` | A seeded Rails app in Chromium with incremental HTML, native controls and Turbo navigation |
| `npm run build:site` | HTML, Markdown and agent discovery pages in `.build/site/` |
| `bin/build` | A Ruby gem and matching npm archive in `pkg/` |
| `bin/verify-consumer` | Builds both archives and installs them into a new temporary consumer outside the repository |

The independent consumer uses a separate Gemfile and JavaScript project,
installs the local archives, requests a real Rails route, and checks the
escaped ViewComponent response and its element key. It imports the npm
package against the consumer's Stimulus installation and checks the
browser bundle against the copy shipped in the gem. Propshaft 1.3.2 and
importmap-rails 2.2.3 serve the fingerprinted gem bundle and the
consumer's Stimulus 3.2.2 through Rails' standard import map. The check
also follows relative documentation links in both packages. To verify
a specific pair of archives, pass their paths to `bin/verify-consumer`.

The [compatibility tracker](compatibility.md) describes the upstream features
covered and the differences that matter to applications. The [playground
guide](playground.md) explains how to repeat the live provider path.

## Verification results for 0.1.0

The December 8, 2026 verification used Ruby 4.0.10, Node.js 26.14.0
and npm 11.21.3 on x86-64 Linux.

| Check | Observed result |
| --- | --- |
| Ruby | 33 tests and 198 assertions passed with zero skips. Covered rendering, catalog inference, typed slots, separate accounts, field permissions, reference resolution and both provider adapters. |
| JavaScript and compatibility | 31 Node tests passed. These include the grouped React conformance suite with 20 individual behavior comparisons. |
| Browser | All six Chromium tests passed. Rails returned intermediate HTML while the stream was open. The same focused checkbox survived a later update, and toggling it after generation issued zero requests. Switching the Turbo Frame changed both the counts and the five recent orders. |
| Sorbet and Tapioca | Generated gem and slot RBIs, verified regeneration, and passed the valid examples. Sorbet rejected all three deliberately invalid DTO, slot and record calls. |
| Packages | Both 0.1.0 archives installed in a separate Rails app. Verified an HTTP response, Importmap/Propshaft resolution, the npm exports and byte-identical JS bundles. |
| Documentation | Built ten HTML pages, raw Markdown, the examples index and agent instructions. |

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
