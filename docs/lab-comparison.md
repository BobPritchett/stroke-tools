# Comparison-ready lab

## Scope

Milestone 5 extends the local lab without adding a package subpath or changing
the numerical renderer contracts. A compatible profile case runs as two
independent in-memory pipeline states over the same immutable embedded
recording. Pipeline A starts from the case configuration. Pipeline B starts
with a 1.5× total-width scale and half the round-cap sampling count so a useful
comparison is immediately visible.

Neither state is written into the case. Canonical export remains byte-for-byte
the loaded source document unless a future explicit case-authoring workflow is
introduced.

## Recording review models

The Lab review surface is not limited to the model named by a case. Every
validated recording can be reprocessed through the shared Capture preview
processor (`preview.capture-variable-stroke` version `0.5.0`) as Centerline +
width profile, DBSC, or XBSC. Review controls resolve input streamlining,
pressure-aware reduction, velocity-to-pressure response, curve tension or
spline degree, numerical tolerance, sampling limits, width scale, and symmetric
width variation. Centerline review may also explicitly override the captured
width pattern. Each derived result retains its resolved options and source IDs;
the recording and canonical export are not edited.

Tracked cases retain a **Pipeline** choice for the processors declared by the
fixture. That choice is required for brush-deposition and XBSC-diffusion
inspection and remains the only mode eligible for Pipeline A/B comparison.
The review Diagnostics panel uses the same visual guide measurements as
Capture: 2 px hollow raw points with a 0.5 px blue stroke at 25% opacity, a
solid 1 px blue centerline at 50% opacity, and smaller 1 px model controls.
Model controls show profile centers, DBSC disks and radii, or XBSC independent
side handles. Any visible guide reduces the final-layer fill to 25% opacity.

## Controls and presentation

Each pipeline owns these effective controls:

- enablement of `normalize.client-to-logical` and `pressure.hardware`;
- fallback pressure;
- total-diameter width scale;
- renderer tolerance;
- round-cap segment count; and
- nonzero or even-odd presentation fill rule.

Disabling a required processor returns a contained pipeline error in that
state; it does not break the other state or mutate the source case. Overlay mode
uses blue for Pipeline A and magenta for Pipeline B. Split mode provides two
separate SVG or Canvas presentations. Both modes still consume the real
normalization, pressure, model, numerical contour, and adapter stages.

The Pipeline inspector selects A or B and exposes normalized samples, resolved
pressure, editable sampled models, contours, diagnostics, SVG, and Canvas
commands. Meshes are shown as unavailable because the active renderer does not
publish a mesh contract. The lab does not invent one solely for inspection.

## Raster review

`lab.review.raster-difference` version `0.1.0` rasterizes both numerical contour
results through their Canvas command adapters at the recording's logical
dimensions. It compares RGBA channels using these fully resolved defaults:

| Option | Default |
| --- | ---: |
| `channelTolerance` | 8 |
| `maximumChangedPixelRatio` | 0.005 |

Pixels whose four channel deltas all remain within the channel tolerance are
treated as antialiasing-equivalent. The report records dimensions, changed
pixel count and ratio, maximum channel delta, status (`pass` or `review`), both
pipeline IDs, the recording ID, and processor provenance. `review` means a
person should inspect the comparison; it does not silently update a baseline.

## Fixture benchmark

`lab.review.fixture-benchmark` version `0.1.0` runs the selected candidate after
five warm-ups and records 30 measured executions by default. Its manifest
contains the fixture ID, stroke and sample counts, quality, runtime identity,
8 ms preview-frame planning budget, and run counts. The report contains minimum,
median, p95, maximum, and remaining median frame budget.

These local measurements set `acceptanceGate: false`. The planning target is not
a release gate until a checked-in benchmark environment records hardware, OS,
runtime, refresh target, warm-up, sample count, percentile, and quality in a
repeatable CI or review environment.
