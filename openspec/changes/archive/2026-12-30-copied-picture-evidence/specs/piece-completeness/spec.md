# Piece completeness

## ADDED Requirements

### Requirement: The evidence of a copied picture is taken as it is written

The evidence that a closed copied piece is compared with SHALL be taken from the bytes given to the encoder, while they are
given, and SHALL be one digest over the pictures in order and a record of 17 bytes for each. No picture SHALL be read or hashed
before the writing begins, and the thread SHALL be offered back after each 64 KiB written, by the turns of
`utils/take-turns.js`. A piece whose input was not
written whole SHALL be refused.

#### Scenario: Many pictures in few bytes
- **WHEN** a copied piece of 4 000 000 pictures of one byte needs a proof
- **THEN** its evidence is 68 000 000 bytes of reserved buffers, and other work runs while it is taken

#### Scenario: Large pictures
- **WHEN** a copied picture is 1 MiB long
- **THEN** it is hashed and written in parts of at most 64 KiB, and the encoder is given the same bytes

#### Scenario: Bytes that belong to another picture
- **WHEN** the closed samples hold the bytes of the input in order, and one of them begins a byte later than its picture
- **THEN** the piece is refused as `copy-boundary-sample-identity`

#### Scenario: A duration worked out again
- **WHEN** a picture's duration is worked out anew after the picture was written
- **THEN** the closed piece is compared with the duration that was written

#### Scenario: An input that was not written whole
- **WHEN** a run ends after half the pictures of its input were written, and the encoder closes a file
- **THEN** the piece is refused as `copy-boundary-source-identity-unavailable`

#### Scenario: No picture outside the cuts
- **WHEN** every picture of a copied piece is shown between its cuts
- **THEN** no evidence is taken, and the piece is judged by its intervals
