# container-text Specification

## Purpose
How the container readers normalize the text a file states about itself, with
work proportional to the length of that text.

## Requirements

### Requirement: Numbering-only recognition is bounded and retains its grammar

Recognition SHALL perform at most a fixed number of passes over the chapter
title. It SHALL retain the existing optional locale label, optional numbering
mark, whitespace handling and non-empty numbering token grammar. It SHALL
classify the complete title before the existing output limits are applied.

#### Scenario: An ordinary numbered chapter
- **WHEN** a title contains only a permitted numbering declaration
- **THEN** it is excluded from work-identification chapter titles as before

#### Scenario: A meaningful or malformed title
- **WHEN** a title is not a numbering declaration, including arbitrary long text
- **THEN** recognition returns false with linear worst-case work; the normal
  work-title output policy applies without introducing a new classification cap

### Requirement: Terminal NUL padding is removed with a bounded suffix scan

The shared container text normalization SHALL strip only terminal U+0000 code
units in linear worst-case time. All existing trailing-NUL removal sites in
Matroska, AVI, ASF and MP4 SHALL use this shared operation, without changing
encoding, missing-value handling or other content.

#### Scenario: Text containing mixed content and padding
- **WHEN** decoded text contains internal NULs, other whitespace and/or terminal NULs
- **THEN** only the terminal NUL suffix is removed
