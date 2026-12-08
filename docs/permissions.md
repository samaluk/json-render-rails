# Resource permissions

`JsonRenderRails::Resources` exposes a structured, read-only query tool over explicitly registered Active Record models. Use the same registry for the agent's queries and the renderer's record references.

```ruby
resources = JsonRenderRails::Resources.new do |registry|
  registry.expose :orders, model: Order,
    fields: %i[id status created_at total_cents],
    reference_fields: %i[id status created_at],
    action: :read,
    scope: ->(relation, account) { relation.where(account_id: account.id) }
end
```

Build the ability and select the account from your authenticated request as you would for the surrounding Rails action. For example, a controller can use `current_ability` and `current_account` and pass both when invoking an agent tool. For a queued run or streaming request, reload the authenticated user and their authorized account in the app before constructing the current ability.

```ruby
resources.query(tool_input, ability: current_ability, context: current_account)
```

`Resources#tool_definition` produces a `query_resources` function definition in JSON Chat Completions format. The definition derives its resource and field names from the registry. `Resources#catalog` exposes the field types and enum values. You can build a registry per workflow when the list of exposed resource or field names is itself sensitive.

## Query vocabulary

A query is a JSON object. Its keys and the keys of each filter, sort and aggregate are checked against the supported vocabulary. Here are two inputs for the same registry.

```json
{
  "resource": "orders",
  "select": ["id", "status", "created_at"],
  "filters": [
    {"field": "created_at", "op": "gte", "value": "2026-12-01T00:00:00Z"},
    {"field": "created_at", "op": "lt", "value": "2027-01-01T00:00:00Z"}
  ],
  "sort": [
    {"field": "created_at", "direction": "desc"},
    {"field": "id", "direction": "desc"}
  ],
  "limit": 5
}
```

```json
{
  "resource": "orders",
  "filters": [
    {"field": "created_at", "op": "gte", "value": "2026-12-01T00:00:00Z"},
    {"field": "created_at", "op": "lt", "value": "2027-01-01T00:00:00Z"}
  ],
  "group_by": ["status"],
  "aggregates": [{"op": "count", "as": "count"}],
  "sort": [{"field": "status", "direction": "asc"}]
}
```

| Input | Behavior |
| --- | --- |
| `resource` | Required name of a registered resource. |
| `select` | Named fields returned for each row. Defaults to the exposed fields. A field denied on a row is omitted. |
| `filters` | Up to 12 predicates combined with AND. Operators are `eq`, `neq`, `lt`, `lte`, `gt`, `gte`, `in` and `not_in`. `eq` and `neq` accept `null` as a SQL null check. Each `in` or `not_in` takes 1–50 non-null values. |
| `sort` | Up to four fields with `asc` or `desc`. Use a permitted tie-break field when you need stable ordering. In aggregate queries, sort fields must be grouped. |
| `limit` | An integer from 1 to 100. Defaults to 20. It bounds the number of rows or groups returned. |
| `group_by` | Up to four unique fields. Use with `aggregates`. |
| `aggregates` | Up to eight calculations with unique identifier aliases in `as`. `count` accepts an optional `field`. With a field, it counts non-null values. Without a field, it counts rows. `sum` and `avg` require a numeric field. `min` and `max` require an ordered field. |

Query results are arrays of JSON-ready hashes. Ungrouped aggregates return a single row. Aggregate queries use grouped fields and named calculations in their result, so supplying `select` is invalid. SQL comparison and null semantics apply. Filters accept JSON scalars in the field's own type, Rails enum names, ISO dates, and ISO timestamps with a timezone. Projections support exposed scalar database columns, and Rails handles its usual JSON encoding for dates and decimals.

Malformed input and unsupported queries raise `JsonRenderRails::Resources::Error`. The vocabulary covers direct scalar columns with a single-column primary key. Composite keys, single-table inheritance, offsets, agent-selected joins, virtual attributes, raw SQL, and mutations are unsupported. Record and group limits bound output size. Database scans still depend on the chosen filters, table sizes and indexes. Set input byte limits, query timeouts, and request budgets at the app boundary.

## Row and field rules

`Model.accessible_by(current_ability, action)` is the base SQL permission for every request. The optional resource `scope:` further restricts that relation. Every registered scope is intersected by primary key with the existing relation, preserving the original authorization constraints even if the app scope uses `unscoped`. Authorization conditions written by the app in CanCanCan may use associations. The agent query remains limited to a single resource. For writes, use the app's controllers, CanCanCan authorization and normal persistence workflows.

The tool applies `ability.can?(action, record, field)` to each projected field. A row-varying field rule can therefore produce keys that appear only on some rows. Use `present?` or `key?` as appropriate in the consumer to distinguish an omitted field from a returned `nil`.

Filters, sorts, grouping and aggregation can disclose a field through their effect on the result. They require the field permission to cover the authorized row set. The adapter conservatively rejects operations on fields whose permission may vary by row unless you supply a `query_scopes:` entry for the field. Each entry must be an app-authored callable that receives the current relation and the trusted context, then returns a same-model SQL relation containing only rows on which the field is authorized. Multiple participating field scopes intersect. The callback can narrow conditional access and a field with a decisive denial remains unavailable.

```ruby
# This scope must imply the same field permission the app grants in CanCanCan.
# For example, the app permits viewing totals only after an order ships.
registry.expose :orders, model: Order,
  fields: %i[id status total_cents],
  query_scopes: { total_cents: ->(orders, _account) { orders.where(status: :shipped) } }
```

CanCanCan rules must support both the SQL query and the per-record authorization check. Ruby-only blocks and SQL-only rules fail closed. For rules that have both a SQL scope and a Ruby check, the app must keep the checks equivalent. The adapter uses rule metadata from CanCanCan 3.7.1 to detect potentially differing field permission rules and uses `accessible_by` and `can?` for actual authorization.

## Record references

A reference is a JSON object such as `{"resource":"orders","id":123}`. Pass the ID in its column's JSON type. An integer key uses a JSON integer, while a string or UUID key uses a string. At render time, resolve using the current ability and authenticated context. The resolver reapplies the row scope and checks every field in `reference_fields:` under that ability. The configured fields default to all exposed fields. Unknown resources, malformed IDs, missing rows and denied rows all report `Record reference unavailable`.

The return value stays inside Rails. Configure `reference_fields:` to cover every exposed field a record-taking component presents. Keep privileged columns, unscoped association data, and model objects out of HTML and out of tool results. The component remains responsible for any additional application-specific authorization it performs when rendering its own data.
