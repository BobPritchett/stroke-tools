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

### Calibration and dynamics

- Slow and fast straight lines.
- Light-to-heavy and heavy-to-light pressure ramps.
- Dots at several intended pressures.
- Spirals and zigzags.
- Tilt and rotation exercises where supported.
- The same short stroke repeated with mouse, touch, and pen where available.

## Task results

A result refers to the exact task definition and contains raw strokes, surface transforms, observed browser capabilities, optional self-reported hardware, completion state, and consent flags. Scoring and interpretation are later derivations.
