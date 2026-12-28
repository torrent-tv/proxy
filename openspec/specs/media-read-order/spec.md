# media-read-order Specification

## Purpose

The order in which the waiting reads of one file are made, and how the time to order them grows with their number.

## Requirements

### Requirement: Ordering the reads of a file grows with their number

Putting the waiting reads of one file in order SHALL take work that grows with
their number, `n log n` for the sort, however many are asked for at once.

#### Scenario: Sixteen times the reads
- **WHEN** `n` and `16n` reads of one file are asked for in one turn, in the order
  they are served or in the opposite one
- **THEN** the least time of several runs at `16n` is below 64 times the least
  time at `n`

#### Scenario: Withdrawn reads
- **WHEN** all waiting reads but one are withdrawn
- **THEN** each is answered as obsolete, the remaining one is made, and the time
  keeps the same bound

### Requirement: Withdrawn reads are not held while another is made

The reads a queue holds SHALL be in proportion to those that wait: once it holds
more withdrawn reads than waiting ones, the withdrawn ones are dropped, in work
that is constant on average for each withdrawal or take, and the order of the others
stays.

#### Scenario: Asked for and withdrawn during one long read
- **WHEN** reads are asked for and withdrawn again and again while one read of the
  file is made and does not end
- **THEN** what they carried can be collected, and no more withdrawn reads are
  held than there are waiting ones

#### Scenario: The waiting ones are taken after a withdrawal
- **WHEN** reads are withdrawn that are no more than those that wait, and the
  waiting ones are then made one after another
- **THEN** after each take no more withdrawn reads are held than there are
  waiting ones

### Requirement: The most urgent read of a file is made next

The proxy SHALL make one read of a file at a time and take the waiting one of the
highest rank next, then the one that serves the earliest time, then the one of the
smallest interval, then the one that starts first, then the one asked for first.

#### Scenario: A more urgent read joins
- **WHEN** a read of a higher rank is asked for while others wait
- **THEN** it is made next
