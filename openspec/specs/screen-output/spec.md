# screen-output Specification

## Purpose

Which output the proxy takes for the one on a viewer's screen.

## Requirements

### Requirement: The output on a viewer's screen is one they are on

The output that the proxy takes for the one on a viewer's screen SHALL be the picture asked for or a step of it that the viewer is on. When a viewer leaves an
output that is on their screen, none SHALL be on it until a step is stated again; leaving another output SHALL change nothing. A move from one step to another SHALL keep the new one.

#### Scenario: A second film in the same page (AC 3.5)
- **GIVEN** a viewer who watched a film on its step 540 and has left it, while that step is still alive
- **WHEN** they open another film and its progress is asked for
- **THEN** the output on their screen is the second film's picture

#### Scenario: Another output is left (AC 3.5)
- **GIVEN** a viewer with step 540 on screen who is also on the picture
- **WHEN** they leave the picture
- **THEN** step 540 is still on their screen

#### Scenario: A move between steps (AC 3.5)
- **WHEN** a viewer moves from step 540 to step 720, and leaves 540
- **THEN** step 720 is on their screen
