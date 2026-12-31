## MODIFIED Requirements

### Requirement: One document describes every event

`contract/asyncapi.json` SHALL be an AsyncAPI 3.1 document with one closed schema
(`additionalProperties: false`) for the `data` of each event type of `design.md`, "Events",
one for the envelope, and one for each fact of "Facts of this stage". It SHALL be valid
against the schema of AsyncAPI 3.1.0 that the AsyncAPI project publishes in `@asyncapi/specs`,
and each of its references SHALL lead to a place in it. `contract/validators.js` and `contract/validators-inside.js`
SHALL be generated from it by `scripts/build-contract-validators.mjs` and SHALL import nothing. The second SHALL hold the
checks of the messages that stay inside a program, those of the channels `torrentThread`, `cacheWorker` and `page`, and the first SHALL hold
all others; no file that the page loads SHALL import the second.

#### Scenario: The document is valid and complete (AC 2.1)
- **WHEN** `npm test` checks `contract/asyncapi.json` with Ajv against `schemas/3.1.0.json` of `@asyncapi/specs`
- **THEN** there is no error, no reference is left open, and every type the code sends is a message of the document. The code is each file of `services/`
  and `bin/` that imports `write` from `contract/envelope.js`; in it the first argument of each call `write(` (not
  `.write(`) is a literal text, and a call with anything else, or an import under another name, fails the test

#### Scenario: The generated file is current
- **WHEN** the generator runs on the committed document
- **THEN** its output is byte for byte the committed `contract/validators.js` and `contract/validators-inside.js`

## ADDED Requirements

### Requirement: An event between threads is an object

`writeObject(type, source, data, { subject, causationid })` of `contract/inside.js` SHALL return a CloudEvents 1.0.2 event as an object, with a random UUID `id` and the `data` it was given, not a copy.
`readObject(message, { source, types })` SHALL never throw. It SHALL return `{ event }` for a valid event, its `type` without the prefix, and otherwise `{ reason, type, path }`, with the first of the reasons
`json` (it is no object), `type`, `source` and `schema` that applies, in the forms of "A message is checked before anything uses it".

#### Scenario: Memory in an event (AC 2.1)
- **WHEN** an event with bytes is written and read
- **THEN** the event that was read holds the same bytes, not a copy

#### Scenario: Each bad object (AC 2.2)
- **WHEN** `readObject` gets no object, the old form `{ command, id, params }`, a type without the prefix, an unknown or an unexpected type, another sender or none, or, for each kind, one field
  missing, of another JSON type or added
- **THEN** it returns the reason, the type and the path of the first wrong field, and no `event`

### Requirement: The messages of the server's cache worker are described

The channel `cacheWorker` of `contract/asyncapi.json` SHALL have the messages `cache.get`, `cache.set` and `cache.close`, sent from `/threads/main`, and `cache.result`, sent from `/threads/cache`, and no other, in the
envelope of the messages between threads. `cache.result` SHALL name its request in `causationid` and SHALL NOT have both `result` and `error`. `ttlMs` and `now` SHALL be finite numbers. The document SHALL NOT
describe the handover between two versions of the server (`slot.*`).

#### Scenario: Each message of the cache (AC 7)
- **WHEN** `readObject` gets each of the four, valid with every field and with each field left out that may be
- **THEN** it returns the event

#### Scenario: A wrong message of the cache (AC 2.2)
- **WHEN** it gets one with a field missing, of another JSON type or added, an empty `key`, a time that is NaN or Infinity, a wrong attribute, another sender, or a result beside an error
- **THEN** it returns the reason and the path of the first wrong field, and no `event`

### Requirement: The page's own events are described

The channel `page` of `contract/asyncapi.json` SHALL have one message for each event that the page dispatches (`public/shared/events.js` of the server), called by that name, and no other. Its payload is
`{ type, data }`: `type` the name and `data` the event's `detail`, `null` for an event without one. A name that is only the value of a question on `APP:SIGNAL` SHALL have no message.
An object of the browser, and a form that another module owns, SHALL be described as an object only.

#### Scenario: Each page event (AC 7)
- **WHEN** each of the 50 events is checked with `validateEvent` of `contract/validators-inside.js`, then with each field missing, of another JSON type or added
- **THEN** the first is valid and each other is refused with the path of that field

### Requirement: The contract gives a plain store

`contract/replica.js` SHALL export `createStore` of TinyBase as it is, a store without merging, for facts that stay in one program.

#### Scenario: The page's facts (AC 7)
- **WHEN** a value is set to what it is, and then to another
- **THEN** its listener is called once, and the store is not mergeable
