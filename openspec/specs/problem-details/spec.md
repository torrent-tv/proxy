# problem-details Specification

## Purpose

The one form of an error answer between the page, the server and the proxy, the problem details of RFC 9457, in
`contract/problem.js` of `@torrent-tv/contract`.

## Requirements

### Requirement: An error answer has one form

`contract/problem.js` SHALL be the one owner of the body of an error answer, the problem details of RFC 9457. `problem(status, { type, detail,
...members })` SHALL return `type`, `title`, `status`, `detail` when there is one, then the further members, none of which replaces the first four.
Without a `type` the body's `type` SHALL be `about:blank` and its `title` the phrase of the status in RFC 9110 or RFC 6585; a status without one SHALL have the phrase of
400 or 500, by its class (RFC 9110, section 15). The module SHALL run in Node and in the browser. `PROBLEM_CONTENT_TYPE` SHALL be
`application/problem+json`, the content type both repositories write and read.

#### Scenario: A problem without a name (AC 6)
- **WHEN** `problem(413, { detail: "Why." })` is called
- **THEN** it returns `{ type: "about:blank", title: "Content Too Large", status: 413, detail: "Why." }`

#### Scenario: A status without a phrase (AC 6)
- **WHEN** the status is 499 or 520
- **THEN** the title is `Bad Request` or `Internal Server Error`

### Requirement: A problem somebody acts on has a name

`PROBLEMS` SHALL be a frozen object of the names a reader compares, each with a frozen `{ type, title }`, `type` being `tag:webauth.courses,2026:<name>`
(RFC 9457, section 3.1.1). `type` of `problem` SHALL be one of these names; any other value SHALL be refused with a `TypeError`.

| Name | Title | Meaning |
|---|---|---|
| `output-unavailable` | `No output suits this viewer` | nothing at that quality can be opened for this viewer; the same request is answered the same way |
| `no-capacity` | `This proxy has no capacity for this now` | this proxy cannot take the video, a body or a torrent now; another proxy may |
| `assignment-lost` | `The output of this part has gone` | an address that was given cannot be given again; the page starts a new viewing |

#### Scenario: A named problem (AC 6)
- **WHEN** `problem(409, { type: "no-capacity", reason: "memory", figures: null })` is called
- **THEN** its `type` is `tag:webauth.courses,2026:no-capacity`, its `title` is `This proxy has no capacity for this now`, and `reason` and `figures` are members

#### Scenario: A name nobody reads (AC 6)
- **WHEN** `type` is `needs-ranges`
- **THEN** a `TypeError` is thrown

### Requirement: An error answer is read in one way

`readProblem(status, contentType, text)` SHALL return a problem for every input and never throw. A body whose media type is not `application/problem+json`, or
that is no JSON object, or that is longer than `MAX_PROBLEM_CHARACTERS`, SHALL give `about:blank` of `status`. `status` of the result SHALL be the one passed. Of the
members, `type`, `title`, `detail` and `reason` (texts), `canRetry` (true or false) and `figures` (an object, or null) SHALL be kept; one of another type, an empty `type`, and any
other member SHALL be left out. Each text SHALL be cut at `MAX_PROBLEM_TEXT_CHARACTERS`. A missing `title` SHALL be that of the name, or the phrase of the status. Both limits are named constants: `MAX_PROBLEM_CHARACTERS` has the figure of
the longest message of the contract (`MAX_MESSAGE_BYTES`), and `MAX_PROBLEM_TEXT_CHARACTERS` that of one line of the
page's log, where the page writes `detail` (the server's `routes/api/client-logs/post.js`, 2 000).

#### Scenario: An answer of nginx (AC 6)
- **WHEN** a `502` with `text/html` is read
- **THEN** the result is `{ type: "about:blank", title: "Bad Gateway", status: 502 }`

#### Scenario: Members of another type (AC 6)
- **WHEN** a body has `canRetry: "true"` and `figures: [1]`
- **THEN** the result has neither

#### Scenario: A long text (AC 6)
- **WHEN** `detail` is one character longer than `MAX_PROBLEM_TEXT_CHARACTERS`
- **THEN** the result holds as many characters as the limit
