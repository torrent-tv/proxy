# torrent-facts Specification

## Purpose

What the torrent thread of the proxy holds and its main thread reads: the files held whole and three numbers about the disk and memory (`services/torrent/worker/torrent-facts.js`). The form of
each fact is in `contract/asyncapi.json`, `thread.sync.values`.

## Requirements

### Requirement: The torrent thread alone writes what it holds

The files held whole, their weight, the weight of the spilled pieces and the pieces' claim on memory SHALL be facts of one store, `thread.sync`, that the torrent thread writes and the main thread reads. The main
thread SHALL keep no copy that it changes: it can look a file up by `<infoHash>/<fileIndex>` and read the numbers.

#### Scenario: One writer (AC 7)
- **WHEN** the main thread sends a change of the store
- **THEN** no fact changes, and the next one of the torrent thread arrives

### Requirement: A fact is fresh when it changes

The torrent thread SHALL write a fact when it changes, all changes of one turn of its event loop in one message, and SHALL send nothing for a fact that is what it was. No timer SHALL do it.

#### Scenario: Many changes at once (AC 7)
- **WHEN** a number changes 100 times in one turn
- **THEN** one message brings the last one, and the main thread asked nothing

#### Scenario: What the pieces do (AC 7)
- **WHEN** a store is made or ended, a piece comes, is spilled, forgotten, held or let go, or a read window opens or closes
- **THEN** the numbers on the main thread become those of the torrent thread

### Requirement: Nothing overtakes a fact

An answer, `file-complete` and `holdings-changed` SHALL be posted after every fact written before them, however many changes one turn of the event loop has. What the torrent thread says of its files, pieces and sources
and what it answers SHALL keep their order. They SHALL be posted in the call when no fact waits, and in the same turn otherwise. A fragment SHALL not wait. A fact that cannot be posted SHALL keep nothing back.

#### Scenario: Several changes of one turn (AC 7)
- **WHEN** a fact changes twice or more in one turn and each change is followed by an answer or an announcement
- **THEN** at each of them the main thread already has the change before it

#### Scenario: A fact that is not posted (AC 7)
- **WHEN** the port does not take a message of the facts
- **THEN** the answers and announcements after it are posted, in their order

### Requirement: The log says how often the facts change

With its report of each minute the torrent thread SHALL write one line `[sync] sent type=thread.sync messages=<n> bytes=<n>`: the messages of the store that it sent since the last report, and the bytes of their
`data` as JSON text. It SHALL write none when it sent none.

#### Scenario: A minute (AC 7)
- **WHEN** three changes were sent since the last report
- **THEN** the line has `messages=3` and their bytes, and the next report without a change has no line

### Requirement: A file that is to go is not whole any more

A file SHALL leave the list before its removal from the disk begins, and at once when it is to go after its last reader. It SHALL return when it could not be removed. Its weight SHALL count until it is gone.

#### Scenario: Each way a file goes (AC 7)
- **WHEN** a file is idle, does not fit a smaller allowance, makes room for a newer one, or its torrent is forgotten
- **THEN** it leaves the main thread's list without a question of the main thread

#### Scenario: A removal that fails (AC 7)
- **WHEN** the disk refuses the removal
- **THEN** the file is on the list again

### Requirement: A file of an earlier life is whole only at its length

At its start the proxy SHALL compare each file that an earlier life left with the length in the manifest beside it, a whole number. At another length the file SHALL be removed, with one line `whole files: ...` that
names it and both lengths, and the film is read from the torrent. A file whose length no manifest says SHALL stay on the disk and off the list until its torrent has said its length; then it SHALL be on the list
at that length, and in the manifest, or be removed. Until then its bytes SHALL count in the weight of the whole files, it SHALL go after the idle period of a listed file, counted from the start, and it SHALL go before
any listed file when room is needed. Its idle period SHALL start anew when its torrent confirms the length.

#### Scenario: The power was cut (AC 7)
- **WHEN** the file is empty, shorter or longer than its manifest says
- **THEN** it is removed, it was never on the list, and the other files are on it

#### Scenario: No length (AC 7)
- **WHEN** there is no manifest, it cannot be read, it has no entry for the file, or the entry's length is no whole number
- **THEN** the file is off the list and stays on the disk, and once its torrent says the same length it is on the list

#### Scenario: Its torrent contradicts the manifest (AC 7)
- **WHEN** a torrent states another length for a file on the list than its manifest did
- **THEN** the file is off the list at once, and it leaves the disk after its last reader

#### Scenario: Its torrent does not come back (AC 7)
- **WHEN** the idle period has passed since the start, or the files are above their allowance
- **THEN** the file is removed, in the second case before any file of the list

### Requirement: A file that is gone is read from the torrent

When a file on the list cannot be opened, the request SHALL go on as a read from the torrent, and SHALL not end with an error for that reason. The main thread SHALL not take the file off the list.
When the open that follows `acquire-whole-file` finds no file, or one of another length than the recorded one, `release-whole-file` SHALL say so with `isGone`. The torrent thread SHALL look itself, and when it finds
the same take the file off the list at once, with one line `whole files: ...` that names it, and remove what is left of it and its weight after its last reader. An open that failed for another reason SHALL take nothing off.

#### Scenario: Removed while it is opened (AC 7)
- **WHEN** a GET or a HEAD of `/stream`, or a read of held bytes, finds that the file is gone or cut short
- **THEN** it is answered from the torrent, in the same request

#### Scenario: Deleted by something else (AC 7)
- **WHEN** a file on the list is not on the disk and a response asks for it
- **THEN** it is off the list, the next fragments of the response ask nothing, and the held ranges do not name it

#### Scenario: Its length has changed (AC 7)
- **WHEN** a file on the list has another length on the disk than the recorded one and a response asks for it
- **THEN** it is off the list and removed, with one line `whole files: ...` that names it and both lengths, and the response is read from the torrent

#### Scenario: No descriptor is free (AC 7)
- **WHEN** the open fails with `EMFILE`
- **THEN** the file stays on the list

### Requirement: The list has a bound

The list SHALL have at most 256 000 bytes as the store sends it. Above it files SHALL be left out from the one wanted longest ago on, with one line `[torrent] whole files left out files=<n> of=<n>`.

#### Scenario: 3 000 files (AC 7)
- **WHEN** the torrent thread holds more files than the list takes
- **THEN** the most recently wanted are on it, one line says how many are not, and the numbers still change
