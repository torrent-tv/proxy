# contract-release Specification

## Purpose

Define how the proxy and `@torrent-tv/contract` are versioned and published from this repository.

## Requirements

### Requirement: Two packages are versioned and published from this repository

The workflow SHALL version and publish two packages, each with its own version, `CHANGELOG.md` and changeset folder:
`@torrent-tv/proxy` (`.`, `.changeset/`, tags `v<version>`) and `@torrent-tv/contract` (`contract/`,
`contract/.changeset/`, tags `contract-v<version>`). The contract SHALL be published before the proxy. Only a new
proxy version SHALL start the add-on's dependency workflow, and only the proxy's GitHub Release may be the latest.

#### Scenario: A commit that changes the proxy only
- **WHEN** a merged commit adds a changeset only in `.changeset/`
- **THEN** only the proxy gets a version, a tag and a release

#### Scenario: A commit that changes the contract
- **WHEN** a merged commit adds a changeset in both folders
- **THEN** both `package.json` files get their versions in that one commit, and `contract-v*` and `v*` are tagged on it

#### Scenario: The commit that creates the contract
- **WHEN** the versioned commit's parent has no `contract/package.json`
- **THEN** that counts as no version, the step ends with success after its push, and the contract's first version is published

#### Scenario: A run that failed half way
- **WHEN** a run stopped after the contract was published, after its tag was pushed, or after the proxy was published
- **THEN** the next run publishes nothing twice and completes the missing publish, tags and Releases

### Requirement: A change of the contract releases both packages

The contract's files ship inside the proxy's package, so `scripts/check.sh contract-changesets <base> <head>` SHALL
refuse a commit that changes a shipped file of `contract/` and adds no changeset in `contract/.changeset/`.
`commit-changesets` already demands one in `.changeset/`. The job `checks` of `main.yml` SHALL run it on every pull
request, right after `commit-changesets`. `changeset-format` SHALL check both folders.

#### Scenario: A forgotten changeset
- **WHEN** a commit changes `contract/envelope.js` and adds only `.changeset/a.md`
- **THEN** the check fails and names the commit

### Requirement: Both packages name the repository that publishes them

`scripts/check.sh pins`, which every pull request runs, SHALL fail when `repository.url` of either `package.json` is not
`git+https://github.com/torrent-tv/proxy.git`: npm refuses a trusted publish whose package names another repository.

#### Scenario: A missing field
- **WHEN** `contract/package.json` has no `repository`, or another `url`
- **THEN** the check fails and names the file

### Requirement: The two packages pin the same library

`scripts/check.sh pins` SHALL check `contract/package.json` as it checks the root one, and SHALL fail when the version of
`tinybase` differs between them.

#### Scenario: One of them is raised
- **WHEN** only the root names a newer `tinybase`
- **THEN** the check fails

### Requirement: A tagged version is not published again

A version's tag SHALL be pushed only after npm accepted its package. The workflow SHALL NOT publish a version whose tag
is on origin, whether npm serves that version or not, and SHALL still create its missing GitHub Release. This holds for
both packages.

#### Scenario: npm holds a tagged version back
- **WHEN** a version's tag is on origin and npm does not serve the version
- **THEN** it is not published again and the versions after it are published, tagged and released
