# machine-memory Specification

## Purpose

How the proxy reads the memory a machine can give, the host's available memory, for the storage budget and the memory report.

## Requirements

### Requirement: Memory without /proc is the runtime's estimate
Where `/proc/meminfo` gives no `MemAvailable`, the host's available memory SHALL be
`process.availableMemory()`, its source SHALL be named `availableMemory`, and the
memory line SHALL say it is the operating system's estimate.

#### Scenario: No /proc
- **WHEN** no file of `/proc` can be read
- **THEN** the reading is the process's available memory, with source `availableMemory`

#### Scenario: Linux
- **WHEN** `/proc/meminfo` states `MemAvailable`
- **THEN** that figure is the host's, with source `MemAvailable`
