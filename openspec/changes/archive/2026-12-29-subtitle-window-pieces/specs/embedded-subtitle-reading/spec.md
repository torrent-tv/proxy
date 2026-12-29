# Embedded subtitle reading

## ADDED Requirements

### Requirement: The windows of a chosen subtitle leave no film between them

The window read of a chosen embedded subtitle SHALL start where its viewer stands
and SHALL reach two segments of the asked length, or one such segment past the end
of the piece the viewer is in, whichever is later. The end of the piece SHALL be
that of the published timeline of the output the viewer takes. A window lengthened
by a piece SHALL be logged with its bounds and the end of that piece.

#### Scenario: Pieces of the asked length
- **GIVEN** a film cut into pieces of 4 s, the asked length
- **WHEN** a viewer plays it
- **THEN** each window is 8 s from where they stand

#### Scenario: Pieces longer than a window
- **GIVEN** pieces of 10 s, from the keyframes of a copied picture or from the
  length of the film
- **WHEN** a viewer plays from 0 s and reports every 1.5 s
- **THEN** the first window ends at 14 s, and every line of the film played is read

#### Scenario: The output comes after the first window
- **GIVEN** a viewer at 0 s whose window of 8 s was read before an output existed
- **WHEN** their output appears with pieces of 10 s
- **THEN** the window to 14 s is read though they have not moved, and the subtitle
  counts as read once it is

#### Scenario: Viewers on different grids
- **GIVEN** one viewer on pieces of 10 s and another of the same file on pieces of 4 s
- **THEN** the window of each follows the output that viewer takes

#### Scenario: A seek into a long piece
- **WHEN** a viewer seeks to 3003 s of a film with pieces of 10 s
- **THEN** the window is 3003 s to 3014 s
