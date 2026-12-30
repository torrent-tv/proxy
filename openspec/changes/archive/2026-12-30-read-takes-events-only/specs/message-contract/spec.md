## MODIFIED Requirements

### Requirement: A message is checked before anything uses it

`read(text, { source, types, framed })` SHALL never throw. It SHALL return `{ event }` for a valid
event and otherwise `{ reason, type, path }`, with the first reason that applies, in this order:

| `reason` | When | `path` |
|---|---|---|
| `size` | the text has more than 262 144 bytes in UTF-8 | empty |
| `json` | it is no text, no JSON, or no JSON object | empty |
| `type` | `type` is not the prefix and a name in `types` | `/type` |
| `source` | `source` is not the expected sender | `/source` |
| `schema` | an attribute is missing, wrong or not one of the seven, or `data` does not match the type's schema | the JSON pointer of the first wrong field |
| `id` | the request id of a `*.sync` event, the first element of its `data`, is a text longer than the library makes it: 12 bytes in UTF-8 in a message 2 or 3 (the second element), 17 in every other | `/data/0` |

The returned `type` SHALL be empty for `size` and `json`; for `type` the text as it was sent, prefix included, or empty when
it is no text; for `source`, `schema` and `id` the type without the prefix.

The two lengths are those of TinyBase 10.1.0 (`design.md`, "Request ids"). `receive` of a writer and of a reader SHALL get only events
that `read` returned, so nothing of a message with a longer id is kept, answered or given to the library.

#### Scenario: Each bad message (AC 2.2)
- **WHEN** `read` gets broken JSON, `null`, a number, an unknown type, a known type outside `types`,
  another sender, or, for each type, a valid event with one field missing, of a wrong type or added
- **THEN** it returns the reason of the table, and no `event`

#### Scenario: A request id longer than the library makes it (AC 2.2)
- **WHEN** `read` gets, for each `*.sync` type, an otherwise valid event with a request id of 13 bytes in a message 2 or 3, of 18 bytes in
  a message 0, 1 or 4 to 8, or of 261 000 bytes in any of them, or an id of fewer characters whose UTF-8 is longer than the bound
- **THEN** it returns the reason `id`, the type and the path `/data/0`, and no `event`; the line of the dropped message holds nothing of the id

#### Scenario: The longest request id of an honest side (AC 2.2)
- **WHEN** `read` gets an id of 12 bytes in a message 2 or 3, of 17 bytes in every other, or `null`, and every message that the library
  sends in either direction in the first synchronization and in a change after it
- **THEN** it returns each as an `event`, and the longest ids of the library have 12 and 17 bytes

#### Scenario: A sender not known yet
- **WHEN** `source` is given as `/viewers/`, `/proxies/` or `/servers/`
- **THEN** any well-formed sender of that kind is accepted and one of another kind is refused

#### Scenario: A kind in its old form
- **WHEN** `{ "type": "signal" }` arrives, also when a caller passes `legacy: ["signal"]`
- **THEN** the reason is `type`
