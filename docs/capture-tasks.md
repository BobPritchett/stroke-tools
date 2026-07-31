# Capture Tasks

Every task is a versioned definition with a stable logical coordinate system, prompt assets, instructions, target geometry, completion rules, and a content hash.

## Initial task set

### Selection and annotation

- Circle all stars among distractor shapes.
- Highlight a specified phrase in a paragraph.
- Circle a specified word in a paragraph.
- Underline one or more specified words.

Text tasks record the rendered target rectangles, font information, line layout, viewport, and task revision at capture time.

### Free drawing

- Draw a house and a tree.
- Draw a face.
- Copy a simple geometric figure.
- Sign the fictional name `John Hancock`.

Participants should not enter a real signature or other identifying text in public corpus tasks.

Research capture tasks may offer a compact palette including black, red, blue,
green, yellow, and brown. The participant can change the selection between
strokes so color can carry meaning within a drawing. The task UI also has an
ordinary default state: strokes drawn in that state are recorded as having no
explicit color rather than being labeled with the color used to display the
default. An explicit black selection remains distinguishable from that default.

### Calibration and dynamics

- Slow and fast straight lines.
- Light-to-heavy and heavy-to-light pressure ramps.
- Dots at several intended pressures.
- Spirals and zigzags.
- Tilt and rotation exercises where supported.
- The same short stroke repeated with mouse, touch, and pen where available.

## Task results

A result refers to the exact task definition and contains raw strokes, per-stroke
capture color choices, surface transforms, coarse observed browser capabilities,
completion state, and disclosure/data-use metadata. It contains no participant
identity or self-reported identifying hardware information. The task
definition records the palette identifiers and concrete color values presented
to the participant. Scoring and interpretation are later derivations.

Each stroke snapshots its complete capture tool state at pointer down and keeps
that state fixed through termination. The snapshot includes tool and preset
identifiers, whether color was default or explicit, palette identifier and
concrete color where applicable, nominal size, opacity, nib, blend mode, and all
other settings that affect the displayed mark. A setting change during an
active stroke applies to the next stroke.

The result also identifies the visible preview algorithm or preset, its version,
effective parameters, and quality mode. This lets later studies distinguish raw
input from the visual feedback that may have influenced the participant.

## Collection modes

Known tasks show disclosure version `1.0.0`: submitted task input is stored and
used for training and testing, while real signatures and personal information
are prohibited. Showing the disclosure is sufficient; capture does not require
an acknowledgement checkbox. The recording keeps the exact task revision/hash
and explicit `dataUse` metadata.

Playground is a separate memory-only mode. It does not attach task or data-use
metadata, exposes no submission action, and is prohibited from storage, upload,
training, and testing. Closing or refreshing the page discards it.
