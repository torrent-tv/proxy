# Test double registry

## Purpose

Require reviewed justification or removal for test replacements in the proxy.

## Requirements

### Requirement: Proxy canonical version 2 test-double registry (PV1–PV3)

The proxy SHALL use the released canonical registry core with a fixed lexical profile covering JavaScript and ESM under test/no-torrent, and a fixed owner profile additionally admitting CommonJS there without lexical parsing. Both normal range checks and index derivation SHALL use these scopes. Public range checks SHALL require version 2; known audit leads and every recognized direct occurrence SHALL be indexed from exact committed source with current classification and independent review.

#### Scenario: Outstanding file changes
- **WHEN** a file with an unresolved audited lead, pending owner or nonverified direct occurrence changes
- **THEN** the canonical v2 cleanup-on-touch rule SHALL require actual removal or independently verified disposition, with unchanged files and exact paired renames exempt; existing mapped component source checks SHALL remain

#### Scenario: Required PR safety checks
- **WHEN** the actual pull request head is checked
- **THEN** the required pipeline SHALL run the registry on actual base and head after the existing no-real-torrent guard and before full lint/tests, retaining all existing safety, image and test steps. The parser SHALL be dev-only, and candidate source SHALL never be executed by the checker.
